/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { GATE_CONTRACTS_PATH, findContractLine, gateContractLine } from './gate-contract'

const FIXTURE = [
  '# Quality-gate contracts',
  '',
  '> **Caching — three gates cache.** (The `Format` gate is `bun fmt`.)',
  '',
  '> **Vacuity gate — `sovrium/no-vacuous-assertion` (ESLint, `specs/**`).** Bans …',
  '',
  '> **`Layout Drift` holds the tree to the law.** It mentions `Format` too.',
  '',
  '> **`Unit Tests` run under `CI=true`.** …',
].join('\n')

describe('findContractLine', () => {
  test('finds the paragraph whose bold lead names the gate in backticks', () => {
    expect(findContractLine(FIXTURE, 'Layout Drift')).toBe(7)
  })

  test('a mention outside a bold lead is not a contract', () => {
    // Measured on the real document: a looser match pointed `Format` at the
    // caching paragraph and `ESLint` at the vacuity rule.
    expect(findContractLine(FIXTURE, 'Format')).toBeUndefined()
    expect(findContractLine(FIXTURE, 'ESLint')).toBeUndefined()
  })

  test('drops the suffix the pipeline composes at runtime', () => {
    expect(findContractLine(FIXTURE, 'Unit Tests (auth.test.ts)')).toBe(9)
  })

  test('an empty name matches nothing', () => {
    expect(findContractLine(FIXTURE, '')).toBeUndefined()
  })
})

describe('gateContractLine', () => {
  test('names the document and the line', () => {
    expect(gateContractLine('Layout Drift', () => FIXTURE)).toBe(
      `Contract: ${GATE_CONTRACTS_PATH}:7`
    )
  })

  test('says so when no paragraph names the gate', () => {
    expect(gateContractLine('Knip', () => FIXTURE)).toBe(
      `Contract: no paragraph in ${GATE_CONTRACTS_PATH} names Knip; read the header of its script.`
    )
  })

  test('fails open when the document cannot be read', () => {
    expect(gateContractLine('Layout Drift', () => undefined)).toContain('no paragraph in')
  })
})

describe('the real contracts document', () => {
  const real = readFileSync(resolve(import.meta.dir, '..', '..', GATE_CONTRACTS_PATH), 'utf8')

  test.each(['Layout Drift', 'Path Reference Drift', 'TypeScript', 'Committed Secrets'])(
    '%s resolves to a paragraph that opens with its name',
    (gate) => {
      const line = findContractLine(real, gate)
      expect(line).toBeDefined()
      expect(real.split('\n')[(line ?? 1) - 1]).toStartWith(`> **\`${gate}\``)
    }
  )

  test('the rule stub at the old path points at the document', () => {
    const stub = readFileSync(
      resolve(import.meta.dir, '..', '..', '.claude/rules/quality-gates.md'),
      'utf8'
    )
    expect(stub).toContain(GATE_CONTRACTS_PATH)
  })
})
