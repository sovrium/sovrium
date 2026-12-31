/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  censusDeletionRoads,
  evaluateForgetPairs,
  findForgetSites,
  probeRoads,
  ROAD_CANARIES,
  runRecordForgetPairs,
  twinOf,
} from './check-record-forget-pairs'

describe('Record Forget Pairs', () => {
  test('the tree passes: every status-forget call has its translation twin', () => {
    const outcome = runRecordForgetPairs()
    expect(outcome.report).toContain('each with its translation twin')
    expect(outcome.report).toContain('each forgetting what was kept or reviewed')
    expect(outcome.ok).toBe(true)
  })

  test('a bulk delete that forgets statuses but not translations fails', () => {
    const text = [
      'export const bulkDelete = async (tx, dialect, ids) => {',
      '  await forgetAiComputeStatuses(tx, dialect, { appId, tableName }, ids)',
      '}',
    ].join('\n')
    const sites = findForgetSites('src/x/bulk.ts', text)
    expect(sites).toEqual([
      { where: 'src/x/bulk.ts:2', callee: 'forgetAiComputeStatuses', twinPresent: false },
    ])
    const outcome = evaluateForgetPairs(sites)
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain(
      'src/x/bulk.ts:2 — forgetAiComputeStatuses without forgetRecordTranslations'
    )
  })

  test('the twin in a SIBLING function does not count', () => {
    const text = [
      'const a = async () => { await forgetAiComputeStatuses(tx, d, s, ids) }',
      'const b = async () => { await forgetRecordTranslations(tx, d, s, ids) }',
    ].join('\n')
    expect(findForgetSites('f.ts', text).map((site) => site.twinPresent)).toEqual([false])
  })

  test('the paired call in the same function passes, for both pairs', () => {
    const text = [
      'const purge = async () => {',
      '  await forgetAiComputeStatuses(tx, d, s, ids)',
      '  await forgetRecordTranslations(tx, d, s, ids)',
      '}',
      'const reseed = (db) => inTx(db, async (tx) => {',
      '  await forgetTableAiComputeStatuses(tx, d, scope)',
      '  await forgetTableTranslations(tx, d, scope.tableName)',
      '})',
    ].join('\n')
    const sites = findForgetSites('f.ts', text)
    expect(sites.map((site) => [site.callee, site.twinPresent])).toEqual([
      ['forgetAiComputeStatuses', true],
      ['forgetTableAiComputeStatuses', true],
    ])
    expect(evaluateForgetPairs(sites).ok).toBe(true)
  })

  test('the wrong twin does not satisfy a pair', () => {
    const text =
      'const f = async () => { await forgetTableAiComputeStatuses(); await forgetRecordTranslations() }'
    expect(findForgetSites('f.ts', text)[0]?.twinPresent).toBe(false)
  })

  test('a comment or a string naming the forgetter is not a call', () => {
    const text = [
      '// forgetAiComputeStatuses(tx) is called elsewhere',
      "const label = 'forgetAiComputeStatuses(tx)'",
    ].join('\n')
    expect(findForgetSites('f.ts', text)).toEqual([])
  })

  test('an Object.prototype name in a swept function is not a forgetter', () => {
    const text = [
      'const purge = async (id) => {',
      '  const key = id.toString()',
      '  const own = Object.prototype.hasOwnProperty.call(rows, key)',
      '  return own.valueOf() && constructor()',
      '}',
    ].join('\n')
    expect(findForgetSites('f.ts', text)).toEqual([])
    expect(twinOf('toString')).toBeUndefined()
    expect(twinOf('constructor')).toBeUndefined()
    expect(twinOf('forgetAiComputeStatuses')).toBe('forgetRecordTranslations')
  })
})

const PROBE = 'src/infrastructure/database/probe.ts'
const DELETES = 'run(on, sql`DELETE FROM ${sql.identifier(relation)} WHERE id = ${id}`)'
/** A road through one function clearing the stores it names. */
const clears = (stores: string): string =>
  `const forgetIt = (on) => clear(on, [${stores}])\nconst erase = async (on, id) => { await ${DELETES}; await forgetIt(on) }\n`
const roadsOf = (text: string, ...rest: [Parameters<typeof probeRoads>[1]?]) => {
  const { sources, reviewed } = probeRoads(text, ...rest)
  return censusDeletionRoads(sources, reviewed)
}

describe('Record Forget Pairs, the roads', () => {
  for (const canary of ROAD_CANARIES) {
    test(`${canary.expect === 'flag' ? 'reports' : 'accepts'} ${canary.name}`, () => {
      const { sources, reviewed } = canary.input
      expect(censusDeletionRoads(sources, reviewed).failures.length > 0).toBe(
        canary.expect === 'flag'
      )
    })
  }

  test('a road that skips the shared function is named, with its line', () => {
    expect(roadsOf(`\nexport const erase = (on, id) => ${DELETES}\n`).failures).toEqual([
      `${PROBE}#erase (line 2) deletes from an app table and forgets nothing kept of its records`,
    ])
  })

  test('one shared function serves every road, and a function calling it counts too', () => {
    const census = roadsOf(
      [
        `const one = async (on, id) => { await ${DELETES}; await forgetRemoved(on, [id]) }`,
        'const forgetErased = (on, ids) => forgetRemoved(on, ids)',
        `const two = async (on, id) => { await ${DELETES}; await forgetErased(on, [id]) }`,
      ].join('\n')
    )
    expect(census.failures).toEqual([])
    expect(census.roads.map(({ key, forgets }) => [key, forgets])).toEqual([
      [`${PROBE}#one`, true],
      [`${PROBE}#two`, true],
    ])
    expect(census.forgetting).toContain('forgetErased')
  })

  test('a function that names one store of the two is not a forgetting one', () => {
    expect(roadsOf(clears("'ai_compute_status', 'record_translations'")).failures).toEqual([])
    expect(roadsOf(clears("'ai_compute_status'")).failures).toHaveLength(1)
  })

  test('two functions forgetting in turn, neither clearing anything, are not forgetting ones', () => {
    const circle = 'const forgetA = () => forgetB()\nconst forgetB = () => forgetA()\n'
    const { failures, forgetting } = roadsOf(
      `${circle}const erase = async (on, id) => { await ${DELETES}; await forgetA() }\n`
    )
    expect(failures).toHaveLength(1)
    expect(forgetting).not.toContain('forgetA')
  })

  test('a second deletion of a reviewed road is a finding, and so is a row over nothing', () => {
    const row = { [`${PROBE}#erase`]: { statements: 1, reason: 'links only' } }
    expect(roadsOf(`const erase = (on, id) => ${DELETES}\n`, row).failures).toEqual([])
    expect(
      roadsOf(`const erase = (on, id) => [${DELETES}, ${DELETES}]\n`, row).failures[0]
    ).toContain('is reviewed for 1 deletion(s) and holds 2')
    expect(roadsOf('const nothing = 1\n', row).failures[0]).toContain('remove its row')
  })

  test('an engine table is counted, and never judged', () => {
    const { failures, roads, unjudged } = roadsOf(
      "const prune = (on) => run(on, sql`DELETE FROM ${sql.identifier('runs')} WHERE a = 1`)\n"
    )
    expect([failures, roads, unjudged]).toEqual([[], [], 1])
  })
})
