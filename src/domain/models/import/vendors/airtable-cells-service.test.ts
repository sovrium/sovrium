/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { airtableCell, markdownToRichText } from './airtable-cells-service'

const ASSET = `assets/${'a'.repeat(64)}.png`
const context = {
  options: { linkedTableId: 'tblClients' },
  assets: new Map([['att1', { asset: ASSET, filename: 'mockup.png' }]]),
}

describe('airtableCell', () => {
  test('reads links, collaborators and attachments as canonical references', () => {
    expect(airtableCell('multipleRecordLinks', ['rec1'], context)).toEqual([
      { kind: 'link', table: 'tblClients', record: 'rec1' },
    ])
    expect(
      airtableCell('singleCollaborator', { id: 'usr1', email: 'a@example.com' }, context)
    ).toEqual({ kind: 'user', email: 'a@example.com' })
    expect(airtableCell('singleCollaborator', { id: 'grp1', name: 'Team' }, context)).toBe(
      undefined
    )
    expect(
      airtableCell(
        'multipleAttachments',
        [
          { id: 'att1', filename: 'mockup.png', type: 'image/png', url: 'https://x' },
          { id: 'att2', filename: 'brief.pdf', url: 'https://y' },
        ],
        context
      )
    ).toEqual([
      { kind: 'attachment', filename: 'mockup.png', asset: ASSET, mimeType: 'image/png' },
      { kind: 'attachment', filename: 'brief.pdf' },
    ])
  })

  test('scales a percent, keeps a button URL, the text of AI text and barcodes', () => {
    expect(airtableCell('percent', 0.07, context)).toBe(7)
    expect(airtableCell('button', { label: 'Open', url: 'https://x.example' }, context)).toBe(
      'https://x.example'
    )
    expect(airtableCell('button', { label: 'Open', url: null }, context)).toBeUndefined()
    expect(airtableCell('button', { label: 'Open', url: '' }, context)).toBeUndefined()
    expect(
      airtableCell('aiText', { state: 'error', errorType: 'emptyDependency', value: null }, context)
    ).toBeUndefined()
    expect(
      airtableCell('aiText', { state: 'generated', value: 'Healthy', isStale: false }, context)
    ).toBe('Healthy')
    expect(airtableCell('barcode', { text: '0123', type: 'ean13' }, context)).toBe('0123')
    expect(airtableCell('formula', { error: '#ERROR' }, context)).toBeUndefined()
    expect(airtableCell('multipleLookupValues', ['Lyon', 3], context)).toEqual(['Lyon', 3])
  })
})

describe('markdownToRichText', () => {
  test('converts the Markdown subset and escapes everything else', () => {
    expect(markdownToRichText('**Scope**: home page and blog\n')).toBe(
      '<p><strong>Scope</strong>: home page and blog</p>'
    )
    expect(markdownToRichText('# Title\n\n- one\n- _two_\n\n<script>')).toBe(
      '<h1>Title</h1><ul><li>one</li><li><em>two</em></li></ul><p>&lt;script&gt;</p>'
    )
    expect(markdownToRichText('[site](https://x.example) [bad](javascript:alert)')).toBe(
      '<p><a href="https://x.example">site</a> [bad](javascript:alert)</p>'
    )
  })
})

describe('airtableCell, collaborator address', () => {
  test('an undotted or over-long collaborator email is not a user', () => {
    expect(airtableCell('singleCollaborator', { id: 'u', email: 'a@localhost' }, context)).toBe(
      undefined
    )
    expect(
      airtableCell(
        'singleCollaborator',
        { id: 'u', email: `${'a'.repeat(250)}@example.org` },
        context
      )
    ).toBe(undefined)
  })
})
