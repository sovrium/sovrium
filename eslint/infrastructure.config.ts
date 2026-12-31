/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { Linter } from 'eslint'

/**
 * The two removed validation packages, banned by exact specifier.
 *
 * WHY THIS IS A SHARED CONST AND NOT ONE REPO-WIDE RULE
 *
 * `no-restricted-imports` is declared by several blocks below, each for its own
 * layer-purity reason, and ESLint flat-config does not merge same-named rules
 * across blocks matching the same file — the later block wins OUTRIGHT.
 * Measured: a `src/**` block banning `zod`, placed FIRST, is erased for every
 * file a later block also matches; only the later block's Effect ban fires. So
 * a single repo-wide entry is not available, and reaching for one would
 * silently disarm the ban in every layer that carries an Effect rule. What was
 * genuinely duplicated is the MESSAGE, and that is centralised here.
 *
 * WHY THE BAN IS NOT DEAD NOW THAT THE PACKAGES ARE UNINSTALLED
 *
 * Also measured: a file importing `zod` and `@hono/zod-validator` from a tree
 * these entries do not cover reports NOTHING about either — an unresolved
 * specifier raises no `import/no-unresolved` here. This rule is the only thing
 * standing between `src/` and a re-added Zod, so it is a live re-introduction
 * guard rather than a historical note.
 */
const REMOVED_VALIDATION_PACKAGES = [
  {
    name: 'zod',
    message:
      'Zod is BANNED in src/ — the whole tree is on Effect Schema. The package is no longer installed; this rule is what keeps it from coming back one import at a time. `@hono/zod-openapi` remains, as the OpenAPI document GENERATOR only, and is confined to `src/presentation/api/openapi/` and `openapi-schema.ts`.',
  },
  {
    name: '@hono/zod-validator',
    message:
      '`@hono/zod-validator` is BANNED in src/ — route validation goes through its Effect Schema counterpart, `effectValidator` (`src/presentation/api/runtime/effect-validator.ts`). The package is no longer installed; this rule is what keeps it from coming back.',
  },
]

/**
 * Gate 3 of the shadcn parity migration (ADR-045): the
 * dependency ALLOW-LIST, expressed as the bans around it. Listed, never
 * wildcarded beyond a scope, and spread into EVERY block for the reason
 * {@link REMOVED_VALIDATION_PACKAGES} gives.
 *
 * - `@radix-ui/*` — Base UI is the primitive layer. cmdk pulls Radix in
 *   transitively and never by name. The lockfile half lives in
 *   `scripts/drift/check-shadcn-dependency-allow-list.ts`.
 * - `cn` — the npm package of that name. Sovrium's `cn` is `class-merge.ts`.
 * - `date-fns` — react-day-picker's dependency; Sovrium date logic stays on
 *   Effect `DateTime`. The react-day-picker wrapper
 *   (`src/presentation/islands/parts/day-picker.tsx`) has the one exception,
 *   in the lifting block after C2.
 * - `@tanstack/react-virtual` — adopted for the sheet island only (ADR-063 D1),
 *   which lifts this ban for `src/presentation/islands/sheet/**` in a block of
 *   its own (a block over no file fails ESLint Files Liveness). Everywhere else
 *   the ban stands.
 *
 * Correct whether or not a package is installed: an unresolved specifier
 * raises nothing on its own (see above), so the ban is the guard either way.
 */
export const SHADCN_BANNED_PATHS: readonly { readonly name: string; readonly message: string }[] = [
  {
    name: 'cn',
    message:
      "The `cn` npm package is banned (ADR-045 gate 3). Merge classes with Sovrium's own `cn` from `src/presentation/design/class-merge.ts`.",
  },
  {
    name: 'date-fns',
    message:
      '`date-fns` is reserved for the react-day-picker wrapper (`src/presentation/islands/parts/day-picker.tsx`), the one exception (ADR-045 gate 3). Sovrium date logic uses Effect `DateTime`.',
  },
  {
    name: '@tanstack/react-virtual',
    message:
      '`@tanstack/react-virtual` is confined to the sheet island, `src/presentation/islands/sheet/` (ADR-063 D1), reached only through its lazy entry. Elsewhere, infinite scroll pages through the offset feed.',
  },
]

