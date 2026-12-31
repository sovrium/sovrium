#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Rule-proposal census — what each proposed `sovrium/*` rule would report today.
 *
 * `bun run lint:proposals` lints the union of the scopes
 * `eslint/rule-proposals.ts` names with `eslint/rule-proposals.config.ts` — the
 * proposals alone, each over its own scope — and prints one line per rule
 * (count and the first sites), plus every site with `--all`. Pass a rule id
 * (`sovrium/no-raw-db-transaction`) to print one. It always exits 0: a proposal
 * gates nothing until a real config enables it. The census measures the backlog
 * that remains, and lets a reviewer see that a proposal still matches what it
 * was written for.
 *
 * Inline `eslint-disable` comments are IGNORED (`allowInlineConfig: false`): a
 * site an existing directive silences for an enforced rule is still a site the
 * flip has to judge — the sanitize proposal's 37 directives are the point.
 *
 * Harness, not a gate: no registry runs it, `package.json` exposes it, nothing
 * fails on its output. It spawns nothing and holds no resource, so it is plain
 * TypeScript (SC1).
 */

import { join } from 'node:path'
import { ESLint } from 'eslint'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { RULE_PROPOSALS, type RuleProposal } from '../../eslint/rule-proposals'
import { REPO_ROOT } from '../lib/drift/walk'

/** One census row. */
export interface ProposalCount {
  readonly proposal: RuleProposal
  readonly sites: readonly string[]
}

/** The census, rendered. PURE, so its shape is testable without a lint run. */
export const formatCensus = (rows: readonly ProposalCount[], all: boolean): string => {
  if (rows.length === 0) {
    return [
      'Rule proposals — no rule proposals pending: every proposed rule has flipped into a real config.',
      '',
      '  The rows: eslint/rule-proposals.ts',
    ].join('\n')
  }
  const lines = [
    `Rule proposals — ${rows.length} proposed rule(s), REPORT-ONLY: nothing here fails a build.`,
    '',
  ]
  for (const { proposal, sites } of rows) {
    lines.push(
      `  ${proposal.rule}  ${sites.length} site(s)  — flips with ${proposal.flipWith} into ${proposal.flipInto}`,
      `    ${proposal.finding}`
    )
    for (const site of all ? sites : sites.slice(0, 5)) lines.push(`      ${site}`)
    if (!all && sites.length > 5) lines.push(`      … and ${sites.length - 5} more (--all)`)
  }
  lines.push('', '  The rows: eslint/rule-proposals.ts')
  return lines.join('\n')
}

const census = async (proposals: readonly RuleProposal[]): Promise<readonly ProposalCount[]> => {
  // An empty pattern list makes `lintFiles` lint the whole cwd: never hand it one.
  if (proposals.length === 0) return []
  const eslint = new ESLint({
    cwd: REPO_ROOT,
    overrideConfigFile: join(REPO_ROOT, 'eslint', 'rule-proposals.config.ts'),
    allowInlineConfig: false,
    errorOnUnmatchedPattern: false,
  })
  const results = await eslint.lintFiles([...new Set(proposals.flatMap((p) => p.files))])
  return proposals.map((proposal) => ({
    proposal,
    sites: results.flatMap((result) =>
      result.messages
        .filter((message) => message.ruleId === proposal.rule)
        .map((message) => `${result.filePath.slice(REPO_ROOT.length + 1)}:${message.line}`)
    ),
  }))
}

const main = async (argv: readonly string[]): Promise<number> => {
  const only = argv.find((arg) => arg.startsWith('sovrium/'))
  const proposals = RULE_PROPOSALS.filter((p) => only === undefined || p.rule === only)
  printStderr(formatCensus(await census(proposals), argv.includes('--all')))
  return 0
}

if (import.meta.main) {
  process.exit(await main(process.argv.slice(2)))
}
