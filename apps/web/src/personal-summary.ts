import { balances, type State } from '@splitvoice/shared';

type PersonalEntry = State['personal'][number];

export type GroupBalanceSummary = {
  groupId: string;
  groupName: string;
  memberId: string;
  balance: number;
  myShare: number;
  myPaid: number;
};

export type PersonalSummary = {
  netGroupBalance: number;
  totalOwedToYou: number;
  totalYouOwe: number;
  totalMyGroupShare: number;
  personalTotal: number;
  totalMySpending: number;
  groups: GroupBalanceSummary[];
  entries: PersonalEntry[];
};

function addPaise(a: number, b: number): number {
  return Number(BigInt(a) + BigInt(b));
}

export function computePersonalSummary(
  state: State,
  actor: string,
  actorName: string,
  selfName = '',
): PersonalSummary {
  const candidates = new Set(
    [actorName, selfName, 'you']
      .map(s => s.trim().toLowerCase())
      .filter(Boolean),
  );

  const matchedMemberIds = new Set<string>([actor]);
  const groups: GroupBalanceSummary[] = [];

  for (const group of Object.values(state.groups)) {
    const member =
      group.members.find(m => m.id === actor) ??
      group.members.find(m => candidates.has(m.name.trim().toLowerCase()));
    if (!member) continue;

    matchedMemberIds.add(member.id);
    const groupBalances = balances(state, group.id);
    const balance = groupBalances[member.id] ?? 0;

    let myShare = 0;
    let myPaid = 0;
    for (const record of Object.values(state.expenses)) {
      if (record.groupId !== group.id || record.reversed) continue;
      myShare = addPaise(myShare, record.expense.shares[member.id] ?? 0);
      for (const payer of record.expense.payers) {
        if (payer.member === member.id) myPaid = addPaise(myPaid, payer.amount);
      }
    }

    groups.push({
      groupId: group.id,
      groupName: group.name,
      memberId: member.id,
      balance,
      myShare,
      myPaid,
    });
  }

  let netGroupBalance = 0;
  let totalOwedToYou = 0;
  let totalYouOwe = 0;
  let totalMyGroupShare = 0;

  for (const g of groups) {
    netGroupBalance = addPaise(netGroupBalance, g.balance);
    if (g.balance > 0) totalOwedToYou = addPaise(totalOwedToYou, g.balance);
    if (g.balance < 0) totalYouOwe = addPaise(totalYouOwe, g.balance);
    totalMyGroupShare = addPaise(totalMyGroupShare, g.myShare);
  }

  const entries = state.personal.filter(p => matchedMemberIds.has(p.actor));
  let personalTotal = 0;
  for (const entry of entries) {
    personalTotal = addPaise(personalTotal, entry.amount);
  }

  return {
    netGroupBalance,
    totalOwedToYou,
    totalYouOwe,
    totalMyGroupShare,
    personalTotal,
    totalMySpending: addPaise(personalTotal, totalMyGroupShare),
    groups,
    entries,
  };
}
