/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ConnectionOperationSchema } from '@/domain/models/app/connections/operations'
import { cleanSummary, kebab, normaliseSpec, pathGroup } from './library-openapi'
import { enumOf, objectShape, typeOf } from './library-openapi-schema'

/** A minimal OpenAPI 3.0 document around the given paths and components. */
const spec = (
  paths: Readonly<Record<string, unknown>>,
  components: Readonly<Record<string, unknown>> = {}
): Readonly<Record<string, unknown>> => ({
  openapi: '3.0.3',
  info: { title: 'Fixture', version: '1' },
  servers: [
    { url: 'https://api.example.com/{version}', variables: { version: { default: 'v2' } } },
  ],
  paths,
  components,
})

const json = (schema: unknown): unknown => ({ content: { 'application/json': { schema } } })

const only = (doc: Readonly<Record<string, unknown>>, options = {}) => {
  const result = normaliseSpec(doc, options)
  const [first] = result.operations
  if (first === undefined) throw new Error('no operation generated')
  return first.operation
}

describe('names', () => {
  test('kebab-cases every operationId style a vendor uses', () => {
    expect(kebab('GetCustomersCustomer')).toBe('get-customers-customer')
    expect(kebab('agents_api_v1_list')).toBe('agents-api-v1-list')
    expect(kebab('crm.contacts.get')).toBe('crm-contacts-get')
    expect(kebab('listHTTPRoutes')).toBe('list-http-routes')
    expect(kebab('2fa_enable')).toBe('op-2fa-enable')
  })

  test('falls back to method and path when there is no operationId', () => {
    const operation = only(spec({ '/campaigns/{campaignId}/leads': { get: { responses: {} } } }))
    expect(operation.name).toBe('get-campaigns-campaign-id-leads')
  })

  test('a name collision fails rather than picking a winner', () => {
    const doc = spec({
      '/a': { get: { operationId: 'listThings', responses: {} } },
      '/b': { get: { operationId: 'list_things', responses: {} } },
    })
    expect(() => normaliseSpec(doc)).toThrow(/collision/)
    expect(
      normaliseSpec(doc, { rename: { 'GET /b': 'list-other-things' } }).operations.map(
        (item) => item.operation.name
      )
    ).toEqual(['list-things', 'list-other-things'])
  })

  test('operationIdStrip trims a generated suffix before naming', () => {
    const doc = spec({
      '/v1/roles': { get: { operationId: 'list_roles_v1_roles_get', responses: {} } },
    })
    expect(only(doc, { operationIdStrip: '_v1_[a-z_]+_(get|post)$' }).name).toBe('list-roles')
  })

  test('ignoreOperationIds names from the path, after the stripped prefix', () => {
    const doc = spec({
      '/crm/v3/objects/contacts': {
        get: { operationId: 'get-/crm/v3/objects/contacts_getPage', responses: {} },
      },
    })
    expect(only(doc, { ignoreOperationIds: true, stripPathPrefix: '/crm' }).name).toBe(
      'get-v3-objects-contacts'
    )
  })
})

