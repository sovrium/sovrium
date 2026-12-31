/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * Where a red gate's contract is written, so the failure names it.
 *
 * The per-gate contracts (rationale, failure contract, skip flag) live in one
 * on-demand document, one blockquote paragraph per gate. Nothing loads it
 * whole; the failing gate points at its own paragraph.
 *
 * A paragraph belongs to a gate only when its BOLD LEAD names the gate in
 * backticks (`> **\`Layout Drift\` …**`). A looser match (a bare word, or a
 * backticked mention elsewhere in a paragraph) would point a gate at another
 * gate's paragraph, and a wrong line is worse than none. A gate with no
 * paragraph says so, which is itself the finding: its contract is its script's
 * header.
 */
export const GATE_CONTRACTS_PATH = 'docs/architecture/quality-gates.md'

const REPO_ROOT = resolve(import.meta.dir, '..', '..')

/**
 * The 1-based line of the paragraph whose bold lead names `gateName`, or
 * `undefined`. A runtime suffix the pipeline composes (`Unit Test (x.test.ts)`)
 * is dropped before matching.
 */
export const findContractLine = (contracts: string, gateName: string): number | undefined => {
  const bare = gateName.replace(/\s*\(.*$/, '').trim()
  if (bare === '') return undefined
  const ticked = `\`${bare}\``
  const index = contracts.split('\n').findIndex((line) => {
    if (!line.startsWith('> **')) return false
    const leadEnd = line.indexOf('**', 4)
    return (leadEnd === -1 ? line : line.slice(4, leadEnd)).includes(ticked)
  })
  return index === -1 ? undefined : index + 1
}

/** Read the contracts document; `undefined` when it cannot be read (fails open). */
const readContracts = (): string | undefined => {
  try {
    return readFileSync(resolve(REPO_ROOT, GATE_CONTRACTS_PATH), 'utf8')
  } catch {
    return undefined
  }
}

/**
 * The one line a red gate prints about its contract:
 * `Contract: docs/architecture/quality-gates.md:<line>`, or a sentence saying
 * the document has no paragraph for it.
 */
export const gateContractLine = (
  gateName: string,
  read: () => string | undefined = readContracts
): string => {
  const contracts = read()
  const line = contracts === undefined ? undefined : findContractLine(contracts, gateName)
  return line === undefined
    ? `Contract: no paragraph in ${GATE_CONTRACTS_PATH} names ${gateName.replace(/\s*\(.*$/, '')}; read the header of its script.`
    : `Contract: ${GATE_CONTRACTS_PATH}:${line}`
}
