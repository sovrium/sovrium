/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The account a run nobody started by hand acts as: the automation's `runAs`.
 *
 * `runAs` is a literal address in the config (validated as one, never a
 * template), so nothing a run receives — its trigger data, a webhook body, a
 * template — can choose or change who it acts as. A run a person started by
 * hand ignores it and acts as that person: `runAs` never lets a hand-started
 * run do what its starter could not.
 *
 * The account is resolved when the run starts and again when it resumes after
 * a pause, so a banned or erased account stops a waiting run instead of
 * acting for it. It must be one its owner could use now: not banned, its
 * address verified, holding a role the app declares, and not held for
 * compulsory two-factor enrolment (a role's network rules are not applied: no
 * person is at the request's address). Otherwise the run fails before the step
 * it would run next, naming the key and the address, and nothing is written. A
 * resolved account makes the run's steps act as she does: the record steps are
 * judged and attributed as for a person who started the run by hand
 * (`caller-gate.ts`), and so are a script's `context.actions`, an AI agent's
 * tools and the file steps' bucket rules. It adds an author and her
 * restraints, never a capability: a per-user connection refuses a `runAs` run
 * as it refuses a schedule, and an auth step acts as the automation.
 *
 * A called automation (`automation/call`) acts as its own `runAs` when it
 * declares one, otherwise as the account its caller acts as. A call made by a
 * run a person started by hand stays that person's, whatever the callee
 * declares, as every call of such a run does.
 */

import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { accountStandsInAllowedDomains } from '@/domain/models/app/auth/allowed-email-domains-service'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { assignableRoleNames } from '@/domain/models/app/auth/roles/role'
import { mustEnrol } from '@/domain/models/app/auth/two-factor-requirement-service'
import { parseRelay, RELAY_MAX_HOPS } from '@/domain/models/app/automations/run-relay-service'
import { triggerNamedOrFirst } from '@/domain/models/app/automations/trigger-entries-service'
import { logError } from '@/infrastructure/logging/logger'
import { EMPTY_RUN_ACCUMULATOR, type RunAccumulator } from './types'
import type { PersistedRun } from '@/application/ports/repositories/automations/automation-run-repository'
import type { App } from '@/domain/models/app'

/** The account a run acts as through `runAs`: the address written, and the account holding it. */
export interface RunAsAccount {
  readonly address: string
  readonly userId: string
}

/** What decides who a run acts as. */
export interface RunAsInput {
  /** The app whose roles and two-factor rule the account is judged against. */
  readonly app: App
  /** The automation's `runAs`, as the config declares it. */
  readonly declared: string | undefined
  /** The account a calling run acted as through its own `runAs`. */
  readonly inherited?: RunAsAccount
  /** A person started the run (or the chain it belongs to) by hand: she is who it acts as. */
  readonly startedByHand?: boolean
}

/** Who the run acts as: nobody new (`none`), an account, or a refusal naming the address. */
export type RunAsResolution =
  | { readonly kind: 'none' }
  | { readonly kind: 'account'; readonly account: RunAsAccount }
  | { readonly kind: 'refused'; readonly address: string }

/** The run's error when no active account holds the address. */
export const runAsRefusal = (address: string): string =>
  `Run refused: no active account holds '${address}' (runAs).`

/**
 * Whether the account `userId` qualifies to be acted as: active (not banned),
 * its address verified (and, under `auth.allowedEmailDomains`, on a listed
 * domain), holding a role `app` declares, and not held for compulsory
 * two-factor enrolment.
 */
const qualifies = (app: App, userId: string) =>
  Effect.gen(function* () {
    const auth = yield* AuthRepository
    if (!(yield* auth.isActiveUser(userId))) return false
    const standing = yield* auth.findUserRole(userId)
    return (
      standing !== undefined &&
      standing.emailVerified === true &&
      accountStandsInAllowedDomains(app.auth, standing) &&
      standing.role !== null &&
      assignableRoleNames(app).has(standing.role) &&
      !mustEnrol(app.auth, standing)
    )
  })

/** The qualifying account holding `address`, or `undefined`. A failed read refuses. */
const qualifyingAccountOf = (app: App, address: string) =>
  Effect.gen(function* () {
    const ids = yield* (yield* AuthRepository).findUserIdsByEmails([address])
    const userId = ids.get(address.toLowerCase())
    if (userId === undefined) return undefined
    return (yield* qualifies(app, userId)) ? userId : undefined
  }).pipe(
    // Logged BEFORE the swallow (E6): an account that cannot be confirmed refuses the run.
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[automation] run-as: runAs account not resolved', cause))
    ),
    // effect-swallow: an account whose standing cannot be read is treated as absent — it can only stop the run, never widen it.
    Effect.orElseSucceed(() => undefined)
  )

