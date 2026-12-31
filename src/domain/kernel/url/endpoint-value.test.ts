/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  REFUSED_ENDPOINT,
  fillEndpoint,
  keepsEndpointPath,
  keepsEndpointShape,
  mapStringsFillingEndpoints,
  type EndpointFill,
} from './endpoint-value'

/** Fills `:name` once with `value`, through the encoder it is handed. */
const fillParam =
  (name: string, value: string): EndpointFill =>
  (part, encode) =>
    part.replace(`:${name}`, () => encode(value))

/** Fills every `$v` with `value`, through the encoder it is handed. */
const fillToken =
  (value: string): EndpointFill =>
  (part, encode) =>
    part.replaceAll('$v', () => encode(value))

/** A fill that writes a slash without its encoder. */
const unencodedSlash: EndpointFill = (part) => part.replace(':group', 'a/b')

/** A fill that writes a parameter separator without its encoder. */
const unencodedParameter: EndpointFill = (part) => part.replace('$v', 'a&b=1')

const SINGLE_VALUES = [
  'products',
  'résumés',
  'two words',
  'a+b',
  '100%',
  'enduser@example.com',
  '0f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5b',
  'my-report',
  'v1.2',
  'report.final',
  '...',
  '.env',
]

describe('fillEndpoint', () => {
  test.each(SINGLE_VALUES)('fills %s into the path as one segment', (value) => {
    const filled = fillEndpoint('/api/tables/:group/records', fillParam('group', value))
    expect(filled).toBe(`/api/tables/${encodeURIComponent(value)}/records`)
    expect(filled?.split('/')).toHaveLength(5)
  })

  test.each(SINGLE_VALUES)('fills %s into the query as one value', (value) => {
    const filled = fillEndpoint('/api/usage?name=$v&limit=5', fillToken(value))
    expect(filled).toBe(`/api/usage?name=${encodeURIComponent(value)}&limit=5`)
    expect(new URLSearchParams(filled?.split('?')[1]).get('name')).toBe(value)
  })

  test('a path value carrying a slash, a backslash, a ? or a # is refused', () => {
    ;['a/b', 'a/../b', '../../admin', 'x\\y', 'x?admin=1', 'x#frag', '/'].forEach((value) => {
      expect(fillEndpoint('/api/tables/:group/records', fillParam('group', value))).toBeUndefined()
      expect(fillEndpoint('/api/releases/v$v', fillToken(value))).toBeUndefined()
    })
  })

  test('a path value carrying a parameter separator stays one segment', () => {
    ;['x&y=1', 'x=1'].forEach((value) => {
      const inPath = fillEndpoint('/api/tables/:group/records', fillParam('group', value))
      expect(inPath).toBe(`/api/tables/${encodeURIComponent(value)}/records`)
      expect(inPath?.includes('?')).toBe(false)
    })
  })

  test('a query value is one encoded value, whatever it carries', () => {
    ;['x?admin=1', 'x#frag', 'x&y=1', 'x=1', 'a/b', '../..', 'x\\y'].forEach((value) => {
      const inQuery = fillEndpoint('/api/usage?name=$v', fillToken(value))
      expect(new URLSearchParams(inQuery?.split('?')[1]).get('name')).toBe(value)
      expect([...new URLSearchParams(inQuery?.split('?')[1]).keys()]).toEqual(['name'])
      expect(inQuery?.includes('#')).toBe(false)
    })
  })

  test('a value filling a whole path segment that is empty or a dot segment is refused', () => {
    ;['', '.', '..', '%2e', '%2E%2e', '.%2e'].forEach((value) => {
      expect(fillEndpoint('/api/tables/:group/records', fillParam('group', value))).toBeUndefined()
    })
  })

  test('a dot value in the path is refused; in the query it stays one value', () => {
    expect(fillEndpoint('/api/releases/v$v', fillToken('.'))).toBeUndefined()
    expect(fillEndpoint('/api/releases/v$v', fillToken('.1'))).toBe('/api/releases/v.1')
    expect(fillEndpoint('/api/usage?name=$v', fillToken('..'))).toBe('/api/usage?name=..')
  })

  test('a template with nothing to fill is returned as written', () => {
    expect(fillEndpoint('/api/admin/roles', fillToken('x'))).toBe('/api/admin/roles')
    expect(fillEndpoint('/api/tables/x/records?limit=5', fillToken('x'))).toBe(
      '/api/tables/x/records?limit=5'
    )
  })

  test('a value that is not well-formed text is still one value', () => {
    const filled = fillEndpoint('/api/tables/:group/records', fillParam('group', 'a\uD800b'))
    expect(filled).toBe('/api/tables/a%EF%BF%BDb/records')
  })

  test('a fill that writes structure outside the encoder is refused', () => {
    expect(fillEndpoint('/api/tables/:group/records', unencodedSlash)).toBeUndefined()
    expect(fillEndpoint('/api/usage?name=$v', unencodedParameter)).toBeUndefined()
  })
})

