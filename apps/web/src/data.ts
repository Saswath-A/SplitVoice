import { ActionSession, createCommandHandler, DexieEventStore, replay, type State,type Handler } from '@splitvoice/shared';

export const store = new DexieEventStore('splitvoice', createCommandHandler({
  now: () => new Date().toISOString(), id: key => `sv:${key}`,
}));
export function openEventStore(handle:Handler){const connection=new DexieEventStore('splitvoice',handle);connection.db.version(2).stores({settings:'key'});return connection;}
export const actionRuntime = { now: () => new Date().toISOString(), id: (key: string) => `sv:${key}`, key: () => crypto.randomUUID() };
export const actions = new ActionSession(store, actionRuntime, undefined, async run => {
  await store.db.transaction('rw', store.db.modelRuns, async () => { await store.db.modelRuns.put(run); });
});
// C1 adds device preferences; the four Phase B tables remain intact.
store.db.version(2).stores({ settings: 'key' });
export const settings = store.db.table<{ key: string; value: string }, string>('settings');
export type Snapshot = { state: State; versions: Record<string, number> };
export async function readSnapshot(): Promise<Snapshot> {
  return store.db.transaction('r', store.db.events, store.db.groupVersions, async () => ({
    state: replay(await store.read()),
    versions: Object.fromEntries((await store.db.groupVersions.toArray()).map(row => [row.groupId, row.version])),
  }));
}
let initialization: Promise<string> | undefined;
export function initializeDevice(): Promise<string> {
  return initialization ??= (async () => {
    if (!await settings.get('locale')) await settings.put({ key: 'locale', value: 'en' });
    const previous = await settings.get('persistentStorage');
    if (previous) return previous.value;
    let result = 'unavailable';
    try {
      if (navigator.storage?.persist) result = await navigator.storage.persist() ? 'granted' : 'denied';
    } catch { /* Store the unavailable result and keep backup available. */ }
    await settings.put({ key: 'persistentStorage', value: result });
    return result;
  })();
}
