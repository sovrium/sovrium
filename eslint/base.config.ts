/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import js from '@eslint/js'
import type { Linter } from 'eslint'
import globals from 'globals'

export default [
  // Global ignores
  {
    ignores: [
      '.claude/**',
      'dist/**',
      'node_modules/**',
      'vendor/**', // Upstream sources brought by `bun run vendor:fetch` - a gitignored reading copy, not subject to linting (ADR-031); flat config does not read .gitignore
      '.impeccable/**', // The Impeccable skill's state and run output (tool-written data, `live/` is gitignored but flat config does not read .gitignore)
      'design-system/**', // Standalone Claude/Agent Skill reference (PascalCase components, own conventions) - not part of src/ layer architecture
      'test-results/**', // Playwright test results directory
      'playwright-report/**', // Playwright HTML report directory
      'tmp/**', // Temporary test files
      'eslint/**', // ESLint config modules - not subject to linting
      'design-system/**', // Standalone design-system package — has its own lint/build pipeline
      'docs/**', // Documentation (incl. example/reference .ts/.js) — not part of src/ layer architecture
      'src/templates/**', // The shipped templates (ADR-035 A4): config DATA (yaml, json, assets, content markdown) — no code, so nothing to lint; a `.ts` there is a `foreign-suffix` finding in Layout Drift, not a lint target
      'desktop/**', // The Tauri desktop shell — a separate program with its own package.json, tsconfig, lockfile and browser-only sources, so the layer rules, the `boundaries` element types and the Effect conventions all read it as a foreign tree. It compiles an allow-listed set of browser-safe engine modules from source (ADR-092 A2); those modules are linted HERE, as the src/ files they are, and what the shell may pull is fenced at build time by `desktop/vite-plugin-engine-source.ts` over the whole closure, which a per-file lint cannot see. src/ never imports it (`sovrium/no-desktop-import`). Its gates are `bun run desktop:check` (typecheck under the shell's options, build, harness build, the fence's unit test).
      'figma-plugin/**', // The Sovrium Figma plugin (ADR-022 A13) — a separate program that runs inside Figma, with three tsconfigs of its own (the sandbox's `figma` globals, the UI's DOM and the tests' Bun types clash, so no single program can hold them, and this config's typed rules read one program). It imports src/domain's pure contract code; src never imports it. Its gates are `bun run typecheck:figma-plugin`, its unit tests under `bun test`, and Prettier, which does read it.
      'scripts/baselines/design-system-adapters/*/*/export-sample/**', // Export samples pinned byte for byte (a Retool app's `lib/*.sql`, for one) and held by `Design Adapter Contract Drift`: a tool's file shapes, never source, and a lint fix would read as a changed contract
      'src/admin/design/**', // The operator console's Claude Design reference: `design-system/` and `canvas/` written whole by `bun run design:console`, two-way synced with claude.ai/design, and `prototype/`, the clickable HTML/JS/CSS generated from that canvas. Data no code imports and the binary never embeds; its gate is `Console Design Reference Drift`
      // Every `*.generated.ts`: a generator's output, held byte for byte by its own drift gate
      // (`Generated Assets Drift`, the docs/skills/config-types payload checks), never edited by
      // hand, so a lint finding in one is unactionable — the fix is the generator. The two embedded
      // payloads alone (`embedded-admin-preset`, `embedded-docs-behaviour`, ~60k lines) cost ~16 s
      // of every cold lint. Several rule blocks already ignored the pattern one by one
      // (`type-assertions`, `security`, `effect-invariants`, `disable-directives`); this says it once.
      '**/*.generated.ts',
      '_V0_',
      '**/.sovrium/**', // A booted app's gitignored data dir (`bun run app:admin` writes `src/admin/.sovrium/history/*.ts` config snapshots) — runtime DATA, not source; flat config does not read .gitignore, so without this ESLint parses them and fails "file not found in any project"
      '**/.sovrium-wt/**', // The same data dir under its per-worktree name (see .gitignore)
    ],
  },

  // An `eslint-disable` that suppresses nothing is an ERROR, stated here rather
  // than left to the CLI default (`warn`, which `--max-warnings 0` happens to
  // turn into a failure today). Explicit because the property the repo relies
  // on — a stale directive cannot linger once its rule is scoped away or its
  // violation is fixed — should not depend on a flag on one script line.
  {
    linterOptions: {
      reportUnusedDisableDirectives: 'error',
    },
  },

  // Base JavaScript recommended rules
  js.configs.recommended,

  // Base JavaScript configuration
  {
    files: ['**/*.{js,mjs,cjs,ts,mts,cts,tsx}'],
    languageOptions: { globals: globals.browser },
  },
] satisfies Linter.Config[]
