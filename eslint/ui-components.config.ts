/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { Linter } from 'eslint'

/**
 * Array-mutation guards. Re-declared here rather than imported because ESLint
 * flat config is last-write-wins PER RULE KEY: any block below that declares
 * `no-restricted-syntax` REPLACES the array `typescript.config.ts` (error, all
 * `.ts`/`.tsx`) and `react.config.ts` (warn, all `.tsx`) set for the same files.
 * Every such block must therefore carry these forward or silently drop them.
 */
const IMMUTABILITY_SELECTORS = [
  {
    selector: 'CallExpression[callee.property.name="push"]',
    message: 'Avoid array.push() - use immutable patterns like [...array, item] instead',
  },
  {
    selector: 'CallExpression[callee.property.name="pop"]',
    message: 'Avoid array.pop() - use immutable patterns like array.slice(0, -1) instead',
  },
  {
    selector: 'CallExpression[callee.property.name="shift"]',
    message: 'Avoid array.shift() - use immutable patterns like array.slice(1) instead',
  },
  {
    selector: 'CallExpression[callee.property.name="unshift"]',
    message: 'Avoid array.unshift() - use immutable patterns like [item, ...array] instead',
  },
  {
    selector: 'CallExpression[callee.property.name="splice"]',
    message:
      'Avoid array.splice() - use immutable patterns like array.slice() and spread operator instead',
  },
  {
    selector: 'CallExpression[callee.property.name="reverse"]',
    message: 'Avoid array.reverse() - use [...array].reverse() to avoid mutation',
  },
  {
    selector: 'CallExpression[callee.property.name="sort"]',
    message: 'Avoid array.sort() - use [...array].sort() to avoid mutation',
  },
] as const

/**
 * React-19 manual-memoization advisories, carried forward from
 * `react.config.ts` for the same last-write-wins reason. They stay ADVISORY:
 * the `.tsx` block below is `warn`, matching the severity they are declared at
 * upstream. (`bun run quality` passes `--max-warnings 0`, so a warning still
 * fails the gate — the severity is about intent, not enforcement.)
 */
const REACT_MEMOIZATION_SELECTORS = [
  {
    selector: 'CallExpression[callee.name="useMemo"]',
    message:
      'React 19 Compiler handles memoization automatically. Only use useMemo for expensive computations (>100ms). Consider removing if not needed.',
  },
  {
    selector: 'CallExpression[callee.name="useCallback"]',
    message:
      'React 19 Compiler stabilizes callbacks automatically. Only use useCallback if passing to memoized child components. Consider removing if not needed.',
  },
  {
    selector: 'CallExpression[callee.object.name="React"][callee.property.name="memo"]',
    message:
      'React 19 Compiler optimizes re-renders automatically. Only use React.memo for components with expensive renders. Consider removing if not needed.',
  },
] as const

/**
 * Ban hand-rolled author-className concatenation.
 *
 * `${defaults} ${className}` and `[defaults, className].join(' ')` leave BOTH
 * classes of a conflicting pair in the list and let CSS source order pick the
 * winner. That order is Tailwind's, not the renderer's — Tailwind v4 emits
 * utilities in its own order, not in the order a renderer concatenated them —
 * so an author's `p-8` did NOT reliably beat a recipe's `p-4`. The renderers
 * that did this all carried a comment claiming the author "wins at the Tailwind
 * cascade"; the comment was false, which is why the pattern is banned by a rule
 * rather than by convention.
 *
 * Use `resolveClasses(defaults, author, floor)` from
 * `@/presentation/design/resolve-classes` instead: it runs the list
 * through tailwind-merge, which DROPS the loser, so the outcome is decided in
 * code rather than by the stylesheet.
 *
 * SCOPE — deliberately narrow, to keep the false-positive rate at zero: it fires
 * only when the LAST fragment is an identifier or member whose name ends in
 * `className`/`ClassName`, i.e. exactly the "recipe first, author last" shape.
 * `${className} ${defaults}`, `[a, b].join(' ')` and a plain array of class
 * strings are all invisible to it. Conditional class lists built with `cn(...)`
 * are untouched — `cn` already de-conflicts.
 */
