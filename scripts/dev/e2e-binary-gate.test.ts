/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { PACKAGING_SPEC_DIR } from '../build/ensure-binary'
import {
  REBUILD_COMMAND,
  binaryDependentSpecs,
  needsCompiledBinary,
  staleBinaryRefusal,
  type BinaryGateInput,
} from './e2e-binary-gate'

const DEPENDENT = "test('x', { tag: '@regression' }, () => { compiledBinaryFreshness() })"
const STALE = { current: false, reason: 'build inputs changed since yesterday' } as const

const never = (): never => {
  throw new Error('hashed')
}

const gate = (patch: Partial<BinaryGateInput>): string | undefined =>
  staleBinaryRefusal({
    domain: 'cli/commands',
    dependents: ['specs/cli/commands/skills.spec.ts'],
    rest: [],
    env: {},
    freshness: () => STALE,
    ...patch,
  })

describe('needsCompiledBinary', () => {
  test('a regression spec calling compiledBinaryFreshness needs the binary', () => {
    expect(needsCompiledBinary(DEPENDENT)).toBe(true)
  })

  test('a spec naming it only in prose, or never swept, does not', () => {
    expect(needsCompiledBinary("test('x', { tag: '@regression' }, () => {})")).toBe(false)
    expect(needsCompiledBinary('// see compiledBinaryFreshness for why')).toBe(false)
    expect(
      needsCompiledBinary("test('x', { tag: '@spec' }, () => compiledBinaryFreshness())")
    ).toBe(false)
  })
})

describe('staleBinaryRefusal', () => {
  test('a stale binary refuses the sweep, naming the specs and the rebuild command', () => {
    const message = gate({})
    expect(message).toContain('specs/cli/commands runs 1 spec file(s)')
    expect(message).toContain(STALE.reason)
    expect(message).toContain('specs/cli/commands/skills.spec.ts')
    expect(message).toContain(REBUILD_COMMAND)
  })

  test('a current binary lets the sweep run', () => {
    expect(gate({ freshness: () => ({ current: true, reason: 'matching inputs' }) })).toBe(
      undefined
    )
  })

  test('a domain with no binary-dependent spec never hashes the build inputs', () => {
    let asked = 0
    const freshness = (): typeof STALE => {
      asked += 1
      return STALE
    }
    expect(gate({ dependents: [], freshness })).toBe(undefined)
    expect(asked).toBe(0)
  })

  test('the packaging opt-out and a run that runs nothing pass without hashing', () => {
    expect(gate({ env: { SOVRIUM_SKIP_BINARY_BUILD: '1' }, freshness: never })).toBe(undefined)
    expect(gate({ rest: ['--list'], freshness: never })).toBe(undefined)
  })

  test('a long list is cut at five', () => {
    const dependents = Array.from({ length: 7 }, (_, i) => `specs/cli/s${i}.spec.ts`)
    const message = gate({ dependents }) ?? ''
    expect(message).toContain('specs/cli/s4.spec.ts')
    expect(message).not.toContain('specs/cli/s5.spec.ts')
    expect(message).toContain('and 2 more')
  })
})

describe('binaryDependentSpecs', () => {
  let root = ''
  const write = (path: string, text: string): void => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'sovrium-e2e-binary-gate-'))
    write('specs/cli/commands/skills.spec.ts', DEPENDENT)
    write('specs/cli/commands/plain.spec.ts', "test('y', { tag: '@regression' }, () => {})")
    write(`${PACKAGING_SPEC_DIR}/runtime.spec.ts`, DEPENDENT)
  })

  afterAll(() => rmSync(root, { recursive: true, force: true }))

  test('lists the dependent specs of a domain, repo-relative', () => {
    expect(binaryDependentSpecs(root, 'cli')).toEqual(['specs/cli/commands/skills.spec.ts'])
  })

  test('leaves the packaging tier to the setup that rebuilds for it', () => {
    expect(binaryDependentSpecs(root, 'infrastructure')).toEqual([])
  })
})
