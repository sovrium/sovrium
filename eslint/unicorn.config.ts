/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import unicornPlugin from 'eslint-plugin-unicorn'
import type { Linter, Rule, SourceCode } from 'eslint'

/**
 * `unicorn/no-null`, held to VALUE positions (`null` as an expression), as it
 * was through unicorn 80.
 *
 * Unicorn 81 added two things to the rule, and this keeps neither:
 *
 * - a `TSNullKeyword` listener that reports `null` in a TYPE (`T | null`):
 *   about 4,400 new sites, most of them the honest type of a value the code
 *   does not own (a DOM API, a driver row, a JSON body). Rewriting those to
 *   `undefined` changes what the types say, not what the code does, and the
 *   rule offers it as a suggestion, never a fix. The upstream rule has no
 *   option to turn it off, so the listener is dropped here.
 * - type-aware exemptions (a `null` an external signature requires). The rule
 *   is given no type information (`parserServices` without a program), so it
 *   falls back to its syntax-only verdict, which is unicorn 80's plus its new
 *   built-in browser-API exemptions. That also keeps it runnable by `bun lint`,
 *   which hands a JavaScript rule too little of a type for that check (ADR-159).
 *
 * The rule keeps its id, `unicorn/no-null`, so every directive and suppression
 * naming it still means the same. `scripts/drift/check-lint-canary.ts` seeds a
 * value-position `null` and fails if the rule stops reporting it.
 */
const withoutTypeInformation = (context: Rule.RuleContext): Rule.RuleContext => {
  // Derived objects, not proxies: both are frozen, and a proxy may not lie
  // about a frozen property. Every other member is read through the prototype.
  const sourceCode = Object.create(context.sourceCode, {
    parserServices: { value: {} },
  }) as SourceCode
  return Object.create(context, {
    sourceCode: { value: sourceCode },
    getSourceCode: { value: () => sourceCode },
  }) as Rule.RuleContext
}

const upstreamNoNull = unicornPlugin.rules['no-null'] as Rule.RuleModule

const noNullInValues: Rule.RuleModule = {
  ...upstreamNoNull,
  create: (context) => {
    const { TSNullKeyword: _typePositions, ...valuePositions } = upstreamNoNull.create(
      withoutTypeInformation(context)
    )
    return valuePositions
  },
}

const unicorn = {
  ...unicornPlugin,
  rules: { ...unicornPlugin.rules, 'no-null': noNullInValues },
}

export default [
  // Code Quality - eslint-plugin-unicorn (curated rules)
  // Cherry-picked rules that complement existing FP/architecture enforcement
  {
    files: ['**/*.{ts,tsx,mts,cts,js,jsx}'],
    ignores: ['*.config.ts', '**/*.config.ts'], // Exclude config files
    plugins: {
      unicorn,
    },
    rules: {
      // Prefer undefined over null (aligns with FP patterns)
      'unicorn/no-null': 'error',

      // Use node: protocol for built-in imports (modern best practice)
      'unicorn/prefer-node-protocol': 'error',

      // Consistent function scoping for better organization
      'unicorn/consistent-function-scoping': 'error',

      // Disable nested ternary rule - conflicts with Prettier formatting
      // Prettier removes parentheses that this rule requires, creating an infinite loop
      'unicorn/no-nested-ternary': 'off',

      // Prefer switch over multiple if/else (readability)
      'unicorn/prefer-switch': ['warn', { minimumCases: 3 }],

      // Cleaner Promise usage
      'unicorn/no-useless-promise-resolve-reject': 'error',

      // Better error handling patterns
      'unicorn/prefer-type-error': 'error',

      // Numeric separators for readability (1_000_000 vs 1000000)
      'unicorn/numeric-separators-style': [
        'warn',
        {
          onlyIfContainsSeparator: false,
          number: {
            minimumDigits: 5,
            groupLength: 3,
            // unicorn 65 added `fractionGroupLength` (default: no separators in
            // the fraction). The tree groups fractions in threes from the left
            // (`0.039_28`), which is what unicorn 64 did; keep it.
            fractionGroupLength: 3,
          },
        },
      ],

      // Throw errors, not primitives
      'unicorn/throw-new-error': 'off', // Conflicts with functional/no-throw-statements

      // Prefer Set#has() over Array#includes() for performance
      'unicorn/prefer-set-has': 'warn',

      // Prefer modern Array methods
      'unicorn/prefer-array-flat': 'error',
      'unicorn/prefer-array-flat-map': 'error',

      // Better string methods
      'unicorn/prefer-string-starts-ends-with': 'error',
      'unicorn/prefer-string-trim-start-end': 'error',

      // File naming conventions are now enforced by check-file plugin (see below)
      // Removed: 'unicorn/filename-case' - replaced with eslint-plugin-check-file
    },
  },

  // No row for `**/*.generated.ts`: `eslint/base.config.ts` ignores every
  // generated file globally, so a `null` a generator emits is the generator's
  // own test to catch.

  // `unicorn/no-null` is a DOMAIN rule. The domain models absence as `undefined`
  // / `Option`, and that is where the ban earns its keep. Every other layer of
  // `src/` speaks to an API whose absence value IS `null` — SQL NULL through
  // Drizzle, JSON `null` on the wire, React's `null` render, `Map.get`-free DOM
  // APIs (`getAttribute`, `querySelector`) — so the rule there would produce
  // suppression comments, not better code.
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/domain/**'],
    rules: {
      'unicorn/no-null': 'off',
    },
  },
] satisfies Linter.Config[]