describe('parameters', () => {
  test('path, query and header parameters carry type, enum, format and required', () => {
    const operation = only(
      spec({
        '/items/{id}': {
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          get: {
            operationId: 'getItem',
            parameters: [
              { name: 'status', in: 'query', schema: { type: 'string', enum: ['a', 'b'] } },
              { name: 'since', in: 'query', schema: { type: 'string', format: 'date-time' } },
              {
                name: 'tags',
                in: 'query',
                schema: { type: 'array', items: { type: 'string', enum: ['x', 'y'] } },
              },
              { name: 'X-Request-Id', in: 'header', schema: { type: 'string' } },
              { name: 'Authorization', in: 'header', schema: { type: 'string' } },
              { name: 'session', in: 'cookie', schema: { type: 'string' } },
            ],
            responses: {},
          },
        },
      })
    )
    expect(operation.params).toEqual({
      id: { in: 'path', type: 'string', required: true },
      status: { in: 'query', type: 'string', enum: ['a', 'b'] },
      since: { in: 'query', type: 'string', format: 'date-time' },
      tags: { in: 'query', type: 'array', items: { type: 'string', enum: ['x', 'y'] } },
      'X-Request-Id': { in: 'header', type: 'string' },
    })
  })

  test('nullable, 3.1 type arrays and oneOf reduce to one type', () => {
    const doc = spec({})
    expect(typeOf(doc, { type: 'integer', nullable: true })).toBe('integer')
    expect(typeOf(doc, { type: ['string', 'null'] })).toBe('string')
    expect(typeOf(doc, { oneOf: [{ type: 'string' }, { type: 'integer' }] })).toBe('string')
    expect(typeOf(doc, { anyOf: [{ type: 'string' }, { type: 'object' }] })).toBe('object')
    expect(typeOf(doc, { anyOf: [{ type: 'string' }, { type: 'array', items: {} }] })).toBe('array')
    expect(enumOf(doc, { oneOf: [{ const: 'on' }, { const: 'off' }] })).toEqual(['on', 'off'])
    expect(enumOf(doc, { enum: ['a', null, 3] })).toEqual(['a', 3])
  })

  test('local references resolve; an external one throws', () => {
    const doc = spec({}, { schemas: { Status: { type: 'string', enum: ['open'] } } })
    expect(enumOf(doc, { $ref: '#/components/schemas/Status' })).toEqual(['open'])
    expect(() => typeOf(doc, { $ref: 'other.yaml#/Status' })).toThrow(/external/)
  })
})

const body = (content: Readonly<Record<string, unknown>>) =>
  only(
    spec({
      '/things': {
        post: { operationId: 'createThing', requestBody: { content }, responses: {} },
      },
    })
  )

/** One variant of a discriminated message union. */
const variant = (kind: string, extra: string) => ({
  type: 'object',
  required: ['to', 'type', extra],
  properties: {
    to: { type: 'string' },
    type: { type: 'string', enum: [kind] },
    [extra]: { type: 'object' },
  },
})

