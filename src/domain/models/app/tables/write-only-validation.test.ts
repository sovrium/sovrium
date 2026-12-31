/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  encryptedFieldTableRefusals,
  encryptedKeyHint,
  fieldsNamedIn,
  validateWriteOnlyFields,
  validateWriteOnlyReads,
} from './write-only-validation'

const secret = { name: 'sso_client_secret', type: 'single-line-text', writeOnly: true }

describe('validateWriteOnlyFields', () => {
  test('accepts a write-only field with nothing that reads it', () => {
    expect(
      validateWriteOnlyFields({ name: 'apps', fields: [secret, { name: 'slug', type: 'x' }] })
    ).toBeUndefined()
  })

  test('refuses unique on it, naming the field and the option', () => {
    const unique = { ...secret, unique: true }
    const error = validateWriteOnlyFields({ name: 'apps', fields: [unique] })
    expect(error?.message).toContain('sso_client_secret')
    expect(error?.message).toMatch(/writeOnly[^\n]*unique/)
    expect(error?.path).toEqual(['fields', '0', 'unique'])
  })

  test('refuses fullTextSearch on it', () => {
    const key = { name: 'signing_key', type: 'long-text', writeOnly: true, fullTextSearch: true }
    const error = validateWriteOnlyFields({ name: 'apps', fields: [key] })
    expect(error?.message).toMatch(/writeOnly[^\n]*fullTextSearch/)
  })

  test('refuses a table unique entry naming it, named or not', () => {
    expect(
      validateWriteOnlyFields({
        name: 'apps',
        fields: [secret],
        unique: [{ fields: ['sso_client_secret'] }],
      })?.path
    ).toEqual(['unique', '0'])
    expect(
      validateWriteOnlyFields({
        name: 'apps',
        fields: [secret],
        unique: [{ fields: ['sso_client_secret'], name: 'uq_apps_secret' }],
      })?.path
    ).toEqual(['unique', '0'])
  })

  test('refuses a formula reading it', () => {
    const formula = { name: 'shown', type: 'formula', formula: 'UPPER(sso_client_secret)' }
    const error = validateWriteOnlyFields({ name: 'apps', fields: [secret, formula] })
    expect(error?.message).toContain('"shown"')
    expect(error?.path).toEqual(['fields', '1', 'formula'])
  })

  test('refuses a formula reading it in double quotes, in braces or in another letter case', () => {
    for (const text of [
      'LEFT("sso_client_secret", 4)',
      'LEFT({sso_client_secret}, 4)',
      'LEFT(SSO_CLIENT_SECRET, 4)',
    ]) {
      const formula = { name: 'hint', type: 'formula', formula: text }
      expect(validateWriteOnlyFields({ name: 'apps', fields: [secret, formula] })?.message).toBe(
        'Field "hint" cannot read writeOnly field "sso_client_secret" — it would copy a value no one may read'
      )
    }
  })

  test('refuses a formula reading it through another formula, naming the field it reaches', () => {
    const fields = [
      { name: 'label', type: 'formula', formula: "UPPER(hint) || '!'" },
      secret,
      { name: 'hint', type: 'formula', formula: 'LEFT("sso_client_secret", 4)' },
    ]
    const error = validateWriteOnlyFields({ name: 'apps', fields })
    expect(error?.message).toBe(
      'Field "label" cannot read writeOnly field "sso_client_secret" — it would copy a value no one may read'
    )
  })

  test('keeps a text literal holding its name out of the refusal', () => {
    const formula = { name: 'note', type: 'formula', formula: "'sso_client_secret'" }
    expect(validateWriteOnlyFields({ name: 'apps', fields: [secret, formula] })).toBeUndefined()
  })

  test('refuses a view grouping on it, at any level, or sorting on it', () => {
    const slug = { name: 'slug', type: 'single-line-text' }
    const grouped = validateWriteOnlyFields({
      name: 'apps',
      fields: [slug, secret],
      views: [
        { id: 'by-secret', groupBy: { field: 'slug', thenBy: [{ field: 'sso_client_secret' }] } },
      ],
    })
    expect(grouped?.message).toMatch(/group on writeOnly field "sso_client_secret"/)
    expect(grouped?.path).toEqual(['views', '0', 'groupBy'])
    const sorted = validateWriteOnlyFields({
      name: 'apps',
      fields: [slug, secret],
      views: [{ id: 'all' }, { id: 'ordered', sorts: [{ field: 'sso_client_secret' }] }],
    })
    expect(sorted?.path).toEqual(['views', '1', 'sorts'])
    expect(
      validateWriteOnlyFields({
        name: 'apps',
        fields: [slug, secret],
        views: [{ id: 'by-slug', groupBy: { field: 'slug' }, sorts: [{ field: 'slug' }] }],
      })
    ).toBeUndefined()
  })

  test('refuses an AI field taking it as a source', () => {
    const summary = { name: 'gist', type: 'ai-summary', sourceFields: ['sso_client_secret'] }
    const error = validateWriteOnlyFields({ name: 'apps', fields: [secret, summary] })
    expect(error?.path).toEqual(['fields', '1', 'sourceFields'])
  })
})

