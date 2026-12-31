#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Gate Contract Coverage: every gate has a contract paragraph a red run can point at.
 *
 * A red gate prints one line about its contract (`scripts/lib/gate-contract.ts`):
 * the line of its paragraph in `docs/architecture/quality-gates.md`, or a
 * sentence saying there is none. The second form is a gate whose failure sends
 * the reader to a script header. This check runs the SAME matcher,
 * `findContractLine`, over every drift-check name and every quality-step name
 * (both read from `scripts/lib/drift/registry-names.ts`, which imports no gate),
 * so the coverage it reports is the coverage a red run sees.
 *
 * ENFORCING against a DRAIN-ONLY baseline (`scripts/baselines/gate-contract-coverage.json`):
 *
 *   - a gate with no paragraph that is not baselined fails (a new gate lands
 *     with its contract, or it does not land);
 *   - a baselined gate that now has a paragraph, or is no longer a gate, fails
 *     as a STALE entry: the baseline only ever holds real gaps, so its length
 *     is the backlog;
 *   - `--update-baseline` drops drained entries and REFUSES to add one.
 *
 * It also holds `QUALITY_STEP_NAMES` equal to the step names `check-quality.ts`
 * writes (its `name: '…'` literals, complete in that one file): a step missing
 * from the list would be a gate this check never looks at.
 *
 * Usage:
 *   bun run scripts/drift/check-gate-contract-coverage.ts                    # check
 *   bun run scripts/drift/check-gate-contract-coverage.ts --list             # print the gaps
 *   bun run scripts/drift/check-gate-contract-coverage.ts --update-baseline  # drop drained entries
 *
 * Exit codes: 0 every gap baselined and no stale entry, 1 otherwise.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as Schema from 'effect/Schema'
import {
  BASELINE_UPDATE_FLAG,
  baselineUpdateRequested,
  diffAgainstBaseline,
  readBaseline,
  writeBaseline,
} from '../lib/drift/baseline'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloors, censusLine } from '../lib/drift/floors'
import { DRIFT_GATES, QUALITY_STEP_NAMES } from '../lib/drift/registry-names'
import { REPO_ROOT } from '../lib/drift/walk'
import { GATE_CONTRACTS_PATH, findContractLine } from '../lib/gate-contract'
import type { DriftOutcome } from '../lib/drift-types'

const CHECK = 'check-gate-contract-coverage'

export const BASELINE_PATH = join(REPO_ROOT, 'scripts', 'baselines', 'gate-contract-coverage.json')

const UPDATE_COMMAND = `bun run scripts/drift/${CHECK}.ts ${BASELINE_UPDATE_FLAG}`

const QUALITY_SCRIPT = 'scripts/quality/check-quality.ts'

const BaselineSchema = Schema.Struct({ missing: Schema.Array(Schema.String) })

/** What the check reads; injectable so the test drives it without the tree. */
export interface CoverageInputs {
  readonly driftNames: readonly string[]
  readonly qualityNames: readonly string[]
  /** The step names `check-quality.ts` writes, as parsed from its source. */
  readonly qualitySourceNames: readonly string[]
  readonly contracts: string
  readonly baseline: readonly string[]
}

/** True when no paragraph's bold lead names the gate: the predicate a red run uses. */
export const lacksContract = (contracts: string, name: string): boolean =>
  findContractLine(contracts, name) === undefined