export const SHADCN_BANNED_PATTERNS: readonly {
  readonly group: readonly string[]
  readonly message: string
}[] = [
  {
    group: ['@radix-ui/*'],
    message:
      '`@radix-ui/*` is banned: Base UI is the primitive layer (ADR-045 gate 3). cmdk brings Radix transitively and never by name; its wrapper gets the one exception when it lands.',
  },
  {
    group: ['date-fns/*'],
    message:
      '`date-fns` is reserved for the react-day-picker wrapper (`src/presentation/islands/parts/day-picker.tsx`), the one exception (ADR-045 gate 3).',
  },
]

/**
 * ADR-046 D7: `effect/ai` and every `effect/ai/*` module are confined to
 * `src/infrastructure/ai/`, as are the `@effect/ai-*` provider packages and
 * their subpaths, behind the `AiService` port. The subpath globs are not
 * decoration: the AI tree imports per module (`effect/ai/LanguageModel`), so a
 * ban on the bare index alone would let any other layer do the same.
 *
 * Spread into EVERY block for the reason {@link REMOVED_VALIDATION_PACKAGES}
 * gives; the AI adapter tree gets its one lifting block after C2.
 *
 * WHY A LINT RULE WHEN EFFECT DIAGNOSTICS ALREADY GUARDS THE MODULES
 *
 * `tsconfig.tsgo.json` allows `unstableApiUsage` for these modules only under
 * `src/infrastructure/ai/**`, and Effect Diagnostics fails it everywhere else.
 * That diagnostic fires on a USE of an `@stability unstable` symbol, never on
 * the import, so three shapes pass it:
 *
 *  - a type-only import (`import type { LanguageModel } from 'effect/ai'`) —
 *    exactly how an unstable type leaks into a port or a use-case's `R`;
 *  - a re-export (`export { LanguageModel } from 'effect/ai'`), which launders
 *    the module through a Sovrium path the diagnostic then never sees;
 *  - a value import that is passed around but never called.
 *
 * This rule refuses the import itself, in the editor, per file. The diagnostic
 * stays the backstop for `scripts/` and `specs/`, which this config does not
 * cover, and for test files, where `eslint/testing.config.ts` re-declares
 * `no-restricted-imports` last.
 */
export const UNSTABLE_AI_PATTERNS: readonly {
  readonly group: readonly string[]
  readonly message: string
}[] = [
  {
    group: ['effect/ai', 'effect/ai/*', '@effect/ai-*', '@effect/ai-*/*'],
    message:
      "`effect/ai` and the `@effect/ai-*` providers are unstable upstream APIs, confined to `src/infrastructure/ai/` (ADR-046 D7). Call the model through the `AiService` port (`@/application/ports/services/ai-service`), whose types are Sovrium's; an agent loop goes through `runAgentTurn` in `src/application/use-cases/agents/agent-runtime.ts`.",
  },
]

/**
 * ADR-066 D1 and D2: the sign-in protocol packages, each confined to its one
 * adapter. `ldapts` belongs to the LDAP directory adapter
 * (`src/infrastructure/auth/ldap/`), `@noble/curves` and `@noble/hashes` to the
 * Ethereum signature adapter (`src/infrastructure/auth/wallet/`). Neither may
 * reach an island, a use-case or another adapter.
 *
 * Spread into EVERY block for the reason {@link REMOVED_VALIDATION_PACKAGES}
 * gives. Each adapter gets its lifting block after C2 in the commit that
 * creates its first file, never before: a block whose `files` match nothing
 * fails ESLint Files Liveness. Until then the ban holds everywhere, which is
 * correct whether or not the packages are installed.
 */
export const CONFINED_AUTH_PROTOCOL_PATTERNS: readonly {
  readonly group: readonly string[]
  readonly message: string
}[] = [
  {
    group: ['ldapts', 'ldapts/*'],
    message:
      '`ldapts` is confined to the LDAP directory adapter, `src/infrastructure/auth/ldap/` (ADR-066 D1). Reach the directory through the `LdapDirectory` port.',
  },
  {
    group: ['@noble/curves', '@noble/curves/*', '@noble/hashes', '@noble/hashes/*'],
    message:
      '`@noble/curves` and `@noble/hashes` are confined to the Ethereum signature adapter, `src/infrastructure/auth/wallet/` (ADR-066 D2). Ed25519 goes through `src/domain/kernel/identity/ed25519.ts`.',
  },
]

