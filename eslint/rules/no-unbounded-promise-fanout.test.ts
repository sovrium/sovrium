/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for `sovrium/no-unbounded-promise-fanout`.
 *
 * The rule prevents pool starvation, so its BOUNDARIES matter as much as its
 * hits: a rule that over-fires gets disabled wholesale, and a rule that
 * under-fires lets the failure shape back in. Both directions are pinned here.
 */

import { describe, it } from 'bun:test'
import { RuleTester } from 'eslint'
import rule from './no-unbounded-promise-fanout'

// Bun's `describe`/`it` are NOT globals here, so RuleTester would fall back to
// asserting inline while the module loads: a clean run then reports `Ran 0
// tests`, indistinguishable from a file that ran nothing. Binding them makes
// every case a named Bun test that counts, passes and fails on its own.
RuleTester.describe = describe
RuleTester.it = it
// `itOnly` is deliberately left unbound: under CI=true merely READING `it.only`
// throws in Bun, and no case here sets `only: true`.

const ruleTester = new RuleTester({
  languageOptions: {
    ecmaVersion: 2022,
    sourceType: 'module',
  },
})

/** Single expected violation of the rule. */
const violation = [{ messageId: 'unboundedFanout' }]

/** Single expected violation of the Effect -> Promise (runner) mode. */
const runnerViolation = [{ messageId: 'unboundedRunnerFanout' }]

/**
 * The runner mode as `eslint/concurrency.config.ts` arms it. Presence of the
 * `runners` key is what turns the mode on, so every runner-mode case must pass
 * it and every boundary-only case must NOT — that asymmetry is the regression
 * guard for "the new shape did not disturb the old one".
 */
const runnerOptions = [{ boundaries: ['wrap', 'dbEffect'], runners: ['runTableProgram'] }]

/**
 * The imported-specifier shape as `eslint/concurrency.config.ts` arms it.
 * `runnerModules` is its own opt-in key for the same reason `runners` is: a
 * config that omits it must behave exactly as it did before, so every case
 * below that relies on the shape passes it and every case that pins the prior
 * behaviour does NOT.
 */
const runnerModuleOptions = [
  {
    boundaries: ['wrap', 'dbEffect'],
    runners: ['runTableProgram'],
    runnerModules: ['@/application/use-cases/'],
  },
]

