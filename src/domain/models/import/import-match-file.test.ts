/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { IMPORT_MATCH_FILE, importMatchFileSchema } from './import-match-file'

const decode = (value: unknown) =>
  Schema.decodeUnknownResult(importMatchFileSchema, { onExcessProperty: 'error' })(value)

/** A sales app's file after a base was imported into it, as a person reads it. */
const SALES_FILE = `
words:
  companies:
    names: [company, account, client, clients, entreprise, société]
    fields:
      city: [town, ville]
    choices:
      status:
        Customer: [client, signed, signé]
  contacts:
    names: [person, people, client, clients, personne]

decisions:
  - from: airtable:appSales8RkWq2
    source: Contacts
    id: tblContacts001
    into: contacts
    fields:
      Full name: name
      Dietary needs: dietary_needs
    choices:
      Role:
        Patron: Owner
  - from: airtable:appSales8RkWq2
    source: Clients
    into: clients
    couldBe: [companies, contacts]
    fields:
      Name: name
  - from: people.csv
    source: people
    into: people
    identifiedBy: Email
    fields:
      Email: email
`

describe('importMatchFileSchema', () => {
  test('decodes a file holding words and decisions, keeping every key', () => {
    const file = Bun.YAML.parse(SALES_FILE)
    const decoded = decode(file)
    expect(decoded._tag).toBe('Success')
    if (decoded._tag === 'Success') expect(decoded.success).toEqual(file as never)
  })

  test('decodes a file an app ships before any import, and an empty one', () => {
    expect(decode({ words: { contacts: { names: ['person'] } } })._tag).toBe('Success')
    expect(decode({})._tag).toBe('Success')
  })

  test('refuses a key it does not know, so a misspelt one is never silently ignored', () => {
    expect(decode({ word: {} })._tag).toBe('Failure')
    expect(decode({ words: { contacts: { synonyms: ['person'] } } })._tag).toBe('Failure')
  })

  test('refuses an empty word and a decision that names no place', () => {
    expect(decode({ words: { contacts: { names: [''] } } })._tag).toBe('Failure')
    expect(decode({ decisions: [{ from: 'a.csv', source: 'a', fields: {} }] })._tag).toBe('Failure')
  })

  test('is named for what a person looks for beside the config', () => {
    expect(IMPORT_MATCH_FILE).toBe('import.yaml')
  })
})
