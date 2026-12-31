/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Run one edit operation: the one program behind `sovrium op` and the
 * `{app}_<operation>` stdio tools, so the two doors cannot answer differently.
 *
 * Read the arguments as plainly meant (an empty value is no value; one kind of
 * thing written flat is that one kind of thing), decode them closed (a word
 * with a value that is taken nowhere is refused), read the app,
 * plan the change in business terms, write it through the guarded writer the
 * workspace provides, and answer one `EditOperationResult`. Every path ends in
 * a result: a refusal is an answer, never a failure, so the caller prints or
 * returns it as it is.
 */

import { Effect } from 'effect'
import {
  ConfigEditWorkspace,
  markSendsOutside,
} from '@/application/ports/services/config-edit-workspace'
import {
  decodeSnapshot,
  exampleNamesOfApp,
  namingLeftOut,
  planInputOf,
  refusalNamingExisting,
  refusalOfPartialReading,
  resolveSentCall,
  signInPageAnswer,
  withinWholeReading,
} from '@/application/use-cases/config/edit-operation-app-reading'
import { decidedPlan } from '@/application/use-cases/config/edit-operation-decided-plan'
import {
  decodeArguments,
  refused,
  showsCall,
  withExampleCall,
} from '@/application/use-cases/config/edit-operation-decode'
import {
  BY_HAND_EDIT_OPERATIONS,
  CORE_EDIT_OPERATIONS,
  type EditOperationDefinition,
  type EditOperationResult,
} from '@/domain/models/api/config'
import { readAppParts } from '@/domain/models/app/edit-operation-app-parts-service'
import { repairArguments } from '@/domain/models/app/edit-operation-argument-repair-service'
import { planAddAutomation } from '@/domain/models/app/edit-operation-automation-plan-service'
import { planSetBrand } from '@/domain/models/app/edit-operation-brand-plan-service'
import { planChange } from '@/domain/models/app/edit-operation-change-part-plan-service'
import { heldOnDoor } from '@/domain/models/app/edit-operation-consent-words-service'
import { planWhereIs } from '@/domain/models/app/edit-operation-find-plan-service'
import { sayingNeverAnswered } from '@/domain/models/app/edit-operation-never-answered-service'
import { pageWithoutEntityWords } from '@/domain/models/app/edit-operation-next-call-service'
import {
  fitSummary,
  planAddField,
  type EditPlan,
  type PlanInput,
} from '@/domain/models/app/edit-operation-plan-service'
import {
  refusedLiveSummary,
  wouldBreakSummary,
} from '@/domain/models/app/edit-operation-refusal-service'
import { planRemember } from '@/domain/models/app/edit-operation-remember-plan-service'
import { planRemove } from '@/domain/models/app/edit-operation-remove-plan-service'
import { planRenameLabel } from '@/domain/models/app/edit-operation-rename-plan-service'
import {
  planAddEntitiesWithPages,
  planAddPage,
  planSetAccess,
} from '@/domain/models/app/edit-operation-screen-plan-service'
import {
  alreadySignInWords,
  firstAdminWords,
  type EditDoor,
} from '@/domain/models/app/edit-operation-sign-in-service'
import { planAddSummary } from '@/domain/models/app/edit-operation-summary-plan-service'
import {
  fitWrittenSummary,
  WRITTEN_NOT_LIVE_YET,
} from '@/domain/models/app/edit-operation-written-words-service'
import type {
  ConfigEditSnapshot,
  ConfigEditWrite,
} from '@/application/ports/services/config-edit-workspace'
import type { FollowingCall } from '@/domain/models/app/edit-operation-resolve-service'

/**
 * Each operation's planner. The decode before it is what makes each cast
 * true: `args` came out of this operation's own argument schema.
 */
const PLANNERS: Readonly<
  Record<EditOperationDefinition['name'], (input: PlanInput, args: unknown) => EditPlan>
