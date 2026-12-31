/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The flat config the `bun run lint:proposals` census lints with — and ONLY it.
 *
 * Never imported by `eslint.config.ts`: every rule here is a PROPOSAL
 * (`eslint/rule-proposals.ts`), enabled by no real config yet. The census hands
 * this file to ESLint as `overrideConfigFile`, so ESLint loads it at run time
 * and the TypeScript program never follows the plugin's import of every rule
 * module into `bun check` (the `eslint/` tree is outside `tsconfig.json`'s
 * `include`, and a static import from `scripts/` would drag it in).
 *
 * Syntactic only: the TypeScript parser WITHOUT a project, so the census is a
 * seconds-long scan rather than a typed lint. Each proposal is one block with
 * its own scope, at `warn` so a finding never aborts the run.
 */

import { parser } from 'typescript-eslint'
import { RULE_PROPOSALS, type RuleProposal } from './rule-proposals'
import { sovriumPlugin } from './rules/plugin'
import type { Linter } from 'eslint'

/** The global ignores the census shares with `eslint/base.config.ts`. */
const GLOBAL_IGNORES = ['**/*.generated.ts', 'vendor/**', 'node_modules/**', 'dist/**']

/** One proposal's block. Exported for `rule-proposals.test.ts`. */
export const proposalBlock = (proposal: RuleProposal): Linter.Config => ({
  files: [...proposal.files],
  ignores: [...proposal.ignores],
  plugins: { sovrium: sovriumPlugin },
  languageOptions: {
    parser,
    ecmaVersion: 2022,
    sourceType: 'module',
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
  linterOptions: { reportUnusedDisableDirectives: 'off' },
  rules: { [proposal.rule]: ['warn', ...(proposal.options ?? [])] } as Linter.RulesRecord,
})

export default [
  { ignores: GLOBAL_IGNORES },
  ...RULE_PROPOSALS.map(proposalBlock),
] satisfies Linter.Config[]