describe('bodies', () => {
  const shape = {
    type: 'object',
    required: ['name'],
    properties: {
      name: { type: 'string' },
      count: { type: 'integer' },
      id: { type: 'string', readOnly: true },
      tags: { type: 'array', items: { type: 'string' } },
    },
  }

  test('a JSON body becomes top-level body parameters, JSON left implicit', () => {
    const operation = body({ 'application/json': { schema: shape } })
    expect(operation.body).toBeUndefined()
    expect(operation.params).toEqual({
      name: { in: 'body', type: 'string', required: true },
      count: { in: 'body', type: 'integer' },
      tags: { in: 'body', type: 'array', items: { type: 'string' } },
    })
  })

  test('form and multipart bodies are named', () => {
    expect(body({ 'application/x-www-form-urlencoded': { schema: shape } }).body).toBe('form')
    expect(body({ 'multipart/form-data': { schema: shape } }).body).toBe('multipart')
  })

  test('allOf merges and oneOf unions, requiring only what every branch requires', () => {
    const doc = spec({})
    const merged = objectShape(doc, {
      allOf: [
        { type: 'object', required: ['a'], properties: { a: { type: 'string' } } },
        { type: 'object', properties: { b: { type: 'string' } } },
      ],
    })
    expect(Object.keys(merged?.properties ?? {})).toEqual(['a', 'b'])
    expect([...(merged?.required ?? [])]).toEqual(['a'])
    const union = objectShape(doc, {
      oneOf: [
        { type: 'object', required: ['x', 'y'], properties: { x: {}, y: {} } },
        { type: 'object', required: ['x'], properties: { x: {}, z: {} } },
      ],
    })
    expect([...(union?.required ?? [])]).toEqual(['x'])
  })

  test('a discriminated oneOf body unions its variants: every enum value, required only where all require', () => {
    const operation = only(
      spec(
        {
          '/messages': {
            post: {
              operationId: 'sendMessage',
              requestBody: json({ $ref: '#/components/schemas/Message' }),
              responses: {},
            },
          },
        },
        {
          schemas: {
            Text: variant('text', 'text'),
            Audio: variant('audio', 'audio'),
            Free: {
              type: 'object',
              required: ['to', 'type'],
              properties: { to: { type: 'string' }, type: { type: 'string' } },
            },
            Message: {
              discriminator: { propertyName: 'type' },
              oneOf: [
                { $ref: '#/components/schemas/Text' },
                { $ref: '#/components/schemas/Audio' },
              ],
            },
            Open: {
              oneOf: [{ $ref: '#/components/schemas/Text' }, { $ref: '#/components/schemas/Free' }],
            },
          },
        }
      )
    )
    expect(operation.params).toEqual({
      to: { in: 'body', type: 'string', required: true },
      type: { in: 'body', type: 'string', required: true, enum: ['text', 'audio'] },
      text: { in: 'body', type: 'object' },
      audio: { in: 'body', type: 'object' },
    })
    const doc = spec({}, { schemas: { Text: variant('text', 'text') } })
    // One free branch admits any value, so no enum is published.
    expect(
      enumOf(doc, { oneOf: [{ type: 'string', enum: ['a'] }, { type: 'string' }] })
    ).toBeUndefined()
    expect(enumOf(doc, { anyOf: [{ enum: ['a', 'b'] }, { const: 'c' }] })).toEqual(['a', 'b', 'c'])
  })

  test('a union keeps the items and the format its alternatives share', () => {
    const operation = only(
      spec({
        '/invoices': {
          post: {
            operationId: 'createInvoice',
            requestBody: json({
              oneOf: [
                {
                  type: 'object',
                  properties: {
                    date: { type: 'string', format: 'date' },
                    numbers: { type: 'array', items: { type: 'string' } },
                  },
                },
                {
                  type: 'object',
                  properties: {
                    date: { type: 'string', format: 'date' },
                    numbers: { type: 'array', items: { type: 'string', enum: ['x'] } },
                  },
                },
                { type: 'object', properties: { date: { type: 'string' } } },
              ],
            }),
            responses: {},
          },
        },
      })
    )
    // Two alternatives state `date` a date and one states no format: none survives.
    expect(operation.params?.['date']).toEqual({ in: 'body', type: 'string' })
    expect(operation.params?.['numbers']).toEqual({
      in: 'body',
      type: 'array',
      items: { type: 'string' },
    })
    const agreeing = only(
      spec({
        '/d': {
          post: {
            operationId: 'd',
            requestBody: json({
              anyOf: [
                { type: 'object', properties: { at: { type: 'string', format: 'date' } } },
                { type: 'object', properties: { at: { type: 'string', format: 'date' } } },
              ],
            }),
            responses: {},
          },
        },
      })
    )
    expect(agreeing.params?.['at']).toEqual({ in: 'body', type: 'string', format: 'date' })
  })

  test('a variant that forbids a property (`not: {}`) does not widen its type', () => {
    const operation = only(
      spec({
        '/sms': {
          post: {
            operationId: 'sendSms',
            requestBody: json({
              oneOf: [
                {
                  type: 'object',
                  properties: { content: { not: {} }, templateId: { type: 'integer' } },
                },
                {
                  type: 'object',
                  properties: { content: { type: 'string' }, templateId: { not: {} } },
                },
              ],
            }),
            responses: {},
          },
        },
      })
    )
    expect(operation.params).toEqual({
      content: { in: 'body', type: 'string' },
      templateId: { in: 'body', type: 'integer' },
    })
  })

  test('a body the connection schema cannot express is skipped with its reason', () => {
    const result = normaliseSpec(
      spec({
        '/bulk': {
          post: { requestBody: json({ type: 'array', items: {} }), responses: {} },
        },
        '/upload': {
          put: { requestBody: { content: { 'application/octet-stream': {} } }, responses: {} },
        },
        '/clash/{id}': {
          patch: {
            parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
            requestBody: json({ type: 'object', properties: { id: { type: 'string' } } }),
            responses: {},
          },
        },
        '/old': { get: { deprecated: true, responses: {} } },
        '/probe': { head: { responses: {} } },
      })
    )
    expect(result.operations).toEqual([])
    expect(result.skipped.map((skip) => skip.reason).toSorted()).toEqual([
      'deprecated',
      'non-object-body',
      'param-collision',
      'unsupported-body',
      'unsupported-method',
    ])
  })

  test('Swagger 2 body and formData parameters', () => {
    const swagger = {
      swagger: '2.0',
      info: { title: 'Fixture', version: '1' },
      host: 'api.example.com',
      basePath: '/v1',
      paths: {
        '/notes': {
          post: {
            operationId: 'createNote',
            parameters: [
              { name: 'note', in: 'body', schema: shape },
              { name: 'draft', in: 'query', type: 'boolean' },
            ],
            responses: {},
          },
        },
        '/files': {
          post: {
            operationId: 'uploadFile',
            consumes: ['multipart/form-data'],
            parameters: [{ name: 'file', in: 'formData', type: 'file', required: true }],
            responses: {},
          },
        },
      },
    }
    const result = normaliseSpec(swagger)
    expect(result.serverUrl).toBe('https://api.example.com/v1')
    const [note, file] = result.operations.map((item) => item.operation)
    expect(note?.params?.['draft']).toEqual({ in: 'query', type: 'boolean' })
    expect(note?.params?.['name']).toEqual({ in: 'body', type: 'string', required: true })
    expect(file?.body).toBe('multipart')
    expect(file?.params?.['file']).toEqual({ in: 'body', type: 'string', required: true })
  })
})