/** Every `name: '…'` literal in the quality pipeline's source, deduplicated. */
export const qualityStepLiterals = (source: string): readonly string[] => [
  ...new Set([...source.matchAll(/\bname: '([^']+)'/g)].map((match) => match[1] ?? '')),
]

/** Paragraphs whose bold lead names something in backticks: the document's contracts. */
const contractParagraphs = (contracts: string): number =>
  contracts.split('\n').filter((line) => /^> \*\*[^*]*`[^`]+`/.test(line)).length

const CANARIES: readonly Canary<{ readonly contracts: string; readonly name: string }>[] = [
  {
    name: 'bold lead names the gate',
    input: { contracts: '> **`Knip` fails on an unused export.** Why…', name: 'Knip' },
    expect: 'silent',
    why: 'the matcher no longer finds a paragraph written the documented way, so every gate reads as uncovered.',
  },
  {
    name: 'a mention outside the bold lead',
    input: { contracts: '> **Caching.** `Format` reuses its cache.', name: 'Format' },
    expect: 'flag',
    why: 'a passing mention now counts as a contract, which is the false match the bold-lead rule was written to stop.',
  },
  {
    name: 'no paragraph at all',
    input: { contracts: '# Gates\n\nNothing here.', name: 'Island Drift' },
    expect: 'flag',
    why: 'a document without the gate reads as covering it, so the check passes over an empty contract set.',
  },
  {
    name: 'runtime suffix dropped',
    input: { contracts: '> **`Unit Tests` run in shards.**', name: 'Unit Tests (shard 2)' },
    expect: 'silent',
    why: 'the check no longer strips the suffix the pipeline composes, so it disagrees with the line a red run prints.',
  },
]

const readInputs = (): CoverageInputs => ({
  driftNames: DRIFT_GATES.map((gate) => gate.name),
  qualityNames: QUALITY_STEP_NAMES,
  qualitySourceNames: qualityStepLiterals(readFileSync(join(REPO_ROOT, QUALITY_SCRIPT), 'utf8')),
  contracts: readFileSync(join(REPO_ROOT, GATE_CONTRACTS_PATH), 'utf8'),
  baseline: readBaseline(BASELINE_PATH, BaselineSchema, {
    check: CHECK,
    updateCommand: UPDATE_COMMAND,
  }).missing,
})

export interface CoverageResult {
  readonly gates: readonly string[]
  readonly missing: readonly string[]
  /** Uncovered and not baselined: each fails. */
  readonly added: readonly string[]
  /** Baselined but covered now, or no longer a gate: each fails. */
  readonly stale: readonly string[]
  /** Step names the source writes that the names module lacks, and the reverse. */
  readonly unlistedSteps: readonly string[]
  readonly unwrittenSteps: readonly string[]
}

/** The measurement, after the instrument proves it can see. Throws on a broken one. */
export const measureCoverage = (inputs: CoverageInputs): CoverageResult => {
  runCanaries(CHECK, CANARIES, ({ contracts, name }) => lacksContract(contracts, name))
  assertFloors([
    {
      check: CHECK,
      name: 'drift-check name(s) in registry-names.ts',
      actual: inputs.driftNames.length,
      min: 40,
      why: 'The names module no longer lists the registry, so the check covers a fraction of it.',
    },
    {
      check: CHECK,
      name: `step name literal(s) in ${QUALITY_SCRIPT}`,
      actual: inputs.qualitySourceNames.length,
      min: 10,
      why: 'The step-name parse matched almost nothing, so the list it guards is unchecked.',
    },
    {
      check: CHECK,
      name: `contract paragraph(s) in ${GATE_CONTRACTS_PATH}`,
      actual: contractParagraphs(inputs.contracts),
      min: 20,
      why: 'The contracts document was not read, or its paragraph shape changed under the matcher.',
    },
  ])
  const gates = [...new Set([...inputs.driftNames, ...inputs.qualityNames])]
  const missing = gates.filter((name) => lacksContract(inputs.contracts, name)).sort()
  const diff = diffAgainstBaseline(missing, inputs.baseline)
  const listed = new Set(inputs.qualityNames)
  const written = new Set(inputs.qualitySourceNames)
  return {
    gates,
    missing,
    added: diff.added,
    stale: [...diff.removed].sort(),
    unlistedSteps: inputs.qualitySourceNames.filter((name) => !listed.has(name)),
    unwrittenSteps: inputs.qualityNames.filter((name) => !written.has(name)),
  }
}

const render = (result: CoverageResult): string => {
  const lines: string[] = []
  if (result.added.length > 0) {
    lines.push(
      `${result.added.length} gate(s) have no contract paragraph in ${GATE_CONTRACTS_PATH}:`,
      ...result.added.map((name) => `  ${name}`),
      '  Add a paragraph whose bold lead names the gate in backticks (> **`<Gate>` …**).'
    )
  }
  if (result.stale.length > 0) {
    lines.push(
      `${result.stale.length} baselined gate(s) now have a paragraph or no longer exist:`,
      ...result.stale.map((name) => `  ${name}`),
      `  Drop them with \`${UPDATE_COMMAND}\`.`
    )
  }
  if (result.unlistedSteps.length > 0 || result.unwrittenSteps.length > 0) {
    lines.push(
      `QUALITY_STEP_NAMES (scripts/lib/drift/registry-names.ts) disagrees with ${QUALITY_SCRIPT}:`,
      ...result.unlistedSteps.map((name) => `  written but not listed: ${name}`),
      ...result.unwrittenSteps.map((name) => `  listed but not written: ${name}`)
    )
  }
  return lines.join('\n')
}

export const runGateContractCoverage = (inputs: CoverageInputs = readInputs()): DriftOutcome => {
  const result = measureCoverage(inputs)
  censusLine(CHECK, [
    `${result.gates.length} gate name(s) (drift registry + quality steps)`,
    `${result.gates.length - result.missing.length} with a contract paragraph`,
    `${result.missing.length} baselined gap(s)`,
    canaryCensus(CANARIES),
    'not covered: whether a paragraph says anything true about its gate',
  ])
  const report = render(result)
  return { ok: report === '', report }
}

if (import.meta.main) {
  const argv = process.argv.slice(2)
  const inputs = readInputs()
  if (argv.includes('--list')) {
    process.stdout.write(`${measureCoverage(inputs).missing.join('\n')}\n`)
  } else if (baselineUpdateRequested(argv)) {
    const result = measureCoverage(inputs)
    if (result.added.length > 0) {
      process.stderr.write(
        `Error: refusing to add ${result.added.join(', ')} to the baseline; write the paragraph.\n`
      )
      process.exit(1)
    }
    writeBaseline(BASELINE_PATH, { missing: result.missing })
    process.stdout.write(`Baseline holds ${result.missing.length} gap(s).\n`)
  } else {
    const outcome = runGateContractCoverage(inputs)
    if (!outcome.ok) process.stderr.write(`Error: ${outcome.report}\n`)
    process.exit(outcome.ok ? 0 : 1)
  }
}
