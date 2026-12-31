/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { flattenActions, type StepAction } from './step-read-service'

/**
 * On a run received mail started, a signing request never goes to a contact
 * the message could have written.
 *
 * A signer's address and phone are written in the flow, as literals or as
 * `$record.<field>` references read from the record the request is sent for.
 * A literal is the app's own. A reference is the app's own when the record
 * existed before the chain and the chain never wrote it; when the chain wrote
 * it (created or updated it), its fields may hold what the message said, and
 * the signer is refused before any invitation is sent.
 *
 * The chain's writes are known by what the run itself wrote (the ids its
 * record steps answered), by the record whose write started it, when a
 * marked write fired a record automation, and by what its parents wrote,
 * which the mark hands each run it starts.
 */

/** One signer's contacts, as the flow writes them. */
export interface FlowSignerContacts {
  readonly email?: string | undefined
  readonly phone?: string | undefined
}

/** The record a request is sent for. */
export interface SignedRecord {
  readonly table: string
  readonly id: string
}

/**
 * The records the mail-started chain wrote, by table and id. `unknown`: the
 * chain wrote more than a mark carries, or the run lost what it was handed;
 * every record then counts as written.
 */
export interface MailChainWrites {
  readonly written: ReadonlySet<string>
  readonly unknown?: boolean | undefined
}

/** The key of one record in {@link MailChainWrites}. */
export const chainRecordKey = (table: string, id: string): string => `${table}\u0000${id}`

const RECORD_REFERENCE = /^\s*\$record\./

/**
 * Whether a signer's address or phone would come from received mail: a
 * `$record.<field>` reference to a record the chain wrote. A literal, or a
 * reference to a record the chain never wrote, is sent.
 */
export const signerDestinationDerived = (
  signer: FlowSignerContacts,
  record: SignedRecord,
  chain: MailChainWrites
): boolean =>
  [signer.email, signer.phone].some(
    (contact) => typeof contact === 'string' && RECORD_REFERENCE.test(contact)
  ) &&
  (chain.unknown === true || chain.written.has(chainRecordKey(record.table, record.id)))

/** The record steps whose answer names the records they wrote. */
const WRITING_OPERATORS: ReadonlySet<string> = new Set(['create', 'update', 'upsert'])

/** The ids one record write's answer names: `{ id }` for a create or an upsert, `{ ids }` for an update. */
const idsAnswered = (output: unknown): readonly string[] => {
  if (typeof output !== 'object' || output === null) return []
  const { id, ids } = output as { readonly id?: unknown; readonly ids?: unknown }
  const single = typeof id === 'string' || typeof id === 'number' ? [String(id)] : []
  const many = Array.isArray(ids)
    ? ids.filter((one) => typeof one === 'string' || typeof one === 'number').map(String)
    : []
  return [...single, ...many]
}

const stringOf = (value: unknown): string | undefined =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : undefined

/**
 * The records a run of a mail-started chain is known to have written: the ids
 * its own record steps answered, and, for a record automation, the record
 * whose write started it (a marked run fired only on a marked write).
 */
/**
 * The records one step's answer says it wrote: the ids a record create,
 * update or upsert answered, on the table its props name. None for any other
 * step, or a table written as a template.
 */
export const stepWrittenKeys = (step: StepAction, output: unknown): readonly string[] => {
  if (step.type !== 'record' || !WRITING_OPERATORS.has(String(step.operator ?? ''))) return []
  const table = stringOf((step.props as { readonly table?: unknown } | undefined)?.table)
  return table === undefined ? [] : idsAnswered(output).map((id) => chainRecordKey(table, id))
}

export const mailChainWrites = (input: {
  readonly actions: ReadonlyArray<unknown>
  readonly previousSteps: Readonly<Record<string, unknown>>
  readonly triggers: ReadonlyArray<{ readonly type?: unknown; readonly table?: unknown }>
  readonly triggerData: Readonly<Record<string, unknown>>
  /** What the mark handed this run: the records its parents wrote. */
  readonly inherited?:
    | { readonly writes?: readonly string[] | undefined; readonly writesUnknown?: true | undefined }
    | undefined
}): MailChainWrites => {
  const fromSteps = flattenActions(input.actions as ReadonlyArray<StepAction>).flatMap((step) =>
    stepWrittenKeys(step, input.previousSteps[String(step.name ?? '')])
  )
  const record = input.triggerData['record'] as { readonly id?: unknown } | undefined
  const triggerId = stringOf(record?.id)
  const fromTrigger = input.triggers.flatMap((trigger) => {
    const table = stringOf(trigger.table)
    return trigger.type === 'record' && table !== undefined && triggerId !== undefined
      ? [chainRecordKey(table, triggerId)]
      : []
  })
  const inherited = input.inherited?.writes ?? []
  return {
    written: new Set([...inherited, ...fromSteps, ...fromTrigger]),
    ...(input.inherited?.writesUnknown === true ? { unknown: true } : {}),
  }
}
