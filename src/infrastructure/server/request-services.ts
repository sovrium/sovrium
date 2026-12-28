/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What one request runs its programs with: the server's domain services
 * (`domain-runtime.ts`), resolved once at boot, and whose records its caller
 * reaches, resolved once for the request.
 */

import { Context, Effect } from 'effect'
import {
  calledByOf,
  depthsOf,
  InProcessCaller,
  InProcessDepths,
  selfDispatchMark,
} from '@/application/ports/services/app-self-dispatch'
import { CallerFactsMemo, type CallerFacts } from '@/application/ports/services/identity-stamp'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import { PresentedKey, type PresentedKeyFacts } from '@/application/ports/services/presented-key'
import {
  WRITE_CONTEXT_VARIABLE,
  WriteContext,
  type WriteContextShape,
} from '@/application/ports/services/write-context'
import { reachOfNobody } from '@/domain/models/app/auth/organization-reach-service'
import { drainBackgroundRuns } from '@/infrastructure/automations/background-runs'
import type { DomainContext, DomainServices } from './domain-runtime'
import type { App } from '@/domain/models/app'
import type { OrganizationReach } from '@/domain/models/app/auth/organization-reach-service'
import type { Context as HonoContext } from 'hono'

/**
 * What a request's program may require: the server's services, and the
 * boundary its caller was given. Work outside a request has the services alone
 * ({@link DomainServices}) and must say itself whose records it reaches.
 */
export type RequestServices = DomainServices | OrganizationBoundary

/** The resolved services of one request. */
export type RequestContext = Context.Context<RequestServices>

/**
 * The Hono variable the resolved context travels in.
 *
 * A per-request variable rather than a parameter threaded through every route
 * setup function: `c` is the one vector every handler already has, and the
 * alternative is a new argument on some hundred signatures for a value that
 * never changes within a server. The runtime is still handed to route setup as
 * a PARAMETER — `createHonoApp` receives it and mounts the middleware below —
 * which is the same vector the Better Auth instance travels on.
 */
const DOMAIN_CONTEXT_VAR = 'sovriumDomainContext'

/** The one member of a request context the domain services are read through. */
export type DomainContextCarrier = { readonly get: (key: string) => unknown }

/**
 * A box around the context.
 *
 * `Hono`'s untyped `c.get` answers `any`, so reading it back needs an
 * assertion. Asserting a one-field interface of ours rather than an
 * Effect-owned `Context.Context<…>` keeps the assertion off Effect's types,
 * where casting is banned outright (`unsafeEffectTypeAssertion`).
 */
interface DomainContextBox {
  readonly context: RequestContext
  readonly served: ServedApp
}

/** The app a request is answered by, and the paths its operator console is mounted at. */
export interface ServedApp {
  readonly app: App | undefined
  readonly consolePaths: readonly string[]
}

/** {@link ServedApp} of this request; `undefined` where no server published its services. */
export const servedAppOf = (c: DomainContextCarrier): ServedApp | undefined =>
  (c.get(DOMAIN_CONTEXT_VAR) as DomainContextBox | undefined)?.served

/** Whose records this request reaches, as it stands; `undefined` where no server published any. */
export const publishedReach = (c: DomainContextCarrier): OrganizationReach | undefined => {
  const box = c.get(DOMAIN_CONTEXT_VAR) as DomainContextBox | undefined
  return box === undefined ? undefined : Context.get(box.context, OrganizationBoundary)
}

/**
 * Publish the resolved services to every request of this Hono app.
 *
 * Returns a middleware rather than taking the app, so the caller mounts it in
 * the position it wants — first, ahead of every route.
 *
 * The box is allocated ONCE, when the middleware is built, not per request: the
 * services are constant for the life of the server, so every request is handed
 * the identical object. That is also what makes "nothing is rebuilt per request"
 * measurable rather than merely asserted — see `domain-runtime.test.ts`.
 *
 * A request an automation made to the app's own origin, in process, is the one
 * exception: its services also name the calling automation and run
 * (`InProcessCaller`, read off the mark on `env` alone), so every audit entry
 * written while answering it says it came by `automation`, and carry the
 * calling run's depths (`InProcessDepths`), so a record the request writes, and
 * a run it starts, count from where the calling chain stands.
 *
 * In an app serving several organisations a request starts out reaching no
 * record at all: resolving its caller is what widens it ({@link publishReach}),
 * so a route that resolves none answers nothing instead of everything.
 */
