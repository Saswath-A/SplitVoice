import { balances, simplifyDebts, type Group, type State } from '@splitvoice/shared';
import { store } from './data.js';

export type SavedMember = {
  id: string;
  name: string;
  nameKey: string;
  aliases?: string[];
  kind?: 'person' | 'vendor';
  upiId?: string;
  createdAt: string;
};

export type PersonBalanceSummary = {
  member: SavedMember;
  netBalance: number;
  inGroups: string[];
  availableGroups: Group[];
};

type MembersDatabase = {
  version: (v: number) => { stores: (s: Record<string, string>) => void };
  table: <T, K>(name: string) => {
    toArray: () => Promise<T[]>;
    where: (index: string) => { equals: (val: string) => { first: () => Promise<T | undefined> } };
    put: (item: T) => Promise<K>;
    clear: () => Promise<void>;
  };
};

let dbInstance: MembersDatabase | undefined;

function getMembersDb(): MembersDatabase {
  if (!dbInstance) {
    const DexieCtor = store.db.constructor as new (name: string) => MembersDatabase;
    const db = new DexieCtor('splitvoice-members');
    db.version(1).stores({ members: 'id, &nameKey' });
    dbInstance = db;
  }
  return dbInstance;
}

export function normalizeNameKey(name: string): string {
  return name.trim().toLowerCase();
}

export async function listSavedMembers(): Promise<SavedMember[]> {
  const rows = await getMembersDb().table<SavedMember, string>('members').toArray();
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}

export async function clearMembersDirectory(): Promise<void> {
  await getMembersDb().table<SavedMember, string>('members').clear();
}

export async function saveMemberToDirectory(rawName: string, extra?: { kind?: 'person' | 'vendor'; upiId?: string }): Promise<{ member: SavedMember; created: boolean }> {
  const name = rawName.trim();
  const nameKey = normalizeNameKey(name);
  if (!nameKey) throw new Error('empty-name');

  const table = getMembersDb().table<SavedMember, string>('members');
  const existing = await table.where('nameKey').equals(nameKey).first();
  if (existing) return { member: existing, created: false };

  const member: SavedMember = {
    id: crypto.randomUUID(),
    name,
    nameKey,
    ...(extra?.kind ? { kind: extra.kind } : {}),
    ...(extra?.upiId ? { upiId: extra.upiId } : {}),
    createdAt: new Date().toISOString(),
  };
  await table.put(member);
  return { member, created: true };
}

export async function syncMembersFromState(state: State): Promise<SavedMember[]> {
  const table = getMembersDb().table<SavedMember, string>('members');
  const existing = await table.toArray();
  const seen = new Set(existing.map(m => m.nameKey));

  for (const group of Object.values(state.groups)) {
    for (const m of group.members) {
      const name = m.name.trim();
      const nameKey = normalizeNameKey(name);
      if (!nameKey || seen.has(nameKey)) continue;
      seen.add(nameKey);
      const record: SavedMember = {
        id: crypto.randomUUID(),
        name,
        nameKey,
        createdAt: new Date().toISOString(),
      };
      await table.put(record);
      existing.push(record);
    }
  }
  return existing.sort((a, b) => a.name.localeCompare(b.name));
}

export function availableMembersForGroup(directory: SavedMember[], group: Group): SavedMember[] {
  const existingKeys = new Set(group.members.map(m => normalizeNameKey(m.name)));
  return directory.filter(m => !existingKeys.has(m.nameKey));
}

export async function learnMemberAlias(memberName: string, alias: string): Promise<void> {
  const nameKey = normalizeNameKey(memberName);
  const aliasKey = normalizeNameKey(alias);
  if (!nameKey || !aliasKey || nameKey === aliasKey) return;
  const table = getMembersDb().table<SavedMember, string>('members');
  const existing = await table.where('nameKey').equals(nameKey).first();
  if (!existing) return;
  const aliases = existing.aliases ?? [];
  if (aliases.some(a => normalizeNameKey(a) === aliasKey)) return;
  await table.put({ ...existing, aliases: [...aliases, alias.trim()] });
}

function addPaise(a: number, b: number): number {
  return Number(BigInt(a) + BigInt(b));
}

export function computePeopleBalances(
  state: State,
  directory: SavedMember[],
  actor: string,
  actorName: string,
  selfName = '',
): PersonBalanceSummary[] {
  const selfCandidates = new Set(
    [actorName, selfName, 'you']
      .map(normalizeNameKey)
      .filter(Boolean),
  );

  const allGroups = Object.values(state.groups);

  return directory
    .filter(person => !selfCandidates.has(person.nameKey))
    .map(person => {
      let netBalance = 0;
      const inGroups: string[] = [];
      const availableGroups: Group[] = [];

      for (const group of allGroups) {
        const personMember = group.members.find(m => normalizeNameKey(m.name) === person.nameKey);
        if (!personMember) {
          availableGroups.push(group);
          continue;
        }
        inGroups.push(group.name);

        const youMember =
          group.members.find(m => m.id === actor) ??
          group.members.find(m => selfCandidates.has(normalizeNameKey(m.name)));
        if (!youMember || youMember.id === personMember.id) continue;

        const transfers = simplifyDebts(balances(state, group.id));
        for (const t of transfers) {
          if (t.from === personMember.id && t.to === youMember.id) {
            netBalance = addPaise(netBalance, t.amount);
          } else if (t.from === youMember.id && t.to === personMember.id) {
            netBalance = addPaise(netBalance, -t.amount);
          }
        }
      }

      return { member: person, netBalance, inGroups, availableGroups };
    });
}