const CLASSNAME_CONCAT_SELECTORS = [
  {
    selector: 'TemplateLiteral > Identifier.expressions:last-child[name=/[cC]lassName$/]',
    message:
      'Do not concatenate an author className into a template literal — the loser of a Tailwind conflict survives and CSS source order decides the winner. Use resolveClasses(defaults, author, floor) from @/presentation/design/resolve-classes.',
  },
  {
    selector:
      'TemplateLiteral > MemberExpression.expressions:last-child[property.name=/[cC]lassName$/]',
    message:
      'Do not concatenate an author className into a template literal — the loser of a Tailwind conflict survives and CSS source order decides the winner. Use resolveClasses(defaults, author, floor) from @/presentation/design/resolve-classes.',
  },
  {
    selector:
      'CallExpression[callee.property.name="join"] ArrayExpression > Identifier.elements:last-child[name=/[cC]lassName$/]',
    message:
      'Do not join an author className onto a class array — the loser of a Tailwind conflict survives and CSS source order decides the winner. Use resolveClasses(defaults, author, floor) from @/presentation/design/resolve-classes.',
  },
  {
    selector:
      'CallExpression[callee.property.name="join"] ArrayExpression > MemberExpression.elements:last-child[property.name=/[cC]lassName$/]',
    message:
      'Do not join an author className onto a class array — the loser of a Tailwind conflict survives and CSS source order decides the winner. Use resolveClasses(defaults, author, floor) from @/presentation/design/resolve-classes.',
  },
] as const

