/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-effect-run-in-application`
 *
 * No runtime execution under `src/application` and no `Effect.provide` there:
 * standing rule **E1**. A use-case returns an `Effect` with its `R` declared.
 * It never `provide`s a Live layer and never `run`s. The server runtime runs
 * it.
 *
 * WHY THIS RULE EXISTS
 * --------------------
 * A `Effect.runPromise` inside a use-case ends the fiber at the use-case
 * boundary. Three things stop working at once, none of them visible in a type:
 *
 *   - **Interruption stops propagating.** The caller's timeout or client
 *     disconnect cancels the OUTER fiber; the inner one keeps running, and with
 *     it whatever pooled connection it holds.
 *   - **Tracing detaches.** A span opened by the route is not the parent of
 *     anything the nested runtime does, so the work disappears from the trace.
 *   - **Layers are rebuilt per call.** `Effect.provide(XLive)` inside a use-case
 *     constructs the layer on every invocation. That can be an S3 `LIST` per
 *     signed-URL request and an uncached 2 s Ollama probe per AI request.
 *
 * Declaring `R` instead costs nothing at runtime and moves the decision to the
 * one place that can make it — the composition root that owns the runtime.
 *
 * WHY A CUSTOM RULE RATHER THAN THE tsgo ONE
 * -----------------------------------------------------------------
 * `@effect/tsgo` ships `strictEffectProvide`, whose stated contract ("provide
 * only at application entry points") is E1 almost verbatim. It does not fit.
 * Most of what it reports in `src/` lies outside `application/`, in legitimate
 * composition roots, the shape `eslint/boundaries.config.ts` labels "Composition
 * root" in as many words. Its entry-point heuristic and this codebase's layering
 * disagree.
 *
 * The directory IS the signal here, and a path-scoped ESLint rule can use it.
 * That is the whole reason this rule exists next to a tsgo rule that sounds
 * identical. `strictEffectProvide` therefore stays `off`
 * (`tsconfig.tsgo.json`).
 *
 * The `banProvide` option exists so the `provide` half can be switched off in
 * one place if a future tsgo release fits — not so a call site can opt out.
 *
 * SCOPE is set by the config that enables it (`eslint/effect-invariants.config.ts`,
 * `src/application/**`), never by a path check inside the rule. Tests belong to
 * the fixture, not to production capacity, and are excluded there.
 *
 * BASELINE: existing sites are frozen in `eslint-suppressions.json` and only
 * shrink; a NEW one fails on the commit that introduces it.
 */

import type { Rule } from 'eslint'

/** Any ESTree node, typed structurally (see `no-vendor-import` for why). */
type AnyNode = { readonly type: string; readonly [key: string]: unknown }

/**
 * The execution entry points. `runPromiseExit` / `runSyncExit` are included
 * because they are the same fiber boundary wearing a different return type —
 * omitting them would leave a rename as the whole workaround.
 */
export const RUN_MEMBERS: ReadonlySet<string> = new Set([
  'runPromise',
  'runPromiseExit',
  'runSync',
  'runSyncExit',
  'runFork',
  'runCallback',
])

/** `Effect.<member>`, read off the AST rather than off the source text. */
export const effectMemberName = (node: AnyNode): string | undefined => {
  if (node.type !== 'MemberExpression') return undefined
  if (node['computed'] === true) return undefined
  const object = node['object'] as AnyNode | undefined
  const property = node['property'] as AnyNode | undefined
  if (!object || !property || object['name'] !== 'Effect') return undefined
  const name = property['name']
  return typeof name === 'string' ? name : undefined
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Pins invariants I3 and I2 and standing rule E1: no `Effect.run*` and no `Effect.provide` under `src/application/**`. A use-case returns an Effect with its `R` declared; the server runtime runs it.',
      recommended: true,
      url: 'https://github.com/sovrium/sovrium/blob/main/docs/architecture/patterns/effect-conventions.md',
    },
    schema: [
      {
        type: 'object',
        properties: {
          banProvide: {
            type: 'boolean',
            description:
              'Also ban `Effect.provide` (invariant I2). Default true. Exists so the I2 half can move to a tsgo rule in ONE place if a future release fits this codebase — not so a call site can opt out.',
          },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      runInApplication:
        "`Effect.{{member}}` runs a fiber inside a use-case, which ends the caller's fiber at " +
        'this boundary: interruption stops propagating (a client disconnect no longer cancels ' +
        "the work, or frees the pooled connection it holds), the route's span stops being the " +
        'parent of anything below, and any layer provided here is rebuilt per call. Return the ' +
        '`Effect` with its `R` declared and let the composition root run it — that is standing ' +
        'rule E1, see docs/architecture/patterns/effect-conventions.md.',
      provideInApplication:
        '`Effect.provide` in a use-case binds an implementation where a requirement belongs. ' +
        'The layer is then rebuilt on every invocation (measured on this codebase: an S3 LIST ' +
        'per signed-URL request, an uncached 2 s Ollama probe per AI request), and the use-case ' +
        'stops being testable against a different Layer without editing it. Declare the service ' +
        'in `R` and provide it at the composition root (standing rule E1). If this really is a ' +
        'root, it does not belong under `src/application/`.',
    },
  },

  create(context) {
    const options = (context.options[0] ?? {}) as { readonly banProvide?: boolean }
    const banProvide = options.banProvide !== false

    return {
      // Matched on the MEMBER EXPRESSION, not on the call. `Effect.runPromise`
      // passed as a value — `promises.map(Effect.runPromise)`,
      // `.then(Effect.runPromise)` — is the same fiber boundary reached one hop
      // later, and a rule that only saw `Effect.runPromise(` would accept it.
      MemberExpression(node) {
        const member = effectMemberName(node as unknown as AnyNode)
        if (member === undefined) return
        if (RUN_MEMBERS.has(member)) {
          context.report({ node, messageId: 'runInApplication', data: { member } })
          return
        }
        if (banProvide && member === 'provide') {
          context.report({ node, messageId: 'provideInApplication' })
        }
      },
    }
  },
}

export default rule
