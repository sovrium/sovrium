/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { Linter } from 'eslint'

/**
 * Effect invariant enforcement, the lint half.
 *
 * Seven `sovrium/*` rules, each pinning one invariant that no other tool in this
 * repo can decide. The division of labour is deliberate:
 *
 *   - **`tsc`** sees types but not combinator CHOICE. `Effect.promise` over a
 *     rejectable thunk type-checks perfectly; so does `Effect.ignore`.
 *   - **`@effect/tsgo`** sees Effect semantics but has no baseline mechanism —
 *     the gate fails on any diagnostic — so a rule with existing hits cannot be
 *     switched on at all until its count is zero. It also has no notion of
 *     LAYER: most of the `src/` sites `strictEffectProvide` reports are
 *     legitimate composition roots. Full figures in `tsconfig.tsgo.json`.
 *   - **ESLint** is the only one of the three with a path-scoped, BASELINED
 *     ratchet. `eslint-suppressions.json` freezes the existing sites, which
 *     only shrink, while a NEW violation fails on the commit that introduces
 *     it.
 *
 * Every rule is `'error'`. `'warn'` would be identical under `--max-warnings 0`
 * and reads as optional to anyone who does not know that.
 *
 * `no-restricted-syntax` selectors were NOT an option for any of these: they are
 * turned off for `scripts/**` and `specs/**` (see `.claude/rules/quality-gates.md`),
 * they cannot carry an exemption mechanism, and a selector silently matching
 * nothing is indistinguishable from a clean tree.
 *
 * SCOPE LIVES HERE, NOT IN THE RULES. Each rule is scope-agnostic so its tests
 * can drive it directly; the `files` globs below are the only statement about
 * where an invariant applies. Tests are excluded throughout — a fixture's
 * swallowed error or unguarded fetch runs against a fixture, not against
 * production capacity.
 *
 * MUST come after `eslint/sovrium-plugin.config.ts`, which attaches the plugin
 * exactly once. Do NOT add a `plugins` key here: two applicable configs naming
 * the same plugin is a hard `Cannot redefine plugin` error that lints ZERO
 * files. See `eslint/rules/plugin.ts`.
 */
const TESTS = ['**/*.test.ts', '**/*.test.tsx', '**/*.spec.ts'] as const

