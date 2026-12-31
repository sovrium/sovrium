/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { csvColumns, csvRow, richTextAnswerNames } from './form-submissions-csv'
import type { App } from '@/domain/models/app'
import type { PermissionCaller } from '@/domain/models/app/auth/permission-evaluation'
import type { Form } from '@/domain/models/app/forms'

const form = {
  id: 1,
  name: 'team-registration',
  title: 'Register your team',
  submitTo: { table: 'registrations' },
  fields: [
    { kind: 'table-field', column: 'team_name' },
    {
      kind: 'repeat',
      name: 'attendees',
      label: 'Attendees',
      table: 'attendees',
      link: 'registration',
      fields: [
        { kind: 'table-field', column: 'full_name', label: 'Full name' },
        { kind: 'table-field', column: 'email', label: 'Email' },
      ],
    },
  ],
} as unknown as Form

const admin: PermissionCaller = { role: 'admin' }

describe('a repeating group in the submissions CSV', () => {
  test('is one column, headed by the group label', () => {
    expect(csvColumns(form)).toEqual([
      'id',
      'submitted_at',
      'status',
      'classification',
      'team_name',
      'Attendees',
    ])
  })

  test('holds one line per row, each value neutralised on its own', () => {
    const row = csvRow(
      {
        id: 's1',
        submittedAt: '2026-11-11T10:00:00.000Z',
        status: 'received',
        data: {
          team_name: 'The Kiln Crew',
          attendees: [
            { full_name: 'Amara Okafor', email: 'amara@kiln.example' },
            { full_name: '=SUM(A1:A9)', email: '+33 6 12' },
          ],
        },
      },
      form,
      admin
    )
    expect(row['Attendees']).toBe(
      "Full name: Amara Okafor; Email: amara@kiln.example\nFull name: '=SUM(A1:A9); Email: '+33 6 12"
    )
  })
})

describe('a rich-text answer in the submissions CSV', () => {
  const letterForm = {
    id: 2,
    name: 'join-the-club',
    title: 'Join the bakery club',
    submitTo: { table: 'members' },
    fields: [
      { kind: 'table-field', column: 'cover_letter' },
      { kind: 'standalone', name: 'motivation', inputType: 'rich-text' },
      { kind: 'table-field', column: 'nickname' },
    ],
  } as unknown as Form
  const app = {
    tables: [
      {
        name: 'members',
        fields: [
          { name: 'cover_letter', type: 'rich-text' },
          { name: 'nickname', type: 'single-line-text' },
        ],
      },
    ],
  } as unknown as App
  const submission = {
    id: 's2',
    submittedAt: '2026-11-16T10:00:00.000Z',
    status: 'done',
    data: {
      cover_letter: '<p>I <strong>love</strong> rye.</p><ul><li>Sourdough</li><li>Spelt</li></ul>',
      motivation: '<p>=1+1<br />twice</p>',
      nickname: '<b>Ines</b>',
    },
  }

  test('names the rich-text columns: a rich-text column and a standalone question', () => {
    expect([...richTextAnswerNames(app, letterForm)]).toEqual(['cover_letter', 'motivation'])
  })

  test('is written as its text, a line per paragraph, item and line break, never its markup', () => {
    const row = csvRow(submission, letterForm, admin, richTextAnswerNames(app, letterForm))
    expect(row['cover_letter']).toBe('I love rye.\nSourdough\nSpelt')
    expect(row['motivation']).toBe('=1+1\ntwice')
    // Any other column is written as it was stored.
    expect(row['nickname']).toBe('<b>Ines</b>')
  })
})
