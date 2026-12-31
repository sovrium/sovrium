/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { getOpenAPIDocument } from './document'
import type { App } from '@/domain/models/app'

/**
 * Minimal App fixture. `getOpenAPIDocument` reads only the `name` of each
 * configured resource, so a partial object is sufficient here.
 */
const appConfig = {
  name: 'test-app',
  tables: [{ name: 'contacts' }, { name: 'projects' }],
  buckets: [{ name: 'avatars' }],
  agents: [{ name: 'assistant' }],
  automations: [{ name: 'welcome-email' }],
  forms: [{ name: 'signup' }],
  connections: [{ name: 'stripe' }],
} as unknown as App

const operationIdsOf = (doc: ReturnType<typeof getOpenAPIDocument>): readonly string[] =>
  Object.values(doc.paths ?? {}).flatMap((pathItem) =>
    Object.values(pathItem as Record<string, { readonly operationId?: string }>)
      .map((operation) => operation.operationId)
      .filter((id): id is string => typeof id === 'string')
  )

describe('getOpenAPIDocument', () => {
  test('with no app config, emits generic {tableId} record paths', () => {
    const doc = getOpenAPIDocument()
    expect(doc.paths?.['/api/tables/{tableId}/records']).toBeDefined()
    expect(doc.paths?.['/api/tables/{tableId}/records/{recordId}']).toBeDefined()
  })

  test('with an app config, expands concrete per-table record paths', () => {
    const doc = getOpenAPIDocument(appConfig)
    expect(doc.paths?.['/api/tables/contacts/records']).toBeDefined()
    expect(doc.paths?.['/api/tables/contacts/records/{recordId}']).toBeDefined()
    expect(doc.paths?.['/api/tables/projects/records']).toBeDefined()
  })

  test('with an app config, drops the generic record path', () => {
    const doc = getOpenAPIDocument(appConfig)
    expect(doc.paths?.['/api/tables/{tableId}/records']).toBeUndefined()
  })

  test('expanded record routes carry a per-table tag', () => {
    const doc = getOpenAPIDocument(appConfig)
    const listContacts = doc.paths?.['/api/tables/contacts/records']?.get
    expect(listContacts?.tags).toEqual(['Table: contacts'])
  })

  test('the tag list contains one entry per configured table', () => {
    const doc = getOpenAPIDocument(appConfig)
    const tagNames = (doc.tags ?? []).map((tag) => tag.name)
    expect(tagNames).toContain('Table: contacts')
    expect(tagNames).toContain('Table: projects')
  })

  test('resource-scoped feature groups expand per configured resource', () => {
    const doc = getOpenAPIDocument(appConfig)
    expect(doc.paths?.['/api/buckets/avatars/files']).toBeDefined()
    expect(doc.paths?.['/api/agents/assistant']).toBeDefined()
    expect(doc.paths?.['/api/automations/welcome-email/trigger']).toBeDefined()
    expect(doc.paths?.['/api/connections/stripe/status']).toBeDefined()
  })

  test('static feature groups are documented', () => {
    const doc = getOpenAPIDocument(appConfig)
    expect(doc.paths?.['/api/account/export']).toBeDefined()
    expect(doc.paths?.['/api/ai/chat']).toBeDefined()
    expect(doc.paths?.['/api/ai/mcp/server/status']).toBeDefined()
    expect(doc.paths?.['/api/admin/storage/status']).toBeDefined()
  })

  test('every operationId in the document is globally unique', () => {
    const ids = operationIdsOf(getOpenAPIDocument(appConfig))
    expect(new Set(ids).size).toBe(ids.length)
  })

  test('memoizes the document per app config', () => {
    expect(getOpenAPIDocument(appConfig)).toBe(getOpenAPIDocument(appConfig))
    expect(getOpenAPIDocument()).toBe(getOpenAPIDocument())
  })
})

describe('document info', () => {
  test('an app without a version publishes its name and 0.0.0, with the engine version as an extension', () => {
    const doc = getOpenAPIDocument(appConfig)
    const info = doc.info as unknown as Readonly<Record<string, unknown>>
    expect(info['title']).toBe('test-app')
    expect(info['version']).toBe('0.0.0')
    expect(info['description']).toBeUndefined()
    expect(typeof info['x-sovrium-version']).toBe('string')
  })

  test('the app-absent document keeps an engine-named title and the engine version', () => {
    const info = getOpenAPIDocument().info as unknown as Readonly<Record<string, unknown>>
    expect(info['title']).toBe('Sovrium API')
    expect(info['version']).toBe(info['x-sovrium-version'])
  })
})

describe('component reference integrity', () => {
  test('every $ref in the built document resolves to a declared component', () => {
    // `buildDocument` runs `assertNoDanglingRefs` on the way out, so reaching a
    // document at all already proves the invariant. Re-walking it here states
    // the property independently of that guard, so removing the guard fails a
    // test rather than silently shipping empty schemas to Scalar and every
    // generated client.
    const document = getOpenAPIDocument() as {
      components?: { schemas?: Record<string, unknown> }
    }
    const declared = new Set(Object.keys(document.components?.schemas ?? {}))
    const referenced = [
      ...JSON.stringify(document).matchAll(/#\/components\/schemas\/([^"]+)/g),
    ].map((match) => match[1] ?? '')

    expect(referenced.length).toBeGreaterThan(0)
    expect([...new Set(referenced)].filter((name) => !declared.has(name))).toEqual([])
  })
})

describe('internal markers never reach the document', () => {
  test('the strict-keys sentinel is stripped before the document is emitted', () => {
    // The sentinel rides on `title` because Effect drops every custom
    // annotation on the way to JSON Schema and `title` is the only carrier that
    // survives. That makes it PUBLISHABLE by accident: a node can hold the
    // marker without Effect having emitted `additionalProperties` beside it, so
    // a cleanup that only ran alongside the keyword would ship the sentinel as a
    // schema title to every reader of the API reference.
    expect(JSON.stringify(getOpenAPIDocument())).not.toContain('sovrium:')
  })
})
