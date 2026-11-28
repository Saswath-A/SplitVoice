import type { Expense, Group, State, Event } from '../domain.js';
import type { Command } from '../schemas.js';
import type { Action, ActionId } from './schemas.js';

export type Scope = { groupId?: string; actor: string; now: string; timeZone: string; locale: 'en'; currency: 'INR' };
export type Context = Scope & { state: State; events: readonly Event[]; versions: Record<string, number>;
  recentExpenseId?: string; recentMemberId?: string; pendingAction?: Action; recentAction?: Action };
export type ExpenseView = { expense: Expense; at: string; reversed: boolean };
export type Data =
  | { kind: 'message' }
  | { kind: 'plan'; steps: { id:string; title:string; data:Data; group?:Group; before?:Expense; after?:Expense }[] }
  | { kind: 'personal'; title: string; amount: number }
  | { kind: 'groups'; groups: Group[] }
  | { kind: 'members'; members: Group['members'] }
  | { kind: 'balances'; balances: Record<string, number> }
  | { kind: 'expenses'; expenses: ExpenseView[] }
  | { kind: 'explanation'; member: string; balance: number; entries: { title: string; amount: number; at: string }[] }
  | { kind: 'settlements'; heuristic: boolean; payments: { id?: string; from: string; to: string; amount: number; reversed?: boolean; at?: string }[] }
  | { kind: 'payment'; uri: string; from: string; to: string; amount: number; payee: string }
  | { kind: 'spending'; groupTotal: number; myShare: number; personal: number }
  | { kind: 'backup'; json: string }
  | { kind: 'help'; actions: ActionId[] };
export type Effect = {kind:'activate-group';groupId:string;memberId:string} | { kind: 'switch-group'; groupId: string } | { kind: 'set-user'; memberId: string } |
  { kind: 'navigate'; screen: string } | { kind: 'read-aloud'; text: string; speech: string } |
  { kind: 'export'; json: string };
export type Issue = { code: string; message: string; options?: { id: string; label: string; action: Action }[] };
export class ActionIssue extends Error { constructor(readonly issue: Issue) { super(issue.message); } }
export type Plan = { action: Action; commands: Command[]; data: Data; effect?: Effect; before?: Expense;
  after?: Expense; undo?: Action; groupId?: string; balanceChanges: Record<string, number>;
  expectedVersion: number; expectedLog: string; commandId: string; at: string };
export type ExecutionResult = {
  status: 'completed' | 'preview' | 'clarification' | 'unsupported' | 'invalid' | 'stale' | 'cancelled' | 'dry-run' | 'failed';
  actionId: ActionId; response: string; data: Data; entities: { groupId?: string; expenseIds?: string[]; settlementIds?: string[] };
  issues: Issue[]; balanceChanges: Record<string, number>; undo?: Action;
  preview?: { token: string; before?: Expense; after?: Expense; action: Action; at: string };
};