const list = (parameters: readonly unknown[], response: unknown): ReturnType<typeof only> =>
  only(
    spec({
      '/things': {
        get: {
          operationId: 'listThings',
          parameters,
          responses: { '200': json(response) },
        },
      },
    })
  )
const q = (name: string, schema: unknown = { type: 'integer' }) => ({ name, in: 'query', schema })

describe('pagination', () => {
  const items = { data: { type: 'array', items: {} } }

  test('page number, with a next-page pointer', () => {
    expect(
      list([q('page')], {
        type: 'object',
        properties: { ...items, next_page: { type: 'integer' } },
      }).pagination
    ).toEqual({ style: 'page', pageParam: 'page', itemsPath: 'data', nextPath: 'next_page' })
  })

  test('offset and limit, the limit capped at the parameter maximum', () => {
    expect(
      list([q('offset'), q('limit', { type: 'integer', maximum: 50 })], {
        type: 'object',
        properties: items,
      }).pagination
    ).toEqual({
      style: 'offset',
      offsetParam: 'offset',
      limitParam: 'limit',
      limit: 50,
      itemsPath: 'data',
    })
  })

  test('cursor, read from a nested response path', () => {
    expect(
      list([q('after', { type: 'string' })], {
        type: 'object',
        properties: {
          results: { type: 'array', items: {} },
          paging: {
            type: 'object',
            properties: { next: { type: 'object', properties: { after: { type: 'string' } } } },
          },
        },
      }).pagination
    ).toEqual({
      style: 'cursor',
      cursorParam: 'after',
      cursorPath: 'paging.next.after',
      itemsPath: 'results',
    })
  })

  test('last-item pagination: starting_after plus a has_more flag', () => {
    expect(
      list([q('starting_after', { type: 'string' }), q('limit')], {
        type: 'object',
        properties: { ...items, has_more: { type: 'boolean' } },
      }).pagination
    ).toEqual({
      style: 'lastItem',
      afterParam: 'starting_after',
      hasMorePath: 'has_more',
      itemsPath: 'data',
    })
    expect(
      list([q('starting_after', { type: 'string' })], { type: 'object', properties: items })
        .pagination
    ).toEqual({ style: 'lastItem', afterParam: 'starting_after', itemsPath: 'data' })
  })

  test('a STRING page parameter is a cursor, not a number', () => {
    expect(
      list([q('page', { type: 'string' })], {
        type: 'object',
        properties: { ...items, next_page: { type: 'string', nullable: true } },
      }).pagination
    ).toEqual({ style: 'cursor', cursorParam: 'page', cursorPath: 'next_page', itemsPath: 'data' })
  })

  test('link-header pagination comes from an override; an override of null removes one', () => {
    const doc = spec({
      '/things': {
        get: {
          operationId: 'listThings',
          parameters: [q('page')],
          responses: { '200': json({ type: 'object', properties: items }) },
        },
      },
    })
    expect(only(doc, { pagination: { 'list-things': { style: 'link' } } }).pagination).toEqual({
      style: 'link',
    })
    expect(only(doc, { pagination: { 'list-things': null } }).pagination).toBeUndefined()
  })

  test('no items array means no pagination is guessed', () => {
    expect(
      list([q('page')], { type: 'object', properties: { total: { type: 'integer' } } }).pagination
    ).toBeUndefined()
  })
})