export default [
  // UI Components - Pragmatic rules for presentation layer
  {
    files: ['src/presentation/**/*.{ts,tsx}'],
    rules: {
      // React components: Allow PascalCase for all functions (internal or exported)
      '@typescript-eslint/naming-convention': [
        'error',
        // Variables: camelCase, UPPER_CASE, or PascalCase
        {
          selector: 'variable',
          format: ['camelCase', 'UPPER_CASE', 'PascalCase'],
          leadingUnderscore: 'allow',
        },
        // Functions: Allow both camelCase and PascalCase (for React components)
        {
          selector: 'function',
          format: ['camelCase', 'PascalCase'],
        },
        // Classes, Interfaces, Types, Enums: PascalCase
        {
          selector: 'typeLike',
          format: ['PascalCase'],
        },
        // Object properties: Allow any format
        {
          selector: 'property',
          format: null,
          leadingUnderscore: 'allow',
        },
      ],

      // UI components need side effects for DOM manipulation
      'functional/no-expression-statements': [
        'warn',
        {
          ignoreVoid: true,
          ignoreCodePattern: [
            // React and DOM patterns
            '.*\\.focus\\(\\)',
            '.*\\.blur\\(\\)',
            '.*\\.scrollIntoView\\(\\)',
            'ref\\.current',
            'event\\.(preventDefault|stopPropagation)',
            'set[A-Z].*', // setState functions
            '.*\\.addEventListener',
            '.*\\.removeEventListener',
            'document\\.',
            'window\\.',
            // Console
            'console\\.',
          ],
        },
      ],

      // UI components work with external libraries that use mutable types
      'functional/prefer-immutable-types': [
        'warn',
        {
          enforcement: 'None', // Disable for UI components
        },
      ],

      // UI state management sometimes needs let
      'functional/no-let': 'warn',

      // Some UI patterns need reassignment
      'no-param-reassign': [
        'warn',
        {
          props: true,
          ignorePropertyModificationsFor: ['event', 'e', 'ref', 'acc'],
        },
      ],
    },
  },
  // React islands: client-side interactive components with async mutations and state management.
  // Islands use TanStack Query mutations (async await), DOM navigation, and React state —
  // all of which produce expression statements.
  {
    files: ['src/presentation/islands/**/*.{ts,tsx}'],
    rules: {
      'functional/no-expression-statements': 'off',
    },
  },
  // Class-merge guardrail: every author `className` must go through
  // `resolveClasses`, never through concatenation. Split in two blocks by
  // extension so each one reproduces exactly the severity and selector set it
  // replaces for those files (last-write-wins, see IMMUTABILITY_SELECTORS):
  // `.ts` replaces typescript.config.ts (error), `.tsx` replaces
  // react.config.ts (warn). Both are composed BEFORE the palette block below,
  // which is narrower and therefore wins for the files it names — so that block
  // re-includes CLASSNAME_CONCAT_SELECTORS too.
  {
    files: ['src/presentation/**/*.ts'],
    rules: {
      'no-restricted-syntax': ['error', ...IMMUTABILITY_SELECTORS, ...CLASSNAME_CONCAT_SELECTORS],
    },
  },
  {
    files: ['src/presentation/**/*.tsx'],
    rules: {
      'no-restricted-syntax': [
        'warn',
        ...REACT_MEMOIZATION_SELECTORS,
        ...IMMUTABILITY_SELECTORS,
        ...CLASSNAME_CONCAT_SELECTORS,
      ],
    },
  },
  // Design-system token guardrail: ban literal Tailwind palette color utilities in
  // className string/template literals. Prebuilt islands and the SSR component registry
  // MUST style with canonical role tokens (`bg-bg`, `text-fg`, `bg-primary`,
  // `border-border`, …) defined in src/infrastructure/css/theme/default-theme-layer.ts,
  // NOT raw palette ramps (`bg-blue-600`, `text-gray-700`) or `bg-white`/`text-black`.
  // Role tokens flip correctly under app-supplied themes and dark mode; literal palette
  // colors are theme-blind. See the design-system token cheat-sheet in default-theme-layer.ts.
  //
  // NOTE: ESLint flat config is last-write-wins per file for a given rule key. This block is
  // composed AFTER react.config.ts, which sets `no-restricted-syntax` at WARN for **/*.{tsx,jsx}.
  // Re-declaring the rule REPLACES that array for the scoped files below, so we re-include the
  // array-mutation immutability guards (carried at error here — stricter is fine) PLUS the new
  // palette-color bans. We intentionally DROP the React-19 useMemo/useCallback/React.memo
  // discouragements for these files: those are advisory `warn`-level guidance, and these
  // interactive islands legitimately use stabilized callbacks for memoized children — folding
  // them into this error-level rule would wrongly escalate intentional call sites to errors.
  {
    files: [
      'src/presentation/islands/**/*.{ts,tsx}',
      'src/presentation/render/registry/island-*.{ts,tsx}',
      'src/presentation/render/registry/ai-chat-component.tsx',
      'src/presentation/render/registry/special-components.tsx',
    ],
    rules: {
      'no-restricted-syntax': [
        'error',
        // --- Immutability guards (inherited from typescript.config.ts via react.config.ts) ---
        ...IMMUTABILITY_SELECTORS,
        // --- Class-merge guardrail (see CLASSNAME_CONCAT_SELECTORS) ---
        ...CLASSNAME_CONCAT_SELECTORS,
        // --- Design-system: ban literal Tailwind palette color utilities in className strings ---
        {
          selector:
            'Literal[value=/\\b(bg|text|border|ring|shadow|fill|stroke|divide|outline|decoration|accent|caret|from|to|via)-(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(50|100|200|300|400|500|600|700|800|900|950)\\b/]',
          message:
            'Literal Tailwind palette color (e.g. bg-blue-600, text-gray-700) is banned in islands/SSR-registry. Use a canonical design-system role token (bg-bg, text-fg, bg-primary, border-border, …) from src/infrastructure/css/theme/default-theme-layer.ts so it flips correctly under app themes + dark mode.',
        },
        {
          selector: 'Literal[value=/\\b(bg|text|border|ring|fill|stroke)-(white|black)\\b/]',
          message:
            'Literal bg-white/text-black (etc.) is banned in islands/SSR-registry. Use a canonical design-system role token (bg-bg, text-fg, bg-bg-overlay, …) from src/infrastructure/css/theme/default-theme-layer.ts so surfaces flip correctly in dark mode.',
        },
        {
          selector:
            'TemplateElement[value.raw=/\\b(bg|text|border|ring|shadow|fill|stroke|divide|outline|decoration|accent|caret|from|to|via)-(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(50|100|200|300|400|500|600|700|800|900|950)\\b/]',
          message:
            'Literal Tailwind palette color in a template-literal className is banned in islands/SSR-registry. Use a canonical design-system role token from src/infrastructure/css/theme/default-theme-layer.ts.',
        },
        {
          selector:
            'TemplateElement[value.raw=/\\b(bg|text|border|ring|fill|stroke)-(white|black)\\b/]',
          message:
            'Literal bg-white/text-black in a template-literal className is banned in islands/SSR-registry. Use a canonical design-system role token from src/infrastructure/css/theme/default-theme-layer.ts.',
        },
      ],
    },
  },

  // `key` before any `{...spread}` on a JSX element. After a spread, the JSX
  // transform falls back to the classic `createElement`, which the automatic
  // runtime never imports; typecheck, eslint, `bun fmt` and the bundler all
  // accept it. Every `.tsx` in the tree, not only `src/presentation/`: the
  // fallback is the transform's, wherever the file lives. See the rule header.
  // NO `plugins` KEY, see `eslint/rules/plugin.ts`.
  {
    files: ['**/*.{tsx,jsx}'],
    rules: {
      'sovrium/jsx-key-before-spread': 'error',
    },
  },

  // An element drawn with a button recipe carries the button anatomy
  // (`data-slot="button"` + the `data-size` its recipe draws) or another
  // anatomy slot, so `design.density.controls: scaled` reaches it (DEC-1310).
  // Per file and syntactic: a recipe built in ANOTHER file, a hand-spelled
  // copy (`islands/parts/report-read.ts`) and imperative DOM code
  // (`confirm-gate-runtime.ts`) are invisible to it. See the rule header for
  // the full list of what it cannot see.
  //
  // `open-overlay-specimen.tsx` is exempt: it draws a still DEPICTION of an
  // open dialog's footer, whose two `<span>`s wear the button recipe and are
  // not controls; DEC-1310 lists them among the deliberate exceptions.
  // NO `plugins` KEY, see `eslint/rules/plugin.ts`.
  {
    files: ['src/**/*.tsx'],
    ignores: ['src/presentation/render/elements/open-overlay-specimen.tsx'],
    rules: {
      'sovrium/button-recipe-anatomy': 'error',
    },
  },
] satisfies Linter.Config[]