// `RuleTester` registers its own `describe`/`it` blocks (bound to Bun's above),
// so it runs at module scope rather than inside a `test()`.
ruleTester.run('sovrium/no-unbounded-promise-fanout', rule, {
  valid: [
    {
      name: 'Promise.all with no Effect boundary anywhere in the module',
      code: `export const f = async () => Promise.all(names.map(query))`,
    },
    {
      name: 'the steer-to target: Effect.all with a numeric ceiling',
      code: `export const h = Effect.all(names.map((n) => Effect.promise(() => query(n))), { concurrency: 2 })`,
    },
    {
      name: 'a named-constant ceiling is a stated width too',
      code: `export const h2 = Effect.all(names.map(query), { concurrency: SHARED_POOL_FANOUT_CONCURRENCY })`,
    },
    {
      name: 'Effect.all with no options object runs sequentially (Effect default) — not a fan-out',
      code: `export const h3 = Effect.all(names.map(query))`,
    },
    {
      name: 'Effect.forEach with a numeric ceiling',
      code: `export const h4 = Effect.forEach(names, query, { concurrency: 4, discard: true })`,
    },
    {
      name: "a non-Effect callee carrying { concurrency: 'unbounded' } is not matched",
      code: `export const h5 = pool.all(names.map(query), { concurrency: 'unbounded' })`,
    },

    // ---- fixed-width literals under `'unbounded'` ---------------------------
    // `Effect.all([a, b], { concurrency: 'unbounded' })` has a width of 2.
    // `'unbounded'` means "as wide as the collection"; when the collection is a
    // spread-free literal, that is a number the reader counts — the whole
    // reviewability argument, unchanged. The live shape is
    // `src/presentation/api/analytics/routes.ts:142`, outside the armed glob.
    {
      name: "Effect.all over a fixed-width literal states its width, even with 'unbounded'",
      code: `export const h6 = Effect.all([ea, eb], { concurrency: 'unbounded' })`,
    },
    {
      name: 'the collection is argument 0, so Effect.forEach is exempt on the same shape',
      code: `export const h7 = Effect.forEach([a, b], send, { concurrency: 'unbounded', discard: true })`,
    },
    {
      name: 'an array hole is not a spread — [a, , b] still has a length you read',
      code: `export const h8 = Effect.all([ea, , eb], { concurrency: 'unbounded' })`,
    },
    {
      name: 'an empty literal is a width of zero, not an emergent one',
      code: `export const h9 = Effect.all([], { concurrency: 'unbounded' })`,
    },
    {
      name: 'Promise.race is a timeout guard, not a fan-out',
      code: `export const i = Effect.promise(() => Promise.race([query('a'), timeout]))`,
    },
    {
      name: 'helper is called from OUTSIDE any boundary, so it is not one hop from one',
      code: `
            const helper = async () => Promise.all(names.map(query))
            export const run = async () => helper()
            export const unrelated = Effect.promise(() => query('a'))
          `,
    },
    {
      name: 'Promise.all fed to a non-Effect callee named like a boundary option',
      code: `export const x = somethingElse({ try: () => Promise.all(names.map(query)) })`,
    },
    {
      name: 'the repository `wrap` blind spot is silent until `boundaries` opts in',
      code: `export const w = wrap(async () => Promise.all(names.map(query)))`,
    },
    {
      name: '`boundaries` only extends the boundary set — an unrelated callee is still not one',
      code: `export const w = notABoundary(async () => Promise.all(names.map(query)))`,
      options: [{ boundaries: ['wrap', 'dbEffect'] }],
    },
    {
      name: 'the steer-to target inside a `wrap` boundary is the remediated shape',
      code: `export const w = Effect.all(rows.map((r) => wrap(() => upsert(r))), { concurrency: 2 })`,
      options: [{ boundaries: ['wrap', 'dbEffect'] }],
    },
    {
      name: '`wrap` used as a VALUE, not called, introduces no boundary',
      code: `export const w = register(wrap); export const f = async () => Promise.all(names.map(query))`,
      options: [{ boundaries: ['wrap', 'dbEffect'] }],
    },

    // ---- runner mode (Effect -> Promise) -----------------------------------

    {
      // The opt-in guard. This shape must stay SILENT while `runners` is absent: the
      // mode is opt-in, so a config that never adopts it does not change.
      name: 'runner fan-out is silent until `runners` opts in',
      code: `export const f = async () => Promise.all(names.map((n) => runTableProgram(program(n))))`,
      options: [{ boundaries: ['wrap', 'dbEffect'] }],
    },
    {
      name: 'a fixed-width array literal states its ceiling positionally',
      code: `export const f = async () => Promise.all([runTableProgram(a), runTableProgram(b)])`,
      options: runnerOptions,
    },
    {
      name: 'a fixed-width literal of bare Effect.runPromise calls is exempt too',
      code: `export const f = async () => Promise.all([Effect.runPromise(a), Effect.runPromise(b)])`,
      options: runnerOptions,
    },
    {
      name: 'Promise.all over plain async helpers that run no Effect',
      code: `
            const load = async (n) => fetch(n)
            export const f = async () => Promise.all(names.map((n) => load(n)))
          `,
      options: runnerOptions,
    },
    {
      name: 'an unlisted callee is not a runner just because it is awaited in a map',
      code: `export const f = async () => Promise.all(names.map((n) => notARunner(n)))`,
      options: runnerOptions,
    },
    {
      // BACK-COMPAT for the imported-specifier shape. `runnerModules` absent
      // means the shape is OFF, so a module that reaches its runner only
      // through an import stays silent — the same opt-in discipline `runners`
      // has, for the same reason: a third shape must be provably additive.
      name: 'an imported runner is silent until `runnerModules` opts in',
      code: `
            import { getUserRole } from '@/application/use-cases/tables/user-role'
            export const f = async (ids) => Promise.all(ids.map((id) => getUserRole(id)))
          `,
      options: runnerOptions,
    },
    {
      // The precision guard. The shape resolves a runner by the MODULE its
      // binding comes from; without that specificity `runnerModules` would
      // degenerate into "any imported function" and report every Promise.all
      // in the file.
      name: 'a binding imported from a module outside `runnerModules` is not a runner',
      code: `
            import { formatThing } from '@/domain/utils/formatting'
            export const f = async (ids) => Promise.all(ids.map((id) => formatThing(id)))
          `,
      options: runnerModuleOptions,
    },
    {
      name: 'a namespace member call on a module outside `runnerModules` is not a runner',
      code: `
            import * as fmt from '@/domain/utils/formatting'
            export const f = async (ids) => Promise.all(ids.map((id) => fmt.format(id)))
          `,
      options: runnerModuleOptions,
    },
    {
      // The transitive hop must not leak across a module boundary: `outer` is
      // only a runner because of what it calls IN THIS FILE. A helper that is
      // merely imported from an unlisted module stays opaque.
      name: 'a transitive chain that leaves the module is not followed',
      code: `
            import { helper } from '@/presentation/api/tables/other'
            const outer = async (id) => helper(id)
            export const f = async (ids) => Promise.all(ids.map((id) => outer(id)))
          `,
      options: runnerModuleOptions,
    },
    {
      name: 'the steer-to target: one Effect.all with a stated width, run once',
      code: `export const f = async () => runTableProgram(Effect.all(ids.map(toEffect), { concurrency: 4 }))`,
      options: runnerOptions,
    },
    {
      name: 'a runner OUTSIDE any Promise.all is not a fan-out',
      code: `export const f = async (id) => runTableProgram(program(id))`,
      options: runnerOptions,
    },
    {
      name: 'Promise.race over runners is a timeout guard, not a fan-out',
      code: `export const f = async () => Promise.race([runTableProgram(p), timeout])`,
      options: runnerOptions,
    },
  ],

  invalid: [
    {
      // An explicit `'unbounded'` is still a width nobody stated. A genuinely safe
      // site disables the rule with a written reason.
      name: "Effect.all with { concurrency: 'unbounded' } reopens the banned hazard",
      code: `export const g = Effect.all(stmts.map(run), { concurrency: 'unbounded' })`,
      errors: [{ messageId: 'unboundedConcurrency' }],
    },
    {
      name: "Effect.forEach with { concurrency: 'unbounded' } is matched too",
      code: `export const g2 = Effect.forEach(emails, send, { concurrency: 'unbounded', discard: true })`,
      errors: [{ messageId: 'unboundedConcurrency' }],
    },
    {
      name: 'unbounded concurrency reports WITHOUT any Effect boundary wrapper',
      code: `const inner = () => Effect.all(rows.map(load), { concurrency: 'unbounded' }); export const g3 = inner`,
      errors: [{ messageId: 'unboundedConcurrency' }],
    },

    // ---- the fixed-width exemption's four edges ------------------------------
    // Exempting a shape is only safe if the shape's boundary is pinned; each of
    // these is a way the width goes emergent again while still LOOKING literal.
    {
      // The load-bearing one. A spread is exactly how the emergent width comes
      // back, and the exemption must not read the outer brackets as a ceiling.
      name: "a spread inside the literal restores the emergent width under 'unbounded'",
      code: `export const g4 = Effect.all([...rows.map(load)], { concurrency: 'unbounded' })`,
      errors: [{ messageId: 'unboundedConcurrency' }],
    },
    {
      name: 'a spread among fixed elements is still a spread',
      code: `export const g5 = Effect.all([ea, ...rest], { concurrency: 'unbounded' })`,
      errors: [{ messageId: 'unboundedConcurrency' }],
    },
    {
      name: 'a non-literal collection has no width to read at the call site',
      code: `export const g6 = Effect.all(effects, { concurrency: 'unbounded' })`,
      errors: [{ messageId: 'unboundedConcurrency' }],
    },
    {
      // `Effect.allWith` is data-last: argument 0 is the OPTIONS object, so
      // there is no collection at the call site to count. It must not be
      // exempted by an argument-0 test that happens to look at the wrong node.
      name: 'Effect.allWith is data-last, so it is never fixed-width at the call site',
      code: `export const g7 = pipe(effects, Effect.allWith({ concurrency: 'unbounded' }))`,
      errors: [{ messageId: 'unboundedConcurrency' }],
    },
    {
      // The exemption is about a length you can COUNT. An object record's
      // width is readable too, but it is a second shape with no measured site
      // behind it, so it is deliberately left reporting rather than guessed at.
      name: 'an ObjectExpression record is deliberately NOT exempt',
      code: `export const g8 = Effect.all({ a: ea, b: eb }, { concurrency: 'unbounded' })`,
      errors: [{ messageId: 'unboundedConcurrency' }],
    },
    {
      name: 'the failure shape: Promise.all in the try callback of Effect.tryPromise',
      code: `export const a = Effect.tryPromise({ try: async () => Promise.all(names.map(query)), catch: () => e })`,
      errors: violation,
    },
    {
      name: 'Effect.promise with a direct callback',
      code: `export const b = Effect.promise(() => Promise.all(names.map(query)))`,
      errors: violation,
    },
    {
      name: 'nested arbitrarily deep inside the try callback (e.g. inside db.transaction)',
      code: `export const c = Effect.tryPromise({ try: () => db.transaction(async (tx) => Promise.all(names.map(query))), catch: () => e })`,
      errors: violation,
    },
    {
      name: 'one hop: helper in the same module called from inside the boundary',
      code: `
            const helper = async () => Promise.all(names.map(query))
            export const d = Effect.tryPromise({ try: () => helper(), catch: () => e })
          `,
      errors: violation,
    },
    {
      name: 'the helper may be declared AFTER the boundary that feeds it',
      code: `
            export const d = Effect.tryPromise({ try: () => helper(), catch: () => e })
            const helper = async () => Promise.all(names.map(query))
          `,
      errors: violation,
    },
    {
      name: 'Promise.allSettled fans out just as widely',
      code: `export const e2 = Effect.promise(() => Promise.allSettled(names.map(query)))`,
      errors: violation,
    },
    {
      name: 'opt-in `boundaries` closes the repository `wrap` blind spot',
      code: `export const w = wrap(async () => Promise.all(names.map(query)))`,
      options: [{ boundaries: ['wrap', 'dbEffect'] }],
      errors: violation,
    },
    {
      name: '`dbEffect`, the other half of the repository boundary, is matched too',
      code: `export const w = dbEffect(toError, async () => Promise.all(names.map(query)))`,
      options: [{ boundaries: ['wrap', 'dbEffect'] }],
      errors: violation,
    },
    {
      name: 'a `wrap` boundary catches a fan-out nested arbitrarily deep inside it',
      code: `export const w = wrap(async () => db.transaction(async (tx) => Promise.all(names.map(query))))`,
      options: [{ boundaries: ['wrap', 'dbEffect'] }],
      errors: violation,
    },
    {
      name: 'one hop from a `wrap` boundary: the extracted repository `*Impl` helper',
      code: `
            const insertManyImpl = async (rows) => Promise.all(rows.map(insertOne))
            export const r = { insertMany: (rows) => wrap(() => insertManyImpl(rows)) }
          `,
      options: [{ boundaries: ['wrap', 'dbEffect'] }],
      errors: violation,
    },
    {
      name: 'both `Effect.*` and the opt-in boundaries stay live in the same module',
      code: `
            export const a = Effect.promise(() => Promise.all(names.map(query)))
            export const b = wrap(async () => Promise.all(names.map(query)))
          `,
      options: [{ boundaries: ['wrap', 'dbEffect'] }],
      errors: [{ messageId: 'unboundedFanout' }, { messageId: 'unboundedFanout' }],
    },

    // ---- runner mode (Effect -> Promise) -----------------------------------

    {
      // Site A of that failure, verbatim in shape:
      // `isFileKeyReferencedElsewhere` in `record-delete-handlers.ts`.
      name: 'the OTHER arrow: Promise.all over direct runner calls',
      code: `export const f = async () => Promise.all(names.map((n) => runTableProgram(program(n))))`,
      options: runnerOptions,
      errors: runnerViolation,
    },
    {
      // Site B of the same failure — the OUTER half, which names no runner at
      // all. Without this hop the detector reports 30 of the 419 queries and
      // declares the class closed.
      name: 'one hop: the Promise.all callback calls a same-module helper that runs an Effect',
      code: `
            const isReferenced = async (key) => Promise.all(fields.map((f) => runTableProgram(q(f, key))))
            export const purge = async (keys) => Promise.all(keys.map(async (k) => isReferenced(k)))
          `,
      options: runnerOptions,
      errors: [{ messageId: 'unboundedRunnerFanout' }, { messageId: 'unboundedRunnerFanout' }],
    },
    {
      name: 'the helper may be declared AFTER the fan-out that calls it',
      code: `
            export const purge = async (keys) => Promise.all(keys.map((k) => isReferenced(k)))
            const isReferenced = async (key) => runTableProgram(q(key))
          `,
      options: runnerOptions,
      errors: runnerViolation,
    },
    {
      name: 'a bare Effect.runPromise is a runner with no `runners` entry at all',
      code: `export const f = async () => Promise.all(refs.map((r) => Effect.runPromise(program(r))))`,
      options: [{ runners: [] }],
      errors: runnerViolation,
    },
    {
      name: 'Effect.runPromiseExit counts as a runner',
      code: `export const f = async () => Promise.all(refs.map((r) => Effect.runPromiseExit(program(r))))`,
      options: [{ runners: [] }],
      errors: runnerViolation,
    },
    {
      name: 'the curried Effect.runPromiseWith(runtime)(program) shape is matched',
      code: `export const f = async () => Promise.all(refs.map((r) => Effect.runPromiseWith(rt)(program(r))))`,
      options: [{ runners: [] }],
      errors: runnerViolation,
    },
    {
      name: 'Promise.allSettled over runners fans out just as widely',
      code: `export const f = async () => Promise.allSettled(names.map((n) => runTableProgram(program(n))))`,
      options: runnerOptions,
      errors: runnerViolation,
    },
    {
      // The exemption is a SHAPE rule, not a size threshold: a spread puts the
      // emergent width straight back, so the literal buys nothing.
      name: 'a spread inside the array literal restores the emergent width',
      code: `export const f = async () => Promise.all([...names.map((n) => runTableProgram(program(n)))])`,
      options: runnerOptions,
      errors: runnerViolation,
    },
    {
      name: 'a runner nested deep inside the fan-out callback still reports',
      code: `export const f = async () => Promise.all(names.map(async (n) => { const x = await runTableProgram(program(n)); return x }))`,
      options: runnerOptions,
      errors: runnerViolation,
    },
    {
      // One site, one report: a Promise.all that satisfies BOTH the boundary
      // matcher and the runner matcher must not double-report, or the rule
      // becomes noisier than the hazard it describes.
      name: 'a site matching BOTH modes reports once, as a boundary violation',
      code: `export const f = Effect.promise(() => Promise.all(names.map((n) => runTableProgram(program(n)))))`,
      options: runnerOptions,
      errors: violation,
    },

    // ---- imported-specifier shape (a runner two modules away) --------------

    {
      // The two-hop shape: the fan-out calls a same-module helper whose runner
      // arrives through a DYNAMIC import two modules away, past every prior
      // resolution step.
      name: 'ground truth: dynamic `await import` of a runner module, one same-module hop',
      code: `
            const resolveUserRole = async (userId) => {
              const { getUserRole } = await import('@/application/use-cases/tables/user-role')
              return getUserRole(userId)
            }
            export const dropAdminUsers = async (entries) =>
              Promise.all(entries.map((entry) => resolveUserRole(entry.userId)))
          `,
      options: runnerModuleOptions,
      errors: runnerViolation,
    },
    {
      name: 'a statically imported binding from a runner module, called directly',
      code: `
            import { getUserRole } from '@/application/use-cases/tables/user-role'
            export const f = async (ids) => Promise.all(ids.map((id) => getUserRole(id)))
          `,
      options: runnerModuleOptions,
      errors: runnerViolation,
    },
    {
      name: 'a statically imported binding reached through a same-module hop',
      code: `
            import { getUserRole } from '@/application/use-cases/tables/user-role'
            const resolve = async (id) => getUserRole(id)
            export const f = async (ids) => Promise.all(ids.map((id) => resolve(id)))
          `,
      options: runnerModuleOptions,
      errors: runnerViolation,
    },
    {
      // A namespace binding is CALLED differently (`mod.fn()` not `fn()`), so
      // it needs its own matcher. This spelling is live in
      // `api/routes/auth.ts`, one edit away from being a fan-out.
      name: 'a namespace binding from a dynamic import: `mod.getUserRole(id)`',
      code: `
            const resolve = async (id) => {
              const mod = await import('@/application/use-cases/tables/user-role')
              return mod.getUserRole(id)
            }
            export const f = async (ids) => Promise.all(ids.map((id) => resolve(id)))
          `,
      options: runnerModuleOptions,
      errors: runnerViolation,
    },
    {
      name: 'a `import * as ns` namespace binding from a runner module',
      code: `
            import * as userRole from '@/application/use-cases/tables/user-role'
            export const f = async (ids) => Promise.all(ids.map((id) => userRole.getUserRole(id)))
          `,
      options: runnerModuleOptions,
      errors: runnerViolation,
    },

    // ---- transitive same-module hops ---------------------------------------

    {
      // A chain (`Promise.all` -> `executeToolCall` -> `executeQuery` -> runner):
      // the hop is a fixed point over same-module names, not one step.
      name: 'a runner two same-module hops away, through a helper that calls a helper',
      code: `
            const inner = async (id) => runTableProgram(program(id))
            const outer = async (id) => inner(id)
            export const f = async (ids) => Promise.all(ids.map((id) => outer(id)))
          `,
      options: runnerOptions,
      errors: runnerViolation,
    },
    {
      name: 'the transitive hop composes with the imported-specifier shape',
      code: `
            import { getUserRole } from '@/application/use-cases/tables/user-role'
            const inner = async (id) => getUserRole(id)
            const outer = async (id) => inner(id)
            export const f = async (ids) => Promise.all(ids.map((id) => outer(id)))
          `,
      options: runnerModuleOptions,
      errors: runnerViolation,
    },
  ],
})