export const domainContextMiddleware = (
  services: DomainContext,
  app?: App,
  consolePaths: readonly string[] = []
) => {
  const context = servicesOfNobody(services, app)
  const served: ServedApp = { app, consolePaths }
  const box: DomainContextBox = { context, served }
  return async (c: HonoContext, next: () => Promise<void>): Promise<void> => {
    const mark = selfDispatchMark(c.env)
    const calledBy = calledByOf(mark)
    const depths = depthsOf(mark)
    const withCaller =
      calledBy === undefined ? context : Context.add(context, InProcessCaller, calledBy)
    c.set(
      DOMAIN_CONTEXT_VAR,
      mark === undefined
        ? box
        : {
            served,
            context:
              depths === undefined ? withCaller : Context.add(withCaller, InProcessDepths, depths),
          }
    )
    return next()
  }
}

/**
 * Add this request's caller memory (the identity stamp's {@link CallerFactsMemo})
 * to the services published for it, so every program run on the request from
 * now on reads its caller's facts from what the stamp vouches for. A request
 * with no published services keeps none.
 */
export const publishCallerFacts = (c: HonoContext, facts: CallerFacts): void => {
  const box = c.get(DOMAIN_CONTEXT_VAR) as DomainContextBox | undefined
  if (box === undefined) return
  c.set(DOMAIN_CONTEXT_VAR, {
    ...box,
    context: Context.add(box.context, CallerFactsMemo, facts),
  })
}

/**
 * Add the API key this request was made with to the services published for it
 * ({@link PresentedKey}), so every program run on the request keeps to the
 * key's records and every run it starts carries its limits.
 */
export const publishPresentedKey = (c: HonoContext, key: PresentedKeyFacts): void => {
  const box = c.get(DOMAIN_CONTEXT_VAR) as DomainContextBox | undefined
  if (box === undefined) return
  c.set(DOMAIN_CONTEXT_VAR, {
    ...box,
    context: Context.add(box.context, PresentedKey, key),
  })
}

/**
 * Say whose records this request's caller reaches, for every program run on it
 * from now on. Called where the caller is resolved, once.
 */
export const publishReach = (c: HonoContext, reach: OrganizationReach): void => {
  const box = c.get(DOMAIN_CONTEXT_VAR) as DomainContextBox | undefined
  if (box === undefined) return
  c.set(DOMAIN_CONTEXT_VAR, {
    ...box,
    context: Context.add(box.context, OrganizationBoundary, reach),
  })
}

/**
 * Read the services published for this request.
 *
 * EXPORTED so the read path itself can be exercised. `DOMAIN_CONTEXT_VAR` is
 * module-private and this codebase augments no `ContextVariableMap` (the only
 * mentions of it, in `route-setup/admin-route-guards.ts`, widen a `Hono` env
 * rather than declaring keys), so `c.get('sovriumDomainContext')` does not
 * typecheck anywhere. That is the intended shape: the key is an implementation
 * detail and this function is the contract.
 *
 * It reads one variable, so it asks only for the `get` that reads it: a Hono
 * `Context` qualifies, and so does a handler's structural slice of one.
 *
 * @throws When no server published them — a handler reached outside a booted
 *   server (a unit harness, the static build). Loud on purpose: the alternative
 *   is a missing-service defect thrown from somewhere inside the program, with
 *   nothing naming the actual mistake.
 */
export const requireDomainContext = (c: DomainContextCarrier): RequestContext => {
  const box = c.get(DOMAIN_CONTEXT_VAR) as DomainContextBox | undefined
  if (box === undefined) {
    throw new Error(
      'No domain services on this request. `createHonoApp` publishes them from the runtime `createServer` owns; a handler running outside a booted server cannot use `provideDomain`.'
    )
  }
  return withRequestWriteContext(c, box.context)
}

/**
 * The services with the request's write context added, when its write route
 * installed one (`presentation/api/middleware/mutation-id.ts`): the programs a
 * write starts, an automation run it answers before its end included, then
 * carry its mutation id and note what they wrote.
 */
const withRequestWriteContext = (
  c: DomainContextCarrier,
  context: RequestContext
): RequestContext => {
  const write = c.get(WRITE_CONTEXT_VARIABLE) as WriteContextShape | undefined
  return write === undefined ? context : Context.add(context, WriteContext, write)
}

/**
 * The services published for this request, or `undefined` when no guard chain
 * published any. For a handler whose program runs under a dispatcher of its own
 * (the MCP server's tool calls), so the services it hands down are THIS
 * request's: those of a request the app sent to itself carry the calling
 * automation and its depths, which the mount's own services never do.
 */
export const publishedDomainContext = (c: DomainContextCarrier): RequestContext | undefined => {
  const context = (c.get(DOMAIN_CONTEXT_VAR) as DomainContextBox | undefined)?.context
  return context === undefined ? undefined : withRequestWriteContext(c, context)
}