describe('validateWriteOnlyReads', () => {
  const apps = { name: 'apps', fields: [{ name: 'slug', type: 'single-line-text' }, secret] }

  test('refuses a lookup or a rollup reading it through a relationship', () => {
    const deployments = {
      name: 'deployments',
      fields: [
        { name: 'app', type: 'relationship', relatedTable: 'apps' },
        {
          name: 'copied',
          type: 'lookup',
          relationshipField: 'app',
          relatedField: 'sso_client_secret',
        },
      ],
    }
    expect(validateWriteOnlyReads([apps, deployments])).toContain('apps.sso_client_secret')
  })

  test('refuses a relationship showing it as its label', () => {
    const deployments = {
      name: 'deployments',
      fields: [
        {
          name: 'app',
          type: 'relationship',
          relatedTable: 'apps',
          displayField: 'sso_client_secret',
        },
      ],
    }
    expect(validateWriteOnlyReads([apps, deployments])).toContain('deployments.app')
  })

  test('accepts a lookup of a readable field', () => {
    const deployments = {
      name: 'deployments',
      fields: [
        { name: 'app', type: 'relationship', relatedTable: 'apps', displayField: 'slug' },
        { name: 'slug', type: 'lookup', relationshipField: 'app', relatedField: 'slug' },
      ],
    }
    expect(validateWriteOnlyReads([apps, deployments])).toBeUndefined()
  })
})

/** The vault table, its second field replaced, its own options extended. */
const vaultTable = (field: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  name: 'app_env',
  fields: [{ id: 1, name: 'name', type: 'single-line-text' }, field as never],
  ...extra,
})

describe('encryptedFieldTableRefusals', () => {
  const value = { id: 2, name: 'secret_value', type: 'long-text', writeOnly: true, encrypted: true }
  const table = vaultTable

  test('accepts a write-only long-text field nothing compares', () => {
    expect(encryptedFieldTableRefusals(table(value))).toEqual([])
  })

  test.each([
    ['without writeOnly', { ...value, writeOnly: false }, 'writeOnly'],
    ['on another type', { ...value, type: 'single-line-text' }, 'long-text'],
    ['with a default', { ...value, default: 'unset' }, 'default'],
    ['with unique', { ...value, unique: true }, 'unique'],
  ])('refuses it %s, naming the field and encrypted', (_label, field, cause) => {
    const [message] = encryptedFieldTableRefusals(table(field))
    expect(message).toContain('app_env.secret_value')
    expect(message).toContain('encrypted')
    expect(message).toContain(cause)
  })

  test('refuses a unique entry, a view filter or a row rule naming it', () => {
    const indexed = table(value, { unique: [{ fields: ['secret_value'] }] })
    const filtered = table(value, {
      views: [{ id: 'set', filters: { and: [{ field: 'secret_value', operator: 'isNotEmpty' }] } }],
    })
    const ruled = table(value, {
      rowLevelPermissions: { read: { field: 'secret_value', operator: 'isNotEmpty' } },
    })
    expect(encryptedFieldTableRefusals(indexed)[0]).toContain('unique entry')
    expect(encryptedFieldTableRefusals(filtered)[0]).toContain('view "set"')
    expect(encryptedFieldTableRefusals(ruled)[0]).toContain('row-level rule')
  })
})

describe('fieldsNamedIn', () => {
  test('collects every field name at any depth, a dotted path by its first column', () => {
    expect(
      fieldsNamedIn({ and: [{ field: 'a' }, { or: [{ field: 'owner.team' }] }], sorts: [] })
    ).toEqual(['a', 'owner'])
  })
})

describe('encryptedKeyHint', () => {
  test('names the field when encrypted is written on another field type', () => {
    expect(
      encryptedKeyHint('tables[0].fields[1]', 'single-line-text', 'encrypted', {
        name: 'secret_value',
      })
    ).toContain('Field "secret_value": encrypted')
  })

  test('says nothing about another key or a node that is not a field', () => {
    expect(encryptedKeyHint('tables[0].fields[1]', 'email', 'lable', { name: 'x' })).toBeUndefined()
    expect(encryptedKeyHint('pages[0].components[0]', 'text', 'encrypted')).toBeUndefined()
  })
})