/**
 * ADR-061 D6 and DEC-1552 part 2a: `postal-mime`, the raw-message parser of the
 * email trigger, is confined to the inbound-mail adapter under
 * `src/infrastructure/`. A message is untrusted input: the rest of the engine
 * receives the adapter's decoded, bounded shape, never the parser, and no
 * island may reach it.
 *
 * Banned in EVERY block, the same staging as
 * {@link CONFINED_AUTH_PROTOCOL_PATTERNS}: the adapter's lifting block lands
 * after C2 in the commit that creates the adapter's first file, never before,
 * because a block whose `files` match nothing fails ESLint Files Liveness.
 */
export const CONFINED_INBOUND_MAIL_PATTERNS: readonly {
  readonly group: readonly string[]
  readonly message: string
}[] = [
  {
    group: ['postal-mime', 'postal-mime/*'],
    message:
      '`postal-mime` is confined to the inbound-mail adapter in `src/infrastructure/` (ADR-061 D6, DEC-1552). Parse a received message there and hand the rest of the engine its decoded, bounded shape.',
  },
]

/**
 * The `src/` trees whose job is side effects, where the whole `functional/*`
 * family is switched off (see the block that consumes it). Domain and
 * application are deliberately absent.
 */
export const IMPERATIVE_ZONES: readonly string[] = [
  'src/infrastructure/**/*.{ts,tsx}',
  'src/cli/**/*.{ts,tsx}',
  'src/presentation/api/**/*.{ts,tsx}',
  'src/presentation/islands/**/*.{ts,tsx}',
  'src/index.ts',
]

/** Every `functional/*` rule `eslint/functional.config.ts` arms. */
export const FUNCTIONAL_RULES: readonly string[] = [
  'functional/prefer-immutable-types',
  'functional/no-let',
  'functional/immutable-data',
  'functional/no-throw-statements',
  'functional/no-loop-statements',
  'functional/no-expression-statements',
]