/**
 * Discharge a program's domain requirements from THIS request's services.
 *
 * This is the whole migration recipe, and W3b..n route folders should copy it
 * rather than inventing a second shape:
 *
 * ```ts
 * // before — the folder's own effect-runner rebuilt its layers on every call
 * const result = await runRequestEffect(c, program.pipe(provideAnalyticsLive, Effect.result))
 *
 * // after — the services were built once, at boot
 * const result = await runRequestEffect(c, provideDomain(c, program).pipe(Effect.result))
 *
 * // fire-and-forget stays fire-and-forget; only what provides it changes
 * void Effect.runPromise(provideDomain(c, program).pipe(Effect.ignore))
 * ```
 *
 * A folder's `effect-runner.ts` is retired when its LAST caller moves, never
 * before — two runners are never collapsed into one, because the per-folder
 * narrowing is a documented convention rather than duplication.
 *
 * `Effect.provide` over a resolved {@link DomainContext} — NOT over a `Layer`.
 * That distinction is the performance claim: a `Layer` is a recipe and providing
 * one builds it, whereas a context is the built result, so nothing is
 * constructed here no matter how many requests arrive.
 *
 * The return type is `Exclude<R, RequestServices>` rather than a bare `never`
 * because TypeScript cannot prove `Exclude<R, RequestServices>` collapses while
 * `R` is still generic — at any real call site `R` is concrete and it resolves
 * to `never`. Stating the `Exclude` is what keeps the requirement channel
 * honest; asserting `never` here would be exactly the laundering cast the
 * `unsafeEffectTypeAssertion` gate exists to refuse.
 */
export const provideDomain = <A, E, R extends RequestServices>(
  c: HonoContext,
  program: Effect.Effect<A, E, R>
): Effect.Effect<A, E, Exclude<R, RequestServices>> =>
  Effect.provide(program, requireDomainContext(c))

/**
 * The services of work no person's request started (a timer, a feed, a page
 * drawn for nobody): the domain's, reaching no organisation's records until the
 * work itself names whose it handles. In an app serving no organisations it
 * reaches everything, as it always did, and so it does where no app is served.
 */
export const servicesOfNobody = (context: DomainContext, app: App | undefined): RequestContext =>
  Context.add(context, OrganizationBoundary, reachOfNobody(app ?? {}))

/**
 * Run a small domain program on THIS request's services and await it.
 *
 * The Promise-world adapter for handlers that are not themselves Effect-shaped:
 * a session guard, a middleware, a prefill helper. It is deliberately thinner
 * than `runRequestEffect` — no root span, no request log — because these are
 * sub-steps of a handler that already has both, not request boundaries of their
 * own. Reach for `runRequestEffect` when the program IS the request.
 *
 * It exists so a use-case can declare its `R` (standing rule E1) without every
 * caller having to become an `Effect.gen` in the same change. The rejection
 * behaviour is the caller's to choose: a program that must not throw pipes its
 * own `Effect.orElseSucceed` before it gets here, exactly as the use-cases that
 * used to swallow their own failures now do.
 *
 * The parameter names `DomainServices` in full rather than a generic
 * `R extends DomainServices`. `R` is covariant, so a program needing one
 * service still passes; and because the type is concrete,
 * `Exclude<DomainServices, DomainServices>` collapses to `never` here rather
 * than at the call site — which is what lets this run without the laundering
 * cast `provideDomain`'s own doc comment explains it must not make.
 */
export const runOnDomain = <A, E, S = DomainServices>(
  context: Context.Context<S>,
  program: Effect.Effect<A, E, NoInfer<S>>
): Promise<A> => Effect.runPromise(Effect.provide(program, context))

/**
 * {@link runOnDomain} for a command that exits once it is done: the automations
 * its writes started in the background have run before it answers. One still
 * running after `graceMs` is stopped, and its run says so.
 */
export const runToTheEndOnDomain = async <A, E, S = DomainServices>(
  context: Context.Context<S>,
  program: Effect.Effect<A, E, NoInfer<S>>,
  graceMs: number
): Promise<A> => {
  const answer = await runOnDomain(context, program)
  await Effect.runPromise(drainBackgroundRuns(graceMs))
  return answer
}

/**
 * {@link runOnDomain}, reading the context off a request.
 *
 * The request-path spelling, and the one nearly every caller wants: a handler
 * has `c`, not a `DomainContext`. Reach for `runOnDomain` only where there is
 * genuinely no request — a boot-time callback built inside `createHonoApp`,
 * for instance, which holds the context directly.
 */
export const runDomainPromise = <A, E>(
  c: DomainContextCarrier,
  program: Effect.Effect<A, E, RequestServices>
): Promise<A> => Effect.runPromise(Effect.provide(program, requireDomainContext(c)))
