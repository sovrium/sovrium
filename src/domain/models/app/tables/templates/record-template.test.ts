/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { MAX_TEMPLATE_CHILD_RECORDS, RecordTemplatesSchema } from './record-template'

const decode = (value: unknown) => Schema.decodeUnknownResult(RecordTemplatesSchema)(value)

const records = (n: number) => Array.from({ length: n }, (_, i) => ({ label: `Step ${i + 1}` }))

const withChildren = (n: number) => [
  { name: 'kickoff', children: [{ table: 'tasks', field: 'project', records: records(n) }] },
]

const bugReport = {
  name: 'bug_report',
  label: 'Bug report',
  default: true,
  values: { status: 'triage', reporter: '$currentUser' },
  children: [
    {
      table: 'checklist_items',
      field: 'task',
      records: [{ label: 'Reproduce' }, { label: 'Fix' }],
    },
  ],
}

describe('RecordTemplatesSchema', () => {
  test('accepts a template with values, children and a repeat', () => {
    expect(
      decode([
        bugReport,
        { name: 'weekly_review', repeat: { cron: '0 9 * * 1', timezone: 'Europe/Paris' } },
      ])._tag
    ).toBe('Success')
  })

  test('refuses a name that is not snake_case', () => {
    expect(decode([{ ...bugReport, name: 'Bug Report' }])._tag).toBe('Failure')
  })

  test('refuses a cron that runs more than once an hour', () => {
    expect(decode([{ name: 'ping', repeat: { cron: '*/5 * * * *' } }])._tag).toBe('Failure')
    expect(decode([{ name: 'ping', repeat: { cron: '* 9 * * *' } }])._tag).toBe('Failure')
    expect(decode([{ name: 'ping', repeat: { cron: '15 * * * *' } }])._tag).toBe('Success')
  })

  test('refuses an unknown time zone', () => {
    expect(
      decode([{ name: 'ping', repeat: { cron: '0 9 * * *', timezone: 'Mars/Olympus' } }])._tag
    ).toBe('Failure')
  })

  test(`refuses more than ${MAX_TEMPLATE_CHILD_RECORDS} child records in one template`, () => {
    expect(decode(withChildren(MAX_TEMPLATE_CHILD_RECORDS))._tag).toBe('Success')
    expect(decode(withChildren(MAX_TEMPLATE_CHILD_RECORDS + 1))._tag).toBe('Failure')
  })

  test('refuses a children group with no record', () => {
    expect(
      decode([{ name: 'kickoff', children: [{ table: 'tasks', field: 'project', records: [] }] }])
        ._tag
    ).toBe('Failure')
  })
})
