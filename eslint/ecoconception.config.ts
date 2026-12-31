/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Ecoconception ESLint config — the win-win engineering-quality rules that
 * ADR 023 D3 keeps native and enforced whatever the operator's eco posture
 * (`docs/architecture/decisions/023-performance-first-default-ecoconception-opt-in.md`;
 * it superseded ADR 013 D3 "frugal-by-default", and ADR 013 D5, this modular
 * config, stands). The levers themselves are in
 * `docs/architecture/patterns/ecoconception.md`.
 *
 * Severity: the rules set to `'warn'` below still fail the build, because
 * `bun run lint` and the quality gate run ESLint with `--max-warnings 0`.
 *
 * Two plugins back this config:
 * - `eslint-plugin-sonarjs`: mature perf and code-smell rules that translate
 *   into smaller bundles + less wasted compute.
 * - `eslint-plugin-react-perf`: JSX prop allocation rules, scoped to
 *   `src/presentation/` to avoid noise in scripts/domain.
 *
 * **Deferred**: `@ecocode/eslint-plugin` 1.5.0 (Green Code Initiative) was
 * evaluated and rejected for v1. Its rules call the deprecated
 * `context.getScope()` API removed in ESLint v9 and crash with
 * `TypeError: context.getScope is not a function`. The plugin must republish
 * against ESLint v9's source-code visitor API before Sovrium can adopt it.
 * Re-evaluate when `@ecocode/eslint-plugin` ships >= 2.0 with ESLint v9
 * compatibility.
 *
 * Existing `eslint-plugin-unicorn` rules covering modern DOM APIs, modern
 * array methods, and `Set.has()` lookups already serve ecoconception. They
 * are configured in `eslint/unicorn.config.ts`; this file does not duplicate
 * them.
 */

import type { Linter } from 'eslint'
import sonarjsPlugin from 'eslint-plugin-sonarjs'
import reactPerfPlugin from 'eslint-plugin-react-perf'

