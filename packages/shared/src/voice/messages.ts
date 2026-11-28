export const voiceMessages = { en: {
  currency:'Only INR is supported. Clarify the currency before saving.',
  ready:'Review the complete action plan before confirming.', saved:'The action plan was saved. Your ledger has been refreshed.',
  cancelled:'Cancelled. No pending plan was saved.', invalid:'The provider returned an invalid action plan. Edit the transcript and try again.',
  stale:'Your data changed after this preview. Review a fresh plan before confirming.',
  clarification:'More information is needed before anything can be saved.', money:'An amount is missing or cannot be traced to the transcript. Use digits for the amount.',
  date:'Use an exact date, yesterday, last Friday or last month.', dateSource:'The proposed date was not mentioned. Specify the intended date.',
  self:'Choose your identity in this group or set your name in AI and Voice settings.',
  entity:'Choose the exact existing entity you mean.', unknown:'No existing entity matches this reference. Correct its name or explicitly ask to create it.',
  fuzzy:'This name is only an approximate match. Choose a candidate; nothing has been selected automatically.',
  provenance:'The proposed name was not mentioned. Correct the transcript or select the entity explicitly.',
  dependency:'An action dependency is missing, forward, or refers to the wrong kind of entity.',
  limit:'A plan can contain at most ten engine commands. Split this request into smaller plans.',
  unsupported:'This operation is not supported by the current action registry.', empty:'There is no pending action plan.',
  engine:'The expense engine rejected this proposal. Check payer amounts, participants and split values.',
  effects:'The financial records were saved, but navigation could not finish. Open the group manually.',
} } as const;
export function voiceText(key:keyof typeof voiceMessages.en) { return voiceMessages.en[key]; }