export default [
  // E2 — `Effect.promise` only over a thunk declared total. A total thunk
  // carries a `// effect-promise: total -- <reason>` line or a `@total` tag; a
  // rejectable one is `Effect.tryPromise`.
  {
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    ignores: [...TESTS],
    rules: {
      'sovrium/no-effect-promise-over-rejectable': 'error',
    },
  },

  // E1 — no runtime execution and no Layer binding in a use-case. `banProvide`
  // is on: see the rule's docblock for why `strictEffectProvide` cannot do this
  // half.
  {
    files: ['src/application/**/*.ts'],
    ignores: [...TESTS],
    rules: {
      'sovrium/no-effect-run-in-application': ['error', { banProvide: true }],
    },
  },

  // E6 — every network egress carries a timeout.
  //
  // Scoped to the layers that own SERVER egress: infrastructure, application,
  // and the API routes under `src/presentation/api/**`, which do call out (MCP
  // status probes, OAuth token exchange, the AI chat proxy). The rest of
  // `src/presentation/` stays out: island and SSR `fetch` calls run in the
  // browser (a timeout there is the browser's concern), and the browser scripts
  // embedded as template literals (`oauth-consent-document.ts`,
  // `admin-invitation-routes.ts`) are strings to the AST anyway.
  {
    files: [
      'src/infrastructure/**/*.ts',
      'src/application/**/*.ts',
      'src/presentation/api/**/*.ts',
    ],
    ignores: [...TESTS, '**/*.generated.ts'],
    rules: {
      'sovrium/require-egress-timeout': 'error',
    },
  },

  // E6 for Effect's `HttpClient` (ADR-046 D5) — a fetch-backed client is
  // constructed only where it is given a deadline that aborts.
  //
  // `require-egress-timeout` sees `fetch(...)`; it cannot see an `HttpClient`
  // request, and the provider packages ADR-046 adopts build theirs inside
  // `node_modules`. The one lintable point is where `FetchHttpClient` is
  // imported, so it is confined to `src/infrastructure/egress/`, the home of
  // the bounded layer.
  //
  // ONE site is exempted by path: the OTLP exporter in
  // `observability-runtime.ts` provides `FetchHttpClient.layer` with no request
  // deadline, and Effect's `OtlpExporter` documents that it has none built in.
  // Exit: it takes the bounded layer, and this ignore leaves in the same commit.
  // `scripts/**` holds no `effect/http` import today, so it is in scope with no
  // exemption.
  {
    files: ['src/**/*.ts', 'src/**/*.tsx', 'scripts/**/*.ts'],
    ignores: [
      ...TESTS,
      'src/infrastructure/egress/**',
      'src/infrastructure/telemetry/observability-runtime.ts',
    ],
    rules: {
      'sovrium/no-unbounded-http-client': 'error',
    },
  },

  // E5 — one error envelope on the wire.
  //
  // Both trees that answer a request: `src/presentation/**` holds most of it,
  // and `src/infrastructure/server/**` holds `bootstrap-routes.ts`, which
  // answers requests too.
  //
  // EXEMPTIONS, four of them, of TWO different kinds. The list is spelled out in
  // full because the option REPLACES the rule's defaults rather than extending
  // them, so dropping a line here silently un-exempts a file.
  //
  //   - `connections/error-envelopes.ts` and `ai/chat-error-handling.ts` are the
  //     rule's own defaults: Sovrium envelopes that a spec pins by regex.
  //   - `auth-routes.ts` and `mcp/rate-limit.ts` are NOT Sovrium envelopes at
  //     all. They speak FOREIGN wire formats whose `error` key belongs to
  //     somebody else's specification: OAuth 2.0 (RFC 6749 §5.2, `error` +
  //     `error_description`, asserted verbatim at
  //     `specs/authentication/oauth-server.spec.ts:945` and `:1838`) and
  //     JSON-RPC 2.0 (an `error` OBJECT of `code` + `message`, with `-32603`
  //     pinned by AC-003). Rewriting either into `{ success, message, code }`
  //     would break the protocol rather than tidy it.
  //
  // The distinction is what the next reader needs: a new bare envelope in the
  // first two files is a wire-format decision; one in the last two is almost
  // certainly just the protocol.
  {
    files: ['src/presentation/**/*.ts', 'src/infrastructure/server/**/*.ts'],
    ignores: [...TESTS],
    rules: {
      'sovrium/no-bare-error-envelope': [
        'error',
        {
          exemptFiles: [
            'src/presentation/api/connections/error-envelopes.ts',
            'src/presentation/api/agents/chat-error-handling.ts',
            'src/presentation/api/auth/better-auth-routes.ts',
            'src/presentation/api/mcp/rate-limit.ts',
          ],
        },
      ],
    },
  },

  // E6 — a swallowed failure is logged or explained. Many are legitimate, and
  // each says so in writing. `keptFailures`: an `Effect.result` / `Effect.exit`
  // whose Failure arm answers without reading the failure is the same swallow.
  // The fix is a tap and a written reason, not a suppression.
  {
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    ignores: [...TESTS],
    rules: {
      'sovrium/no-effect-swallow-without-log': ['error', { keptFailures: true }],
    },
  },

  // E3 — a `finally` is not a finalizer inside an Effect generator.
  //
  // When the effect a `yield*` delegates to fails, or the fiber is interrupted
  // while suspended on it, Effect 4 stops resuming the generator: the JS
  // `finally` around that `yield*` never runs, for either exit, so whatever it
  // releases stays held. No suppressions in either tree: every hit is new.
  {
    files: ['src/**/*.ts', 'src/**/*.tsx', 'scripts/**/*.ts'],
    ignores: [...TESTS],
    rules: {
      'sovrium/no-try-finally-across-yield': 'error',
    },
  },

  // ── The same three invariants over `scripts/` ─────────────────────────────
  //
  // E2, E6 and the egress deadline are properties of Effect code, not of the
  // `src/` tree, and the tooling runs the longest-lived processes in the
  // repository: a release, a binary build, a gate that spawns four child
  // builds. A swallowed cause there is a green pipeline over a failure nobody
  // saw, and a `fetch` with no deadline is `check-code-scanning-alerts.ts`
  // hanging a release forever on a stalled socket.
  //
  // Held by a SUPPRESSIONS baseline rather than a clean sweep, the opposite of
  // the choice `no-coloured-stderr-sink` makes next door — and for the opposite
  // reason. That fix is a mechanical substitution per site; these are judgement
  // calls: whether a swallow is correct, and what a sensible deadline is, is
  // decided per call site by someone who knows what the call does. A NEW
  // violation fails on the commit that introduces it.
  {
    files: ['scripts/**/*.ts'],
    ignores: [...TESTS],
    rules: {
      'sovrium/no-effect-promise-over-rejectable': 'error',
      'sovrium/no-effect-swallow-without-log': ['error', { keptFailures: true }],
      'sovrium/require-egress-timeout': 'error',
    },
  },
] satisfies Linter.Config[]