describe('what is kept, and what never is', () => {
  const described = spec({
    '/customers/{id}': {
      get: {
        operationId: 'getCustomer',
        summary:
          'Retrieve a customer — see [the guide](https://example.com) for the full list of fields and the rules that apply to each of them in every region',
        description: 'A long vendor paragraph that must never ship.',
        externalDocs: { url: 'https://example.com' },
        parameters: [
          {
            name: 'id',
            in: 'path',
            required: true,
            description: 'The id.',
            example: 'cus_123',
            schema: { type: 'string', description: 'The id.', default: 'x' },
          },
        ],
        responses: {},
      },
    },
  })

  test('only functional facts survive, and the summary is one line of at most 120 characters', () => {
    const operation = only(described)
    expect(Object.keys(operation).toSorted()).toEqual([
      'method',
      'name',
      'params',
      'path',
      'summary',
    ])
    expect(operation.params?.['id']).toEqual({ in: 'path', type: 'string', required: true })
    expect((operation.summary ?? '').length).toBeLessThanOrEqual(120)
    expect(operation.summary).not.toContain('https://')
  })

  test('every generated operation decodes as a connection operation', () => {
    const decode = Schema.decodeUnknownResult(ConnectionOperationSchema)
    expect(decode(only(described))._tag).toBe('Success')
  })

  test('cleanSummary cuts at a word boundary and drops markup', () => {
    expect(cleanSummary('<b>Create</b>   a  customer')).toBe('Create a customer')
    expect(cleanSummary('   ')).toBeUndefined()
    const long = cleanSummary('word '.repeat(40))
    expect(long?.endsWith('…')).toBe(true)
    expect((long ?? '').length).toBeLessThanOrEqual(120)
  })

  test('groups come from tags, or from the resource segment of the path', () => {
    expect(pathGroup('/v1/customers/{customer}/sources')).toBe('customers')
    expect(pathGroup('/api/external/v2/journals')).toBe('journals')
    const tagged = normaliseSpec(
      spec({ '/x': { get: { operationId: 'x', tags: ['Contact Lists'], responses: {} } } })
    )
    expect(tagged.operations[0]?.groups).toEqual(['contact-lists'])
  })

  test('stripPathPrefix moves a prefix to the base URL and drops its path parameter', () => {
    const operation = only(
      spec({
        '/{Version}/{Phone-ID}/messages': {
          post: {
            operationId: 'sendMessage',
            parameters: [
              { name: 'Version', in: 'path', required: true, schema: { type: 'string' } },
              { name: 'Phone-ID', in: 'path', required: true, schema: { type: 'string' } },
            ],
            responses: {},
          },
        },
      }),
      { stripPathPrefix: '/{Version}' }
    )
    expect(operation.path).toBe('/{Phone-ID}/messages')
    expect(Object.keys(operation.params ?? {})).toEqual(['Phone-ID'])
  })

  test('curated subsets: includePaths, includeTags and exclude', () => {
    const doc = spec({
      '/crm/a': { get: { operationId: 'a', tags: ['crm'], responses: {} } },
      '/crm/b': { get: { operationId: 'b', tags: ['crm'], responses: {} } },
      '/cms/c': { get: { operationId: 'c', tags: ['cms'], responses: {} } },
    })
    const names = (options: Readonly<Record<string, unknown>>) =>
      normaliseSpec(doc, options).operations.map((item) => item.operation.name)
    expect(names({ includePaths: ['/crm/'] })).toEqual(['a', 'b'])
    expect(names({ includeTags: ['cms'] })).toEqual(['c'])
    expect(names({ exclude: ['b', 'GET /cms/c'] })).toEqual(['a'])
    expect(normaliseSpec(doc).serverUrl).toBe('https://api.example.com/v2')
  })
})