> = {
  add_entities: (input, args) =>
    planAddEntitiesWithPages(input, args as Parameters<typeof planAddEntitiesWithPages>[1]),
  add_field: (input, args) => planAddField(input, args as Parameters<typeof planAddField>[1]),
  set_access: (input, args) => planSetAccess(input, args as Parameters<typeof planSetAccess>[1]),
  add_page: (input, args) => planAddPage(input, args as Parameters<typeof planAddPage>[1]),
  rename_label: (input, args) =>
    planRenameLabel(input, args as Parameters<typeof planRenameLabel>[1]),
  where_is: (input, args) => planWhereIs(input, args as Parameters<typeof planWhereIs>[1]),
  add_automation: (input, args) =>
    planAddAutomation(input, args as Parameters<typeof planAddAutomation>[1]),
  add_summary: (input, args) => planAddSummary(input, args as Parameters<typeof planAddSummary>[1]),
  remember: (input, args) => planRemember(input, args as Parameters<typeof planRemember>[1]),
  change: (input, args) => planChange(input, args as Parameters<typeof planChange>[1]),
  remove: (input, args) => planRemove(input, args as Parameters<typeof planRemove>[1]),
  set_brand: (input, args) => planSetBrand(input, args as Parameters<typeof planSetBrand>[1]),
}

/** The operations that name a new detail or kind of thing: the names the database holds are read first. */
const ADDING: ReadonlySet<EditOperationDefinition['name']> = new Set(['add_entities', 'add_field'])

/** The sentence saying when the person will see the change. */
const whenSeen = (write: Extract<ConfigEditWrite, { _tag: 'Written' }>): string => {
  if (write.live) return 'It is live in the running app.'
  if (write.waitsFor === 'restart')
    return 'The running app does not reload on save: it shows once the app is restarted.'
  if (write.waitsFor === 'reload') return WRITTEN_NOT_LIVE_YET
  return 'It shows the next time the app starts.'
}

const REFUSAL_WORDS: Readonly<Record<string, string>> = {
  'file-changed':
    "The app's configuration changed while this ran. Nothing was written: call again.",
  'database-would-refuse':
    'What this app has recorded does not fit this change, so nothing was written. Change those records first, then call again.',
  'not-allowed-here': 'This part of the app may not be changed from here. Nothing was written.',
}

/**
 * What a refused write says: a change the app would not start with names what
 * it touched and the one next step; a change the running app refused says
 * what the file holds now.
 */
const refusalSummary = (
  plan: Extract<EditPlan, { kind: 'write' }>,
  write: Extract<ConfigEditWrite, { _tag: 'Refused' }>
): string => {
  if (write.fileNow !== undefined) return refusedLiveSummary(write.fileNow, plan.changed)
  if (write.reason === 'would-break-app') return wouldBreakSummary(plan.changed)
  return write.words ?? REFUSAL_WORDS[write.reason] ?? 'Nothing was written.'
}

/**
 * The summary of a write, in the order a cut from the end keeps what matters: what the plan says
 * (sign-in first when it turned it on, then what was added and any call handed over), then how a
 * first administrator is made on this door, then when it shows.
 */
const writtenSummary = (
  plan: Extract<EditPlan, { kind: 'write' }>,
  write: Extract<ConfigEditWrite, { _tag: 'Written' }>,
  door: EditDoor
): string => {
  const firstAdmin = plan.changed[0]?.kind === 'sign-in' ? ` ${firstAdminWords(door)}` : ''
  return fitWrittenSummary(
    plan.unseen === true ? plan.summary : `${plan.summary}${firstAdmin} ${whenSeen(write)}`
  )
}

/** The answer to a plan once the workspace has judged and written it. */
const answerWrite = (
  plan: Extract<EditPlan, { kind: 'write' }>,
  write: ConfigEditWrite,
  door: EditDoor
): EditOperationResult => {
  if (write._tag === 'Refused') return refused(write.reason, refusalSummary(plan, write))
  if (write._tag === 'NeedsConsent')
    return markSendsOutside(
      {
        status: 'needs-consent',
        summary: heldOnDoor(
          fitSummary(
            write.summary ??
              plan.stakes?.summary ??
              'This change would lose data, so nothing was written. Only the person may allow it: show them what would be lost.'
          ),
          door
        ),
        losses: write.losses,
        planHash: write.planHash,
      } as const,
      write.sendsOutside
    )
  return {
    status: 'done',
    summary: writtenSummary(plan, write, door),
    changed: plan.changed,
    live: write.live,
    ...(write.live ? {} : { waitsFor: write.waitsFor ?? 'start' }),
    ...(plan.showMe === undefined ? {} : { showMe: plan.showMe }),
    ...(plan.openToAnyone === undefined ? {} : { openToAnyone: plan.openToAnyone }),
  }
}

