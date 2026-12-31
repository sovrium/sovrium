/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The mark a run started from received mail carries, and passes on.
 *
 * A run an email trigger starts is mail-started. Every run it starts is too:
 * an `automation/call` (either mode), and every automation a record event
 * fires when its write emitted the event. The mark travels with the event,
 * never with the record: a person editing that record later starts an
 * unmarked run. A `$ref` template is expanded in the same run, so it needs no
 * passing on. The root run is the one the message started; its own row names
 * no root (`rootRunId` is `undefined`), its descendants name it.
 */

/**
 * A run's mail mark: the run the message started, `undefined` in memory on that
 * run itself (its stored row names its own id).
 */
export interface MailOrigin {
  readonly rootRunId: string | undefined
  /**
   * The records the chain wrote before this run started (`table`, `id`, as
   * `chainRecordKey` keys them), handed from parent to child, at most
   * {@link MAX_CHAIN_WRITES}.
   */
  readonly writes?: readonly string[] | undefined
  /**
   * The chain wrote more than {@link MAX_CHAIN_WRITES} records, or the run
   * lost the set it was handed (a resumed child): every record then counts as
   * one the chain may have written. Fails closed.
   */
  readonly writesUnknown?: true | undefined
}

/** The most records of the chain a mark carries; past it, every record counts as written. */
export const MAX_CHAIN_WRITES = 1000

/** The mark of a run: the one it was handed, else its own when an email trigger starts it. */
export const mailOriginOf = (input: {
  readonly mailOrigin?: MailOrigin | undefined
  readonly trigger: { readonly type: string }
}): MailOrigin | undefined =>
  input.mailOrigin ?? (input.trigger.type === 'email' ? { rootRunId: undefined } : undefined)

/**
 * The mark a marked run hands to a run it starts: the same root (its own id
 * for a root), and the records the chain wrote so far, `written` being the
 * caller's whole set at the call. Past {@link MAX_CHAIN_WRITES} the set is
 * dropped and every record counts as written.
 */
export const mailOriginForChild = (
  origin: MailOrigin | undefined,
  runId: string | undefined,
  written?: { readonly keys: readonly string[]; readonly unknown: boolean }
): MailOrigin | undefined => {
  if (origin === undefined) return undefined
  const rootRunId = origin.rootRunId ?? runId
  const handed = written ?? { keys: origin.writes ?? [], unknown: origin.writesUnknown === true }
  return { rootRunId, ...carriedWrites(handed) }
}

/** The writes a mark carries: the set, or `writesUnknown` once it is unknown or past the bound. */
const carriedWrites = (handed: {
  readonly keys: readonly string[]
  readonly unknown: boolean
}): Pick<MailOrigin, 'writes' | 'writesUnknown'> => {
  if (handed.unknown || handed.keys.length > MAX_CHAIN_WRITES) return { writesUnknown: true }
  return handed.keys.length === 0 ? {} : { writes: handed.keys }
}

/**
 * The run row's columns for a mark: `origin` and `root_run_id`; none for an
 * unmarked run. The run a message started is the root of its chain: it takes
 * `mintId()` as its own id and names it as its root, so a chain is one query.
 */
export const mailOriginColumns = (
  origin: MailOrigin | undefined,
  mintId: () => string
): { readonly origin?: 'mail'; readonly rootRunId?: string; readonly id?: string } => {
  if (origin === undefined) return {}
  if (origin.rootRunId !== undefined) return { origin: 'mail', rootRunId: origin.rootRunId }
  const id = mintId()
  return { origin: 'mail', id, rootRunId: id }
}

/** The mark a stored run row carries, read back. */
export const mailOriginFromRow = (row: {
  readonly origin?: string | null | undefined
  readonly rootRunId?: string | null | undefined
}): MailOrigin | undefined =>
  row.origin === 'mail' ? { rootRunId: row.rootRunId ?? undefined } : undefined

/**
 * The run the message a stored run goes back to started: the one its row names,
 * else the root of its mail chain, for a run recorded before rows named it, else
 * the run itself when its trigger entry receives email. `undefined` for a run no
 * message led to.
 */
export const messageRunOf = (
  row: {
    readonly id: string
    readonly messageRunId?: string | null | undefined
    readonly origin?: string | null | undefined
    readonly rootRunId?: string | null | undefined
  },
  trigger: { readonly type: string }
): string | undefined =>
  row.messageRunId ??
  mailOriginFromRow(row)?.rootRunId ??
  (trigger.type === 'email' ? row.id : undefined)
