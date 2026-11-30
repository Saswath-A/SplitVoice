import { z } from 'zod';
import { actionInputs, type ActionId } from '../actions/schemas.js';
import { actionRegistry } from '../actions/registry.js';

export const dependencySchema = z.strictObject({ ref: z.string().min(1).max(80), entity: z.enum(['group','member','expense']), index: z.number().int().min(0).max(9).optional() });
export type Dependency = z.infer<typeof dependencySchema>;
export const decimalSchema = z.string().max(32).regex(/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d{1,2})?$/);
const localOnly = new Set<ActionId>(['READ_ALOUD','IMPORT_BACKUP','CONFIRM_ACTION','CANCEL_ACTION','MODIFY_PENDING_ACTION','CLARIFY','UNSUPPORTED']);
export const exposedActions = () => Object.values(actionRegistry).filter(d => d.implementationStatus === 'implemented' && !localOnly.has(d.id));
const references = new Set(['member','expense','group','from','to']);
const memberListKeys = new Set(['members','sharedBy','excluded']);
const spokenSchema = z.strictObject({ spoken: z.string().min(1).max(200), resolved: z.undefined().optional() });
/** Derive provider parameters from the canonical registry, replacing money with extraction strings. */
function wire(schema: z.ZodType, key = ''): z.ZodType {
  if (schema instanceof z.ZodDefault) {
    const value: unknown = schema.parse(undefined);
    return wire(schema.removeDefault() as z.ZodType, key).default(typeof value === 'number' ? String(value) : value);
  }
  if (schema instanceof z.ZodOptional) return wire(schema.unwrap() as z.ZodType, key).optional();
  if (schema instanceof z.ZodNumber) return decimalSchema;
  if (schema instanceof z.ZodArray) return z.array(wire(schema.element as z.ZodType, key)).max(20);
  if (schema instanceof z.ZodRecord) return z.record(z.string().min(1), wire(schema.valueType as z.ZodType, key));
  if (schema instanceof z.ZodObject) return z.strictObject(Object.fromEntries(Object.entries(schema.shape).map(([k,v]) => [k, wire(v as z.ZodType, k)])));
  if (schema instanceof z.ZodUnion) return z.union(schema.options.map(s => wire(s as z.ZodType, key)) as [z.ZodType, z.ZodType, ...z.ZodType[]]);
  if (references.has(key) || memberListKeys.has(key)) {
    const base = schema instanceof z.ZodString ? schema.max(200) : schema;
    return key === 'member' || memberListKeys.has(key)
      ? z.union([base, dependencySchema, spokenSchema])
      : z.union([base, dependencySchema]);
  }
  if (['date','fromDate','toDate'].includes(key)) return z.string().min(1).max(80);
  return schema instanceof z.ZodString?schema.max(400):schema;
}
const variants = exposedActions().map(d => {
  const shape = Object.fromEntries(Object.entries(actionInputs[d.id].shape).map(([key,schema]) => [key, wire(schema, key)]));
  if (d.id === 'CREATE_EXPENSE') shape.total = decimalSchema.optional();
  if (d.id === 'ADD_MEMBER') {
    shape.aliases = z.array(z.string().max(100)).max(10).optional();
    shape.groupRef = z.union([z.string().max(200), dependencySchema]).optional();
  }
  if (['LIST_EXPENSES','SEARCH_EXPENSES'].includes(d.id)) { shape.from = z.string().optional(); shape.to = z.string().optional(); }
  return z.strictObject({ action: z.literal(d.id), params: z.strictObject(shape) });
});
export const wireActionSchema = z.discriminatedUnion('action', variants as unknown as [z.ZodObject, ...z.ZodObject[]]);
export const intentSchema = z.strictObject({
  schemaVersion: z.literal(1),
  actions: z.array(z.strictObject({ id: z.string().min(1).max(80), dependsOn: z.array(z.string()).max(10), group: z.union([z.string().max(200),dependencySchema]).optional(), action: wireActionSchema })).max(10),
  missingFields: z.array(z.string().max(160)).max(20),
  requiresClarification: z.boolean(), clarification: z.string().max(600).nullable(),
}).superRefine((p,ctx) => {
  const seen = new Set<string>();
  for (const node of p.actions) {
    if (seen.has(node.id) || node.dependsOn.some(id => !seen.has(id))) ctx.addIssue({ code:'custom', message:'Dependencies must refer to unique earlier steps.' });
    seen.add(node.id);
  }
  if (!p.requiresClarification && (p.actions.length === 0 || p.missingFields.length)) ctx.addIssue({ code:'custom', message:'Missing information must request clarification.' });
});
export type IntentPlan = z.infer<typeof intentSchema>;
export type IntentRequest = { transcript: string; context: Record<string, unknown>; schema: Record<string, unknown>; actions: { id:string; description:string; examples:string[] }[] };
export type ProviderUsage = { inputTokens?:number; outputTokens?:number; cost?:number; currency?:string };
export type IntentResult = { raw: unknown; provider:string; model:string; latencyMs:number; usage?:ProviderUsage; fallback?:boolean };
export interface IntentProvider { id:string; name:string; classify(request:IntentRequest, signal?:AbortSignal):Promise<IntentResult>; testConnection(signal?:AbortSignal):Promise<{ ok:boolean; latencyMs:number }> }
export interface SttProvider { transcribe(audio:Blob, options:{ model:string; language:string; mode:string }, signal?:AbortSignal):Promise<{ transcript:string; language:string|null; latencyMs:number }> }
export function intentRequest(transcript: string, context: Record<string, unknown>): IntentRequest {
  return { transcript, context, schema:z.toJSONSchema(intentSchema, { unrepresentable:'any' }) as Record<string,unknown>, actions:exposedActions().map(d => ({ id:d.id, description:d.description, examples:d.examples })) };
}
export function parseIntent(raw: unknown): IntentPlan {
  if (typeof raw === 'string') raw = JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));
  return intentSchema.parse(raw);
}
