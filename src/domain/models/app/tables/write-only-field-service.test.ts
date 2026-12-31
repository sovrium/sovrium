/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  declaredEncryption,
  encryptedColumnsOf,
  isWriteOnlyField,
  maskWriteRefusal,
  maskWrittenToEncryptedField,
  structureWriteRefusal,
  structureWrittenToEncryptedField,
  writeOnlyStorageOf,
  withoutWriteOnlyValues,
  maskWriteOnlyChanges,
  WRITE_ONLY_MASK,
  writeOnlyColumnsOf,
  writeOnlyFieldNames,
} from './write-only-field-service'

const app = {
  tables: [
    {
      name: 'apps',
      fields: [
        { name: 'slug', type: 'single-line-text' },
        { name: 'sso_client_secret', type: 'single-line-text', writeOnly: true },
        { name: 'signing_key', type: 'long-text', writeOnly: true },
        { name: 'notes', type: 'long-text', writeOnly: false },
      ],
    },
    { name: 'plain', fields: [{ name: 'title', type: 'single-line-text' }] },
  ],
}

describe('writeOnlyFieldNames', () => {
  test('names the fields declaring writeOnly: true, in declaration order', () => {
    expect(writeOnlyFieldNames(app, 'apps')).toEqual(['sso_client_secret', 'signing_key'])
  })

  test('names none for a table without one, or a table that does not exist', () => {
    expect(writeOnlyFieldNames(app, 'plain')).toEqual([])
    expect(writeOnlyFieldNames(app, 'missing')).toEqual([])
  })
})

describe('isWriteOnlyField', () => {
  test('answers per field, writeOnly: false included', () => {
    expect(isWriteOnlyField(app, 'apps', 'sso_client_secret')).toBe(true)
    expect(isWriteOnlyField(app, 'apps', 'notes')).toBe(false)
    expect(isWriteOnlyField(app, 'apps', 'slug')).toBe(false)
  })
})

describe('writeOnlyColumnsOf', () => {
  test('maps only the tables holding a write-only field', () => {
    const columns = writeOnlyColumnsOf(app)
    expect([...columns.keys()]).toEqual(['apps'])
    expect([...(columns.get('apps') ?? [])]).toEqual(['sso_client_secret', 'signing_key'])
  })
})

describe('maskWriteOnlyChanges', () => {
  const columns = new Set(['sso_client_secret', 'signing_key'])

  test('names a created secret without keeping it, and an empty one as empty', () => {
    const masked = maskWriteOnlyChanges(
      { after: { slug: 'a', sso_client_secret: 'cs_live_x', signing_key: '' } },
      columns
    )
    expect(masked).toEqual({
      after: { slug: 'a', sso_client_secret: WRITE_ONLY_MASK, signing_key: '' },
    })
  })

  test('names a rotation on both sides, and leaves out a secret the update did not change', () => {
    const masked = maskWriteOnlyChanges(
      {
        before: { slug: 'a', sso_client_secret: 'old', signing_key: 'pem' },
        after: { slug: 'b', sso_client_secret: 'new', signing_key: 'pem' },
      },
      columns
    )
    expect(masked).toEqual({
      before: { slug: 'a', sso_client_secret: WRITE_ONLY_MASK },
      after: { slug: 'b', sso_client_secret: WRITE_ONLY_MASK },
    })
    expect(JSON.stringify(masked)).not.toContain('old')
    expect(JSON.stringify(masked)).not.toContain('new')
  })

  test('returns the change as it came when no column is write-only', () => {
    const changes = { after: { slug: 'a' } }
    expect(maskWriteOnlyChanges(changes, undefined)).toEqual(changes)
  })
})

describe('withoutWriteOnlyValues', () => {
  test('drops the write-only answers of the named table', () => {
    expect(withoutWriteOnlyValues(app, 'apps', { slug: 'a', sso_client_secret: 'x' })).toEqual({
      slug: 'a',
    })
  })

  test('keeps the row as it came for no table, or a table without one', () => {
    const row = { slug: 'a', sso_client_secret: 'x' }
    expect(withoutWriteOnlyValues(app, undefined, row)).toBe(row)
    expect(withoutWriteOnlyValues(app, 'plain', row)).toBe(row)
  })
})

