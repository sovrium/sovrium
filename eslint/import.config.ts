/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { Linter } from 'eslint'
import importPlugin from 'eslint-plugin-import-x'

export default [
  // Import/Export - eslint-plugin-import
  // Enforce proper import conventions and prevent module resolution issues
  {
    files: ['**/*.{ts,tsx,mts,cts,js,jsx}'],
    plugins: {
      import: importPlugin,
    },
    settings: {
      // eslint-plugin-import-x reads `import-x/*` settings. It is registered
      // under the `import` namespace so every rule key and every
      // `eslint-disable import/...` directive keeps working unchanged.
      'import-x/resolver': {
        typescript: {
          alwaysTryTypes: true,
          // Dedicated narrow-scope tsconfig (explicit `include`) instead of the
          // root tsconfig.json (no `include` → implicit whole-repo program → OOM).
          // See tsconfig.eslint.json header for the full rationale.
          project: './tsconfig.eslint.json',
        },
        node: true,
      },
      'import-x/parsers': {
        '@typescript-eslint/parser': ['.ts', '.tsx', '.mts', '.cts'],
      },
    },
    rules: {
      // Helpful warnings
      'import/no-unresolved': ['error', { ignore: ['^bun:'] }],
      // Disabled: redundant under TypeScript (tsc + typescript-eslint already
      // verify named/namespace member existence) and these two rules walk the
      // full module export graph, which amplifies the resolver's memory usage
      // on cold whole-repo runs. typescript-eslint explicitly recommends turning
      // them off in TS projects.
      'import/named': 'off',
      'import/default': 'off', // Disabled: TS6 always enables esModuleInterop, plugin can't detect it
      'import/namespace': 'off',
      'import/no-absolute-path': 'error',
      'import/no-self-import': 'error',
      'import/no-cycle': 'off', // Kept off everywhere — see the src/ block below for the full OOM rationale
      'import/no-useless-path-segments': ['error', { noUselessIndex: true }],

      // Module systems
      'import/no-amd': 'error',
      'import/no-commonjs': 'off', // Bun supports CommonJS interop

      // Style guide
      'import/first': 'error',
      'import/no-duplicates': 'error',
      'import/extensions': [
        'error',
        'never',
        {
          // Forbid file extensions in imports (TypeScript resolves them)
          // Consistent with project conventions in application/domain layers
          pattern: {
            js: 'never',
            jsx: 'never',
            ts: 'never',
            tsx: 'never',
            mts: 'never',
            cts: 'never',
            // A `.json` module is the one kind TypeScript resolves ONLY by its
            // extension, so the extension is part of its name: the console's
            // page sidecars and JSON templates, and the `with { type: 'file' }`
            // payloads, are imported as `./x.page.json`. Before this, each such
            // import carried its own disable directive (46 of them).
            json: 'always',
          },
        },
      ],
      'import/order': [
        'error',
        {
          groups: [
            'builtin', // Node.js built-in modules
            'external', // npm packages
            'internal', // Aliased modules (@/)
            'parent', // Parent imports (../)
            'sibling', // Sibling imports (./)
            'index', // Index imports (./)
            'type', // Type imports
          ],
          'newlines-between': 'never',
          alphabetize: {
            order: 'asc',
            caseInsensitive: true,
          },
        },
      ],
      'import/newline-after-import': 'error',
      'import/no-named-default': 'error',
      'import/no-anonymous-default-export': [
        'error',
        {
          allowArray: false,
          allowArrowFunction: false,
          allowAnonymousClass: false,
          allowAnonymousFunction: false,
          allowLiteral: false,
          allowObject: false,
        },
      ],
    },
  },
  // import/no-cycle is DISABLED — it cannot run within the memory budget.
  //
  // Background: on a cold whole-repo `eslint .` run, walking the full src import
  // graph forces full materialization of the type-aware `projectService` program
  // (configured in functional.config.ts for the typed FP rules). That program
  // alone peaks at ~15 GB for this repo's source + the Effect/React/Drizzle type
  // universe. Adding no-cycle on top pushes the peak high enough that it OOM-crashes
  // even at --max-old-space-size=14336, and pathologically GC-thrashes at 12 GB
  // (the safe ceiling for the 16 GB CI runner). With no-cycle off, the cold run
  // completes around the projectService baseline.
  //
  // The rule was already the dominant lint cost (52% of warm-cache time, ~7 min
  // cold) and a madge audit found it has caught zero real cycles in the 2 years
  // it was read over (5 of 6 past src cycles were benign 2-hop, the 6th a benign
  // barrel-export back-pointer in domain/automations). Disabling it costs little
  // and is what keeps the cold whole-repo lint feasible.
  //
  // To re-enable: first bound the projectService program (e.g. narrow its `files`
  // glob or point it at a scoped tsconfig) so the type program no longer spans
  // the whole repo, then this rule can be restored at `['error', { maxDepth: 2 }]`.
  {
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      'import/no-cycle': 'off',
    },
  },
] satisfies Linter.Config[]
