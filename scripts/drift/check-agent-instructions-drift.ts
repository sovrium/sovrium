#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Agent Instructions Drift — what another tool than Claude Code reads is what
 * Claude Code reads.
 *
 * One hand-edited source per instruction: `AGENTS.md`, `.claude/rules/*.md`,
 * `.claude/skills/<name>/SKILL.md`. The pointers (`GEMINI.md`,
 * `.github/copilot-instructions.md`, `.cursor/rules/`) and the copies
 * (`docs/contributing/rules/`, `docs/contributing/playbooks/`) are rendered from
 * them by `scripts/lib/agent-instructions/`. This renders them again and
 * compares byte for byte, in both directions: a stale or hand-edited copy, a
 * missing one, and a file no source gives.
 *
 * A source the renderer refuses (a declared edit that matches nothing any more,
 * a rule in neither list of the manifest, wording only Claude Code can follow)
 * is a finding with its fix, not a broken instrument.
 *
 * Enforcing, no baseline. Invoked by:
 *   - `bun run scripts/drift/check-agent-instructions-drift.ts`
 *   - `check-drift.ts` (skip with `--skip-agent-instructions`)
 *
 * Exit codes: 0 in step, 1 a copy or a source is wrong.
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { compareCopy, staleCopies } from '../lib/agent-instructions/compare'
import {
  FIX_COMMAND,
  PLAYBOOKS_DIR,
  POINTERS,
  RULES_DIR,
  renderAgentInstructions,
} from '../lib/agent-instructions/render'
import { InstructionSourceError, residueIn } from '../lib/agent-instructions/transform'
import { canaryCensus, runCanaries } from '../lib/drift/canaries'
import { assertFloors, censusLine } from '../lib/drift/floors'
import { REPO_ROOT } from '../lib/drift/walk'
import type { StaleCopy } from '../lib/agent-instructions/compare'
import type { Canary } from '../lib/drift/canaries'
import type { DriftOutcome } from '../lib/drift-types'

const CHECK = 'check-agent-instructions-drift'

/** A floor on the playbooks and the rules, each family with its index. */
const MIN_RULES = 5
const MIN_PLAYBOOKS = 10

interface Probe {
  readonly committed: string | undefined
  readonly rendered: string | undefined
}

const COPY_CANARIES: readonly Canary<Probe>[] = [
  {
    name: 'equal',
    input: { committed: 'a\n', rendered: 'a\n' },
    expect: 'silent',
    why: 'every green run would fail.',
  },
  {
    name: 'edited by hand',
    input: { committed: 'a\nmine\n', rendered: 'a\n' },
    expect: 'flag',
    why: 'a line added to a copy survives, and two tools read two rules.',
  },
  {
    name: 'missing',
    input: { committed: undefined, rendered: 'a\n' },
    expect: 'flag',
    why: 'a deleted pointer leaves its tool with no instructions, unnoticed.',
  },
  {
    name: 'orphan',
    input: { committed: 'a\n', rendered: undefined },
    expect: 'flag',
    why: 'the copy of a withdrawn rule stays published.',
  },
]

const RESIDUE_CANARIES: readonly Canary<string>[] = [
  {
    name: 'a Claude Code tool',
    input: 'Enter plan mode with the `EnterPlanMode` tool.',
    expect: 'flag',
    why: 'an instruction no other tool can follow is published.',
  },
  {
    name: 'a dynamic command line',
    input: '!`git worktree list`',
    expect: 'flag',
    why: 'a line only Claude Code expands is published as text.',
  },
  {
    name: 'a command said to be Claude Code’s',
    input: 'a code review (`/code-review` in Claude Code)',
    expect: 'silent',
    why: 'the wording that names the equivalent is refused.',
  },
]

const describe = (stale: readonly StaleCopy[]): string =>
  stale.length === 0
    ? 'Every copy of the agent instructions matches its source.'
    : [
        `${stale.length} generated file(s) do not match their source.`,
        ...stale.map((copy) => `  ${copy.path}: ${copy.reason}`),
        '',
        'These files are GENERATED: write in `AGENTS.md`, `.claude/rules/` or `.claude/skills/`, then:',
        `  ${FIX_COMMAND}`,
      ].join('\n')

export const runAgentInstructionsDrift = (root: string = REPO_ROOT): DriftOutcome => {
  runCanaries(
    CHECK,
    COPY_CANARIES,
    ({ committed, rendered }) => compareCopy('p', committed, rendered).length > 0
  )
  runCanaries(CHECK, RESIDUE_CANARIES, (line) => residueIn(line).length > 0)

  let rendered: ReadonlyMap<string, string>
  try {
    rendered = renderAgentInstructions(root)
  } catch (error) {
    if (!(error instanceof InstructionSourceError)) throw error
    return { ok: false, report: error.message }
  }
  const under = (dir: string): number =>
    [...rendered.keys()].filter((path) => path.startsWith(`${dir}/`)).length
  const why = 'The manifest was emptied or not read: the copies are not being compared.'
  assertFloors([
    { check: CHECK, name: 'rule page(s) rendered', actual: under(RULES_DIR), min: MIN_RULES, why },
    {
      check: CHECK,
      name: 'playbook(s) rendered',
      actual: under(PLAYBOOKS_DIR),
      min: MIN_PLAYBOOKS,
      why,
    },
    {
      check: CHECK,
      name: 'pointer(s) rendered beside a root AGENTS.md',
      actual: existsSync(join(root, 'AGENTS.md'))
        ? POINTERS.filter((path) => rendered.get(path)?.includes('`AGENTS.md`')).length
        : 0,
      min: POINTERS.length,
      why: 'A pointer to a file that is not there leaves its tool with no instructions.',
    },
  ])
  const stale = staleCopies(root, rendered)
  censusLine('agent-instructions', [
    `compared ${rendered.size} generated file(s): ${POINTERS.length} pointer(s), ${under(RULES_DIR)} under ${RULES_DIR}/, ${under(PLAYBOOKS_DIR)} under ${PLAYBOOKS_DIR}/`,
    `${canaryCensus(COPY_CANARIES)} on the copies, ${canaryCensus(RESIDUE_CANARIES)} on the wording`,
    'not covered: whether a tool loads its pointer, and whether an instruction is right',
  ])
  return { ok: stale.length === 0, report: describe(stale) }
}

const main = (): number => {
  const outcome = runAgentInstructionsDrift()
  if (outcome.ok) console.log(outcome.report)
  else printStderr(outcome.report)
  return outcome.ok ? 0 : 1
}

if (import.meta.main) process.exit(main())