const vault = {
  tables: [
    {
      id: 7,
      name: 'app_env',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'secret_value', type: 'long-text', writeOnly: true, encrypted: true },
        {
          id: 3,
          name: 'previous_value',
          type: 'long-text',
          writeOnly: true,
          encrypted: 'migrating',
        },
        { id: 4, name: 'legacy_key', type: 'long-text', writeOnly: true },
        { id: 5, name: 'notes', type: 'long-text', encrypted: true },
      ],
    },
  ],
}

describe('declaredEncryption', () => {
  test('reads migrating and true, and nothing else', () => {
    expect(declaredEncryption({ encrypted: 'migrating' })).toBe('migrating')
    expect(declaredEncryption({ encrypted: true })).toBe(true)
    expect(declaredEncryption({ encrypted: false })).toBeUndefined()
    expect(declaredEncryption({})).toBeUndefined()
  })
})

describe('writeOnlyStorageOf', () => {
  test('lists every write-only field with its mode and the ids its envelope is bound to', () => {
    const storage = writeOnlyStorageOf(vault, 'app_env')
    expect([...storage.keys()]).toEqual(['secret_value', 'previous_value', 'legacy_key'])
    expect(storage.get('secret_value')).toEqual({ encrypted: true, tableId: '7', fieldId: '2' })
    expect(storage.get('legacy_key')).toEqual({ encrypted: undefined, tableId: '7', fieldId: '4' })
  })

  test('is empty for an unknown table or no config', () => {
    expect(writeOnlyStorageOf(vault, 'missing').size).toBe(0)
    expect(writeOnlyStorageOf(undefined, 'app_env').size).toBe(0)
  })
})

describe('encryptedColumnsOf', () => {
  test('keeps only the write-only fields declaring encrypted', () => {
    expect([...encryptedColumnsOf(vault, 'app_env').keys()]).toEqual([
      'secret_value',
      'previous_value',
    ])
  })
})

describe('maskWrittenToEncryptedField', () => {
  const columns = encryptedColumnsOf(vault, 'app_env')

  test('names an encrypted field written the mask', () => {
    expect(maskWrittenToEncryptedField(columns, { name: 'A', secret_value: '***' })).toBe(
      'secret_value'
    )
  })

  test('lets a real value, an absent field and a plain write-only field through', () => {
    expect(maskWrittenToEncryptedField(columns, { secret_value: 'x' })).toBeUndefined()
    expect(maskWrittenToEncryptedField(columns, { name: '***' })).toBeUndefined()
    const storage = writeOnlyStorageOf(vault, 'app_env')
    expect(maskWrittenToEncryptedField(storage, { legacy_key: '***' })).toBeUndefined()
  })

  test('the refusal names the field and never a value', () => {
    expect(maskWriteRefusal('secret_value')).toContain('secret_value')
  })
})

describe('structureWrittenToEncryptedField', () => {
  const columns = encryptedColumnsOf(vault, 'app_env')

  test('names an encrypted field written an object or a list', () => {
    expect(structureWrittenToEncryptedField(columns, { secret_value: { en: 'x' } })).toBe(
      'secret_value'
    )
    expect(structureWrittenToEncryptedField(columns, { secret_value: ['x'] })).toBe('secret_value')
  })

  test('lets text, NULL, a structure on another field and a plain write-only field through', () => {
    expect(structureWrittenToEncryptedField(columns, { secret_value: 'x' })).toBeUndefined()
    expect(structureWrittenToEncryptedField(columns, { secret_value: null })).toBeUndefined()
    expect(structureWrittenToEncryptedField(columns, { name: { en: 'x' } })).toBeUndefined()
    const storage = writeOnlyStorageOf(vault, 'app_env')
    expect(structureWrittenToEncryptedField(storage, { legacy_key: { a: 1 } })).toBeUndefined()
  })

  test('the refusal names the field and never a value', () => {
    expect(structureWriteRefusal('secret_value')).toContain('secret_value')
  })
})
