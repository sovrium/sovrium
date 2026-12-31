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
 *   included. Going back meets it too.
 * - **Changing what runs or sends by itself**: a whole file whose changes
 *   are not all in the places known only to describe the app
 *   (`self-running-change-service.ts`, deny by default), compared on the
 *   decoded apps (a reformatting or a new order is no change). Removing
 *   anything from a place that asks asks too. Held on every door that writes
 *   a whole file, going back included. The answer says what was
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
 *   caller acknowledged it. A whole file that adds a choice and leaves out one
 *   records hold is refused before anything is asked; an edit operation has
 *   that rule itself, and a going back crosses several changes, so neither is.
 * - **Opening a kind of thing with no records yet to anyone**, on the desktop
 *   builder's door alone (`askEvenWhenEmpty`): seeing, changing or deleting
 *   them, a detail made visible, or signed-in people when anyone can get
 *   signed in, and on the builder's own requests a kind of thing the change
 *   adds (`askForNewKinds`, counted as none); every record added later would
 *   be open to anyone, and that door can carry the person's yes. Letting anyone add one is never held. Other doors
 *   hold only openings over records that exist, so a developer's public
 *   catalogue is never held forever.
 *
 * Openings and losses are looked for from the app's files as they are, and from
 * the tables its database last took: a change written while the app did not start
 * is followed by others, and the records are still as the database has them.
 *
 * Both are lifted by the person's yes alone: the desktop builder passes the
 * digest of the plan the person allowed, taken over the bytes the write was
 * based on, the candidate and every counted loss. A yes given before a file
 * or a count changed matches no plan, and the write is held again.
 */

import { createHash } from 'node:crypto'
import { markSendsOutside } from '@/application/ports/services/config-edit-workspace'
import {
  findFixedSends,
  staysInsideTheApp,
} from '@/domain/models/app/automations/fixed-sending-service'
import { findOutsideSends } from '@/domain/models/app/automations/outside-sending-service'
import { findRunDeletions } from '@/domain/models/app/automations/run-deletion-service'
import { heldOnDoor } from '@/domain/models/app/edit-operation-consent-words-service'
import { wordsOfLoss } from '@/domain/models/app/edit-operation-loss-words-service'
import { findRecordExposures } from '@/domain/models/app/record-exposure-service'
import { authoredTableIds } from '@/domain/models/app/tables/authored-table-ids-service'
import { countAppRecords, withTableIds } from './app-prelude-record-counts'
import { readAppTakenTables } from './app-prelude-stored-names'
import { refusal } from './mcp-config-write-boot-checks'
import {
  clearedValues,
  findDataLoss,
  heldChoicesRefusal,
  isCovered,
  type ClearedValues,
} from './mcp-config-write-consent'
import { withHeldFindings } from './mcp-config-write-hold-findings'
import { openedLoss, runLoss, sentLoss } from './mcp-config-write-hold-losses'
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
  type CountedRun,
  type CountedSend,
  type HeldLoss,
} from './mcp-config-write-hold-words'
import { decodedBefore, takenVersions } from './mcp-config-write-last-taken'
import type { LoadedMcpGraph } from './mcp-config-graph'
import type { ConfigWriteContext } from './mcp-config-write'
import type { JudgedPlan } from './mcp-config-write-plan'
import type { ConfigToolOutcome } from '@/application/use-cases/config/config-mcp-tool-call'
import type { App } from '@/domain/models/app'
import type { AuthoredTableIds } from '@/domain/models/app/tables/authored-table-ids-service'
import type { LastTakenTables } from '@/domain/models/app/tables/last-taken-service'

export type { HeldLoss } from './mcp-config-write-hold-words'

/** What only the desktop builder adds to a write: the person's yes, and how they name things. */
export interface PersonsConsent {
  /** The digest of the plan the person allowed, from their click on its card. */
  readonly consentedPlanHash?: string | undefined
  /** The app as it was before the request, as parsed: its labels word the card. */
  readonly namesAsOf?: unknown
  /** Hold opening a kind of thing to anyone even when it has no records yet (the builder's door). */
  readonly askEvenWhenEmpty?: boolean | undefined
  /** What the person wrote in this window's conversation: an email goes to no address she did not give. */
  readonly personSaid?: readonly string[] | undefined
  /** Hold a kind of thing the change adds when anyone could reach it (the builder's own requests). */
  readonly askForNewKinds?: boolean | undefined
  /** The desktop builder's door: an answer words how a first administrator is made for it. */
  readonly desktop?: boolean | undefined
  /** Where the builder keeps the values a write takes, which its History gives back. */
  readonly keepTaken?: ConfigWriteContext['keepTaken']
}

