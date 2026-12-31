/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AssetSchema, AssetsSchema } from './asset'

describe('AssetSchema', () => {
  const decode = Schema.decodeUnknownSync(AssetSchema)

  test('takes the kind from the extension when none is declared', () => {
    expect(decode({ path: 'templates/contract.docx' }).kind).toBeUndefined()
  })

  test('accepts an explicit kind for an extension that implies none', () => {
    expect(decode({ path: 'templates/labels.tpl', kind: 'html' }).kind).toBe('html')
  })

  test('refuses an extension that implies no kind when no kind is declared', () => {
    expect(() => decode({ path: 'templates/labels.tpl' })).toThrow(/declare `kind`/)
  })

  test('refuses an unknown kind', () => {
    expect(() => decode({ path: 'logo.png', kind: 'executable' })).toThrow()
  })
})

describe('AssetsSchema', () => {
  const decode = Schema.decodeUnknownSync(AssetsSchema)

  test('decodes a list of entries', () => {
    const assets = decode([
      { path: 'templates/invoice.html', description: 'Invoice layout' },
      { path: 'images/logo.png' },
    ])
    expect(assets).toHaveLength(2)
    expect(assets[0]?.description).toBe('Invoice layout')
  })

  test('refuses a path declared twice', () => {
    expect(() => decode([{ path: 'images/logo.png' }, { path: 'images/logo.png' }])).toThrow(
      /declared only once/
    )
  })
})

describe('AssetSchema sampleData', () => {
  const decode = Schema.decodeUnknownSync(AssetSchema)

  test('takes the path of a data asset or an object on a template', () => {
    const fromFile = decode({ path: 'templates/invoice.html', sampleData: 'samples/invoice.json' })
    expect(fromFile.sampleData).toBe('samples/invoice.json')
    const inline = decode({
      path: 'templates/contract.docx',
      sampleData: { client: { name: 'Acme SARL' } },
    })
    expect(inline.sampleData).toEqual({ client: { name: 'Acme SARL' } })
  })

  test('refuses sampleData on an asset that is not a template', () => {
    for (const path of ['images/logo.png', 'fonts/Inter.woff2', 'legal/terms.pdf']) {
      expect(() => decode({ path, sampleData: { a: 1 } })).toThrow(/previews a template/)
    }
  })

  test('refuses a sample path that leaves the project', () => {
    expect(() =>
      decode({ path: 'templates/invoice.html', sampleData: '../secrets.json' })
    ).toThrow()
  })
})
