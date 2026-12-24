/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The guarded writer's holds: the plans only the person may allow, whatever
 * door the write came through (`sovrium op`, the stdio tools of one app or of
 * the desktop's list, the desktop builder).
 *
 * - **Opening existing records to anyone** (`record-exposure-service.ts`): who
 *   could reach each kind of thing is compared before and after on the decoded
 *   apps, by the engine's own gates. The records are counted in the database
 *   the app runs on, and a write that opens any is held, answering
 *   `needs-consent` with the count; a count that cannot be made still holds,
 *   about an unknown number. An app that does not exist or does not load
 *   before counts as no app: every kind of thing anyone could reach is an
 *   opening. No argument lifts this hold, the data-loss acknowledgement
 *   included. Undo meets it too.
 * - **Changing what runs or sends by itself**: a whole file whose changes
 *   are not all in the places known only to describe the app
 *   (`self-running-change-service.ts`, deny by default), compared on the
 *   decoded apps (a reformatting or a new order is no change). Removing
 *   anything from a place that asks asks too. Held on every door that writes
 *   a whole file, undo and going back included. The answer says what was
 *   found it would do by itself, then the names of what changed
 *   (`mcp-config-write-hold-places.ts`). No argument lifts it. The edit
 *   operations build their own steps, and their writes (`builtByOperation`)
 *   are held only for what the readings below find.
 * - **Sending outside the app** (`outside-sending-service.ts`): a step of an
 *   automation the write adds or changes that could carry anything of the
 *   run out (deny by default: only steps known to stay inside pass, and an
 *   email or a text only when every recipient is the record's own email or
 *   phone detail or an account of the app, not where anyone can sign up),
 *   on a whole file a fixed email, text or web request too
 *   (`fixed-sending-service.ts`), named with where it goes and counting the
 *   records it reaches now; none yet still holds, since records are what it
 *   will send, and a count that cannot be made holds about an unknown number.
 *   No argument lifts it.
 * - **Deleting when it runs** (`run-deletion-service.ts`): a step the write
 *   adds or changes that deletes records, seeds the app or removes an
 *   instance, counting the records it would delete now; on a whole file, a
 *   step changing records in bulk or shutting someone out is named too. No
 *   argument lifts it.
 * - **Losing data** (bound 6, `mcp-config-write-consent.ts`): held unless the
 *   caller acknowledged it.
 * - **Opening a kind of thing with no records yet to anyone**, on the desktop
 *   builder's door alone (`askEvenWhenEmpty`): seeing, changing or deleting
 *   them, a detail made visible, or signed-in people when anyone can get
 *   signed in, and on the builder's own requests a kind of thing the change
 *   adds (`askForNewKinds`, counted as none); every record added later would
 *   be open to anyone, and that door can carry the person's yes. Letting anyone add one is never held. Other doors
 *   hold only openings over records that exist, so a developer's public
 *   catalogue is never held forever.
 *
 * Both are lifted by the person's yes alone: the desktop builder passes the
 * digest of the plan the person allowed, taken over the bytes the write was
 * based on, the candidate and every counted loss. A yes given before a file
 * or a count changed matches no plan, and the write is held again.
 */

import { createHash } from 'node:crypto'
import { markSendsOutside } from '@/application/ports/services/config-edit-workspace'
import { CONFIG_TOOL_INVALID_PARAMS } from '@/application/use-cases/config/config-mcp-tool-call'
import {
  findFixedSends,
  staysInsideTheApp,
} from '@/domain/models/app/automations/fixed-sending-service'
import { findOutsideSends } from '@/domain/models/app/automations/outside-sending-service'
import { findRunDeletions } from '@/domain/models/app/automations/run-deletion-service'
import { heldOnDoor } from '@/domain/models/app/edit-operation-consent-words-service'
import {
  findRecordExposures,
  type RecordExposure,
} from '@/domain/models/app/record-exposure-service'
import { findFieldRemovalsOnDestructiveTables } from '@/domain/models/app/tables/destructive-change-validation'
import { countAppRecords } from './app-prelude-record-counts'
import { refuseUnacknowledgedLoss } from './mcp-config-write-consent'
import {
  changesAnything,
  placeFindingsOf,
  placeNames,
  placeSentences,
  unreadLosses,
  type PlaceFindings,
} from './mcp-config-write-hold-places'
import {
  changesCard,
  heldWords,
  sentWhat,
  type CountedRun,
  type CountedSend,
  type HeldLoss,
} from './mcp-config-write-hold-words'
import type { LoadedMcpGraph } from './mcp-config-graph'
import type { ConfigWriteContext } from './mcp-config-write'
import type {
  ConfigToolOutcome,
  ConfigWriteRequest,
} from '@/application/use-cases/config/config-mcp-tool-call'
import type { App } from '@/domain/models/app'
import type { AuthoredTableIds } from '@/domain/models/app/tables/authored-table-ids-service'

export type { HeldLoss } from './mcp-config-write-hold-words'

/** What only the desktop builder adds to a write: the person's yes, and how they name things. */
export interface PersonsConsent {
  /** The digest of the plan the person allowed, from their click on its card. */
  readonly consentedPlanHash?: string | undefined
  /** The app as it was before the request, as parsed: its labels word the card. */
  readonly namesAsOf?: unknown
  /** Hold opening a kind of thing to anyone even when it has no records yet (the builder's door). */
  readonly askEvenWhenEmpty?: boolean | undefined
  /** Hold a kind of thing the change adds when anyone could reach it (the builder's own requests). */
  readonly askForNewKinds?: boolean | undefined
  /** The desktop builder's door: an answer words how a first administrator is made for it. */
  readonly desktop?: boolean | undefined
}

/** A write's project, with the person's yes when the builder carries one. */
export type HeldWriteContext = Readonly<ConfigWriteContext> &
  PersonsConsent & {
    /**
     * The write of an edit operation, whose steps it builds itself: held for
     * what the readings of its automations find, never for changing them alone.
     */
    readonly builtByOperation?: boolean | undefined
  }

/** The answer a held write gives, in the edit operations' own shape. */
export interface HeldWrite {
  readonly status: 'needs-consent'
  readonly summary: string
  readonly losses: readonly HeldLoss[]
  readonly planHash: string
}

const digest = (text: string): string => createHash('sha256').update(text, 'utf-8').digest('hex')

/** Whether a tool outcome is a held write rather than a write done. */
export const isHeldWrite = (payload: unknown): payload is HeldWrite =>
  typeof payload === 'object' &&
  payload !== null &&
  (payload as { readonly status?: unknown }).status === 'needs-consent'

/** What one opening is called, in business words. */
const exposureWords = (exposure: RecordExposure): string => {
  if (exposure.field !== undefined) return `${exposure.field.label} of ${exposure.label}`
  if (exposure.action === 'see') return exposure.label
  return `${exposure.label}, which anyone could ${exposure.action}`
}

/** The two versions a hold compares: the app as it is, when it loads, and the decoded candidate. */
export interface HeldSides {
  /** The app's files as they are; `undefined` when they do not exist or do not load. */
  readonly before: Readonly<LoadedMcpGraph> | undefined
  readonly candidate: Readonly<{ app: App; authoredTableIds: AuthoredTableIds }>
  readonly candidateParsed: unknown
}

/** The app as it is, decoded; `undefined` when it does not decode, which the hold reads as no app. */
const decodedBefore = async (before: HeldSides['before']): Promise<App | undefined> => {
  if (before === undefined) return undefined
  const { decodeAppConfigObject } = await import('@/application/use-cases/config/decode-app-config')
  const decoded = decodeAppConfigObject(before.parsed, { refSources: before.refSources })
  return decoded.valid ? decoded.app : undefined
}

/** The openings over records that may exist, each counted; one that cannot be counted is kept. */
const countedExposures = async (
  context: HeldWriteContext,
  sides: HeldSides,
  before: App | undefined
): Promise<readonly HeldLoss[]> => {
  const exposures = findRecordExposures({
    before,
    candidate: sides.candidate.app,
    authoredTableIds: sides.candidate.authoredTableIds,
    namesAsOf: context.namesAsOf,
    newKinds: context.askForNewKinds === true,
  })
  if (exposures.length === 0) return []
  // A kind of thing the change adds has no table to count yet: it holds none.
  const stored = exposures.filter((exposure) => exposure.fresh !== true)
  const counted = await countAppRecords(
    context.projectDir,
    context.env ?? process.env,
    stored.map((exposure) => ({ table: exposure.table, column: exposure.field?.name }))
  )
  const counts = exposures.map((exposure) =>
    exposure.fresh === true ? 0 : (counted[stored.indexOf(exposure)] ?? null)
  )
  return exposures
    .map((exposure, index) => ({
      what: exposureWords(exposure),
      count: counts[index] ?? null,
      // Every opening the builder's door holds, seeing, changing or deleting alike; adding
      // records is never an opening, so it is never held.
      empty: context.askEvenWhenEmpty === true,
    }))
    .filter((loss) => loss.count !== 0 || loss.empty)
    .map(({ what, count }) => ({ what, count }))
}

/**
 * The outside sends a candidate adds, each counted where the app keeps its
 * records. A recipient that is the address an account of the app signs in
 * with is the app's own (only where nobody signs themselves up, which the
 * finder reads); an account that cannot be looked up is not one. A send left
 * with no recipient outside the app is left out.
 */
const countedSends = async (
  context: HeldWriteContext,
  sides: HeldSides,
  before: App | undefined
): Promise<readonly CountedSend[]> => {
  const inputs = { before, candidate: sides.candidate.app }
  // An operation's write is held for the records it sends, as it always was.
  const fixed = context.builtByOperation === true ? [] : findFixedSends(inputs)
  const sends = [...findOutsideSends(inputs), ...fixed]
  if (sends.length === 0) return []
  const accounts = [
    ...new Set(
      sends.flatMap((send) =>
        send.places.filter((place) => place.mayBeAccount).map((place) => place.name)
      )
    ),
  ]
  const countable = sends.filter((send) => send.table !== undefined && send.where !== undefined)
  const counted = await countAppRecords(context.projectDir, context.env ?? process.env, [
    ...accounts.map((account) => ({ account })),
    ...countable.map((send) => ({ table: send.table ?? '', where: send.where })),
  ])
  const isAccount = (name: string): boolean => {
    const found = counted[accounts.indexOf(name)] ?? null
    return accounts.includes(name) && found !== null && found > 0
  }
  return sends.flatMap((send) => {
    const outside = send.places
      .filter((place) => !(place.mayBeAccount && isAccount(place.name)))
      .map((place) => place.name)
    if (outside.length === 0) return []
    const at = countable.indexOf(send)
    const records = at < 0 ? null : (counted[accounts.length + at] ?? null)
    const { way, label, details, step } = send
    const places = [...new Set(outside)]
    const sent = { way, label, details, step, places, fixed: 'fixed' in send }
    return [{ ...sent, what: sentWhat(sent), count: records }]
  })
}

/** What a run would delete, change in bulk or shut out, as the losses name it. */
const runWhat = (does: CountedRun['does'], label: string): string => {
  if (does === 'ban') return `${label} each time it runs`
  return does === 'change'
    ? `${label} changed in bulk each time it runs`
    : `${label} deleted each time it runs`
}

/** What a candidate's automations delete, change in bulk or shut out when they run, counted where it can be. */
const countedRuns = async (
  context: HeldWriteContext,
  sides: HeldSides,
  before: App | undefined
): Promise<readonly CountedRun[]> => {
  const found = findRunDeletions({ before, candidate: sides.candidate.app })
  if (found.length === 0) return []
  const countable = found.filter((each) => each.table !== undefined && each.where !== undefined)
  const counted = await countAppRecords(
    context.projectDir,
    context.env ?? process.env,
    countable.map((each) => ({ table: each.table ?? '', where: each.where }))
  )
  return found.map((each) => {
    const at = countable.indexOf(each)
    return {
      what: runWhat(each.does, each.label),
      count: at < 0 ? null : (counted[at] ?? null),
      does: each.does,
      label: each.label,
      records: each.deletes === 'records',
    }
  })
}

/** What a data-losing change would lose, counted in details. */
const dataLosses = (before: unknown, candidate: unknown): readonly HeldLoss[] => {
  const removals = findFieldRemovalsOnDestructiveTables(before, candidate)
  return removals.length > 0
    ? removals.map(({ table, fields }) => ({
        what: `${fields.join(', ')} in ${table}`,
        count: fields.length,
      }))
    : [{ what: 'the data of a kind of thing that would allow it to be dropped', count: 0 }]
}

/** What a candidate's automations were found to do, and what it adds or changes of what runs by itself. */
interface Findings {
  readonly sends: readonly CountedSend[]
  readonly runs: readonly CountedRun[]
  readonly opened: readonly HeldLoss[]
  /** Set on a whole file that changes anything outside the places that describe the app. */
  readonly places: PlaceFindings | undefined
  /** Whether nothing the whole file changes can leave the app; read when a card may say so. */
  readonly staysInside: boolean
  readonly exposures: readonly HeldLoss[]
}

/** Whether nothing a whole file changes can leave the app; what changed elsewhere cannot be told. */
const changesStayInside = (places: PlaceFindings | undefined, app: App): boolean =>
  places?.changes.length === 0 && staysInsideTheApp(app)

/** Every finding a candidate is held for, counted; an operation's write keeps its own holds. */
const findingsOf = async (context: HeldWriteContext, sides: HeldSides): Promise<Findings> => {
  const decoded = await decodedBefore(sides.before)
  const byOperation = context.builtByOperation === true
  const sends = await countedSends(context, sides, decoded)
  const found = await countedRuns(context, sides, decoded)
  // An operation's write is held for what it deletes, as it always was.
  const runs = byOperation ? found.filter((each) => each.does === 'delete') : found
  const opened = await countedExposures(context, sides, decoded)
  const changed = byOperation ? undefined : placeFindingsOf(decoded, sides.candidate.app)
  const places = changed !== undefined && changesAnything(changed) ? changed : undefined
  const read: readonly HeldLoss[] = [...sends, ...runs].map(({ what, count }) => ({ what, count }))
  // What changed is a loss of its own only when nothing else was counted.
  const unread =
    places !== undefined && read.length === 0 && opened.length === 0 ? unreadLosses(places) : []
  const staysInside = opened.length === 0 && changesStayInside(places, sides.candidate.app)
  return { sends, runs, opened, places, staysInside, exposures: [...read, ...opened, ...unread] }
}

/** The words of a held write: the card of what runs or sends by itself, else the readings and openings. */
const summaryOf = ({ sends, runs, opened, places, staysInside }: Findings): string =>
  places === undefined
    ? heldWords(sends, runs, opened)
    : changesCard(places.runners, {
        sends,
        runs,
        opened,
        places: placeSentences(places),
        names: placeNames(places),
        staysInside,
      })

/** The words of a held write as its door answers them: elsewhere than the desktop, where to allow it. */
const summaryOn = (context: HeldWriteContext, findings: Findings): string =>
  heldOnDoor(summaryOf(findings), context.desktop === true ? 'desktop' : 'terminal')

/**
 * The hold a candidate meets, or nothing when it may be written: the answer
 * of a held opening, or the data-loss refusal carrying its plan.
 */
export const holdOf = async (
  context: HeldWriteContext,
  request: Readonly<Pick<ConfigWriteRequest, 'expectedSha' | 'content' | 'acknowledgeDataLoss'>>,
  sides: HeldSides
): Promise<ConfigToolOutcome | undefined> => {
  const before = sides.before?.parsed
  const candidate = sides.candidateParsed
  const findings = await findingsOf(context, sides)
  const { exposures } = findings
  const lossMessage = refuseUnacknowledgedLoss(before, candidate, false)
  if (exposures.length === 0 && lossMessage === undefined) return undefined
  const losses = lossMessage === undefined ? [] : dataLosses(before, candidate)
  const planHash = digest(
    `${request.expectedSha.trim().toLowerCase()}\n${request.content}\n${JSON.stringify(exposures)}\n${JSON.stringify(losses)}`
  )
  const allowed = context.consentedPlanHash === planHash
  if (exposures.length > 0 && !allowed) {
    // Marked as data, beside the answer: a card is never classed by its words. The mark speaks
    // of records, which a fixed message carries none of.
    const held = markSendsOutside<HeldWrite>(
      {
        status: 'needs-consent',
        summary: summaryOn(context, findings),
        losses: exposures,
        planHash,
      },
      findings.sends.some((send) => send.fixed !== true)
    )
    return { kind: 'result', payload: held }
  }
  if (lossMessage === undefined || allowed || request.acknowledgeDataLoss) return undefined
  return {
    kind: 'refused',
    code: CONFIG_TOOL_INVALID_PARAMS,
    message: lossMessage,
    data: { planHash, losses },
  }
}
