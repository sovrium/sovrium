/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  FULL_API_KEY_SCOPE,
  decodeRequestedApiKeyScope,
  decodeRequestedKeyScope,
  encodeStoredApiKeyScope,
  isKeySession,
  isReadOnlyRequest,
  parseStoredApiKeyScope,
  scopeAdmitsSurface,
  sessionAdmitsSurface,
} from './api-key-scope-service'

describe('decodeRequestedApiKeyScope', () => {
  test('no scope is the full scope, on every surface', () => {
    expect(decodeRequestedApiKeyScope(undefined)).toEqual({ ok: true, scope: FULL_API_KEY_SCOPE })
  })

  test('the members left out take their defaults', () => {
    expect(decodeRequestedApiKeyScope({ access: 'read' })).toEqual({
      ok: true,
      scope: { access: 'read', surfaces: ['api', 'mcp'] },
    })
    expect(decodeRequestedApiKeyScope({ surfaces: ['mcp'] })).toEqual({
      ok: true,
      scope: { access: 'full', surfaces: ['mcp'] },
    })
  })

  test('an unknown access, no surface, an unknown or repeated surface are refused', () => {
    expect(decodeRequestedApiKeyScope({ access: 'admin' }).ok).toBe(false)
    expect(decodeRequestedApiKeyScope({ surfaces: [] }).ok).toBe(false)
    expect(decodeRequestedApiKeyScope({ surfaces: ['web'] }).ok).toBe(false)
    expect(decodeRequestedApiKeyScope({ surfaces: ['api', 'api'] }).ok).toBe(false)
    expect(decodeRequestedApiKeyScope('read').ok).toBe(false)
    expect(decodeRequestedApiKeyScope(null).ok).toBe(false)
  })
})

describe('decodeRequestedKeyScope', () => {
  test('a program that asks for no limit asks for nothing', () => {
    expect(decodeRequestedKeyScope(undefined)).toMatchObject({ ok: true })
    expect(decodeRequestedKeyScope(null)).toMatchObject({ ok: true })
  })

  test('keeps the limits asked for, and refuses malformed ones', () => {
    const decoded = decodeRequestedKeyScope({ automations: ['push-draft'] })
    expect(decoded).toMatchObject({ ok: true, scope: { automations: ['push-draft'] } })
    expect(decodeRequestedKeyScope({ access: 'admin' }).ok).toBe(false)
    expect(decodeRequestedKeyScope({ surfaces: ['web'] }).ok).toBe(false)
    expect(decodeRequestedKeyScope('read').ok).toBe(false)
  })
})

describe('the limits of a key', () => {
  const records = { table: 'apps', ids: ['12'] }
  const limits = { organization: 'org_7f2c', records, automations: ['push'] }

  test('are kept when asked for, and absent otherwise', () => {
    expect(decodeRequestedApiKeyScope(limits)).toEqual({
      ok: true,
      scope: { access: 'full', surfaces: ['api', 'mcp'], ...limits },
    })
    const plain = decodeRequestedApiKeyScope({ access: 'read' })
    expect(plain.ok && Object.keys(plain.scope)).toEqual(['access', 'surfaces'])
  })

  test('survive being stored, one by one and together', () => {
    const base = { access: 'full', surfaces: ['api'] } as const
    for (const scope of [
      { ...base, organization: 'org_7f2c' },
      { ...base, records },
      { ...base, automations: ['push'] },
      { ...base, ...limits },
    ]) {
      expect(parseStoredApiKeyScope(encodeStoredApiKeyScope(scope))).toEqual(scope)
    }
  })

  test('a scope without limits is stored exactly as before', () => {
    expect(encodeStoredApiKeyScope({ access: 'read', surfaces: ['mcp'] })).toBe(
      '{"access":"read","surfaces":["mcp"]}'
    )
  })

  test('a stored limit that does not read closes the key', () => {
    const stored = '{"access":"full","surfaces":["api"],"records":{"table":"apps"}}'
    expect(scopeAdmitsSurface(parseStoredApiKeyScope(stored), 'api')).toBe(false)
  })

  test('are refused empty, repeated, or as automations on a read key', () => {
    for (const scope of [
      { organization: '' },
      { records: { table: 'apps', ids: [] } },
      { records: { table: 'apps', ids: ['12', '12'] } },
      { records: { table: '', ids: ['12'] } },
      { automations: [] },
      { automations: ['push', 'push'] },
      { access: 'read', automations: ['push'] },
    ]) {
      expect(decodeRequestedApiKeyScope(scope).ok).toBe(false)
    }
  })
})

