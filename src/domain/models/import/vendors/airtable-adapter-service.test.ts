/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  adaptAirtableSnapshot,
  AIRTABLE_ATTACHMENT_INDEX,
  AIRTABLE_SCHEMA_PATH,
} from './airtable-adapter-service'

const ASSET = `assets/${'b'.repeat(64)}.png`

const schema = {
  tables: [
    {
      id: 'tblP',
      name: 'Projects',
      fields: [
        { id: 'fldName', name: 'Name', type: 'singleLineText' },
        { id: 'fldOwner', name: 'Owner', type: 'singleCollaborator' },
        { id: 'fldFiles', name: 'Files', type: 'multipleAttachments' },
        { id: 'fldBy', name: 'By', type: 'createdBy' },
      ],
      views: [
        { id: 'viwGrid', name: 'Grid view', type: 'grid', visibleFieldIds: ['fldName'] },
        { id: 'viwGantt', name: 'Gantt', type: 'block' },
      ],
    },
  ],
}

const files = new Map<string, unknown>([
  [AIRTABLE_SCHEMA_PATH, schema],
  [
    'raw/tables/tblP/records-0002.json',
    { records: [{ id: 'rec2', fields: { fldName: 'Second', fldBy: { email: 'z@example.com' } } }] },
  ],
  [
    'raw/tables/tblP/records-0001.json',
    {
      records: [
        {
          id: 'rec1',
          createdTime: '2026-09-01T08:00:00.000Z',
          fields: {
            Name: 'First',
            Owner: { id: 'usr1', email: 'b@example.com', name: 'B' },
            Files: [{ id: 'att1', filename: 'mockup.png', url: 'https://x' }],
          },
        },
      ],
    },
  ],
  [AIRTABLE_ATTACHMENT_INDEX, [{ source: 'att1', filename: 'mockup.png', asset: ASSET }]],
])

describe('adaptAirtableSnapshot', () => {
  const result = adaptAirtableSnapshot({ baseId: 'appX', files })
  const [projects] = result.base.tables

  test('reads the schema, the views and the record pages in order', () => {
    expect(projects?.fields.map((field) => field.sourceType)).toEqual([
      'singleLineText',
      'singleCollaborator',
      'multipleAttachments',
      'createdBy',
    ])
    expect(projects?.views.map((view) => [view.kind, view.visibleFields])).toEqual([
      ['grid', ['fldName']],
      ['other', []],
    ])
    expect(projects?.records.map((record) => record.sourceId)).toEqual(['rec1', 'rec2'])
  })

  test('reads cells by field id or name, and ties attachments to their asset', () => {
    expect(projects?.records[0]?.values).toEqual({
      fldName: 'First',
      fldOwner: { kind: 'user', email: 'b@example.com' },
      fldFiles: [{ kind: 'attachment', filename: 'mockup.png', asset: ASSET }],
    })
    expect(projects?.records[0]?.createdAt).toBe('2026-09-01T08:00:00.000Z')
  })

  test('names only collaborators of collaborator fields as users, with their source name', () => {
    expect(result.base.users).toEqual([{ email: 'b@example.com', name: 'B' }])
    expect(result.identities).toEqual({ tblP: 'source-id' })
  })

  test('reports automations, interfaces and scripts as not imported', () => {
    expect(result.automationsNeverImportable).toEqual([
      {
        what: 'Airtable automations',
        reason: expect.stringMatching(/Airtable MCP server, not yet imported/),
      },
    ])
    expect(result.base.neverImportable.map((item) => item.what)).toEqual([
      'Airtable Interfaces',
      'Airtable scripts',
    ])
  })
})
