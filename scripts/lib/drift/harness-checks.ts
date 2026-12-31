/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The drift checks on the Claude Code harness context (what the repository's own
 * instructions cost to load) that `check-drift.ts` registers, kept in a sibling
 * on the `id-checks.ts` precedent: the registry file is frozen at its size
 * ceiling, so a registration grows a sibling rather than the registry.
 *
 *   - Instruction Budget: the sizes of `CLAUDE.md`, `.claude/rules/`, the agent
 *     descriptions and prompts and the skills, against
 *     `scripts/baselines/instruction-budget.json` and the harness limits
 *     (`docs/architecture/patterns/harness-context.md` §3). ENFORCING:
 *     shrink-only ceilings, hard caps with dated exceptions.
 *   - Agent Context Budget: what the binary hands an END USER's AI before one
 *     change (scaffolded brief, shipped skills, the config-editor agent, the
 *     stdio MCP tools/list and prompts/list; the brief is the PORTABLE one,
 *     AGENTS.md), against `scripts/baselines/agent-context-budget.json`.
 *     REPORT-ONLY (ADR-092).
 *   - Agent Tool Parity: the edit operations table, the stdio MCP tools and the
 *     `sovrium op` verb are one set (ADR-092 D4). ENFORCING, no baseline.
 *   - Optional Resource Catalogue: every row `sovrium add` installs carries an
 *     allowed licence (`scripts/baselines/optional-resource-licences.json`), an
 *     exact version and, for an archive, a sha256. ENFORCING.
 *   - Own Runtime Catalogue Drift: every runtime build and model the desktop
 *     shell may download (`desktop/src-tauri/own-runtime-catalogue.json`,
 *     ADR-166) carries an allowed licence, a sha256, a size and an https
 *     address, names a known computer or a proposed model, and is signed
 *     consistently. ENFORCING, no baseline.
 *   - Gate Contract Coverage: every drift-check and quality-step name has a
 *     paragraph in `docs/architecture/quality-gates.md` a red run can point at.
 *     ENFORCING against the drain-only `scripts/baselines/gate-contract-coverage.json`.
 *   - Lint Canary: each pass of the Lint gate (`bun lint` and the narrow typed
 *     ESLint pass, ADR-159) still reports a seeded violation of the rules it
 *     owns, and no typed rule is on where the narrow pass does not lint.
 *     ENFORCING, no baseline.
 *   - Skill Eval Tools Drift: each skill eval suite's saved `_tools.json` is the
 *     engine's served list for the tools the suite mocks. ENFORCING.
 *   - Agent Instructions Drift: the pointers and the copies another tool than
 *     Claude Code reads (`GEMINI.md`, `docs/contributing/rules/`, `playbooks/`…)
 *     equal what their one hand-edited source renders. ENFORCING, no baseline.
 *   - Agent Files: an agent's `name:` is its file name and its `skills:` exist.
 *     ENFORCING, no baseline.
 *   - Committed Guard Rules: the rules a hook holds at a tool call, on the files
 *     (copyright header, wait loop, E2E scope). ENFORCING, no baseline.
 */

import { runAgentContextBudget } from '../../drift/check-agent-context-budget'
import { runAgentFiles } from '../../drift/check-agent-files'
import { runAgentInstructionsDrift } from '../../drift/check-agent-instructions-drift'
import { runAgentToolParity } from '../../drift/check-agent-tool-parity'
import { runCommittedGuardRules } from '../../drift/check-committed-guard-rules'
import { runGateContractCoverage } from '../../drift/check-gate-contract-coverage'
import { runInstructionBudget } from '../../drift/check-instruction-budget'
import { runLintCanary } from '../../drift/check-lint-canary'
import { runOptionalResourceCatalogue } from '../../drift/check-optional-resource-catalogue'
import { runOwnRuntimeCatalogue } from '../../drift/check-own-runtime-catalogue'
import { runSkillEvalTools } from '../../drift/check-skill-eval-tools'
import { driftGate } from './registry-names'
import type { DriftOutcome } from '../drift-types'

/** The shape `check-drift.ts` declares as `DriftCheck`, restated to avoid a cycle. */
export interface HarnessDriftCheck {
  readonly name: string
  readonly skipFlag: string
  readonly run: () => DriftOutcome | Promise<DriftOutcome>
}

export const HARNESS_DRIFT_CHECKS: readonly HarnessDriftCheck[] = [
  {
    ...driftGate('Instruction Budget'),
    run: () => runInstructionBudget(),
  },
  { ...driftGate('Agent Context Budget'), run: () => runAgentContextBudget() },
  { ...driftGate('Agent Tool Parity'), run: () => runAgentToolParity() },
  {
    ...driftGate('Optional Resource Catalogue'),
    run: () => runOptionalResourceCatalogue(),
  },
  { ...driftGate('Own Runtime Catalogue Drift'), run: () => runOwnRuntimeCatalogue() },
  { ...driftGate('Gate Contract Coverage'), run: () => runGateContractCoverage() },
  { ...driftGate('Lint Canary'), run: () => runLintCanary() },
  { ...driftGate('Skill Eval Tools Drift'), run: () => runSkillEvalTools() },
  { ...driftGate('Agent Instructions Drift'), run: () => runAgentInstructionsDrift() },
  { ...driftGate('Agent Files'), run: () => runAgentFiles() },
  { ...driftGate('Committed Guard Rules'), run: () => runCommittedGuardRules() },
]
