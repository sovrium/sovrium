/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { REPO_ROOT } from '../lib/drift/walk'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  EXTRA_IN_TURN,
  NOT_IN_TURN,
  interfaceMembers,
  readsInTurnOf,
  runPageReadWidthCensus,
  widthFindings,
} from './check-page-read-width-census'

const base = {
  members: ['fetchRecords', 'recordText'],
  inTurn: ['fetchRecords'],
  notInTurn: { recordText: 'formatting' },
  extraInTurn: {},
}

describe('widthFindings', () => {
  test('a classified reader has no finding', () => {
    expect(widthFindings(base)).toEqual([])
  })

  test('a new member in neither list is a finding', () => {
    const findings = widthFindings({ ...base, members: [...base.members, 'readThing'] })
    expect(findings).toHaveLength(1)
    expect(findings[0]).toContain('unclassified member `readThing`')
  })

  test('a listed name that is no member is a finding unless it is an extra', () => {
    expect(widthFindings({ ...base, inTurn: ['fetchRecords', 'readOutsideRows'] })).toHaveLength(1)
    expect(
      widthFindings({
        ...base,
        inTurn: ['fetchRecords', 'readOutsideRows'],
        extraInTurn: { readOutsideRows: 'a road adds it' },
      })
    ).toEqual([])
  })

  test('a stale exclusion and a double classification are findings', () => {
    expect(widthFindings({ ...base, notInTurn: { recordText: 'x', gone: 'y' } })).toHaveLength(1)
    expect(
      widthFindings({ ...base, inTurn: ['fetchRecords', 'recordText'] }).some((f) =>
        f.includes('both')
      )
    ).toBe(true)
  })
})

describe('the real tree', () => {
  test(
    'the interface walk follows the interfaces DataSourceDb extends',
    () => {
      const members = interfaceMembers(
        join(REPO_ROOT, 'src/presentation/render/resolve/data-source-contracts.ts'),
        'DataSourceDb'
      )
      expect(members).toContain('fetchRecords')
      expect(members).toContain('readViewStates')
      expect(members).toContain('fetchSystemPage')
      expect(
        readsInTurnOf(join(REPO_ROOT, 'src/presentation/render/page/page-data-reader.ts'))
      ).toContain('fetchRecords')
      for (const name of Object.keys(EXTRA_IN_TURN)) expect(members).not.toContain(name)
      for (const name of Object.keys(NOT_IN_TURN)) expect(members).toContain(name)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test(
    'is green on the tree',
    () => expect(runPageReadWidthCensus().ok).toBe(true),
    REAL_TREE_TEST_TIMEOUT_MS
  )
})
