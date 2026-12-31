/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { CEILINGS, PINNED } from './layout'
import type { Linter } from 'eslint'

/**
 * The number `eslint/layout.ts` declares for a ceiling glob — ONE source for it.
 *
 * Two mechanisms enforce file size and they have to agree: `Layout Drift`'s
 * `file-over-ceiling` and `barrel-over-60` rows read {@link CEILINGS}, and
 * `max-lines` reads this file. If they diverged, a file could be over the law
 * and green on the build, which is the direction that matters.
 *
 * Throws on a glob that has left the table rather than defaulting: a ceiling
 * that silently became `undefined` would emit `max-lines: ['warn', {max: NaN}]`,
 * which ESLint accepts and which enforces nothing.
 */
const ceilingFor = (glob: string): number => {
  const row = CEILINGS.find((entry) => entry.glob === glob)
  if (row === undefined) {
    throw new Error(
      `eslint/size-limits.config.ts: no CEILINGS row for \`${glob}\`. The ceiling table in ` +
        'eslint/layout.ts is the source for these numbers; re-point this glob or restore the row.'
    )
  }
  return row.maxLines
}

/**
 * Entry points spelled `index` — exempt from the barrel cap, by the pin list.
 *
 * Derived from {@link PINNED} rather than listed, so the exemption and its
 * written reason cannot drift apart: `src/index.ts` is the Live composition
 * root, `src/cli/index.ts` the argv entry point, and the five island entries are
 * components the module system named `index.tsx`. Each pin carries its reason —
 * and, for the five islands, the `exit` that ends it.
 */
const PINNED_BARRELS: readonly string[] = PINNED.filter((pin) =>
  /(?:^|\/)index\.tsx?$/.test(pin.path)
).map((pin) => pin.path)

