/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buildSeedPlan } from './seed-plan'
import type { LoadedSeedFile } from './seed-checks'
import type { App } from '@/domain/models/app'

/** Notes with a long-text body, and tags: two tables with no link between them. */
const app: App = {
  name: 'notes-app',
  tables: [
    {
      id: 1,
      name: 'notes',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'body', type: 'long-text' },
      ],
    },
    {
      id: 2,
      name: 'tags',
      fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
    },
  ],
}

const notesFile = (body: string): LoadedSeedFile => ({
  fileName: 'notes.yaml',
  table: 'notes',
  mergeOn: undefined,
  records: [{ key: 'loop', fields: { title: 'Loop', body } }],
})

const tagsFile: LoadedSeedFile = {
  fileName: 'tags.yaml',
  table: 'tags',
  mergeOn: undefined,
  records: [{ key: 'ops', fields: { name: 'ops' } }],
}

const plan = (files: readonly LoadedSeedFile[], requestedTables: readonly string[]) =>
  buildSeedPlan({
    app,
    files,
    mode: 'if-empty',
    requestedTables,
    runAt: new Date('2026-10-30T12:00:00Z'),
    zone: 'UTC',
  })

describe('buildSeedPlan — the --table scope', () => {
  test('a malformed token in a file outside --table does not refuse the tables in scope', () => {
    const result = plan([notesFile('Set {{item.name}} on each row'), tagsFile], ['tags'])
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.plan.order).toEqual(['tags'])
  })

  test('the out-of-scope file stays in the plan for its keys', () => {
    const result = plan([notesFile('Set {{item.name}} on each row'), tagsFile], ['tags'])
    expect(result.ok).toBe(true)
    if (result.ok) {
      const notes = result.plan.tables.find((table) => table.name === 'notes')
      expect(notes?.inScope).toBe(false)
      expect(notes?.records.map((record) => record.key)).toEqual(['loop'])
    }
  })

  test('the same token in a file the run writes is still refused, naming the file', () => {
    const result = plan([notesFile('Set {{item.name}} on each row'), tagsFile], [])
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.join('\n')).toContain('notes.yaml (key "loop")')
  })
})

describe('buildSeedPlan — translatable values and the --table scope', () => {
  const multilingual: App = {
    ...app,
    languages: { default: 'en', supported: [{ code: 'en', locale: 'en-US', label: 'English' }] },
    tables: [
      {
        id: 1,
        name: 'notes',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text', required: true, translatable: true },
        ],
      },
      ...(app.tables ?? []).filter((table) => table.name === 'tags'),
    ],
  }
  const notes: LoadedSeedFile = {
    fileName: 'notes.yaml',
    table: 'notes',
    mergeOn: undefined,
    records: [{ key: 'loop', fields: { title: { en: 'Loop', de: 'Schleife' } } }],
  }
  const planOf = (requestedTables: readonly string[]) =>
    buildSeedPlan({
      app: multilingual,
      files: [notes, tagsFile],
      mode: 'if-empty',
      requestedTables,
      runAt: new Date('2026-10-30T12:00:00Z'),
      zone: 'UTC',
    })

  test('an undeclared language in a file outside --table does not refuse the run', () => {
    const result = planOf(['tags'])
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.plan.order).toEqual(['tags'])
  })

  test('the same value in a file the run writes is refused, naming the language', () => {
    const result = planOf([])
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.join('\n')).toContain('field "title" names "de"')
  })
})

describe('buildSeedPlan — the backslash escape', () => {
  test('a value that begins with a backslash is planned literally, without the backslash', () => {
    const result = plan([notesFile('\\{{item.name}}')], [])
    expect(result.ok).toBe(true)
    if (result.ok) {
      const notes = result.plan.tables.find((table) => table.name === 'notes')
      expect(notes?.records[0]?.fields['body']).toEqual({ kind: 'literal', value: '{{item.name}}' })
    }
  })
})

/** A leave register's one row, its start written `startsOn`. */
const leaveFile = (startsOn: unknown): LoadedSeedFile => ({
  fileName: 'leave_requests.yaml',
  table: 'leave_requests',
  mergeOn: undefined,
  records: [{ key: 'amara', fields: { employee: 'Amara Diallo', starts_on: startsOn } }],
})

describe('buildSeedPlan — a seeded date obeys the write rule', () => {
  const leaveApp: App = {
    name: 'leave-app',
    tables: [
      {
        id: 1,
        name: 'leave_requests',
        fields: [
          { id: 1, name: 'employee', type: 'single-line-text', required: true },
          { id: 2, name: 'starts_on', type: 'date' },
        ],
      },
    ],
  }
  const planLeave = (startsOn: unknown) =>
    buildSeedPlan({
      app: leaveApp,
      files: [leaveFile(startsOn)],
      mode: 'if-empty',
      requestedTables: [],
      runAt: new Date('2026-10-30T12:00:00Z'),
      zone: 'Pacific/Auckland',
    })

  test('an instant is planned as its day in the instance zone', () => {
    const result = planLeave('2026-09-24T21:00:00Z')
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.plan.tables[0]?.records[0]?.fields['starts_on']).toEqual({
        kind: 'literal',
        value: '2026-09-25',
      })
    }
  })

  test('a value naming no day refuses the plan, naming the file, the row and the field', () => {
    for (const refused of ['next Tuesday', 20_260_924]) {
      const result = planLeave(refused)
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.errors).toHaveLength(1)
        expect(result.errors[0]).toContain('leave_requests.yaml (key "amara")')
        expect(result.errors[0]).toContain('starts_on')
      }
    }
  })
})

describe('buildSeedPlan — every record write rule, not only dates', () => {
  const contactsApp: App = {
    name: 'contacts-app',
    tables: [
      {
        id: 1,
        name: 'contacts',
        fields: [
          { id: 1, name: 'email', type: 'email' },
          { id: 2, name: 'notes', type: 'rich-text' },
        ],
      },
    ],
  }
  const planContact = (fields: Readonly<Record<string, unknown>>) =>
    buildSeedPlan({
      app: contactsApp,
      files: [
        {
          fileName: 'contacts.yaml',
          table: 'contacts',
          mergeOn: undefined,
          records: [{ key: 'amara', fields }],
        },
      ],
      mode: 'if-empty',
      requestedTables: [],
      runAt: new Date('2026-10-30T12:00:00Z'),
      zone: 'UTC',
    })

  test('an address that is none refuses the plan, naming the field and never the value', () => {
    const result = planContact({ email: 'sk_live_not-an-address' })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errors.join('\n')).toContain('email')
      expect(result.errors.join('\n')).not.toContain('sk_live_not-an-address')
    }
  })

  test('rich text is planned cleaned by the one sanitizer', () => {
    const result = planContact({ notes: '<p>Hi</p><script>alert(1)</script>' })
    expect(result.ok).toBe(true)
    if (result.ok) {
      const notes = result.plan.tables[0]?.records[0]?.fields['notes']
      expect(JSON.stringify(notes)).toContain('<p>Hi</p>')
      expect(JSON.stringify(notes)).not.toContain('script')
    }
  })
})