/** Plan against a snapshot that decodes, then write when the plan says so. */
const planAndWrite = (
  definition: EditOperationDefinition,
  snapshot: ConfigEditSnapshot,
  args: unknown,
  door: EditDoor
): Effect.Effect<EditOperationResult, never, ConfigEditWorkspace> => {
  const partial = refusalOfPartialReading(definition, snapshot)
  if (partial !== undefined) return Effect.succeed(partial)
  const decoded = decodeSnapshot(snapshot)
  if (!decoded.valid)
    return Effect.succeed(
      refused(
        'would-break-app',
        'The app does not start as it is now, so no change can be checked against it and nothing was changed. The app needs fixing before it can be changed.'
      )
    )
  if (!definition.readOnly && !snapshot.editable)
    return Effect.succeed(
      refused(
        'not-allowed-here',
        'This app is written in a form no change can be asked for in (only YAML is). Nothing was changed. Questions about what the app holds can still be asked.'
      )
    )
  return Effect.gen(function* () {
    const workspace = yield* ConfigEditWorkspace
    const stored = ADDING.has(definition.name) ? yield* workspace.storedNames : undefined
    const input = { ...planInputOf(snapshot, decoded.app), stored }
    const planned = PLANNERS[definition.name](input, args)
    const plan = sayingNeverAnswered(planned, input, definition.name, args)
    const decided = withinWholeReading(yield* decidedPlan(plan), snapshot)
    if (decided.kind === 'answer') return decided.result
    const write = yield* workspace.write(decided.content, snapshot, decided.stakes)
    return namingLeftOut(answerWrite(decided, write, door), snapshot)
  }).pipe(
    Effect.catchTag('ConfigUnreadable', () =>
      Effect.succeed(refused('file-changed', REFUSAL_WORDS['file-changed'] ?? ''))
    )
  )
}

/** A change made from a call read one way says first what it took the call to mean. */
const withAssumed = (
  result: EditOperationResult,
  assumed: readonly string[]
): EditOperationResult =>
  result.status === 'done' && assumed.length > 0
    ? { ...result, summary: fitWrittenSummary(`${assumed.join(' ')} ${result.summary}`) }
    : result

/**
 * A refusal of the arguments, wherever it was made, shows the operation's own
 * call to make, keeping what the call sent and on the app's own names when the
 * app can be read.
 */
const withCallToMake = (
  definition: EditOperationDefinition,
  result: EditOperationResult,
  sent: unknown
): Effect.Effect<EditOperationResult, never, ConfigEditWorkspace> =>
  result.status === 'refused' && result.reason === 'invalid-arguments' && !showsCall(result.summary)
    ? Effect.map(exampleNamesOfApp, (names) => ({
        ...result,
        summary: fitSummary(withExampleCall(definition, result.summary, names, sent)),
      }))
    : Effect.succeed(result)

/**
 * The answer to a request meaning several calls, each made once the one
 * before it is done, saying what each made. A following call not made stops
 * there: what was made stays done, and its answer says why the rest was not.
 */
const thenMade = (
  first: EditOperationResult,
  following: readonly FollowingCall[],
  next: (call: FollowingCall) => Effect.Effect<EditOperationResult, never, ConfigEditWorkspace>
): Effect.Effect<EditOperationResult, never, ConfigEditWorkspace> =>
  Effect.reduce(
    following,
    () => first,
    (made, call) =>
      made.status !== 'done'
        ? Effect.succeed(made)
        : Effect.map(next(call), (result): EditOperationResult => ({
            ...(result.status === 'done' ? result : made),
            summary: fitWrittenSummary(`${made.summary} ${result.summary}`),
            changed: [...made.changed, ...(result.status === 'done' ? result.changed : [])],
          }))
  )

/** An `add_page` whose only problem is that it names no kind of thing. */
const lacksOnlyEntity = (definition: EditOperationDefinition, sent: unknown): boolean => {
  if (definition.name !== 'add_page' || typeof sent !== 'object' || sent === null) return false
  const { entity } = sent as Readonly<Record<string, unknown>>
  if (typeof entity === 'string' && entity.trim() !== '') return false
  return !('refused' in decodeArguments(definition, { ...sent, entity: 'Rooms' }))
}

