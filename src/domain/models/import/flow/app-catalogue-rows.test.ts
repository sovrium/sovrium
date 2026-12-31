/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ConnectionSchema } from '@/domain/models/app/connections/connection'
import { FlowAppCatalogueEntrySchema } from './app-catalogue'
import { FLOW_APP_CATALOGUE } from './app-catalogue-rows'

/** The domain may not import the library, so its tree is read from disk. */
const inLibrary = (slug: string): boolean =>
  existsSync(join(process.cwd(), 'src', 'library', 'connection', `${slug}.ts`))

describe('FLOW_APP_CATALOGUE', () => {
  test('every entry decodes', () => {
    for (const entry of FLOW_APP_CATALOGUE)
      expect(() => Schema.decodeSync(FlowAppCatalogueEntrySchema)(entry)).not.toThrow()
  })

  test('every entry, named and with its operations, is a valid connection', () => {
    for (const entry of FLOW_APP_CATALOGUE) {
      const connection = {
        name: entry.slug,
        ...entry.connection,
        ...(entry.operations.length === 0 ? {} : { operations: entry.operations }),
      }
      expect(() => Schema.decodeUnknownSync(ConnectionSchema)(connection), entry.slug).not.toThrow()
    }
  })

  test('no slug is also a library connection: a promoted entry leaves the catalogue', () => {
    for (const entry of FLOW_APP_CATALOGUE) expect(inLibrary(entry.slug), entry.slug).toBe(false)
  })

  test('slugs are unique and ranks run 1..n', () => {
    const slugs = FLOW_APP_CATALOGUE.map((entry) => entry.slug)
    expect(new Set(slugs).size).toBe(slugs.length)
    expect(FLOW_APP_CATALOGUE.map((entry) => entry.rank)).toEqual(
      slugs.map((_, index) => index + 1)
    )
  })

  test('every env name the connection reads is declared, and only those', () => {
    for (const entry of FLOW_APP_CATALOGUE) {
      const read = [...JSON.stringify(entry.connection).matchAll(/\$env\.([A-Z][A-Z0-9_]*)/g)].map(
        (match) => match[1]
      )
      expect(read.toSorted(), entry.slug).toEqual([...entry.env].toSorted())
    }
  })

  test('every action names an operation of its entry, or why it has none', () => {
    for (const entry of FLOW_APP_CATALOGUE)
      for (const action of entry.actions) {
        const names = entry.operations.map((one) => one.name)
        if (action.calls === undefined) expect(action.unknown, action.operation).toBeDefined()
        else expect(names, action.operation).toContain(action.calls)
      }
  })

  test('every entry cites at least one fact, each with an https source', () => {
    for (const entry of FLOW_APP_CATALOGUE) {
      expect(entry.facts.length, entry.slug).toBeGreaterThan(0)
      for (const fact of entry.facts) expect(fact.url).toMatch(/^https:\/\//)
    }
  })

  test('an oauth2 entry says where its OAuth application is registered', () => {
    for (const entry of FLOW_APP_CATALOGUE)
      if (entry.connection['type'] === 'oauth2') expect(entry.oauthApp, entry.slug).toBeDefined()
  })
})
