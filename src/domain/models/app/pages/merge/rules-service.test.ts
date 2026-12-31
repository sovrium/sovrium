/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { ruleFindings } from './rules-service'

const REFERENCES = {
  tables: new Map([
    ['tickets', new Set(['title', 'status'])],
    ['customers', new Set(['name'])],
  ]),
  forms: new Set(['reply', 'escalate']),
  paths: new Set(['/dashboard']),
}
const CONTEXT = { references: REFERENCES, pageTable: 'tickets' }
const NODE = 'p:/components/0'

const read = (drawn: Record<string, string>, baseline: Record<string, string> = {}) =>
  ruleFindings({ node: NODE, entry: undefined, drawn, baseline }, CONTEXT)

describe('ruleFindings', () => {
  test('writes each edited rule as its property, in the config shape', () => {
    const found = read(
      {
        visible: '{"record":{"field":"status","eq":"Open"}}',
        source: '{"table":"customers"}',
        form: 'escalate',
        href: '/dashboard',
        bind: 'Hi, $currentUser.name',
      },
      { bind: 'Hello, $currentUser.name' }
    )
    expect(found.changes.map((change) => change.property)).toEqual([
      'content',
      'visibility',
      'dataSource',
      'formRef',
      'action',
    ])
    expect(found.rebound).toBe(true)
    expect(found.apply({ type: 'button' })).toEqual({
      type: 'button',
      content: 'Hi, $currentUser.name',
      visibility: { record: { field: 'status', eq: 'Open' } },
      dataSource: { table: 'customers' },
      formRef: 'escalate',
      action: { type: 'navigate', path: '/dashboard' },
    })
  })

  test('refuses a table, a field, a form or a page the config does not declare, by name', () => {
    const found = read({
      visible: '{"record":{"field":"owner","isNotEmpty":true}}',
      source: '{"table":"deployments"}',
      form: 'refund',
      href: '/reports',
    })
    expect(found.changes).toEqual([])
    expect(found.refused.map((refusal) => refusal.code)).toEqual([
      'UNDECLARED_REFERENCE',
      'UNDECLARED_REFERENCE',
      'UNDECLARED_REFERENCE',
      'UNDECLARED_REFERENCE',
    ])
    const reasons = found.refused.map((refusal) => refusal.reason).join(' ')
    for (const name of ['owner', 'deployments', 'refund', '/reports'])
      expect(reasons).toContain(name)
  })

  test('refuses a data source sorting or filtering on a field its table does not declare, by name', () => {
    for (const [source, field] of [
      ['{"table":"tickets","sort":[{"field":"deadline","direction":"asc"}]}', 'deadline'],
      [
        '{"table":"tickets","filter":[{"field":"assignee","operator":"eq","value":"N"}]}',
        'assignee',
      ],
    ] as const) {
      const found = read({ source })
      expect(found.changes).toEqual([])
      expect(found.refused).toEqual([
        { node: NODE, code: 'UNDECLARED_REFERENCE', reason: expect.stringContaining(field) },
      ])
    }
  })

  test('writes a data source sorting or filtering on a declared field or a system column', () => {
    const found = read({
      source:
        '{"table":"tickets","sort":[{"field":"created_at","direction":"desc"}],"filter":[{"field":"status","operator":"eq","value":"Open"}]}',
    })
    expect(found.refused).toEqual([])
    expect(found.changes.map((change) => change.property)).toEqual(['dataSource'])
  })

  test('sets aside a rule the unedited export carries too, and names one that is no JSON', () => {
    expect(read({ form: 'reply' }, { form: 'reply' }).changes).toEqual([])
    expect(read({ visible: 'admins only' }).ignored).toEqual([
      expect.objectContaining({ node: NODE }),
    ])
  })

  test('never writes a link off the app or a table named through $env: neither is declared', () => {
    for (const href of [
      'https://evil.example',
      '//evil.example',
      'javascript:alert(1)',
      '$env.HOME',
    ]) {
      expect(read({ href }).refused).toEqual([
        expect.objectContaining({ code: 'UNDECLARED_REFERENCE' }),
      ])
    }
    expect(read({ source: '{"table":"$env.TABLE"}' }).refused).toEqual([
      expect.objectContaining({ code: 'UNDECLARED_REFERENCE' }),
    ])
    expect(read({ form: '$env.FORM' }).changes).toEqual([])
  })
})
