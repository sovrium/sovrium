/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { authorshipWriteWarnings } from './authorship-write-validation'

const tables = [
  {
    name: 'notes',
    fields: [
      { name: 'title', type: 'single-line-text' },
      { name: 'author', type: 'created-by' },
      { name: 'stamped', type: 'updated-at' },
    ],
  },
]

const step = (data: Readonly<Record<string, unknown>>, name = 'retitle') => ({
  name,
  type: 'record',
  operator: 'update',
  props: { table: 'notes', data },
})

describe('authorshipWriteWarnings', () => {
  test('names the automation, the step, the table and every authorship field it sets', () => {
    const warnings = authorshipWriteWarnings({
      tables,
      automations: [
        { name: 'retitle-note', actions: [step({ title: 'x', author: 'a', updated_by: 'b' })] },
      ],
    })
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain("Automation 'retitle-note' step 'retitle'")
    expect(warnings[0]).toContain('author, updated_by')
    expect(warnings[0]).toContain("table 'notes'")
    expect(warnings[0]).not.toContain('title,')
  })

  test('reads a timestamp field and a step inside a branch', () => {
    const warnings = authorshipWriteWarnings({
      tables,
      automations: [
        { name: 'nested', actions: [{ type: 'if', paths: [{ actions: [step({ stamped: 1 })] }] }] },
      ],
    })
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('stamped')
  })

  test('says nothing of a step that sets only ordinary fields, or of a non-record step', () => {
    expect(
      authorshipWriteWarnings({
        tables,
        automations: [
          { name: 'plain', actions: [step({ title: 'x' }), { type: 'email', props: {} }] },
        ],
      })
    ).toEqual([])
    expect(authorshipWriteWarnings({ tables })).toEqual([])
  })
})