/** Whether the inherited account still qualifies. A failed read refuses. */
const stillQualifies = (app: App, userId: string) =>
  qualifies(app, userId).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[automation] run-as: inherited runAs account not read', cause))
    ),
    // effect-swallow: as above, an unconfirmed account stops the run.
    Effect.orElseSucceed(() => false)
  )

/** Who a run acts as (see the module header). */
export const resolveRunAs = (
  input: RunAsInput
): Effect.Effect<RunAsResolution, never, AuthRepository> =>
  Effect.gen(function* () {
    if (input.startedByHand === true) return { kind: 'none' } as const
    if (input.declared !== undefined) {
      const userId = yield* qualifyingAccountOf(input.app, input.declared)
      return userId === undefined
        ? ({ kind: 'refused', address: input.declared } as const)
        : ({ kind: 'account', account: { address: input.declared, userId } } as const)
    }
    const { inherited } = input
    if (inherited === undefined) return { kind: 'none' } as const
    return (yield* stillQualifies(input.app, inherited.userId))
      ? ({ kind: 'account', account: inherited } as const)
      : ({ kind: 'refused', address: inherited.address } as const)
  }).pipe(Effect.withSpan('automations.resolve-run-as'))

/** The failed accumulator a refused run ends with: no step ran, nothing was written. */
export const refusedRunAs = (address: string): RunAccumulator => ({
  ...EMPTY_RUN_ACCUMULATOR,
  runStatus: 'failure',
  runError: runAsRefusal(address),
})

/**
 * The identity the steps of a run acting as `account` see: that account, as
 * if she had started it by hand (`caller-gate.ts` judges and attributes
 * through this pair), marked as `runAs` so a call hands it on as such.
 */
export const actingAs = (
  account: RunAsAccount
): { readonly userId: string; readonly startedByHand: true; readonly runAs: RunAsAccount } => ({
  userId: account.userId,
  startedByHand: true,
  runAs: account,
})

/**
 * Record on the run the account its steps act as (`acted_as`): the `runAs`
 * account, or the person who started it by hand; nothing for a run acting as
 * the system or a visitor. A failed write is logged and the run goes on: the
 * record is the console's reading, never what judges a step.
 */
export const recordActedAs = (
  runId: string | undefined,
  acting: { readonly userId?: string | undefined; readonly startedByHand?: boolean | undefined }
): Effect.Effect<void, never, AutomationRunRepository> => {
  const { userId } = acting
  if (runId === undefined || userId === undefined || acting.startedByHand !== true) {
    return Effect.void
  }
  if (isGuestSession(userId)) return Effect.void
  return AutomationRunRepository.use((repo) => repo.recordActedAs(runId, userId)).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError('[automation] run-as: the account a run acts as not recorded', cause)
      )
    ),
    // effect-swallow: logged above — the run acts as its account whether or not the console can name her.
    Effect.orElseSucceed(() => undefined),
    Effect.withSpan('automations.record-acted-as')
  )
}

/** What the walk reads of a stored run. */
type StoredRun = Pick<PersistedRun, 'automationName' | 'startedByHand' | 'triggerName' | 'relay'>

/** Whether `run` was started by a call, whose caller's `runAs` it inherited. */
const startedByCall = (app: App, run: StoredRun): boolean => {
  const automation = app.automations?.find((entry) => entry.name === run.automationName)
  return (
    automation !== undefined &&
    triggerNamedOrFirst(automation, run.triggerName).type === 'automation-call'
  )
}

