import { balances, createCommandHandler, evolve, logVersion, replay, type EventStore, type Event, type Runtime } from '../domain.js';
import { DomainError, type Command } from '../schemas.js';
import { safe } from '../money.js';
import { expenseReadback, renderTemplate } from '../readback.js';
import { action, actionSchema, type Action, type ActionId } from './schemas.js';
import { actionRegistry, catalog } from './registry.js';
import { planAction } from './handlers.js';
import { ActionIssue, type Context, type Data, type Effect, type ExecutionResult, type Plan, type Scope } from './types.js';
import { currency, text } from './text.js';
import { parserContext, RuleBasedParser, type ParserAdapter } from './parser.js';
import { hasAmountProvenance } from './provenance.js';
import type { ModelRun } from '../dexie-store.js';

export type HistoryEntry = { id: string; groupId?: string; at: string; input: string; result: ExecutionResult };
type Pending = { token: string; plan: Plan; dryRun: boolean; response: string; origin: 'manual' | 'rule' | 'mock' | 'ai' };
export class ActionSession {
  private scope: Scope;
  private pending: Pending | undefined;
  private completed = new Map<string, ExecutionResult>();
  private recentExpenseId: string | undefined;
  private recentMemberId: string | undefined;
  private recentAction: Action | undefined;
  private listeners = new Set<() => void>();
  private entries: HistoryEntry[] = [];
  trace: Record<string, unknown> = {};
  constructor(readonly store: EventStore, readonly runtime: Runtime & { key: () => string },
    private effects?: (effect: Effect) => Promise<void>, private recordRun?: (run: ModelRun) => Promise<void>) {
    this.scope = { actor: 'local-user', now: runtime.now(), timeZone: 'UTC', locale: 'en', currency: 'INR' };
  }
  setScope(scope: Scope) {
    if (scope.groupId !== this.scope.groupId || scope.actor !== this.scope.actor) {
      this.pending = undefined; this.recentExpenseId = undefined; this.recentMemberId = undefined;
      this.recentAction = undefined;
      this.entries = []; this.trace = {}; this.listeners.forEach(fn => fn());
    }
    this.scope = { ...scope };
  }
  async dispatchEffect(effect: Effect) { if (!this.effects) throw new ActionIssue({ code: 'capability-unavailable', message: text('missingEffect') }); await this.effects(effect); }
  setEffects(effects: (effect: Effect) => Promise<void>) { this.effects = effects; }
  async submit(input: string, adapter: ParserAdapter = new RuleBasedParser(), dryRun = false): Promise<ExecutionResult> {
    const started = Date.now();
    const parsed = await adapter.parse(input, parserContext(await this.context()));
    const result = parsed.status !== 'parsed' ? this.report(parsed) :
      adapter.id === 'ai' && !hasAmountProvenance(input, parsed.action) ? this.report({ code: 'amount-provenance', message: text('provenance') }) :
      await this.prepare(parsed.action, { label: input, origin: adapter.id, dryRun: dryRun || adapter.id === 'mock' });
    if (!dryRun && adapter.id !== 'mock' && this.recordRun) {
      try { await this.recordRun({ id: this.runtime.key(), input, rawOutput: JSON.stringify(parsed), modelId: adapter.id,
        accepted: ['preview','completed'].includes(result.status) && parsed.status === 'parsed' ? [parsed.action] : [],
        rejected: result.issues, latencyMs: Date.now() - started }); }
      catch { this.trace.runStorageError = true; } // Do not misreport an already completed action as failed.
    }
    return result;
  }
  subscribe(fn: () => void) { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  get history(): readonly HistoryEntry[] { return this.entries; }
  get pendingResult(): ExecutionResult | undefined {
    if (!this.pending) return;
    return this.previewResult(this.pending);
  }
  async context(): Promise<Context> {
    const events = await this.store.read(), state = replay(events);
    return { ...this.scope, now: this.runtime.now(), events, state,
      versions: Object.fromEntries(Object.keys(state.groups).map(g => [g, logVersion(events, g)])),
      ...(this.recentExpenseId ? { recentExpenseId: this.recentExpenseId } : {}),
      ...(this.recentMemberId ? { recentMemberId: this.recentMemberId } : {}),
      ...(this.pending ? { pendingAction: this.pending.plan.action } : {}),
      ...(this.recentAction ? { recentAction: this.recentAction } : {}),
    };
  }
  private result(status: ExecutionResult['status'], id: ActionId, response: string, data: Data = { kind: 'message' }): ExecutionResult {
    return { status, actionId: id, response, data, entities: {}, issues: [], balanceChanges: {} };
  }
  private emit(result: ExecutionResult, input = ''): ExecutionResult {
    this.entries = [...this.entries, { id: this.runtime.key(), at: this.runtime.now(), input: input.slice(0, 300),
      ...(this.scope.groupId ? { groupId: this.scope.groupId } : {}), result: structuredClone(result) }].slice(-100);
    this.trace.result = result; this.listeners.forEach(fn => fn()); return result;
  }
  report(issue: { code: string; message: string }, id: ActionId = 'CLARIFY'): ExecutionResult {
    const result = this.result(issue.code === 'unsupported' ? 'unsupported' : 'clarification', id, issue.message);
    result.issues = [issue]; return this.emit(result);
  }
  private response(plan: Plan, context: Context, preview: boolean): string {
    const name = (id: string) => context.state.groups[plan.groupId ?? '']?.members.find(m => m.id === id)?.name ?? id;
    const d = plan.data;
    if (d.kind === 'balances') {
      const entries = Object.entries(d.balances);
      if (entries.length === 1) {
        const [id, n] = entries[0]!;
        return text(n > 0 ? 'receives' : n < 0 ? 'owes' : 'settled', { name: name(id), amount: currency(n) });
      }
      return text('balanceList');
    }
    if (preview && d.kind === 'expenses' && d.expenses.length === 1) {
      const e = d.expenses[0]!;
      return e.reversed ? text('reverseExpense', { title: e.expense.title, amount: currency(e.expense.total) }) :
        expenseReadback(e.expense, context.state.groups[plan.groupId!]!, context.actor).text;
    }
    if (preview && d.kind === 'settlements' && d.payments.length === 1) {
      const p = d.payments[0]!;
      return text(p.reversed ? 'reversePayment' : 'payment', { from: name(p.from), to: name(p.to), amount: currency(p.amount) });
    }
    if (preview && d.kind === 'personal') return text('personal', { title: d.title, amount: currency(d.amount) });
    if (plan.action.action === 'IMPORT_BACKUP') return text('import');
    if (d.kind === 'payment') return text('paymentLink');
    if (d.kind === 'settlements') return text(d.heuristic ? 'heuristic' : 'history');
    if (d.kind === 'explanation') return text('explanation');
    if (d.kind === 'spending') return text('spending');
    if (d.kind === 'expenses') return text('expenseList');
    if (d.kind === 'help') return text('help');
    return text(preview ? 'review' : 'completed');
  }
  private previewResult(pending: Pending): ExecutionResult {
    const p = pending.plan;
    const result = this.result(pending.dryRun ? 'dry-run' : 'preview', p.action.action, pending.response, p.data);
    result.balanceChanges = p.balanceChanges;
    result.entities = p.groupId ? { groupId: p.groupId } : {};
    result.preview = { token: pending.token, action: p.action, at: p.at,
      ...(p.before ? { before: p.before } : {}), ...(p.after ? { after: p.after } : {}) };
    return structuredClone(result);
  }
  async prepare(raw: unknown, options: { dryRun?: boolean; origin?: Pending['origin']; label?: string; commandId?: string } = {}): Promise<ExecutionResult> {
    const started = Date.now(), parsed = actionSchema.safeParse(raw);
    const label = options.label ?? '';
    this.trace = { input: raw, validation: parsed.success ? { ok: true } : { ok: false, errors: parsed.error.issues } };
    if (!parsed.success) {
      const result = this.result('invalid', 'UNSUPPORTED', text('invalid'));
      result.issues = [{ code: 'invalid-input', message: text('invalid') }]; return this.emit(result, label);
    }
    let input = parsed.data;
    if (input.action === 'CANCEL_ACTION') return this.cancel();
    if (input.action === 'CONFIRM_ACTION') return this.emit(this.result('clarification', input.action, text('confirmButton')), label);
    if (input.action === 'MODIFY_PENDING_ACTION') {
      if (!this.pending) return this.report({ code: 'no-pending', message: text('noPending') });
      const old = this.pending.plan.action;
      if (old.action === 'CREATE_EXPENSE') {
        const changes = { ...input.params.changes };
        if (changes.total !== undefined && !changes.payers) {
          if (old.params.payers.length !== 1) return this.report({ code: 'payers-required', message: text('payerRequired') });
          changes.payers = [{ member: old.params.payers[0]!.member, amount: changes.total }];
        }
        return this.prepare({ action: 'CREATE_EXPENSE', params: { ...old.params, ...changes } }, options);
      }
      if (old.action === 'UPDATE_EXPENSE') return this.prepare(action('UPDATE_EXPENSE', { ...old.params, changes: { ...old.params.changes, ...input.params.changes } }), options);
      return this.report({ code: 'edit-required', message: text('repair') });
    }
    const definition = actionRegistry[input.action];
    if (definition.implementationStatus !== 'implemented') {
      const result = this.result('unsupported', input.action, definition.dependency ?? text('unsupported'));
      result.issues = [{ code: 'unsupported', message: result.response }]; return this.emit(result, label);
    }
    try {
      const context = await this.context();
      if (definition.activeGroupRequired && !context.state.groups[context.groupId ?? '']) throw new ActionIssue({ code: 'group-required', message: text('groupRequired') });
      const key = options.commandId ?? this.runtime.key();
      let plan = definition.previewHandler(input, context, key, this.runtime.id);
      if (input.action === 'UNDO_LAST_ACTION') plan = this.expandBatchUndo(plan, context);
      if (plan.data.kind === 'help') plan.data.actions = catalog().filter(a => a.implementationStatus === 'implemented').map(a => a.id);
      this.trace = { ...this.trace, parsed: input, resolvedCommands: plan.commands, preview: plan, elapsedMs: Date.now() - started };
      const requires = definition.confirmationPolicy === 'required' || options.origin === 'ai' && !definition.readOnly;
      if (options.dryRun || requires) {
        this.pending = { token: key, plan: structuredClone(plan), dryRun: options.dryRun ?? false, origin: options.origin ?? 'manual', response: options.dryRun ? text('dryRun') : this.response(plan, context, true) };
        const result = this.previewResult(this.pending);
        result.response = options.dryRun ? text('dryRun') : this.response(plan, context, true);
        return this.emit(result, label);
      }
      // A new action never implicitly confirms or overwrites a pending financial preview.
      return await this.execute(plan, false, label);
    } catch (error) { return this.failure(input.action, error, label); }
  }
  private expandBatchUndo(plan: Plan, context: Context): Plan {
    const command = plan.commands[0];
    if (command?.type !== 'DeleteExpense') return plan;
    const entry = context.state.ledger.find(e => e.type === 'expense' && e.expenseId === command.expenseId)!;
    const original = context.events.find(e => e.id === entry.eventId)!;
    const expenses = context.events.filter((e): e is Extract<Event, { type: 'ExpenseCommitted' }> => e.idempotencyKey === original.idempotencyKey && e.type === 'ExpenseCommitted');
    if (expenses.length < 2) return plan;
    if (expenses.some(e => context.state.expenses[e.expense.id]!.reversed)) throw new ActionIssue({ code: 'clarification', message: text('batchChanged') });
    const batch = { type: 'Batch' as const, source: 'ui' as const, actor: context.actor, idempotencyKey: plan.commandId, groupId: context.groupId!,
      commands: expenses.map((e, i) => ({ type: 'DeleteExpense' as const, source: 'ui' as const, actor: context.actor, groupId: context.groupId!, expenseId: e.expense.id, idempotencyKey: `${plan.commandId}:part:${i}` })) };
    const result = createCommandHandler(this.runtime)(context.state, batch);
    if (!result.ok) throw new DomainError(result.code);
    const next = result.events.reduce(evolve, context.state), old = balances(context.state, context.groupId!), net = balances(next, context.groupId!);
    return { ...plan, commands: [batch], data: { kind: 'expenses', expenses: expenses.map(e => ({ expense: e.expense, at: e.at, reversed: true })) },
      balanceChanges: Object.fromEntries(Object.keys(net).map(id => [id, safe(BigInt(net[id]!) - BigInt(old[id]!))])) };
  }
  private failure(id: ActionId, error: unknown, label = ''): ExecutionResult {
    const domainMessage = error instanceof DomainError ? error.code === 'stale-version' ? text('stale') : error.code === 'invalid-money' ? text('inputMoney') : error.code === 'invalid-split' ? text('inputSplit') : error.code === 'payer-mismatch' ? text('inputPayers') : error.code === 'unknown-payment' ? text('unknownPayment') : text('invalid') : text('failed');
    const issue = error instanceof ActionIssue ? error.issue : error instanceof DomainError
      ? { code: error.code, message: error.code === 'payer-mismatch' && error.details ? renderTemplate('clarify.amountMismatch', error.details as Record<string, number>).text : domainMessage }
      : { code: 'invalid-action', message: text('failed') };
    const status = issue.code === 'stale-version' || issue.code === 'stale-import' ? 'stale' :
      issue.code === 'unsupported' || issue.code === 'pairwise-unavailable' ? 'unsupported' :
      issue.options || ['unknown-member','unknown-expense','payers-required','group-required','payer-mismatch','clarification'].includes(issue.code) ? 'clarification' : 'invalid';
    const result = this.result(status, id, issue.message); result.issues = [issue];
    this.trace.error = { code: issue.code, details: error instanceof DomainError ? error.details : String(error) };
    return this.emit(result, label);
  }
  async confirm(token: string): Promise<ExecutionResult> {
    const completed = this.completed.get(token); if (completed) return structuredClone(completed);
    const pending = this.pending;
    if (!pending || pending.token !== token) return this.emit(this.result('cancelled', 'CONFIRM_ACTION', text('noPending')));
    if (pending.dryRun) return this.emit(this.result('dry-run', pending.plan.action.action, text('dryRun'), pending.plan.data));
    try {
      const result = await this.execute(pending.plan, true);
      this.pending = undefined;
      if (result.status === 'completed') this.completed.set(token, structuredClone(result));
      return result;
    } catch (error) { this.pending = undefined; return this.failure(pending.plan.action.action, error); }
  }
  cancel(): ExecutionResult {
    const id = this.pending?.plan.action.action ?? 'CANCEL_ACTION';
    this.pending = undefined;
    return this.emit(this.result('cancelled', id, text('cancelled')));
  }
  private async execute(plan: Plan, confirmed: boolean, label = ''): Promise<ExecutionResult> {
    const definition = actionRegistry[plan.action.action];
    let events: readonly Event[] = [];
    if (plan.action.action === 'IMPORT_BACKUP') {
      if (!confirmed) throw new ActionIssue({ code: 'confirmation-required', message: text('confirmButton') });
      const imported = await this.store.importJson(plan.action.params.json, { confirmReplace: true, expectedLog: plan.expectedLog });
      if (!imported.ok) throw new ActionIssue({ code: imported.code, message: imported.code === 'stale-import' ? text('stale') : text('invalid') });
      this.recentExpenseId = undefined; this.recentMemberId = undefined;
    } else events = await definition.executionHandler(plan, this.store, confirmed);
    if (plan.effect) {
      if (!this.effects) throw new ActionIssue({ code: 'capability-unavailable', message: text('missingEffect') });
      await this.effects(plan.effect);
    }
    const context = await this.context();
    const result = this.result('completed', plan.action.action, this.response(plan, context, false), plan.data);
    const groupId = events[0]?.groupId ?? plan.groupId;
    if (groupId) result.entities.groupId = groupId;
    const committed = events.filter(e => e.type === 'ExpenseCommitted');
    if (committed.length) {
      result.entities.expenseIds = committed.map(e => e.expense.id);
      this.recentExpenseId = committed[committed.length - 1]!.expense.id;
      result.data = { kind: 'expenses', expenses: committed.map(e => ({ expense: e.expense, at: e.at, reversed: false })) };
    }
    const payments = events.filter(e => e.type === 'PaymentRecorded');
    if (payments.length) result.entities.settlementIds = payments.map(e => e.id);
    if ('member' in plan.action.params && typeof plan.action.params.member === 'string') {
      const ref = plan.action.params.member, group = context.state.groups[plan.groupId ?? ''];
      const matches = group?.members.filter(m => m.id === ref || m.name.toLocaleLowerCase('en') === ref.toLocaleLowerCase('en'));
      this.recentMemberId = matches?.length === 1 ? matches[0]!.id : undefined;
    }
    result.balanceChanges = plan.balanceChanges;
    if (plan.undo) result.undo = plan.undo;
    if (plan.undo?.action === 'UPDATE_EXPENSE' && committed.length) result.undo = action('UPDATE_EXPENSE', { ...plan.undo.params, expense: committed[committed.length - 1]!.expense.id });
    if (plan.undo?.action === 'REVERSE_EXPENSE' && committed.length) result.undo = action('REVERSE_EXPENSE', { expense: committed[committed.length - 1]!.expense.id });
    if (plan.undo?.action === 'REVERSE_SETTLEMENT' && payments.length) result.undo = action('REVERSE_SETTLEMENT', { settlement: payments[0]!.id });
    if (plan.undo?.action === 'UPDATE_SETTLEMENT' && payments.length) result.undo = action('UPDATE_SETTLEMENT', { ...plan.undo.params, settlement: payments[0]!.id });
    if (plan.action.action === 'CREATE_MULTIPLE_EXPENSES') result.undo = action('UNDO_LAST_ACTION', { commandId: plan.commandId });
    this.recentAction = structuredClone(plan.action);
    return this.emit(result, label);
  }
}