/**
 * A refused `add_page` that names no kind of thing is answered with what is
 * missing and what the app tracks; where people sign in, first that the
 * sign-in page is already there. An app that cannot be read keeps `first`.
 */
const refusalOfPageWithoutEntity = (first: EditOperationResult) =>
  Effect.gen(function* () {
    const snapshot = yield* (yield* ConfigEditWorkspace).read
    const decoded = decodeSnapshot(snapshot)
    if (!decoded.valid) return first
    const known = readAppParts(snapshot.parsed).entities.map((entity) => entity.display)
    const { auth } = decoded.app
    const signIn = auth === undefined ? '' : `${alreadySignInWords(auth.loginPage)} `
    return refused('invalid-arguments', `${signIn}${pageWithoutEntityWords(known)}`)
  }).pipe(Effect.catchTag('ConfigUnreadable', () => Effect.succeed(first)))

/** Decode, read, plan and write one operation of a table, answering a refusal for any other name. */
const runFrom = (
  table: ReadonlyArray<EditOperationDefinition>,
  name: string,
  args: unknown,
  door: EditDoor = 'terminal'
): Effect.Effect<EditOperationResult, never, ConfigEditWorkspace> => {
  const definition = table.find((candidate) => candidate.name === name)
  if (definition === undefined)
    return Effect.succeed(
      refused(
        'invalid-arguments',
        `There is no operation called "${name}". The operations are: ${table.map((operation) => operation.name).join(', ')}.`
      )
    )
  return Effect.gen(function* () {
    const signInPage = yield* signInPageAnswer(definition, args)
    if (signInPage !== undefined) return signInPage
    // The call's own shape is read first, so the app is read on the names it holds.
    const resolved = yield* resolveSentCall(definition, repairArguments(definition, args))
    if (resolved.refused !== undefined) return refused('invalid-arguments', resolved.refused)
    const meant = table.find((candidate) => candidate.name === resolved.operation) ?? definition
    const decoded = decodeArguments(meant, resolved.args)
    if ('refused' in decoded)
      return yield* withCallToMake(
        meant,
        yield* lacksOnlyEntity(meant, resolved.args)
          ? refusalOfPageWithoutEntity(decoded.refused)
          : refusalNamingExisting(meant, resolved.args, decoded.refused),
        resolved.args
      )
    const workspace = yield* ConfigEditWorkspace
    const snapshot = yield* workspace.read
    const result = yield* planAndWrite(meant, snapshot, decoded.args, door)
    const made = yield* withCallToMake(meant, withAssumed(result, resolved.assumed), decoded.args)
    return yield* thenMade(made, resolved.then ?? [], (call) =>
      runFrom(table, call.operation, call.args, door)
    )
  }).pipe(
    Effect.catchTag('ConfigUnreadable', () =>
      Effect.succeed(
        refused(
          'would-break-app',
          "The app's configuration could not be read, so nothing was changed. Check that the project holds the app, then call again."
        )
      )
    )
  )
}

/**
 * Run the operation `name` with `args`, as a model sent them, through `door`:
 * a terminal door (`sovrium op`, both MCP forms) or the desktop builder, which
 * words how a first administrator is made.
 *
 * Never fails: an unknown operation, arguments that do not fit, a name that
 * matches nothing and a write the guards refuse are all answers.
 */
export const runEditOperation = (
  name: string,
  args: unknown,
  door: EditDoor = 'terminal'
): Effect.Effect<EditOperationResult, never, ConfigEditWorkspace> =>
  runFrom(CORE_EDIT_OPERATIONS, name, args, door).pipe(
    Effect.withSpan('config.run-edit-operation', { attributes: { operation: name } })
  )

/**
 * Run an operation the person runs by hand (`set_brand`, from the desktop
 * window's Rename), through the same decode, plan and guarded writer. Never
 * fails, like {@link runEditOperation}; a name of the served table is refused.
 */
export const runByHandEditOperation = (
  name: string,
  args: unknown
): Effect.Effect<EditOperationResult, never, ConfigEditWorkspace> =>
  runFrom(BY_HAND_EDIT_OPERATIONS, name, args, 'desktop').pipe(
    Effect.withSpan('config.run-by-hand-edit-operation', { attributes: { operation: name } })
  )