/**
 * What a resumed called run is told when the run that called it can no longer
 * be read (gone, or a failed read): it may have acted as an account, so it is
 * refused rather than let act as the system, which could do more.
 */
export const UNREADABLE_CALLER = 'the account of the run that called it'

/**
 * The stored run that called `run` when a call started it, `undefined` when
 * no call did, or {@link UNREADABLE_CALLER} when its relay names a run that
 * cannot be read.
 */
const callerOf = (app: App, run: StoredRun) =>
  Effect.gen(function* () {
    if (run.startedByHand || !startedByCall(app, run)) return undefined
    const relay = parseRelay(run.relay)
    if (relay === undefined || !('run' in relay)) return undefined
    const caller = yield* (yield* AutomationRunRepository).findById(relay.run)
    return caller ?? UNREADABLE_CALLER
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[automation] run-as: calling run not read', cause))
    ),
    // effect-swallow: a caller that cannot be read refuses the run (`UNREADABLE_CALLER`), never lets it act as the system.
    Effect.orElseSucceed(() => UNREADABLE_CALLER)
  )

/**
 * The `runAs` address a stored called run inherited, found again from the
 * engine's own records when it resumes: the nearest caller up its relay (at
 * most {@link RELAY_MAX_HOPS} runs) declaring `runAs`, through called runs
 * only. A hand-started link or a run no call started ends the walk with none;
 * a caller that cannot be read answers {@link UNREADABLE_CALLER}, which no
 * account holds, so the run is refused. Never read from trigger data.
 */
export const inheritedRunAsAddress = (
  app: App,
  run: StoredRun
): Effect.Effect<string | undefined, never, AutomationRunRepository> => {
  const walk = (
    current: StoredRun,
    hopsLeft: number
  ): Effect.Effect<string | undefined, never, AutomationRunRepository> =>
    Effect.gen(function* () {
      if (hopsLeft === 0) return undefined
      const caller = yield* callerOf(app, current)
      if (caller === undefined || typeof caller === 'string') return caller
      if (caller.startedByHand) return undefined
      const declared = app.automations?.find((entry) => entry.name === caller.automationName)?.runAs
      return declared ?? (yield* walk(caller, hopsLeft - 1))
    })
  return walk(run, RELAY_MAX_HOPS).pipe(Effect.withSpan('automations.inherited-run-as'))
}

/**
 * The account a replay of `run` inherits, found again as a resume finds it: a
 * called run's caller's `runAs`, walked up its relay (`inheritedRunAsAddress`).
 * A run no call started, or one whose chain a person started by hand, inherits
 * none. An address no qualifying account holds is handed on with no account,
 * so the replay is refused naming it, as the run it replays would be.
 */
export const replayInheritedRunAs = (
  app: App,
  run: StoredRun
): Effect.Effect<
  { readonly inheritedRunAs?: RunAsAccount },
  never,
  AuthRepository | AutomationRunRepository
> =>
  Effect.gen(function* () {
    const address = yield* inheritedRunAsAddress(app, run)
    if (address === undefined) return {}
    const resolved = yield* resolveRunAs({ app, declared: address })
    return {
      inheritedRunAs: resolved.kind === 'account' ? resolved.account : { address, userId: '' },
    }
  }).pipe(Effect.withSpan('automations.replay-inherited-run-as'))

/**
 * The `runAs` addresses no qualifying account holds now, each once, in the
 * order the automations declare them. Read at boot, which warns of each and
 * never refuses to start: the account may be created after the first start,
 * and a run acts as it from the first run after it qualifies.
 */
export const unqualifiedRunAsAddresses = (
  app: App
): Effect.Effect<readonly string[], never, AuthRepository> =>
  Effect.gen(function* () {
    const declared = (app.automations ?? []).flatMap((automation) =>
      typeof automation.runAs === 'string' ? [automation.runAs] : []
    )
    const addresses = declared.filter((address, index) => declared.indexOf(address) === index)
    return yield* Effect.filter(addresses, (address) =>
      Effect.map(qualifyingAccountOf(app, address), (userId) => userId === undefined)
    )
  }).pipe(Effect.withSpan('automations.unqualified-run-as-addresses'))