export default [
  // ---------------------------------------------------------------------------
  // Functional rules scoped BY LAYER
  //
  // `eslint/functional.config.ts` arms the FP rule set for all of `src/`. The
  // rules earn their keep where code is a pure transformation — the domain
  // models and the application use-cases, which keep EVERY rule. In the zones
  // whose JOB is side effects they produce `eslint-disable … functional/*`
  // comments instead of better code, and they push code into worse shapes to
  // dodge a loop or a push: `reduce<Promise<…>>` standing in for a sequential
  // `for`, O(n²) `[...acc, x]` accumulation standing in for `push`.
  //
  // So the whole `functional/*` family is OFF in IMPERATIVE_ZONES:
  //
  // - `src/infrastructure/**` — adapters: drivers, table queries, the server's
  //   route setup, Better Auth, telemetry. Third-party mutable types, I/O
  //   statements, cursor loops and `throw` inside promise-based library hooks.
  // - `src/cli/**` — the CLI runtime: process lifecycle, signal handlers,
  //   terminal output.
  // - `src/presentation/api/**` — Hono route handlers (`c.header(...)`,
  //   `c.status(...)` are statements by nature).
  // - `src/presentation/islands/**` — client React: DOM, refs, event handlers.
  // - `src/index.ts` — the library entry's composition root: boot, provisioning,
  //   and the Promise API that re-throws a refusal to its caller.
  //
  // The discipline that matters in those zones is carried by the Effect rules
  // (`eslint/effect-invariants.config.ts`), the manual immutability selectors
  // and the security rules, none of which this block touches.
  //
  // `src/presentation/render/**` (server-rendered components, mostly pure) keeps
  // every rule but `no-expression-statements`.
  //
  // These blocks sit HERE, not in `functional.config.ts`, because flat config is
  // last-write-wins per rule and `ui-components.config.ts` re-declares several of
  // these rules for `src/presentation/**` after `functional.config.ts`; this file
  // is composed after it, so these blocks are the final word.
  {
    files: [...IMPERATIVE_ZONES],
    rules: Object.fromEntries(FUNCTIONAL_RULES.map((rule) => [rule, 'off'])),
  },
  {
    files: ['src/presentation/render/**/*.{ts,tsx}'],
    rules: {
      'functional/no-expression-statements': 'off',
    },
  },

  // ---------------------------------------------------------------------------
  // Layer-purity import restrictions (`no-restricted-imports`)
  //
  // ESLint flat-config does NOT merge same-named rules across blocks that match
  // the same file — the later block wins. To restore the documented domain-layer
  // Effect ban AND the project-wide Zod ban, the rules are split by selector
  // into non-overlapping blocks below. Each block sets the full
  // `paths`/`patterns` list it needs; no file is matched by more than one
  // block's `no-restricted-imports`. EVERY block therefore has to restate
  // `...REMOVED_VALIDATION_PACKAGES` — see that const's header for why a single
  // repo-wide entry is not available.
  //
  // - Block A: src/domain/** EXCEPT src/domain/models/api/**
  //     → Effect runtime banned (Effect, Context, Layer, pipe, flow)
  //     → Zod + @hono/zod-validator banned
  // - Block A2: the four src/domain/models/app/** files carrying a default
  //     → `Effect` allowed; Context/Layer/pipe/flow and the packages stay banned
  // - Block B: src/domain/models/api/**
  //     → Effect runtime banned (api wire-format files have no business
  //       carrying Effect programs)
  //     → Zod + @hono/zod-validator banned here too — the wire schemas ARE
  //       Effect Schema
  // - Block B2: src/domain/models/api/schema-defaults.ts (ONE file)
  //     → `Effect` allowed, for `Effect.succeed(<literal>)` behind the
  //       `withDefault` helper — Effect 4 has no value-taking way to spell a
  //       schema default. Context/Layer/pipe/flow and the packages stay banned.
  // - Block C1: src/application/**
  //     → Effect runtime ALLOWED (use-cases ARE Effect programs)
  //     → Zod + @hono/zod-validator banned (use Effect Schema instead)
  //     → the `@/infrastructure/database` barrel banned (see below)
  // - Block C2: src/** EXCEPT src/domain/**, src/application/**
  //     → in practice src/infrastructure/**, src/presentation/** and src/cli/**
  //     → Effect runtime ALLOWED
  //     → Zod + @hono/zod-validator banned (use Effect Schema instead)
  // - After C2, the lifting blocks: each restates C2 minus ONE ban, for one
  //     tree — the react-day-picker wrapper (`date-fns`) and
  //     src/infrastructure/ai/** (`effect/ai`, `@effect/ai-*`, ADR-046 D7)
  //
  // Every block, A to the lifting blocks, also carries the shadcn allow-list
  // bans, CONFINED_AUTH_PROTOCOL_PATTERNS, CONFINED_INBOUND_MAIL_PATTERNS and
  // UNSTABLE_AI_PATTERNS (minus what a lifting block lifts).
  //
  // This map is not self-verifying: a claim here is only true if the block below
  // restates it, so change both or neither.
  //
  // C1 and C2 are separate so the application layer can carry ONE extra path ban
  // that infrastructure must not carry: `@/infrastructure/database`, whose barrel
  // exports the live `db` proxy. `eslint-plugin-boundaries` matches by directory
  // and so cannot tell a `*-repository-live` Layer import from a raw-handle
  // import — both are `infrastructure-database` — and use-cases legitimately need
  // the former. Only a specifier-precise rule can close the gap, and this is it.
  // See the APPLICATION_INFRASTRUCTURE_ALLOWLIST comment in
  // `eslint/boundaries.config.ts` for how the two mechanisms divide the work.
  //
  // src/presentation/** falls into Block C2 and so carries the Zod ban like
  // everything else: the route validator is `effectValidator`. Effect stays
  // allowed there (Effect.runPromise at HTTP boundaries), and presentation still
  // legitimately imports the database barrel as a composition root
  // (`DatabaseLive` in route effect-runners), which is why the barrel ban cannot
  // live in a `src/**`-wide block.
  //
  // Do NOT add a blanket `'no-restricted-imports': 'off'` anywhere — that
  // would silently disable the Effect ban here AND the runSync ban from
  // typescript.config.ts.
  // ---------------------------------------------------------------------------

  // Block A — Pure domain layer
  // ALLOWED: Schema from 'effect' (no side effects)
  // FORBIDDEN: Effect runtime (Effect, Context, Layer) AND Zod
  {
    files: ['src/domain/**/*.ts'],
    ignores: ['src/domain/models/api/**/*.{ts,tsx}'], // covered by Block B
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'effect',
              importNames: ['Effect', 'Context', 'Layer', 'pipe', 'flow'],
              message:
                'Domain layer must be pure - no Effect programs (Effect, Context, Layer) allowed. Use Effect in Application layer (use-cases) for side effects and orchestration. ALLOWED: Schema for validation. See docs/architecture/layer-based-architecture/08-layer-3-domain-layer-business-logic.md',
            },
            ...REMOVED_VALIDATION_PACKAGES,
            ...SHADCN_BANNED_PATHS,
          ],
          patterns: [
            ...SHADCN_BANNED_PATTERNS,
            ...CONFINED_AUTH_PROTOCOL_PATTERNS,
            ...CONFINED_INBOUND_MAIL_PATTERNS,
            ...UNSTABLE_AI_PATTERNS,
            {
              group: ['effect/Effect', 'effect/Context', 'effect/Layer'],
              message:
                'Domain layer must be pure - no Effect programs allowed. Use Effect in Application layer. See docs/architecture/layer-based-architecture/08-layer-3-domain-layer-business-logic.md',
            },
          ],
        },
      ],
    },
  },

  // Block A2 — the four schema files that carry a DECODING DEFAULT
  //
  // Effect 4 forces this. v3 spelled a schema default
  // `Schema.optionalWith(S, { default: () => X })` — a thunk, no Effect. Every
  // v4 replacement takes an **Effect**: `withDecodingDefaultKey`,
  // `withDecodingDefault`, `withDecodingDefaultTypeKey` and
  // `withDecodingDefaultType` all declare
  // `defaultValue: Effect.Effect<…>` (`node_modules/effect/dist/Schema.d.ts:4580,
  // 4612). There is no value-taking variant. So a domain schema cannot
  // express "this key defaults to X" without naming `Effect`.
  //
  // The exception is kept as narrow as it can usefully be:
  //
  //   - an EXPLICIT four-path list rather than a subtree glob, so adding a fifth
  //     default is a conscious edit to this file rather than something that
  //     happens by itself. That friction IS the control. It cuts both ways: a
  //     file that stops naming `Effect` leaves the list in the same change-set, and
  //     `infrastructure.config.test.ts` fails on a listed file that no longer
  //     imports `Effect`, so the exception cannot outlive its reason.
  //   - every use in these files is `Effect.succeed(<literal>)` — a pure value
  //     constructor describing a default, not a program performing I/O. The
  //     spirit of the domain-purity rule is intact; only its spelling had to
  //     move.
  //   - `Context` and `Layer` stay banned, and the deep-import `patterns` ban is
  //     restated verbatim, so nothing else about the layer loosens.
  //
  // Recorded in `docs/architecture/decisions/026-effect-4-migration.md` as a
  // consequence of the migration.
  {
    files: [
      'src/domain/models/app/automations/actions/ref.ts',
      'src/domain/models/app/pages/components/component-types/content/code-element.ts',
      'src/domain/models/app/pages/components/component-types/display/timeline/schema.ts',
      'src/domain/models/app/tables/fields/field-types/relational/relationship-field.ts',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'effect',
              // `Effect` omitted — see the block comment. Everything else stands.
              importNames: ['Context', 'Layer', 'pipe', 'flow'],
              message:
                'Domain layer must be pure - no Context/Layer allowed. `Effect` is permitted in THIS file only, and only as `Effect.succeed(<literal>)` for a Schema decoding default, which Effect 4 has no value-taking form for.',
            },
            ...REMOVED_VALIDATION_PACKAGES,
            ...SHADCN_BANNED_PATHS,
          ],
          patterns: [
            ...SHADCN_BANNED_PATTERNS,
            ...CONFINED_AUTH_PROTOCOL_PATTERNS,
            ...CONFINED_INBOUND_MAIL_PATTERNS,
            ...UNSTABLE_AI_PATTERNS,
            {
              group: ['effect/Context', 'effect/Layer'],
              message:
                'Domain layer must be pure - no Context/Layer allowed. Use them in the Application layer.',
            },
          ],
        },
      ],
    },
  },

  // Block B — Domain api/ wire-format
  // ALLOWED: Schema from 'effect' (these ARE the wire schemas)
  // FORBIDDEN: Effect runtime
  {
    files: ['src/domain/models/api/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'effect',
              importNames: ['Effect', 'Context', 'Layer', 'pipe', 'flow'],
              message:
                'API wire-format files in src/domain/models/api/ must remain pure schema definitions - no Effect runtime allowed. Use Effect at the route boundary in src/presentation/api/<slug>/ instead.',
            },
            ...REMOVED_VALIDATION_PACKAGES,
            ...SHADCN_BANNED_PATHS,
          ],
          patterns: [
            ...SHADCN_BANNED_PATTERNS,
            ...CONFINED_AUTH_PROTOCOL_PATTERNS,
            ...CONFINED_INBOUND_MAIL_PATTERNS,
            ...UNSTABLE_AI_PATTERNS,
            {
              group: ['effect/Effect', 'effect/Context', 'effect/Layer'],
              message:
                'API wire-format files must remain pure schema definitions - no Effect runtime allowed.',
            },
          ],
        },
      ],
    },
  },

  // Block B2 — the ONE sanctioned Effect bridge inside api/
  //
  // Same shape and same reasoning as Block A2 next door, applied to the
  // wire-format tree, and narrowed from A2's four files to exactly one.
  //
  // WHAT FORCES IT
  //
  // Zod spells a wire default `z.string().default('anon')`. Effect 4 has no
  // value-taking equivalent: `withDecodingDefaultKey`, `withDecodingDefault`,
  // `withDecodingDefaultTypeKey` and `withDecodingDefaultType` all declare
  // `defaultValue: Effect.Effect<…>` and accept nothing else — a plain value
  // and a thunk both fail at runtime with "Sync adapter can only throw schema
  // errors". So the Zod -> Effect Schema migration cannot express a default in
  // this directory without naming `Effect`, and Block B bans that name.
  //
  // WHY THE BAN IS NOT SIMPLY WIDENED
  //
  // Block B's intent is that wire-format files carry no Effect PROGRAMS — no
  // DI, no Layers, no effectful flows reaching a route boundary.
  // `Effect.succeed(<literal>)` is not a program; it is v4's spelling of a
  // value. The intent therefore survives intact, and the smallest change that
  // preserves it is to confine the import rather than to relax the rule for
  // every file that carries a default. Every other file keeps the FULL Block B
  // ban and writes `withDefault(x)`, which reads as what it means.
  //
  // WHY ONE FILE AND NOT A SUBTREE GLOB
  //
  // A glob like `combinators/**` would let a sixth, seventh and eighth Effect
  // import appear without anyone deciding to allow them. An explicit single
  // path makes widening a conscious edit to THIS file. That friction is the
  // control, exactly as recorded in Block A2.
  //
  // WHY IT IS NOT A `sovrium/*` CUSTOM RULE
  //
  // The alternative considered was a custom rule allowing `Effect` in
  // `models/api/**` only when every use is `Effect.succeed(<literal>)`. It was
  // rejected as more code for less isolation: the flat-config override below
  // collides with nothing (verified — see `infrastructure.config.test.ts`,
  // which resolves the real `eslint.config.ts` for these paths), and confining
  // the import to one reviewable file is a stronger guarantee than pattern-
  // matching its shape across the whole tree. `Context`, `Layer`, `pipe` and
  // `flow` stay banned even here, and the deep-import ban is restated.
  //
  // ORDERING NOTE: flat config does not merge same-named rules, so this block
  // wins for its one path only because it is declared AFTER Block B. Moving it
  // above Block B silently disables it. Nothing later in `eslint.config.ts`
  // re-declares `no-restricted-imports` for a non-test file under `src/domain/`
  // — `eslint/testing.config.ts` does, but only for `src/**/*.test.ts`, which
  // is why the co-located test file is NOT a valid probe for this rule.
  {
    files: ['src/domain/models/api/schema-defaults.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'effect',
              // `Effect` omitted — see the block comment. Everything else stands.
              importNames: ['Context', 'Layer', 'pipe', 'flow'],
              message:
                'API wire-format files must remain pure schema definitions - no Context/Layer allowed. `Effect` is permitted in THIS file only, and only as `Effect.succeed(<literal>)` behind the `withDefault` helper, which Effect 4 has no value-taking form for.',
            },
            ...REMOVED_VALIDATION_PACKAGES,
            ...SHADCN_BANNED_PATHS,
          ],
          patterns: [
            ...SHADCN_BANNED_PATTERNS,
            ...CONFINED_AUTH_PROTOCOL_PATTERNS,
            ...CONFINED_INBOUND_MAIL_PATTERNS,
            ...UNSTABLE_AI_PATTERNS,
            {
              group: ['effect/Context', 'effect/Layer'],
              message:
                'API wire-format files must remain pure schema definitions - no Context/Layer allowed.',
            },
          ],
        },
      ],
    },
  },

  // Block C1 — Application layer
  // ALLOWED: Effect runtime
  // FORBIDDEN: Zod (use Effect Schema), the `@/infrastructure/database` barrel,
  // and the deep-path behaviour modules listed in the last pattern
  {
    files: ['src/application/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            ...REMOVED_VALIDATION_PACKAGES,
            ...SHADCN_BANNED_PATHS,
            {
              // The barrel re-exports the live `db` proxy (and `getDb`), so
              // importing it hands a use-case a raw query builder. That is the
              // one thing the application-layer boundary is meant to stop:
              // depending on infrastructure for BEHAVIOUR rather than through a
              // port. Naming an infrastructure *Layer* at a composition seam
              // (`Effect.provide(XRepositoryLive)`) stays allowed — those live on
              // deep paths, not on this barrel.
              name: '@/infrastructure/database',
              message:
                'The `@/infrastructure/database` barrel exports the live `db` handle — an application use-case must not hold one. Depend on a port in `src/application/ports/repositories/` and provide its `*-repository-live` Layer at the composition seam instead. If no port covers your query, add a method to the closest existing port (53 exist) rather than reaching for `db`. See docs/architecture/layer-based-architecture.md#enforcement.',
            },
          ],
          patterns: [
            ...SHADCN_BANNED_PATTERNS,
            ...CONFINED_AUTH_PROTOCOL_PATTERNS,
            ...CONFINED_INBOUND_MAIL_PATTERNS,
            ...UNSTABLE_AI_PATTERNS,
            {
              // Same handle, imported one level deeper. `db-bun` is where `db` / `getDb` /
              // `getPgDb` are actually defined, so the ban names both.
              group: ['@/infrastructure/database/drizzle/db-bun'],
              message:
                'Do not import the Drizzle client factory (`db` / `getDb` / `getPgDb`) into the application layer — depend on a repository port instead. See docs/architecture/layer-based-architecture.md#enforcement.',
            },
            {
              // The behaviour modules on deep paths that `boundaries` cannot
              // tell from a Layer, because they share its directory: the query
              // modules, the migrator, the auth engine factory, the stores and
              // the outbound clients. Each one has its port in
              // `src/application/ports/`. A `*-repository-live` Layer named at a
              // composition seam is still allowed; these are not Layers.
              group: [
                '@/infrastructure/database/table-queries/**',
                '@/infrastructure/database/ai-compute-*',
                '@/infrastructure/database/drizzle/migrate',
                '@/infrastructure/auth/better-auth/auth',
                '@/infrastructure/auth/better-auth/*-queries',
                '@/infrastructure/audit-log/drizzle-store',
                '@/infrastructure/email/email-service',
                '@/infrastructure/connections/token-refresh',
                '@/infrastructure/connections/long-lived-token-exchange',
                '@/infrastructure/connections/token-exchange-request',
                '@/infrastructure/automations/runtime-layer',
                '@/infrastructure/automations/background-runs',
                '@/infrastructure/ai/ollama-reachability',
              ],
              message:
                'This module does work (a query, a migration, the auth engine, a store write, an outbound request, a run) — an application use-case reaches it through a port in `src/application/ports/`, whose Live implementation is composed in `src/infrastructure/layers/` or the automation runtime. See docs/architecture/layer-based-architecture.md#enforcement.',
            },
          ],
        },
      ],
    },
  },

  // Block C1b — use-case export naming. An exported function or Effect program
  // in the application layer is a camelCase verb; PascalCase means a class, tag
  // or schema here. Its own block, not a key in C1's, so C1's
  // `no-restricted-imports` stays the only rule that block composes.
  {
    files: ['src/application/**/*.ts'],
    ignores: ['**/*.test.ts', '**/*.test.tsx'],
    rules: {
      'sovrium/use-case-export-naming': 'error',
    },
  },

  // Block C2 — Infrastructure layer (+ src/cli)
  // ALLOWED: Effect runtime, direct database access
  // FORBIDDEN: Zod (use Effect Schema)
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: [
      'src/domain/**/*.{ts,tsx}', // covered by Block A + Block B
      'src/application/**/*.{ts,tsx}', // covered by Block C1
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [...REMOVED_VALIDATION_PACKAGES, ...SHADCN_BANNED_PATHS],
          patterns: [
            ...SHADCN_BANNED_PATTERNS,
            ...CONFINED_AUTH_PROTOCOL_PATTERNS,
            ...CONFINED_INBOUND_MAIL_PATTERNS,
            ...UNSTABLE_AI_PATTERNS,
          ],
        },
      ],
    },
  },

  // The AI adapter tree — ADR-046 D7's one home for `effect/ai` and the
  // `@effect/ai-*` providers. Restates C2 minus UNSTABLE_AI_PATTERNS, AFTER C2
  // because flat config does not merge same-named rules.
  {
    files: ['src/infrastructure/ai/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [...REMOVED_VALIDATION_PACKAGES, ...SHADCN_BANNED_PATHS],
          patterns: [
            ...SHADCN_BANNED_PATTERNS,
            ...CONFINED_AUTH_PROTOCOL_PATTERNS,
            ...CONFINED_INBOUND_MAIL_PATTERNS,
          ],
        },
      ],
    },
  },

  // The Ethereum signature adapter — ADR-066 D2's one home for `@noble/curves`
  // and `@noble/hashes`. Restates C2 minus that one ban (the LDAP ban stays),
  // AFTER C2 for the same reason as the AI block.
  {
    files: ['src/infrastructure/auth/wallet/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [...REMOVED_VALIDATION_PACKAGES, ...SHADCN_BANNED_PATHS],
          patterns: [
            ...SHADCN_BANNED_PATTERNS,
            ...CONFINED_AUTH_PROTOCOL_PATTERNS.filter(
              (entry) => !entry.group.includes('@noble/curves')
            ),
            ...CONFINED_INBOUND_MAIL_PATTERNS,
            ...UNSTABLE_AI_PATTERNS,
          ],
        },
      ],
    },
  },

  // The inbound-mail adapter — ADR-061 D6's one home for `postal-mime`.
  // Restates C2 minus that one ban (the sign-in protocol and AI bans stay),
  // AFTER C2 for the same reason as the AI block.
  {
    files: ['src/infrastructure/email/inbound/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [...REMOVED_VALIDATION_PACKAGES, ...SHADCN_BANNED_PATHS],
          patterns: [
            ...SHADCN_BANNED_PATTERNS,
            ...CONFINED_AUTH_PROTOCOL_PATTERNS,
            ...UNSTABLE_AI_PATTERNS,
          ],
        },
      ],
    },
  },

  // Gate 3's exceptions, one block per wrapper, each AFTER C2 because flat
  // config does not merge same-named rules (last write wins): a lifting block
  // restates C2's whole `no-restricted-imports` list minus the one ban it
  // lifts, so everything else stays banned in the wrapper too. A block lands
  // only WITH its wrapper: one whose `files` match nothing fails ESLint Files
  // Liveness (`block-matches-nothing`, ENFORCING), an exemption over the empty
  // set.
  //
  // The react-day-picker wrapper — `date-fns` (and `date-fns/*`) lifted, since
  // react-day-picker speaks date-fns and the wrapper names its `Locale` type.
  // It is ONE file; if it becomes a folder, this glob moves with it in the same
  // commit.
  //
  // A cmdk wrapper that names `@radix-ui/*` would need its own block, in the
  // commit that creates it. Until then `@radix-ui/*` is banned everywhere.
  {
    files: ['src/presentation/islands/parts/day-picker.tsx'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            ...REMOVED_VALIDATION_PACKAGES,
            ...SHADCN_BANNED_PATHS.filter((entry) => entry.name !== 'date-fns'),
          ],
          patterns: [
            ...SHADCN_BANNED_PATTERNS.filter((entry) => !entry.group.includes('date-fns/*')),
            ...CONFINED_AUTH_PROTOCOL_PATTERNS,
            ...CONFINED_INBOUND_MAIL_PATTERNS,
            ...UNSTABLE_AI_PATTERNS,
          ],
        },
      ],
    },
  },

  // The sheet island — `@tanstack/react-virtual` lifted for its own directory
  // (ADR-063 D1), the virtualiser reached only through the island's lazy entry.
  {
    files: ['src/presentation/islands/sheet/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            ...REMOVED_VALIDATION_PACKAGES,
            ...SHADCN_BANNED_PATHS.filter((entry) => entry.name !== '@tanstack/react-virtual'),
          ],
          patterns: [
            ...SHADCN_BANNED_PATTERNS,
            ...CONFINED_AUTH_PROTOCOL_PATTERNS,
            ...CONFINED_INBOUND_MAIL_PATTERNS,
            ...UNSTABLE_AI_PATTERNS,
          ],
        },
      ],
    },
  },

  // OpenAPI route definitions - Declarative schema registration
  // These files only call createRoute() + app.openapi() — no mutable logic.
  // Kept in lockstep with the twin block in `eslint/size-limits.config.ts`.
  {
    files: ['src/presentation/api/openapi/**/*.ts', 'src/presentation/api/*/openapi*.ts'],
    rules: {
      'functional/prefer-immutable-types': 'off', // OpenAPIHono is a mutable third-party type
    },
  },
] satisfies Linter.Config[]