export default [
  // SonarJS perf / code-smell rules — scoped to user-facing source bundles
  // only. We carve out `scripts/**` and `src/cli/**` because the eco rationale
  // (smaller client/server bundles, less wasted compute) does not apply to
  // build/release/check tooling and CLI commands that never ship to a
  // browser. ADR 008 Path 3 explicitly permits `console.*` for CLI
  // user-facing output, which makes a global no-console rule wrong for those
  // contexts. Test files are also excluded (different cost model).
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/cli/**', '**/*.test.ts', '**/*.test.tsx', 'specs/**/*.spec.ts'],
    plugins: {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      sonarjs: sonarjsPlugin as any,
    },
    rules: {
      // Wasted heap allocation.
      'sonarjs/no-unused-collection': 'warn',
      // Dead writes = wasted compute.
      'sonarjs/no-element-overwrite': 'warn',
      // Smaller minified output.
      'sonarjs/no-collapsible-if': 'warn',
      // Dead control-flow → smaller bundles.
      'sonarjs/no-redundant-jump': 'warn',
      // Complex code resists optimisation → bigger output. Threshold of 15
      // matches a moderately strict default; the existing `complexity` rule
      // in `size-limits.config.ts` caps cyclomatic complexity at 10. SonarJS
      // cognitive complexity is a different metric (factors in nesting and
      // recursion) so 15 is appropriate here.
      'sonarjs/cognitive-complexity': ['warn', 15],

      // Core rule — removes prod log noise → smaller payloads. Cites ADR 008
      // (`docs/architecture/decisions/008-console-logging-policy.md`).
      // Unified-logging backstop: server/app source must route ALL diagnostics
      // through the Logger service (`@/infrastructure/logging/logger`) so every
      // line gets the `[ISO] [LEVEL]` format + OTLP export + Sentry forwarding.
      // Raw `console.*` (including `warn`/`error`) is now an error here; the
      // scoped override below re-permits it for the contexts that legitimately
      // cannot reach the logger (the islands' one browser sink, the generated
      // client-hydration bundle). CLI + test files are already exempt via this
      // block's `ignores`.
      'no-console': 'error',

      // Constant folding → smaller minified output.
      'prefer-const': 'warn',
    },
  },

  // Per-island JS bundle weight cap — RGESN 4.1 (transferred bytes).
  // Each island ships its own client-side bundle via React.lazy(), so
  // oversized island files directly inflate user-facing transfer size.
  // This override is stricter than `eslint/size-limits.config.ts`'s 500-line
  // ceiling for islands; that file is the authoritative limit, this one
  // adds an eco-specific tighter target.
  {
    files: ['src/presentation/islands/**/*-island.tsx'],
    rules: {
      'max-lines': [
        'warn',
        {
          max: 250, // Eco target — flag islands trending toward heavy bundles.
          skipBlankLines: true,
          skipComments: true,
        },
      ],
    },
  },

  // Island payload discipline — keep Lucide's ~2,000-icon set out of the browser.
  //
  // `@/presentation/render/elements/lucide-resolver` namespace-imports `lucide-react` and
  // indexes it by a computed key, which is unshakeable by construction. Two islands
  // importing it hoist a chunk of about 668 kB into the island graph, and any island that
  // reaches it transitively pays all of it while rendering no icon.
  //
  // Islands render `LucideGlyph` (`@/presentation/design/lucide-glyph`) from
  // geometry the server resolved into `data-island-props` — 1,073 bytes.
  //
  // Sits here rather than in `size-limits.config.ts` because it is a payload
  // rule, the same concern as the per-island `max-lines` cap above. It is a
  // `sovrium/*` rule and not a `no-restricted-imports` entry because that key is
  // declared many times across `eslint/` and flat config is last-write-wins —
  // and because the ban is on an import SHAPE (`Icon` yes, everything else no),
  // which `no-restricted-imports` cannot express. See the rule's own header for
  // the measurements and for what it deliberately cannot see (a TRANSITIVE
  // reach, which `CORPUS_FORBIDDEN` in `scripts/drift/check-performance-budget.ts`
  // covers instead).
  //
  // NO `plugins` KEY — the `sovrium` plugin is attached exactly once, by
  // `eslint/sovrium-plugin.config.ts`. See `eslint/rules/plugin.ts`.
  {
    files: ['src/presentation/islands/**/*.{ts,tsx}'],
    rules: {
      'sovrium/no-island-icon-set-import': 'error',
    },
  },

  // Unified-logging backstop exemption — contexts that cannot use the Logger
  // service and must keep raw `console.*`:
  //   - `src/presentation/islands/runtime/client-log.ts` (`warnInBrowser`): the
  //     islands' ONE console sink. Islands ship to the BROWSER, where the
  //     server-side Logger (stdout + OTLP + Sentry) does not exist, and layer
  //     boundaries forbid them importing infrastructure, so the console is the
  //     right sink — but only through this file. Every other island file is
  //     under `no-console` like the rest of `src/`, so a new raw `console.*` in
  //     an island is a lint error.
  //   - `static-content-generators.ts`: emits a `console.log` INTO the generated
  //     client-hydration bundle string (browser code, not a real server call).
  // (CLI `src/cli/**` and test files are already exempt via the `ignores` of
  //  the `no-console` block above.)
  {
    files: [
      'src/presentation/islands/runtime/client-log.ts',
      'src/application/use-cases/server/static-content-generators.ts',
    ],
    rules: {
      'no-console': 'off',
    },
  },

  // React JSX prop allocation rules — scoped to presentation only.
  // These rules flag inline objects/arrays/functions in JSX props, which
  // break React.memo / useMemo identity checks → unnecessary re-renders →
  // wasted CPU (RGESN 7.1). Apply only to `src/presentation/` to avoid
  // noise in scripts (no JSX) and domain (pure functions, no React).
  {
    files: ['src/presentation/**/*.{ts,tsx}'],
    plugins: {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      'react-perf': reactPerfPlugin as any,
    },
    rules: {
      'react-perf/jsx-no-new-object-as-prop': 'warn',
      'react-perf/jsx-no-new-array-as-prop': 'warn',
      'react-perf/jsx-no-new-function-as-prop': 'warn',
    },
  },

  // ...except the SERVER-rendered tree. `src/presentation/render/**` is turned
  // into HTML by `renderToString` in a single pass: there is no second render,
  // so a fresh object/array/function identity in a prop can never defeat a
  // `React.memo` / `useMemo` comparison. The rules guard re-render cost, and
  // this tree has no re-renders. The client tree (`src/presentation/islands/**`)
  // keeps all three.
  {
    files: ['src/presentation/render/**/*.{ts,tsx}'],
    rules: {
      'react-perf/jsx-no-new-object-as-prop': 'off',
      'react-perf/jsx-no-new-array-as-prop': 'off',
      'react-perf/jsx-no-new-function-as-prop': 'off',
    },
  },

  // ...and the function rule, ONLY, in the client tree.
  // In islands an inline handler (`onClick={() => select(row)}`)
  // is the idiomatic React event-handler shape, and 77 `eslint-disable`
  // comments across 56 island files said so one by one — 32 of them for the
  // whole file — each with a reason that amounted to "this is a handler, not a
  // hot path". A rule that is disabled wherever it fires is not guarding
  // anything; it is taxing every reader. The function rule therefore stays on
  // for `design/**` (shared class recipes, where a new identity is a real
  // smell) and the object/array rules stay on everywhere in islands, where an
  // inline `style={{…}}` or `items={[…]}` still defeats memoisation for no
  // idiom's sake. A genuinely hot memoised child is protected by `useCallback`
  // at its call site, not by a lint rule nobody obeys.
  {
    files: ['src/presentation/islands/**/*.{ts,tsx}'],
    rules: {
      'react-perf/jsx-no-new-function-as-prop': 'off',
    },
  },
] satisfies Linter.Config[]
