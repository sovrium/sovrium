/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import ts from 'typescript'
import { parseModule } from '../lib/ts-ast-reader'
import {
  classifyTestBlocks,
  countTopLevelAlternations,
  isMutationCall,
  isMutationMethodProperty,
  isOracleCall,
} from './check-spec-oracle-drift'

/**
 * Behavioural contract for the `Spec Oracle Drift` extractors.
 *
 * This check is REPORT-ONLY, which makes it unusually easy for it to rot
 * unnoticed: a classifier that silently stops matching produces a smaller
 * number, and a smaller number reads as progress. The floors and canaries in
 * the check itself defend the aggregate; these tests defend the PREDICATES, so
 * that a rename inside `isOracleCall` fails here rather than quietly deflating
 * next month's census.
 *
 * The negative half matters most. `.get(` is `Map.get` far more often than it
 * is a follow-up HTTP read, and `method:` is a property name that appears in
 * plenty of non-request objects.
 */

const parse = (source: string): ts.SourceFile => parseModule('t.spec.ts', source)

/** The first CallExpression in a snippet, for the single-node predicates. */
const firstCall = (source: string): ts.CallExpression => {
  let found: ts.CallExpression | undefined
  const walk = (node: ts.Node): void => {
    if (!found && ts.isCallExpression(node)) found = node
    node.forEachChild(walk)
  }
  walk(parse(source))
  if (!found) throw new Error('fixture contains no call expression')
  return found
}

const firstPropertyAssignment = (source: string): ts.Node => {
  let found: ts.Node | undefined
  const walk = (node: ts.Node): void => {
    if (!found && ts.isPropertyAssignment(node)) found = node
    node.forEachChild(walk)
  }
  walk(parse(source))
  if (!found) throw new Error('fixture contains no property assignment')
  return found
}

describe('isMutationCall', () => {
  test('recognises every mutating verb on an HTTP receiver', () => {
    expect(isMutationCall(firstCall(`request.post('/x')`))).toBe(true)
    expect(isMutationCall(firstCall(`request.patch('/x')`))).toBe(true)
    expect(isMutationCall(firstCall(`request.put('/x')`))).toBe(true)
    expect(isMutationCall(firstCall(`request.delete('/x')`))).toBe(true)
  })

  test('is receiver-gated — `.delete()` on a Set is not an HTTP mutation', () => {
    expect(isMutationCall(firstCall(`seen.delete('x')`))).toBe(false)
    expect(isMutationCall(firstCall(`cache.put('k', v)`))).toBe(false)
  })

  test('does not treat a read as a mutation', () => {
    expect(isMutationCall(firstCall(`request.get('/x')`))).toBe(false)
  })
})

describe('isMutationMethodProperty', () => {
  test("recognises the fetch-style `method: 'POST'` spelling", () => {
    expect(isMutationMethodProperty(firstPropertyAssignment(`f({ method: 'POST' })`))).toBe(true)
    expect(isMutationMethodProperty(firstPropertyAssignment(`f({ method: 'delete' })`))).toBe(true)
  })

  test('ignores a GET and a non-method property', () => {
    expect(isMutationMethodProperty(firstPropertyAssignment(`f({ method: 'GET' })`))).toBe(false)
    expect(isMutationMethodProperty(firstPropertyAssignment(`f({ verb: 'POST' })`))).toBe(false)
  })
})

describe('isOracleCall', () => {
  test('a direct database read is an oracle', () => {
    expect(isOracleCall(firstCall(`executeQuery('SELECT 1')`))).toBe(true)
  })

  test('a follow-up HTTP read is an oracle', () => {
    expect(isOracleCall(firstCall(`request.get('/api/x')`))).toBe(true)
  })

  test('a side channel is an oracle', () => {
    expect(isOracleCall(firstCall(`storage.download('k')`))).toBe(true)
    expect(isOracleCall(firstCall(`mailpit.latest()`))).toBe(true)
    expect(isOracleCall(firstCall(`webhook.received()`))).toBe(true)
  })

  test('a Playwright locator assertion is an oracle', () => {
    expect(isOracleCall(firstCall(`expect(page.getByRole('row')).toHaveCount(2)`))).toBe(true)
  })

  test('`Map.get` is NOT a follow-up read — the receiver gate is load-bearing', () => {
    expect(isOracleCall(firstCall(`headers.get('content-type')`))).toBe(false)
    expect(isOracleCall(firstCall(`params.get('id')`))).toBe(false)
  })

  test('an assertion on the mutation response is NOT an oracle', () => {
    expect(isOracleCall(firstCall(`expect(res.status()).toBe(201)`))).toBe(false)
    expect(isOracleCall(firstCall(`expect(body.id).toBeTruthy()`))).toBe(false)
  })
})

describe('classifyTestBlocks', () => {
  test('flags a mutation whose only assertion is on its own response', () => {
    const blocks = classifyTestBlocks(
      parse(`
        test('creates a record', async ({ request }) => {
          const res = await request.post('/api/x', { data: {} })
          expect(res.status()).toBe(201)
        })
      `)
    )
    expect(blocks).toHaveLength(1)
    expect(blocks[0]?.mutates).toBe(true)
    expect(blocks[0]?.hasOracle).toBe(false)
  })

  test('credits an oracle that lives in a LATER test.step of the same test', () => {
    const blocks = classifyTestBlocks(
      parse(`
        test('creates and verifies', async ({ request }) => {
          await test.step('SPEC-001: create', async () => {
            await request.post('/api/x', { data: {} })
          })
          await test.step('SPEC-002: verify', async () => {
            const rows = await executeQuery('SELECT 1')
            expect(rows.rowCount).toBe(1)
          })
        })
      `)
    )
    expect(blocks).toHaveLength(1)
    expect(blocks[0]?.mutates).toBe(true)
    expect(blocks[0]?.hasOracle).toBe(true)
  })

  test('marks a fixme test so it is never reported as a finding', () => {
    const blocks = classifyTestBlocks(
      parse(`test.fixme('unimplemented', async ({ request }) => { await request.post('/x') })`)
    )
    expect(blocks[0]?.isFixme).toBe(true)
  })

  test('a read-only test is not mutating', () => {
    const blocks = classifyTestBlocks(
      parse(`
        test('lists records', async ({ request }) => {
          const res = await request.get('/api/x')
          expect(res.status()).toBe(200)
        })
      `)
    )
    expect(blocks[0]?.mutates).toBe(false)
  })

  test('does not double-count nested callbacks as separate test blocks', () => {
    const blocks = classifyTestBlocks(
      parse(`
        test('a', async () => { await test.step('s1', async () => {}) })
        test('b', async () => {})
      `)
    )
    expect(blocks.map((b) => b.title)).toEqual(['a', 'b'])
  })
})

describe('countTopLevelAlternations', () => {
  test('counts a depth-zero alternation and ignores a grouped one', () => {
    expect(countTopLevelAlternations(parse(`expect(s).toMatch(/circular|cycle/)`))).toBe(1)
    expect(countTopLevelAlternations(parse(`expect(s).toMatch(/prefix(?:a|b)suffix/)`))).toBe(0)
  })

  test('strips the flags suffix before reading the source', () => {
    expect(countTopLevelAlternations(parse(`expect(s).toMatch(/a|b/i)`))).toBe(1)
    expect(countTopLevelAlternations(parse(`expect(s).toMatch(/(a|b)/gi)`))).toBe(0)
  })
})
