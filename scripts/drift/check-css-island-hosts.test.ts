/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for CSS Island Hosts: the value reader on each host shape, the
 * comparison on fixtures (a forgotten host, an every-page host, an exemption,
 * a stale exemption), the floor and canaries, and one live run.
 */

import { describe, expect, test } from 'bun:test'
import ts from 'typescript'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  assertScanAlive,
  compareHosts,
  readTypeHosts,
  runCssIslandHosts,
  scanHosts,
  type TypeHosts,
} from './check-css-island-hosts'

const scan = (source: string) => {
  const sf = ts.createSourceFile(
    '/repo/src/presentation/x.tsx',
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  )
  return scanHosts([sf], sf)
}

describe('scanHosts', () => {
  test('reads a JSX literal, a conditional with undefined, and an object property', () => {
    const result = scan(`
      const a = <div data-island="crud-form" />
      const b = <div data-island={on ? 'comments' : undefined} />
      const c = { 'data-island': 'record-field-button' }
      const d = <div data-island={'kanban'} />`)
    expect(result.literals).toEqual(['comments', 'crud-form', 'kanban', 'record-field-button'])
    expect(result.dynamic).toEqual([])
  })

  test('follows a same-file const and the logical operators', () => {
    const result = scan(`
      const FLOW = 'signature-pad-flow'
      const a = <div data-island={FLOW} />
      const b = <div data-island={live && 'ai-chat'} />
      const c = <div data-island={'tabs' ?? x} />`)
    expect(result.literals).toEqual(['ai-chat', 'signature-pad-flow'])
    // `??` with an undecidable side is undecidable as a whole: it is reported, never guessed.
    expect(result.dynamic).toHaveLength(1)
  })

  test('a parameter is dynamic and named by its location', () => {
    const result = scan(`const f = (type: string) => <div data-island={type} />`)
    expect(result.literals).toEqual([])
    expect(result.dynamic).toHaveLength(1)
    expect(result.dynamic[0]).toMatch(/:1$/)
  })

  test('data-island-props is not a host', () => {
    expect(scan(`const a = <div data-island-props="{}" />`).literals).toEqual([])
  })
})

const host = (type: string, literals: readonly string[]): TypeHosts => ({
  type,
  literals,
  dynamic: [],
})

describe('compareHosts', () => {
  test('a host the table omits is missing; a listed or every-page host is not', () => {
    const findings = compareHosts(
      [host('button', ['open-import', 'crud-form', 'command'])],
      { button: ['open-import'] },
      {}
    )
    expect(findings.missing).toEqual(['button → crud-form'])
  })

  test('an exemption absorbs its host; one no walk needs is stale', () => {
    const findings = compareHosts(
      [host('stepper', ['crud-form'])],
      { stepper: ['stepper'] },
      { stepper: { 'crud-form': 'reason', 'open-import': 'reason' } }
    )
    expect(findings.missing).toEqual([])
    expect(findings.stale).toEqual(['stepper → open-import'])
  })
})

describe('assertScanAlive', () => {
  test('throws under the floor', () => {
    const hosts = [host('table', ['table'])]
    expect(() => assertScanAlive(hosts, compareHosts(hosts, { table: ['table'] }, {}))).toThrow(
      /scan broke/
    )
  })
})

describe('live tree', () => {
  test(
    'the tree passes and the canaries hold',
    () => {
      const hosts = readTypeHosts()
      expect(hosts.find((entry) => entry.type === 'button')?.literals).toContain('crud-form')
      expect(runCssIslandHosts().ok).toBe(true)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})