describe('keepsEndpointShape', () => {
  test('the author static prefix is kept', () => {
    expect(keepsEndpointShape('/api/tables/:group/records', '/api/tables/x/records')).toBe(true)
    expect(keepsEndpointShape('/api/tables/:group/records', '/api/admin/x/records')).toBe(false)
    expect(keepsEndpointShape('/api/x/$record.id', '/api/y/1')).toBe(false)
  })

  test('no new path segment, no new query parameter, no fragment', () => {
    expect(keepsEndpointShape('/api/t/:g/r', '/api/t/a/b/r')).toBe(false)
    expect(keepsEndpointShape('/api/t?n=$v', '/api/t?n=a&b=c')).toBe(false)
    expect(keepsEndpointShape('/api/t/:g', '/api/t/a?b=c')).toBe(false)
    expect(keepsEndpointShape('/api/t/:g', '/api/t/a#b')).toBe(false)
  })
})

describe('keepsEndpointPath', () => {
  test('a reader may add its own query parameters', () => {
    expect(keepsEndpointPath('/api/runs/:runId', '/api/runs/42?expand=steps')).toBe(true)
  })

  test('a path that left the template is not kept', () => {
    expect(keepsEndpointPath('/api/runs/:runId', '/api/runs/42/steps')).toBe(false)
    expect(keepsEndpointPath('/api/runs/:runId', '/api/runs/..')).toBe(false)
    expect(keepsEndpointPath('/api/runs/:runId', '/api/other/42')).toBe(false)
  })
})

describe('mapStringsFillingEndpoints', () => {
  test('an endpoint takes each value as one value; other strings are text', () => {
    const fill = fillToken('a&b c')
    expect(
      mapStringsFillingEndpoints(
        { system: { endpoint: '/api/t/$v/r', query: { name: '$v' } }, label: 'Hi $v' },
        fill
      )
    ).toEqual({
      system: { endpoint: '/api/t/a%26b%20c/r', query: { name: 'a&b c' } },
      label: 'Hi a&b c',
    })
  })

  test('an endpoint a value cannot stay one value in is refused', () => {
    ;['..', 'a/b'].forEach((value) => {
      expect(mapStringsFillingEndpoints({ endpoint: '/api/t/$v' }, fillToken(value))).toEqual({
        endpoint: REFUSED_ENDPOINT,
      })
    })
  })

  test('an endpoint object is walked as text, and lists are walked', () => {
    expect(
      mapStringsFillingEndpoints({ endpoint: { url: '/x/$v' }, items: ['$v', 1] }, fillToken('a/b'))
    ).toEqual({ endpoint: { url: '/x/a/b' }, items: ['a/b', 1] })
  })
})

/** A fill that writes an escaped token out as the token. */
const unescapeToken: EndpointFill = (part) => part.replace('\\$v', '$v')

describe('an escaped token', () => {
  test('is written out as the token and keeps the endpoint', () => {
    expect(fillEndpoint('/api/t/\\$v/r', unescapeToken)).toBe('/api/t/$v/r')
  })
})

/** Writes an escaped token out as the token, and `$v` as `value`. */
const fillBoth =
  (value: string): EndpointFill =>
  (part, encode) =>
    part.replace('\\$w', '$w').replaceAll('$v', () => encode(value))

describe('an escaped token beside a filled one', () => {
  test('the filled value is still one segment after it', () => {
    expect(fillEndpoint('/api/t/\\$w/$v/r', fillBoth('7'))).toBe('/api/t/$w/7/r')
    expect(fillEndpoint('/api/t/\\$w/$v/r', fillBoth('a/b'))).toBeUndefined()
    expect(fillEndpoint('/api/t/\\$w/$v/r', fillBoth('..'))).toBeUndefined()
    expect(fillEndpoint('/api/t/\\$w/$v/r', fillBoth(''))).toBeUndefined()
  })

  test('the path before it is still the template own', () => {
    expect(keepsEndpointPath('/api/t/\\$w/r', '/api/t/$w/r')).toBe(true)
    expect(keepsEndpointPath('/api/t/\\$w/r', '/api/u/$w/r')).toBe(false)
    expect(keepsEndpointPath('/api/t/\\$w/r', '/api/t/$w/r/more')).toBe(false)
    expect(keepsEndpointPath('/api/t/x\\$w/r', '/api/t/y$w/r')).toBe(false)
  })

  test('a value cannot pass for an escape', () => {
    expect(fillEndpoint('/api/t/$v/r', fillBoth('\\$w'))).toBeUndefined()
  })
})