describe('parseStoredApiKeyScope', () => {
  test('reads back what was stored', () => {
    const scope = { access: 'read', surfaces: ['mcp'] } as const
    expect(parseStoredApiKeyScope(encodeStoredApiKeyScope(scope))).toEqual(scope)
  })

  test('a key minted before scopes holds the full scope', () => {
    expect(parseStoredApiKeyScope(null)).toEqual(FULL_API_KEY_SCOPE)
    expect(parseStoredApiKeyScope(undefined)).toEqual(FULL_API_KEY_SCOPE)
  })

  test('a value that does not read fails closed: read only, on no surface', () => {
    for (const stored of ['{', '{"access":"admin","surfaces":["api"]}', 42]) {
      const scope = parseStoredApiKeyScope(stored)
      expect(scope.access).toBe('read')
      expect(scopeAdmitsSurface(scope, 'api')).toBe(false)
      expect(scopeAdmitsSurface(scope, 'mcp')).toBe(false)
    }
  })
})

describe('isReadOnlyRequest', () => {
  test('safe methods change nothing', () => {
    for (const method of ['GET', 'head', 'OPTIONS']) {
      expect(isReadOnlyRequest(method, '/api/tables/notes/records')).toBe(true)
    }
  })

  test('unsafe methods are changes, whatever the route', () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      expect(isReadOnlyRequest(method, '/api/tables/notes/records')).toBe(false)
    }
    expect(isReadOnlyRequest('POST', '/api/buckets/receipts/sign')).toBe(false)
  })

  test('the named reads sent by POST stay reads', () => {
    expect(isReadOnlyRequest('POST', '/api/reads')).toBe(true)
    expect(isReadOnlyRequest('POST', '/api/ai/rag/search/')).toBe(true)
    expect(isReadOnlyRequest('DELETE', '/api/reads')).toBe(false)
  })

  test('a webhook or a function endpoint starts a run, a GET included', () => {
    for (const method of ['GET', 'HEAD', 'OPTIONS', 'POST']) {
      expect(isReadOnlyRequest(method, '/api/automations/archive-notes/webhook')).toBe(false)
      expect(isReadOnlyRequest(method, '/api/automations/archive-notes/webhook/')).toBe(false)
      expect(isReadOnlyRequest(method, '/fn/orders/sync')).toBe(false)
      expect(isReadOnlyRequest(method, '/fn')).toBe(false)
    }
    expect(isReadOnlyRequest('GET', '/api/automations/archive-notes/runs')).toBe(true)
    expect(isReadOnlyRequest('GET', '/api/functions')).toBe(true)
  })
})

describe('isKeySession', () => {
  test('a session carrying the scope of a key is one, whatever the scope says', () => {
    expect(isKeySession({ apiKeyScope: FULL_API_KEY_SCOPE })).toBe(true)
    expect(isKeySession({ apiKeyScope: {} })).toBe(true)
  })

  test('the session of a person signed in is not, nor is none at all', () => {
    expect(isKeySession({})).toBe(false)
    expect(isKeySession({ apiKeyScope: undefined })).toBe(false)
    expect(isKeySession(undefined)).toBe(false)
  })
})

describe('sessionAdmitsSurface', () => {
  test('a session no key opened works everywhere', () => {
    expect(sessionAdmitsSurface(undefined, 'api')).toBe(true)
    expect(sessionAdmitsSurface({}, 'mcp')).toBe(true)
  })

  test("a key's session works only on its surfaces", () => {
    const mcpOnly = { apiKeyScope: { access: 'full', surfaces: ['mcp'] } } as const
    expect(sessionAdmitsSurface(mcpOnly, 'api')).toBe(false)
    expect(sessionAdmitsSurface(mcpOnly, 'mcp')).toBe(true)
  })
})
