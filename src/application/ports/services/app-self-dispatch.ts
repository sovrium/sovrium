/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, type Effect } from 'effect'
import {
  parseRunReads,
  type RunReads,
} from '@/domain/models/app/automations/run-record-refs-service'
import type {
  OutboundFetchResult,
  OutboundRequestInit,
  OutboundRequestOptions,
  OutboundTransportError,
} from './outbound-http'

/**
 * A request an automation makes to the app's OWN address, answered in this
 * process rather than sent out.
 *
 * An `http/*` step whose URL has exactly the origin of `BASE_URL` (scheme,
 * host, effective port; `isOwnOrigin`) is handed to the app's own request
 * handler, every middleware an outside request meets included: no name
 * lookup, no socket, and no exemption from the outbound guard for any host,
 * since nothing leaves. The request carries only the headers the step set and
 * no session; the call depth travels with the dispatch, never in a header.
 * A redirect back to the app's own origin is answered in process again, and
 * any other hop is judged by the outbound guard.
 *
 * Provided by the automation runtime; the request handler itself is the one
 * the server installs when it binds, so a process that serves nothing (a
 * static build, a CLI command) has no own origin to dispatch to.
 */
export class AppSelfDispatch extends Context.Service<
  AppSelfDispatch,
  {
    /** Whether `url` has exactly the app's own origin, and a handler is there to answer it. */
    readonly isOwnOrigin: (url: string) => boolean
    /**
     * Send `init` to `url` on the app's own handler, carrying `mark` on the
     * handler's `env` (the depth of the run the request may start, the run
     * that asked, and its chain's write-only ledger). A refusal of a later hop
     * is a RESULT; a deadline or a handler failure fails the Effect.
     */
    readonly send: (
      url: string,
      init: OutboundRequestInit,
      options: OutboundRequestOptions & { readonly mark: SelfDispatchMark }
    ) => Effect.Effect<OutboundFetchResult, OutboundTransportError>
  }
>()('sovrium/AppSelfDispatch') {}

/**
 * The key, on the `env` a request handler is called with, under which an
 * in-process dispatch says what it is. Only this process can set it: an
 * outside request reaches the handler with the listener's own `env`, and no
 * header, query or body can put a symbol there.
 */
export const SELF_DISPATCH_ENV_KEY: unique symbol = Symbol('sovrium.self-dispatch')

/** The run whose request is being answered in process: its automation, its id, how far it had got. */
export interface SelfDispatchCaller {
  readonly automation: string
  readonly runId: string | undefined
  /** How many of the caller's steps had run when it asked: the relay's reach. */
  readonly through: number
}

/**
 * The write-only ledger of the calling chain (`CalledWriteOnlyValues`): the
 * run a self-call starts shares it, as an `automation:call` callee does, so
 * whatever that run read is masked by value in the caller's history.
 */
export interface SelfDispatchLedger {
  readonly record: (values: readonly string[]) => void
  readonly values: () => readonly string[]
  /** The passwords the chain opened accounts with, kept apart (`run/account-passwords.ts`). */
  readonly recordPassword: (password: string) => void
  readonly passwords: () => readonly string[]
}

/**
 * What an in-process dispatch tells the handler: the call depth of the run it
 * may start, the record-event depth of the run that asked, the run that asked
 * (`caller`) and the chain's write-only ledger. Set by this process only, on
 * `env`; no header, query or body reaches it.
 */
export interface SelfDispatchMark {
  readonly callDepth: number
  /**
   * How many automation writes deep the asking run's chain of record events
   * is (0 for a run a person's write or a webhook started): a record the
   * request writes starts its record automations one level deeper. Built from
   * the run's own context, never from a step's props, templates or headers.
   */
  readonly recordEventDepth?: number | undefined
  readonly caller?: SelfDispatchCaller | undefined
  readonly ledger?: SelfDispatchLedger | undefined
  /**
   * The values the asking run held masked when it asked (what it read or was
   * handed): the run the request starts masks them in its own records, while
   * its steps use them whole. Not the ledger: they never flow back.
   */
  readonly handed?: readonly string[] | undefined
  /**
   * What the asking run had read when it asked, ids only: the run the request
   * starts holds what it was sent, and is indexed against the same records.
   */
  readonly fedReads?: RunReads | undefined
  /** The run the message that led to the asking run started (`message-run.ts`). */
  readonly messageRunId?: string | undefined
  /**
   * The app's own static build (`sovrium build`) dispatched this page to write
   * it: the build is no address, so its pages are neither counted at the
   * per-address ceiling nor spend a read budget, however many it writes.
   */
  readonly staticBuild?: true | undefined
}

/** A depth the mark may carry: a whole number, zero or more. Anything else is not trusted. */
const isDepth = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0

const isCaller = (value: unknown): value is SelfDispatchCaller => {
  if (value === null || typeof value !== 'object') return false
  const caller = value as Partial<SelfDispatchCaller>
  return (
    typeof caller.automation === 'string' &&
    caller.automation !== '' &&
    (caller.runId === undefined || typeof caller.runId === 'string') &&
    typeof caller.through === 'number'
  )
}