export default [
  // Code Size and Complexity Limits - Prevent overly large files and functions
  // These rules help maintain manageable, testable code
  {
    files: ['**/*.{ts,tsx,mts,cts}'],
    ignores: ['*.config.ts', '**/*.config.ts'], // Exclude config files from naming rules
    rules: {
      'max-lines': [
        'warn',
        {
          max: 400, // Warn at 400 lines (ideal target)
          skipBlankLines: true,
          skipComments: true,
        },
      ],

      'max-lines-per-function': [
        'warn',
        {
          max: 50, // Warn at 50 lines per function
          skipBlankLines: true,
          skipComments: true,
          IIFEs: true, // Skip immediately invoked function expressions
        },
      ],

      // Cognitive complexity - prevents overly complex functions
      complexity: ['warn', { max: 10 }], // Cyclomatic complexity limit

      // Prevent deeply nested code
      'max-depth': ['warn', { max: 4 }], // Max nesting depth

      // Limit function parameters (encourages using objects for many params)
      'max-params': ['warn', { max: 4 }],

      // Prevent too many statements in a single function
      'max-statements': ['warn', { max: 20 }, { ignoreTopLevelFunctions: false }],
    },
  },

  // Configuration files and Schema definitions - Can be longer
  //
  // The layout law grants 800 to the schema mirror
  // `src/domain/models/{app,api}/**` only and 400 to everything else in `src/`,
  // so `max-lines` here covers the mirror alone; the per-function relaxations
  // reach further.
  {
    files: ['**/*.config.{ts,js,mjs,cjs}'],
    rules: {
      'max-lines': ['warn', { max: 800, skipBlankLines: true, skipComments: true }],
    },
  },
  {
    files: ['src/domain/models/{app,api}/**/*.ts'],
    rules: {
      'max-lines': [
        'warn',
        {
          max: ceilingFor('src/domain/models/{app,api}/**/*.ts'),
          skipBlankLines: true,
          skipComments: true,
        },
      ],
    },
  },
  {
    files: [
      '**/*.config.{ts,js,mjs,cjs}',
      'src/domain/models/**/*.ts', // Schema definitions can be comprehensive
      '**/types/**/*.ts', // Type definition files
    ],
    rules: {
      'max-lines-per-function': 'off', // Schema/config objects can be large
      'max-statements': 'off', // Config setup can have many statements
    },
  },

  // The operator console, as declarative config (`src/admin/`, ADR-035 D3).
  //
  // THE FOUR OVERRIDES BELOW ARE THE ONLY ONES THIS TREE TAKES, and the bar was
  // set by the tree next door: `src/docs/` is also DATA under `src/` and lints
  // clean against the whole rule set with no exemption at all. So each entry
  // here names why the rule measures the wrong thing on a page DECLARATION.
  //
  // `max-lines` and `max-lines-per-function` are both read from {@link CEILINGS}
  // or turned off rather than given a second number, for the reason this file's
  // header states: two mechanisms enforcing size have to agree, and the layout
  // law already decided 800 for a page group.
  {
    files: ['src/admin/config/**/*.ts'],
    rules: {
      'max-lines': [
        'warn',
        { max: ceilingFor('src/admin/config/**/*.ts'), skipBlankLines: true, skipComments: true },
      ],
      // A page is ONE expression. `max-lines-per-function` measures how much a
      // reader must hold in their head to follow control flow; a config literal
      // has none, and splitting one at fifty lines splits a page in half at
      // whatever declaration happens to sit there.
      'max-lines-per-function': 'off',
      // Five positional strings that each name a CELL of a row — `dataRow(key,
      // label, icon, endpoint, rowsKey)`. The rule's advice is an options
      // object, which here adds a key per cell and buys a reader nothing: the
      // row is the argument list.
      'max-params': 'off',
    },
  },

  // OpenAPI route definitions - Declarative schema registration (no logic).
  //
  // `max-lines` stays on: the layout law has no openapi row, so these files sit
  // under the `src/**` 400 ceiling like any other. The per-function relaxations
  // below are about registration SHAPE.
  {
    files: ['src/presentation/api/openapi/**/*.ts', 'src/presentation/api/*/openapi*.ts'],
    rules: {
      'max-lines-per-function': 'off', // Registration functions list many routes
      'max-statements': 'off', // Each route is a sequential statement
    },
  },

  // Strict limits for React components - Should be modular
  //
  // Every SSR React component lives under `render/`, and the four `.tsx` recipe
  // helpers both trees mount live under `design/`. Without this block they
  // would silently drop from a 300-line ERROR to the 400-line default WARN.
  //
  // A mechanical path rewrite could not do this: `src/presentation/ui/` is a
  // SPLIT directory — its files land in seven `render/` subdirectories and in
  // `design/` — so a literal naming it has no single replacement, and the tool
  // reported it for a hand edit rather than guessing.
  {
    files: ['src/presentation/render/**/*.tsx', 'src/presentation/design/**/*.tsx'],
    ignores: ['src/presentation/render/**/*.test.tsx', 'src/presentation/design/**/*.test.tsx'],
    rules: {
      'max-lines': [
        'error',
        {
          max: 300, // Stricter limit for React components
          skipBlankLines: true,
          skipComments: true,
        },
      ],
      'max-lines-per-function': [
        'warn',
        {
          max: 60, // UI components need reasonable length flexibility
          skipBlankLines: true,
          skipComments: true,
        },
      ],
    },
  },

  // The renderers held at the `src/**` cap rather than the React one.
  //
  // The 300-line React cap above claims every SSR component; these files sit
  // under `max: 400`, which is the `src/**` default restated at `error`. One
  // more line past it in any of them fails.
  //
  // The right fix for a file here is a split. An override that raises nothing is
  // a relaxation nobody uses, so a file that falls under 300 leaves the list.
  //
  // `dynamic-page.tsx` is over the React cap and under the law's 400, so 400 is
  // the number both mechanisms agree on.
  {
    files: ['src/presentation/render/page/dynamic-page.tsx'],
    rules: {
      'max-lines': ['error', { max: 400, skipBlankLines: true, skipComments: true }],
    },
  },

  // Page meta schemas live in a meta/ directory: no override needed.

  // Nothing in `src/presentation/render/resolve/` needs more than the `src/**`
  // default.

  // No row for `*.generated.ts`: `eslint/base.config.ts` ignores them globally,
  // their size is their generator's, and File Size Ceilings exempts them through
  // `GENERATED_GLOBS`.

  // Complex use case files with multiple helper functions. These files handle
  // complex domains and are well-structured with helper functions.
  {
    files: ['src/application/use-cases/server/generate-static.ts'],
    rules: {
      'max-lines-per-function': ['warn', { max: 100 }], // Allow larger helper functions for complex operations
      'max-params': 'off', // Helper functions may need many parameters (consider options objects in future)
    },
  },

  // Authentication route setup - Complex route chaining with multiple endpoints.
  // Contains admin routes, session enforcement, email verification, organization
  // isolation.
  {
    files: ['src/presentation/api/auth/better-auth-routes.ts'],
    rules: {
      'max-lines-per-function': 'off', // Route handlers can be longer for comprehensive checks
      'max-statements': 'off', // Route setup requires many sequential operations
      complexity: 'off', // Route chaining with conditional middleware requires complex control flow
    },
  },

  // `src/infrastructure/server/server.ts` needs no override.

  // The oversized members of `src/infrastructure/database/table-queries/` carry
  // their own overrides further down this file.
  //
  // An ESLint `files` glob matching nothing raises nothing: it is an exemption silently
  // applied to the empty set. `ESLint Files Liveness`
  // (`scripts/drift/check-eslint-files-liveness.ts`) fails on a literal `files:` path
  // that names no linted file.

  // React islands: complex interactive components with multiple sub-components, hooks, and submit handlers
  // in a single file. These are client-side bundles where code-splitting happens via React.lazy().
  //
  // `max-lines` follows the law's `src/**` ceiling (400): the law has no island
  // row above it, only the stricter 250 for `*-island.tsx` entries at the end of
  // this file. One file keeps its own number below.
  {
    files: ['src/presentation/islands/**/*.tsx'],
    rules: {
      'max-lines': [
        'warn',
        { max: ceilingFor('src/**/*.{ts,tsx}'), skipBlankLines: true, skipComments: true },
      ],
      'max-lines-per-function': ['warn', { max: 60 }],
    },
  },
  // ── Size relaxations, one glob each ───────────────────────────────────────
  // Written here rather than as inline `eslint-disable` comments, so
  // every size relaxation is visible in one config file. Each file is a
  // declarative composition root / wiring-intensive module where splitting
  // would scatter a cohesive contract across files without clarity benefit.

  // CLI command handlers - imperative procedural flows (lock-file read,
  // process spawn, signal dispatch). Each is a top-to-bottom command script.
  {
    files: [
      'src/cli/commands/update.ts',
      'src/cli/commands/start.ts',
      'src/cli/commands/restart.ts',
      'src/cli/commands/reload.ts',
    ],
    rules: {
      'max-statements': 'off', // Imperative CLI command handlers
      'max-lines-per-function': 'off', // Command handlers are sequential scripts
      complexity: 'off', // Branching on process/lock-file state is intrinsic
    },
  },

  // Static-site generation helpers - multi-language / URL-rewriting functions
  // that take explicit dependency parameters rather than an options bag.
  {
    files: [
      'src/application/use-cases/server/static-url-rewriter.ts',
      'src/application/use-cases/server/static-language-generators.ts',
    ],
    rules: {
      'max-params': 'off', // Generators require explicit dependencies
      'max-lines-per-function': 'off', // Multi-language generation is sequential
    },
  },

  // Table-query mutation helpers - cascade delete + restore logic requires
  // app config, userId, and conditional deleted_by handling in one flow.
  {
    files: [
      'src/infrastructure/database/table-queries/mutation-helpers/delete-helpers.ts',
      'src/infrastructure/database/table-queries/crud/crud-write.ts',
    ],
    rules: {
      'max-params': 'off', // Cascade delete requires app config + userId + flags
      'max-lines-per-function': 'off', // Restore/delete branch on deleted_by column
    },
  },

  // Server route-setup composition roots - each function chains the full
  // middleware + route registry in a single declarative composition.
  //
  // The file cap is the law's 400. When one of these grows, split out a
  // sub-concern with a name of its own; splitting the declarative chain itself
  // would fragment the shared auth/resolver wiring every route reuses.
  //
  // `admin-route-guards.ts` is such a split. The `/api/admin/*` guard list is
  // DOUBLED (every admin path is gated once for an `app.auth` app and once for a
  // no-auth app), and both mirrors live in that one file so that they are read
  // together.
  //
  // `api-auth-guards.ts` holds the middleware half of the chain — transport
  // guards, rate limits, session extraction, per-path authorisation — and
  // `api-admin-routes.ts` the `/api/admin/*` half. Both are the same KIND of
  // thing as the two files above them: one declarative registration sequence
  // whose order is the contract, so the exemption covers them.
  {
    files: [
      'src/presentation/api/compose-api-routes.ts',
      'src/presentation/api/middleware/api-auth-guards.ts',
      'src/presentation/api/admin/routes.ts',
      'src/presentation/api/middleware/admin-route-guards.ts',
      'src/presentation/api/server/bootstrap-routes.ts',
    ],
    rules: {
      'max-lines-per-function': 'off', // Route chain is one composition root
      'max-statements': 'off', // Sequential route/middleware registration
      complexity: 'off', // Bootstrap handler covers all 4xx/5xx paths flatly
    },
  },

  // Server lifecycle - createHonoApp wires the X-Sovrium-Config middleware
  // plus the full app surface.
  //
  // `startup-database.ts` holds the database startup chain; `server.ts` holds
  // `createServer`, which is the boot SEQUENCE and one long arrow.
  // `compose-hono-app.ts` needs no raise.
  {
    files: ['src/infrastructure/server/server.ts', 'src/infrastructure/server/startup-database.ts'],
    rules: {
      'max-lines-per-function': 'off', // createHonoApp wires middleware + routes
    },
  },

  // Storage service implementation - provider-dispatch surface with one
  // method per storage operation in a single Effect Layer.
  {
    files: ['src/infrastructure/storage/storage-service-live.ts'],
    rules: {
      'max-lines-per-function': 'off', // Layer.effect body wires every method
    },
  },

  // `src/presentation/api/tables/record-delete-handlers.ts` needs no override:
  // the delete GATE is `record-delete-gate.ts`.

  // SSR section renderers - component-registry + per-island renderer files
  // that accumulate one renderer per component type. Splitting by category
  // fragments the shared baseProps / Partial<Record> contract. The renderer
  // functions take props/action/tables/component/buckets as explicit params
  // to match the shared renderer signature (an options bag would add noise).
  // The island form registry holds one renderer per form-control island, 373 code
  // lines against the directory's 300 default and 519 physical lines against its
  // 400 ceiling (baselined). Raised exactly to the ceiling, never above it, so
  // `ESLint Files Liveness` fails the raise the day the file fits the default.
  {
    files: ['src/presentation/render/registry/island-form-components.tsx'],
    rules: {
      'max-lines': ['warn', { max: 400, skipBlankLines: true, skipComments: true }],
      'max-lines-per-function': 'off', // One renderer per form control
      complexity: 'off', // A renderer's branches are the control's options
    },
  },
  {
    files: ['src/presentation/render/elements/component-renderer.tsx'],
    rules: {
      'max-lines': ['warn', { max: 600, skipBlankLines: true, skipComments: true }],
      'max-lines-per-function': 'off', // One renderer per component type
      'max-statements': 'off', // Sequential renderer registration
      'max-params': 'off', // Renderers share a 5-param signature
      complexity: 'off', // Island prop injection adds intrinsic branching
    },
  },

  // The crud-form renderer shares that renderer signature, but since the page
  // form stopped creating records it fits the 400-line layout ceiling: only
  // the signature relaxations stay.
  {
    files: ['src/presentation/render/elements/crud-form/crud-form-renderer.tsx'],
    rules: {
      'max-lines': ['warn', { max: 400, skipBlankLines: true, skipComments: true }],
      'max-lines-per-function': 'off', // One renderer per form kind
      'max-params': 'off', // Renderers share a 5-param signature
      complexity: 'off', // Island prop injection adds intrinsic branching
    },
  },

  // Responsive props merger - single implementation backing two public
  // overload signatures; the dual-signature handling is intrinsic.
  {
    files: ['src/presentation/render/props/responsive-props-merger.ts'],
    rules: {
      'max-params': 'off', // Implementation handles both overload signatures
      'max-lines-per-function': 'off',
      complexity: 'off',
    },
  },

  // SSR page renderer - `dynamic-page.tsx` orchestrates head/body/scripts in a
  // single declarative renderer; exceeds the React 300-line component cap.
  //
  // Its file cap (400) is in the renderer block above; only the per-function
  // relaxation is here.
  {
    files: ['src/presentation/render/page/dynamic-page.tsx'],
    rules: {
      'max-lines-per-function': 'off', // head/body/scripts orchestration
    },
  },

  // Data-table island internals - render contracts and their composition-root
  // hooks. The islands max-lines block above already covers *.tsx; these add
  // the per-function / complexity relaxations for the render contracts and the
  // .ts state-machine hooks.
  //
  // `island/view/`, `island/toolbar/` and `island/setup/` need no entry: every file
  // in them is inside the default caps.
  {
    files: [
      'src/presentation/islands/data-table/body.tsx',
      'src/presentation/islands/data-table/import-csv-dialog/index.tsx',
      'src/presentation/islands/data-table/import-csv-dialog/use-state.ts',
      // An exact-path relaxation does not follow a `git mv`: a stale spelling
      // would revert this file to the default `max-lines-per-function` and
      // `complexity` caps and warn at whoever edits it next, with nothing
      // reporting that a relaxation had stopped matching anything.
      'src/presentation/islands/parts/rich-text-editor-field/index.tsx',
    ],
    rules: {
      'max-lines-per-function': 'off', // Render contracts / state-machine hooks
      complexity: 'off', // Conditional render branches are intrinsic to the UI
    },
  },

  // ── The two ceilings GENERATED from `eslint/layout.ts` ───────────────────
  //
  // Last in the array on purpose: flat config is last-write-wins per rule, and
  // these are the most specific rows in the file. A barrel is a barrel wherever
  // it sits, and an island entry point pays browser bytes wherever it sits —
  // neither should inherit a relaxation written for the tree around it.
  //
  // They are here because the LAW states both numbers: `Layout Drift` reports
  // `barrel-over-60` and the 250-line island cap, and these blocks make the
  // build hold them. Both rows are at zero across `src/`, so this is a ratchet
  // rather than a backlog: it fails the commit that re-opens the gap.
  //
  // BOTH ROOTS: `scripts/` holds no barrel, and `src/` holds none over 60.
  //
  // `scripts/` now has NO `index.ts` at all, so this glob currently matches
  // nothing there. That is a deny rule over an empty set, which is harmless and
  // deliberate: it is armed for the first scripts barrel someone writes, not a
  // claim that one exists.
  {
    files: ['src/**/index.{ts,tsx}', 'scripts/**/index.ts'],
    ignores: [...PINNED_BARRELS],
    rules: {
      'max-lines': [
        'error',
        {
          max: ceilingFor('**/index.{ts,tsx}'),
          skipBlankLines: true,
          skipComments: true,
        },
      ],
    },
  },
  {
    files: ['src/presentation/islands/**/*-island.tsx'],
    ignores: ['src/presentation/islands/**/*.test.tsx'],
    rules: {
      'max-lines': [
        'error',
        {
          max: ceilingFor('src/presentation/islands/**/*-island.tsx'),
          skipBlankLines: true,
          skipComments: true,
        },
      ],
    },
  },
] satisfies Linter.Config[]
