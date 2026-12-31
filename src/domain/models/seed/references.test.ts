/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  assetFileName,
  classifyReferenceToken,
  looksLikeReference,
  parseAssetReference,
  parseSeedReference,
  parseUserReference,
} from './references'

describe('parseSeedReference', () => {
  test('parses @table.key', () => {
    expect(parseSeedReference('@companies.acme')).toEqual({ table: 'companies', key: 'acme' })
  })

  test('accepts hyphens and underscores in the key', () => {
    expect(parseSeedReference('@deals.acme-renewal')).toEqual({
      table: 'deals',
      key: 'acme-renewal',
    })
    expect(parseSeedReference('@deals.q3_kickoff')).toEqual({ table: 'deals', key: 'q3_kickoff' })
  })

  test('rejects a missing sigil, a missing key, and an embedded reference', () => {
    expect(parseSeedReference('companies.acme')).toBeUndefined()
    expect(parseSeedReference('@companies')).toBeUndefined()
    expect(parseSeedReference('@companies.')).toBeUndefined()
    expect(parseSeedReference('see @companies.acme')).toBeUndefined()
  })

  test('rejects a table name that is not a legal identifier', () => {
    expect(parseSeedReference('@1companies.acme')).toBeUndefined()
    expect(parseSeedReference('@my-table.acme')).toBeUndefined()
  })
})

describe('parseAssetReference', () => {
  test('parses @asset:filename', () => {
    expect(parseAssetReference('@asset:logo.avif')).toBe('logo.avif')
    expect(parseAssetReference('@asset:acme-logo_2x.png')).toBe('acme-logo_2x.png')
  })

  test('refuses a path that could escape seed/assets/', () => {
    // A seed file is data. If it could name an arbitrary path, an unattended
    // seed would read whatever it was pointed at.
    expect(parseAssetReference('@asset:../../etc/passwd')).toBeUndefined()
    expect(parseAssetReference('@asset:/etc/passwd')).toBeUndefined()
    expect(parseAssetReference('@asset:sub/dir/logo.png')).toBeUndefined()
  })

  test('refuses an empty filename', () => {
    expect(parseAssetReference('@asset:')).toBeUndefined()
  })

  test('parses one folder segment before the filename', () => {
    expect(parseAssetReference('@asset:wall/photo.png')).toBe('wall/photo.png')
    expect(parseAssetReference('@asset:9f86d081/logo.png')).toBe('9f86d081/logo.png')
  })

  test('refuses a climbing, empty or hidden folder segment', () => {
    expect(parseAssetReference('@asset:../photo.png')).toBeUndefined()
    expect(parseAssetReference('@asset:./photo.png')).toBeUndefined()
    expect(parseAssetReference('@asset:/photo.png')).toBeUndefined()
    expect(parseAssetReference('@asset:wall/')).toBeUndefined()
    expect(parseAssetReference('@asset:wall/../photo.png')).toBeUndefined()
    expect(parseAssetReference('@asset:wall\\photo.png')).toBeUndefined()
  })
})

describe('assetFileName', () => {
  test('is the last segment of an asset path', () => {
    expect(assetFileName('wall/photo.png')).toBe('photo.png')
    expect(assetFileName('photo.png')).toBe('photo.png')
  })
})

describe('parseUserReference', () => {
  test('parses @user:<email>', () => {
    expect(parseUserReference('@user:ines@northwind.example')).toBe('ines@northwind.example')
  })

  test('refuses a value that is not one email', () => {
    expect(parseUserReference('@user:')).toBeUndefined()
    expect(parseUserReference('@user:ines')).toBeUndefined()
    expect(parseUserReference('@user:a@b@c')).toBeUndefined()
    expect(parseUserReference('@user:ines @northwind.example')).toBeUndefined()
  })
})

describe('looksLikeReference', () => {
  test('an unescaped leading @ signals intent', () => {
    expect(looksLikeReference('@companies.acme')).toBe(true)
    expect(looksLikeReference('@nonsense')).toBe(true)
  })

  test('an interior @ is ordinary text', () => {
    expect(looksLikeReference('alice@example.com')).toBe(false)
  })

  test('an escaped value is not a reference', () => {
    expect(looksLikeReference('\\@handle')).toBe(false)
  })
})

describe('classifyReferenceToken', () => {
  test('classifies record references', () => {
    expect(classifyReferenceToken('@companies.acme')).toEqual({
      kind: 'record',
      reference: { table: 'companies', key: 'acme' },
    })
  })

  test('classifies asset references, which also begin with @', () => {
    expect(classifyReferenceToken('@asset:logo.avif')).toEqual({
      kind: 'asset',
      filename: 'logo.avif',
    })
  })

  test('classifies account references by email', () => {
    expect(classifyReferenceToken('@user:ines@northwind.example')).toEqual({
      kind: 'user',
      email: 'ines@northwind.example',
    })
  })

  test('the refusal of a malformed reference lists all three shapes', () => {
    const token = classifyReferenceToken('@user:nobody')
    expect(token.kind).toBe('invalid')
    if (token.kind === 'invalid') {
      expect(token.reason).toContain('@asset:<filename>')
      expect(token.reason).toContain('@user:<email>')
    }
  })

  test('classifies ordinary values as literals', () => {
    expect(classifyReferenceToken('Acme Corp')).toEqual({ kind: 'literal', value: 'Acme Corp' })
    expect(classifyReferenceToken('alice@example.com')).toEqual({
      kind: 'literal',
      value: 'alice@example.com',
    })
  })

  test('strips the escape from a value that genuinely starts with @', () => {
    expect(classifyReferenceToken('\\@sovrium')).toEqual({ kind: 'literal', value: '@sovrium' })
  })

  test('REFUSES a malformed reference rather than storing it as text', () => {
    // A typo like @compnaies.acme stored verbatim lands the string in an
    // integer foreign key, and the error names a column rather than the typo.
    const token = classifyReferenceToken('@companies')
    expect(token.kind).toBe('invalid')
    if (token.kind === 'invalid') {
      expect(token.reason).toContain('@companies')
      expect(token.reason).toContain('@<table>.<key>')
    }
  })

  test('the refusal names the escape hatch', () => {
    const token = classifyReferenceToken('@handle')
    expect(token.kind).toBe('invalid')
    if (token.kind === 'invalid') {
      expect(token.reason).toContain('\\@handle')
    }
  })
})