const isHanded = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === 'string')

const isLedger = (value: unknown): value is SelfDispatchLedger =>
  value !== null &&
  typeof value === 'object' &&
  typeof (value as Partial<SelfDispatchLedger>).record === 'function' &&
  typeof (value as Partial<SelfDispatchLedger>).values === 'function' &&
  typeof (value as Partial<SelfDispatchLedger>).passwords === 'function'

/**
 * The mark an in-process dispatch carries on `env`, or `undefined` for a
 * request that came from outside. The one reader every consumer goes through.
 */
export const selfDispatchMark = (env: unknown): SelfDispatchMark | undefined => {
  if (env === null || typeof env !== 'object') return undefined
  const mark = (env as { readonly [SELF_DISPATCH_ENV_KEY]?: Partial<SelfDispatchMark> })[
    SELF_DISPATCH_ENV_KEY
  ]
  if (!isDepth(mark?.callDepth)) return undefined
  return {
    callDepth: mark.callDepth,
    // An absent or malformed depth reads as 0, never as anything a caller chose.
    recordEventDepth: isDepth(mark.recordEventDepth) ? mark.recordEventDepth : 0,
    ...(isCaller(mark.caller) ? { caller: mark.caller } : {}),
    ...(isLedger(mark.ledger) ? { ledger: mark.ledger } : {}),
    ...handedAndBuildOf(mark),
  }
}

/** The values a run handed, where it comes from and the build's own mark, when the mark carries them. */
const handedAndBuildOf = (mark: Partial<SelfDispatchMark>): Partial<SelfDispatchMark> => {
  const fedReads = parseRunReads(mark.fedReads)
  return {
    ...(isHanded(mark.handed) && mark.handed.length > 0 ? { handed: mark.handed } : {}),
    ...(fedReads === undefined ? {} : { fedReads }),
    ...(typeof mark.messageRunId === 'string' ? { messageRunId: mark.messageRunId } : {}),
    ...(mark.staticBuild === true ? { staticBuild: true } : {}),
  }
}

/**
 * The mark the app's own static build puts on each page it dispatches to
 * write it: on `env`, where no header, query or body can claim it.
 */
export const STATIC_BUILD_MARK: SelfDispatchMark = { callDepth: 0, staticBuild: true }

/**
 * Whether a request is a page the app's own static build dispatched, read off
 * the in-process mark on `env` alone, never off a header or a missing address.
 */
export const isStaticBuildRequest = (env: unknown): boolean =>
  selfDispatchMark(env)?.staticBuild === true

/**
 * The call depth an in-process dispatch carries on `env`, or `undefined` for
 * a request that came from outside.
 */
export const selfDispatchDepth = (env: unknown): number | undefined =>
  selfDispatchMark(env)?.callDepth

/**
 * The record-event depth an in-process dispatch carries on `env`, or
 * `undefined` for a request that came from outside (which is at depth 0,
 * whatever it sends).
 */
export const selfDispatchRecordEventDepth = (env: unknown): number | undefined =>
  selfDispatchMark(env)?.recordEventDepth

/**
 * The key every per-caller budget counts a request under when it was made in
 * process by `automation`: never an address, since no address spells it.
 */
export const automationCallerKey = (automation: string): string => `automation:${automation}`

/** Who asked, for an entry written while the app answers a request it made to itself. */
export interface InProcessCalledBy {
  readonly automation: string
  readonly runId: string
}

/**
 * The automation run whose in-process request is being handled, for the
 * audit trail (`transport: 'automation'`, `metadata.calledBy`). Provided by
 * the server from the mark on `env` alone; `undefined` for every other request.
 */
export const InProcessCaller = Context.Reference<InProcessCalledBy | undefined>(
  'sovrium/InProcessCaller',
  { defaultValue: () => undefined }
)

/** The audit `calledBy` of a mark, when it names a run. */
export const calledByOf = (mark: SelfDispatchMark | undefined): InProcessCalledBy | undefined =>
  mark?.caller?.runId === undefined
    ? undefined
    : { automation: mark.caller.automation, runId: mark.caller.runId }

/** The depths of the run whose in-process request is being handled. */
export interface SelfCallDepths {
  /** The call depth of a run the request starts (one deeper than the run that asked). */
  readonly callDepth: number
  /** The record-event depth of the run that asked: its writes start runs one deeper. */
  readonly recordEventDepth: number
}

/**
 * The depths of the automation run whose in-process request is being handled,
 * read while the request is handled. Provided by the server from the mark on
 * `env` alone; `undefined` for every request that came from outside. A
 * background fiber never reads it: what it needs is passed in its input.
 */
export const InProcessDepths = Context.Reference<SelfCallDepths | undefined>(
  'sovrium/InProcessDepths',
  { defaultValue: () => undefined }
)

/** The depths of a mark, for {@link InProcessDepths}. */
export const depthsOf = (mark: SelfDispatchMark | undefined): SelfCallDepths | undefined =>
  mark === undefined
    ? undefined
    : { callDepth: mark.callDepth, recordEventDepth: mark.recordEventDepth ?? 0 }