/** A write's project, with the person's yes when the builder carries one. */
export type HeldWriteContext = Readonly<ConfigWriteContext> &
  PersonsConsent & {
    /**
     * The write of an edit operation, whose steps it builds itself: held for
     * what the readings of its automations find, never for changing them alone.
     */
    readonly builtByOperation?: boolean | undefined
    /** The details the question the person said yes to covers; any other one asks again. */
    readonly covered?: readonly string[] | undefined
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

/** The two versions a hold compares: the app as it is, when it loads, and the decoded candidate. */
export interface HeldSides {
  /** The app's files as they are; `undefined` when they do not exist or do not load. */
  readonly before: Readonly<LoadedMcpGraph> | undefined
  readonly candidate: Readonly<{ app: App; authoredTableIds: AuthoredTableIds }>
  readonly candidateParsed: unknown
}

/** The two versions, with what the app's database last took. */
type ReadSides = HeldSides & { readonly taken: LastTakenTables }

/** The openings over records that may exist, each counted; one that cannot be counted is kept. */
const countedExposures = async (
  context: HeldWriteContext,
  sides: ReadSides,
  before: App | undefined
): Promise<readonly HeldLoss[]> => {
  const { before: read, candidateParsed, taken } = sides
  const versions = before && (await takenVersions(taken, read?.parsed, candidateParsed))
  const authoredTableIdsBefore = authoredTableIds(read?.parsed, before?.tables)
  const exposures = findRecordExposures({
    before,
    candidate: sides.candidate.app,
    authoredTableIds: sides.candidate.authoredTableIds,
    namesAsOf: context.namesAsOf,
    newKinds: context.askForNewKinds === true,
    lastTaken: versions && { versions, authoredTableIdsBefore },
  })
  if (exposures.length === 0) return []
  // A kind of thing the change adds has no table to count yet: it holds none.
  const stored = exposures.filter((exposure) => exposure.fresh !== true)
  const counted = await countAppRecords(
    context.projectDir,
    context.env ?? process.env,
    withTableIds(
      stored.map((exposure) => ({ table: exposure.table, column: exposure.field?.name })),
      sides.before?.parsed
    )
  )
  const counts = exposures.map((exposure) =>
    exposure.fresh === true ? 0 : (counted[stored.indexOf(exposure)] ?? null)
  )
  return exposures
    .map((exposure, index) => ({
      loss: { ...openedLoss(exposure), count: counts[index] ?? null },
      // Every opening the builder's door holds, seeing, changing or deleting alike; adding
      // records is never an opening, so it is never held.
      empty: context.askEvenWhenEmpty === true,
    }))
    .filter(({ loss, empty }) => loss.count !== 0 || empty)
    .map(({ loss }) => loss)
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
  // An operation's write is held for the records it sends.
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
    const outside = send.places.filter((place) => !(place.mayBeAccount && isAccount(place.name)))
    if (outside.length === 0) return []
    const at = countable.indexOf(send)
    const records = at < 0 ? null : (counted[accounts.length + at] ?? null)
    const { way, label, details, step } = send
    const places = [...new Set(outside.map((place) => place.name))]
    const sent = { way, label, details, step, places, fixed: 'fixed' in send }
    return [{ ...sent, ...sentLoss({ ...sent, table: send.table }, outside), count: records }]
  })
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
      ...runLoss(each),
      count: at < 0 ? null : (counted[at] ?? null),
      does: each.does,
      label: each.label,
      records: each.deletes === 'records',
    }
  })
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
const findingsOf = async (context: HeldWriteContext, sides: ReadSides): Promise<Findings> => {
  const decoded = await decodedBefore(sides.before)
  const byOperation = context.builtByOperation === true
  const sends = await countedSends(context, sides, decoded)
  const found = await countedRuns(context, sides, decoded)
  // An operation's write is held for what it deletes.
  const runs = byOperation ? found.filter((each) => each.does === 'delete') : found
  const opened = await countedExposures(context, sides, decoded)
  const changed = byOperation ? undefined : placeFindingsOf(decoded, sides.candidate.app)
  const places = changed !== undefined && changesAnything(changed) ? changed : undefined
  const read: readonly HeldLoss[] = [...sends, ...runs].map((loss) => ({
    ...wordsOfLoss(loss),
    count: loss.count,
  }))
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

/** What a candidate is held for, or nothing: a held opening's answer, or the data-loss refusal carrying its plan. */
const askedAbout = async (
  context: HeldWriteContext,
  request: JudgedPlan,
  sides: ReadSides,
  cleared: readonly ClearedValues[]
): Promise<ConfigToolOutcome | undefined> => {
  const findings = await findingsOf(context, sides)
  const { exposures } = findings
  const loss = findDataLoss(sides, sides.taken, cleared, request.putsBack)
  if (exposures.length === 0 && loss.message === undefined) return undefined
  const { losses } = loss
  const planHash = digest(
    `${request.plan}\n${JSON.stringify(exposures)}\n${JSON.stringify(losses)}`
  )
  const allowed = context.consentedPlanHash === planHash
  if (exposures.length > 0 && !allowed) {
    // Marked as data, beside the answer: a card is never classed by its words. The send mark
    // speaks of records, which a fixed message carries none of.
    const answer: HeldWrite = {
      status: 'needs-consent',
      summary: summaryOn(context, findings),
      losses: exposures,
      planHash,
    }
    const held = markSendsOutside<HeldWrite>(
      withHeldFindings(answer, {
        sent: findings.sends,
        run: findings.runs,
        opened: findings.opened,
      }),
      findings.sends.some((send) => send.fixed !== true)
    )
    return { kind: 'result', payload: held }
  }
  const acknowledged = request.acknowledgeDataLoss && isCovered(loss, context.covered)
  if (loss.message === undefined || allowed || acknowledged) return undefined
  return refusal(loss.message, { planHash, losses })
}

/**
 * The hold a candidate meets, or nothing when it may be written. A whole file
 * whose list adds a choice and drops a held one is refused before any question.
 */
export const holdOf = async (
  context: HeldWriteContext,
  request: JudgedPlan,
  compared: HeldSides
): Promise<ConfigToolOutcome | undefined> => {
  const taken = await readAppTakenTables(context.projectDir, context.env ?? process.env)
  const sides = { ...compared, taken }
  const cleared = await clearedValues(context, sides, taken)
  const wholeFile = context.builtByOperation !== true && request.putsBack !== true
  const refused = wholeFile ? heldChoicesRefusal(cleared) : undefined
  return refused === undefined ? askedAbout(context, request, sides, cleared) : refusal(refused)
}
