import { Dexie, type Table } from 'dexie';
import { commandSchema } from './schemas.js';
import { checkWriteVersion, replay, type Event, type EventStore, type Handler, type Result, type WriteOptions } from './domain.js';
import { validateEventLog, type ImportOptions, type ImportResult } from './event-log.js';

type EventRow = { sequence?: number; event: Event };
type GroupVersion = { groupId: string; version: number };
type IdempotencyRecord = { key: string; sequences: number[] };
/** Local parser diagnostics. Never includes recorded audio or API keys. */
export type ModelRun = {
  id: string; input: string; rawOutput: string; accepted: unknown[];
  rejected: unknown[]; latencyMs: number; modelId: string;
};
export class SplitVoiceDatabase extends Dexie {
  events!: Table<EventRow, number>;
  groupVersions!: Table<GroupVersion, string>;
  idempotencyKeys!: Table<IdempotencyRecord, string>;
  modelRuns!: Table<ModelRun, string>;
  constructor(name: string) {
    super(name);
    this.version(1).stores({
      events: '++sequence,&event.id,event.groupId,event.idempotencyKey',
      groupVersions: 'groupId',
      idempotencyKeys: 'key',
      modelRuns: 'id,modelId',
    });
  }
}

export class DexieEventStore implements EventStore {
  readonly db: SplitVoiceDatabase;
  constructor(name: string, private handle: Handler) { this.db = new SplitVoiceDatabase(name); }
  close(): void { this.db.close(); }
  async read(): Promise<readonly Event[]> {
    return (await this.db.events.orderBy('sequence').toArray()).map(row => row.event);
  }
  async version(groupId: string): Promise<number> { return (await this.db.groupVersions.get(groupId))?.version ?? 0; }
  async exportJson(): Promise<string> { return JSON.stringify(await this.read()); }

  async execute(raw: unknown, options?: WriteOptions): Promise<Result> {
    const parsed = commandSchema.safeParse(raw);
    if (!parsed.success) return { ok: false, code: 'invalid-command', details: parsed.error.issues };
    const command = parsed.data;
    return this.db.transaction('rw', this.db.events, this.db.groupVersions, this.db.idempotencyKeys, async () => {
      // Check persisted dedupe first: a retry remains valid even with an old version.
      const duplicate = await this.db.idempotencyKeys.get(command.idempotencyKey);
      if (duplicate) {
        const rows = await this.db.events.bulkGet(duplicate.sequences);
        if (rows.some(row => !row)) throw new Error('Corrupt idempotency record');
        return { ok: true, events: rows.map(row => row!.event) };
      }
      const events = await this.read(), state = replay(events);
      const versions = new Map((await this.db.groupVersions.toArray()).map(row => [row.groupId, row.version]));
      const rejection = checkWriteVersion(state, command, options, id => versions.get(id) ?? 0, true, events);
      if (rejection) return rejection;
      const result = this.handle(state, command);
      if (!result.ok) return result;
      const sequences = await this.db.events.bulkAdd(result.events.map(event => ({ event })), { allKeys: true });
      await this.db.idempotencyKeys.add({ key: command.idempotencyKey, sequences });
      for (const groupId of new Set(result.events.map(e => e.groupId).filter((id): id is string => id !== null))) await this.db.groupVersions.put({ groupId, version: (versions.get(groupId) ?? 0) + 1 });
      return result;
    });
  }

  async importJson(json: string, options: ImportOptions): Promise<ImportResult> {
    if (!options.confirmReplace) return { ok: false, code: 'confirmation-required' };
    let validated: ReturnType<typeof validateEventLog>;
    try { validated = validateEventLog(json); }
    catch { return { ok: false, code: 'invalid-import' }; }
    // No external awaits inside this transaction; any storage failure rolls back
    // the clear, event insertion, and derived metadata replacement together.
    return this.db.transaction('rw', this.db.tables, async (): Promise<ImportResult> => {
      if (options.expectedLog !== undefined && JSON.stringify(await this.read()) !== options.expectedLog) return { ok: false, code: 'stale-import' };
      await this.db.events.clear();
      await this.db.groupVersions.clear();
      await this.db.idempotencyKeys.clear();
      await this.db.modelRuns.clear();
      const sequences = await this.db.events.bulkAdd(validated.events.map(event => ({ event })), { allKeys: true });
      await this.db.groupVersions.bulkAdd([...validated.versions].map(([groupId, version]) => ({ groupId, version })));
      let index = 0;
      await this.db.idempotencyKeys.bulkAdd(validated.batches.map(batch => {
        const batchSequences = sequences.slice(index, index + batch.length);
        index += batch.length;
        return { key: batch[0]!.idempotencyKey, sequences: batchSequences };
      }));
      return { ok: true, eventCount: validated.events.length };
    });
  }
}
