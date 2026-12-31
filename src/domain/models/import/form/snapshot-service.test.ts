/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  attachmentValue,
  fileNameOfUrl,
  oldestFirst,
  plainAnswer,
  plainText,
  readFormSnapshot,
  responsePagePath,
} from './snapshot-service'

const ASSET = `assets/${'b'.repeat(64)}.pdf`

describe('readFormSnapshot', () => {
  test('reads a fetched snapshot: the definition, the pages in order, the file index', () => {
    const snapshot = readFormSnapshot(
      new Map<string, unknown>([
        [responsePagePath(2), { n: 2 }],
        ['raw/form.json', { id: 'f' }],
        [responsePagePath(1), { n: 1 }],
        [
          'raw/sovrium-attachments.json',
          [
            { source: 'u', filename: 'a.pdf', asset: ASSET },
            { source: 'bad', filename: 'x', asset: '../x' },
          ],
        ],
      ])
    )
    expect(snapshot.definition).toEqual({ id: 'f' })
    expect(snapshot.pages).toEqual([{ n: 1 }, { n: 2 }])
    expect([...snapshot.assets.keys()]).toEqual(['u'])
  })

  test('reads an export file as the definition', () => {
    expect(readFormSnapshot(new Map([['raw/my-form.json', { id: 'x' }]])).definition).toEqual({
      id: 'x',
    })
  })
})

describe('the answer helpers', () => {
  test('a file answer is the downloaded file when the fetch kept it', () => {
    const assets = new Map([['u', { asset: ASSET, filename: 'cv.pdf' }]])
    expect(attachmentValue(assets, 'u', 'ignored.pdf')).toEqual({
      kind: 'attachment',
      filename: 'cv.pdf',
      asset: ASSET,
    })
    expect(attachmentValue(assets, 'other', 'kept.pdf', 'application/pdf')).toEqual({
      kind: 'attachment',
      filename: 'kept.pdf',
      mimeType: 'application/pdf',
    })
  })

  test('plain answers keep their shape, anything else its JSON text', () => {
    expect(plainAnswer(['a', 'b'])).toEqual(['a', 'b'])
    expect(plainAnswer(3)).toBe(3)
    expect(plainAnswer(Number.NaN)).toBeUndefined()
    expect(plainAnswer(null)).toBeUndefined()
    expect(plainAnswer({ street: 'Rue' })).toBe('{"street":"Rue"}')
  })

  test('labels written in HTML are read as text, a file URL as its name', () => {
    expect(plainText('<p>Your <b>name</b> &amp;lt; here</p>')).toBe('Your name &lt; here')
    expect(plainText('a<b<c>d')).toBe('ad')
    expect(plainText('<<b>script>alert(1)<</b>/script>')).toBe('script>alert(1)/script>')
    expect(plainText('1 < 2 and 3 > 2')).toBe('1 2')
    expect(plainText('3 > 2, 1 <')).toBe('3 > 2, 1 <')
    expect(plainText('Line<br/>two<BR >three')).toBe('Line two three')
    expect(plainText('&lt;b&gt;kept as text&lt;/b&gt;')).toBe('<b>kept as text</b>')
    expect(fileNameOfUrl('https://x.test/files/my%20cv.pdf')).toBe('my cv.pdf')
    expect(fileNameOfUrl('https://x.test/files/bad%E0')).toBe('bad%E0')
  })

  test('responses are sorted oldest first', () => {
    expect(oldestFirst([{ submittedAt: '2026-02' }, { submittedAt: '2026-01' }])).toEqual([
      { submittedAt: '2026-01' },
      { submittedAt: '2026-02' },
    ])
  })
})
