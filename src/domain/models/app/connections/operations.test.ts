/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema } from '../app'
import { ConnectionsSchema } from './connection'
import {
  callIssue,
  fitsParamType,
  ConnectionOperationSchema,
  OperationPaginationSchema,
  OperationBodySchema,
  OperationParamSchema,
  operationsIssue,
} from './operations'

const listTransactions = {
  name: 'list-transactions',
  method: 'GET',
  path: '/transactions',
  summary: 'List the transactions of one bank account',
  params: {
    iban: { in: 'query', type: 'string', required: true, format: 'iban' },
    status: {
      in: 'query',
      type: 'array',
      items: { type: 'string', enum: ['pending', 'completed', 'declined'] },
    },
  },
  pagination: {
    style: 'page',
    pageParam: 'current_page',
    itemsPath: 'transactions',
    nextPath: 'meta.next_page',
  },
} as const

const qonto = {
  name: 'qonto',
  type: 'apiKey',
  baseUrl: 'https://thirdparty.qonto.com/v2',
  props: { key: '$env.QONTO_LOGIN:$env.QONTO_SECRET_KEY', header: 'Authorization' },
  operations: [listTransactions],
}

describe('OperationParamSchema', () => {
  test('accepts a typed query parameter with allowed values', () => {
    const result = Schema.decodeSync(OperationParamSchema)({
      in: 'query',
      type: 'string',
      enum: ['asc', 'desc'],
    })
    expect(result.enum).toEqual(['asc', 'desc'])
  })

  test('rejects an unknown location', () => {
    expect(() =>
      Schema.decodeUnknownSync(OperationParamSchema)({ in: 'cookie', type: 'string' })
    ).toThrow()
  })

  test('rejects an unknown format', () => {
    expect(() =>
      Schema.decodeUnknownSync(OperationParamSchema)({
        in: 'query',
        type: 'string',
        format: 'postcode',
      })
    ).toThrow()
  })

  test('accepts a file body parameter, sent as a file part', () => {
    const result = Schema.decodeSync(OperationParamSchema)({
      in: 'body',
      type: 'file',
      required: true,
    })
    expect(result.type).toBe('file')
    expect(result.encoding).toBeUndefined()
  })

  test('accepts a file body parameter inlined as base64', () => {
    const result = Schema.decodeSync(OperationParamSchema)({
      in: 'body',
      type: 'file',
      encoding: 'base64',
    })
    expect(result.encoding).toBe('base64')
  })

  test('rejects an encoding other than base64', () => {
    expect(() =>
      Schema.decodeUnknownSync(OperationParamSchema)({
        in: 'body',
        type: 'file',
        encoding: 'hex',
      })
    ).toThrow()
  })
})

describe('OperationPaginationSchema', () => {
  test.each([
    { style: 'page', pageParam: 'page', itemsPath: 'data' },
    { style: 'offset', offsetParam: 'offset', limitParam: 'limit', limit: 100, itemsPath: 'items' },
    { style: 'cursor', cursorParam: 'cursor', cursorPath: 'next_cursor', itemsPath: 'results' },
    { style: 'link' },
    { style: 'lastItem', afterParam: 'starting_after', hasMorePath: 'has_more', itemsPath: 'data' },
  ])('accepts the $style style', (input) => {
    expect(Schema.decodeSync(OperationPaginationSchema)(input).style).toBe(input.style)
  })

  test('rejects an offset page size above 1000', () => {
    expect(() =>
      Schema.decodeSync(OperationPaginationSchema)({
        style: 'offset',
        offsetParam: 'offset',
        limitParam: 'limit',
        limit: 5000,
        itemsPath: 'items',
      })
    ).toThrow()
  })
})

describe('ConnectionOperationSchema', () => {
  test('accepts a paginated operation with typed params', () => {
    const result = Schema.decodeSync(ConnectionOperationSchema)(listTransactions)
    expect(result.name).toBe('list-transactions')
    expect(result.pagination?.style).toBe('page')
  })

  test('rejects a path that does not start with a slash', () => {
    expect(() =>
      Schema.decodeSync(ConnectionOperationSchema)({
        ...listTransactions,
        path: 'transactions',
      })
    ).toThrow()
  })

  test('rejects a summary longer than 120 characters', () => {
    expect(() =>
      Schema.decodeSync(ConnectionOperationSchema)({
        ...listTransactions,
        summary: 'x'.repeat(121),
      })
    ).toThrow()
  })
})

describe('operationsIssue', () => {
  test('is silent for a connection with no operations', () => {
    expect(operationsIssue({ name: 'plain' })).toBeUndefined()
  })

  test('refuses operations without a baseUrl', () => {
    expect(
      operationsIssue({
        name: 'qonto',
        operations: [Schema.decodeSync(ConnectionOperationSchema)(listTransactions)],
      })
    ).toContain('no baseUrl')
  })

  test('refuses a path segment with no path parameter', () => {
    const operation = Schema.decodeSync(ConnectionOperationSchema)({
      name: 'get-contact',
      method: 'GET',
      path: '/contacts/{id}',
    })
    expect(
      operationsIssue({
        name: 'brevo',
        baseUrl: 'https://api.brevo.com/v3',
        operations: [operation],
      })
    ).toContain("'{id}'")
  })
})

describe('ConnectionsSchema with operations', () => {
  test('accepts a connection declaring operations and a baseUrl', () => {
    const result = Schema.decodeUnknownSync(ConnectionsSchema)([qonto])
    expect(result[0]?.operations?.[0]?.name).toBe('list-transactions')
  })

  test('refuses two operations with the same name', () => {
    expect(() =>
      Schema.decodeUnknownSync(ConnectionsSchema)([
        { ...qonto, operations: [listTransactions, listTransactions] },
      ])
    ).toThrow(/more than once/)
  })

  test('refuses a baseUrl that is not an http(s) URL', () => {
    expect(() =>
      Schema.decodeUnknownSync(ConnectionsSchema)([
        { ...qonto, baseUrl: 'thirdparty.qonto.com/v2' },
      ])
    ).toThrow()
  })

  test('accepts a baseUrl read from the environment', () => {
    const result = Schema.decodeUnknownSync(ConnectionsSchema)([
      { ...qonto, baseUrl: '$env.QONTO_API_URL' },
    ])
    expect(result[0]?.baseUrl).toBe('$env.QONTO_API_URL')
  })
})

describe('callIssue', () => {
  const connections = Schema.decodeUnknownSync(ConnectionsSchema)([qonto])
  const call = (params: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    callIssue(
      { connection: 'qonto', operation: 'list-transactions', params, ...extra },
      connections
    )

  test('accepts declared params of the declared type', () => {
    expect(call({ iban: 'FR7630006000011234567890189', status: ['completed'] })).toBeUndefined()
  })

  test('accepts template values without judging their type', () => {
    expect(call({ iban: '$env.QONTO_IBAN', status: '{{trigger.data.status}}' })).toBeUndefined()
  })

  test('names an operation the connection does not declare, and the ones it does', () => {
    expect(callIssue({ connection: 'qonto', operation: 'list-invoices' }, connections)).toContain(
      'Available operations: list-transactions'
    )
  })

  test('refuses a parameter the operation does not declare', () => {
    expect(call({ iban: 'FR7630006000011234567890189', sort: 'asc' })).toContain("'sort'")
  })

  test('refuses a call that omits a required parameter', () => {
    expect(call({ status: ['completed'] })).toContain("required parameter 'iban'")
  })

  test('refuses a literal of the wrong type', () => {
    expect(call({ iban: 7_630_006 })).toContain('expects string')
  })

  test('refuses an array item outside the allowed values', () => {
    expect(call({ iban: 'FR7630006000011234567890189', status: ['refunded'] })).toContain(
      '"refunded"'
    )
  })

  test('refuses a string that does not have the declared format', () => {
    expect(call({ iban: 'not an iban' })).toContain('expects the iban format')
  })

  test('accepts a string literal for a file parameter, and refuses an object literal', () => {
    const [withFile] = Schema.decodeUnknownSync(ConnectionsSchema)([
      {
        ...qonto,
        operations: [
          {
            name: 'send-message',
            method: 'POST',
            path: '/messages',
            params: { attachments: { in: 'body', type: 'file' } },
            body: 'multipart',
          },
        ],
      },
    ])
    const send = (attachments: unknown) =>
      callIssue({ connection: 'qonto', operation: 'send-message', params: { attachments } }, [
        withFile!,
      ])
    expect(send('data:text/plain;base64,QWxsbw==')).toBeUndefined()
    expect(send('devis/devis-2026-118.txt')).toBeUndefined()
    expect(send({ key: 'devis.txt' })).toContain('expects file')
  })

  test('is silent about an unknown connection, which another rule reports', () => {
    expect(callIssue({ connection: 'brevo', operation: 'x' }, connections)).toBeUndefined()
  })
})

const appCalling = (params: Record<string, unknown>) => ({
  name: 'atelier-tresorerie',
  env: [{ key: 'QONTO_LOGIN' }, { key: 'QONTO_SECRET_KEY' }],
  connections: [qonto],
  automations: [
    {
      name: 'daily-transactions',
      trigger: { type: 'manual' },
      actions: [
        {
          name: 'fetch',
          type: 'connection',
          operator: 'call',
          props: { connection: 'qonto', operation: 'list-transactions', params },
        },
      ],
    },
  ],
})

describe('AppSchema refuses a call that does not fit its operation', () => {
  test('accepts a call that fits', () => {
    expect(() =>
      Schema.decodeUnknownSync(AppSchema)(appCalling({ iban: 'FR7630006000011234567890189' }))
    ).not.toThrow()
  })

  test('refuses a call passing an undeclared parameter, naming the step', () => {
    expect(() =>
      Schema.decodeUnknownSync(AppSchema)(
        appCalling({ iban: 'FR7630006000011234567890189', sort: 'asc' })
      )
    ).toThrow(/Automation 'daily-transactions' action 'fetch' passes parameter 'sort'/)
  })
})

describe('a baseUrl read from the token response', () => {
  const salesforce = {
    name: 'salesforce',
    type: 'oauth2',
    baseUrl: '$token.instance_url',
    props: {
      clientId: '$env.SALESFORCE_CLIENT_ID',
      clientSecret: '$env.SALESFORCE_CLIENT_SECRET',
      tokenFields: ['instance_url'],
    },
  }

  test('accepts $token.FIELD when the OAuth2 connection keeps that field', () => {
    const result = Schema.decodeUnknownSync(ConnectionsSchema)([salesforce])
    expect(result[0]?.baseUrl).toBe('$token.instance_url')
  })

  test('refuses $token.FIELD when the field is not kept', () => {
    expect(() =>
      Schema.decodeUnknownSync(ConnectionsSchema)([
        { ...salesforce, props: { ...salesforce.props, tokenFields: ['id'] } },
      ])
    ).toThrow(/\$token\.instance_url/)
  })

  test('refuses $token.FIELD on a connection that has no token response', () => {
    expect(() =>
      Schema.decodeUnknownSync(ConnectionsSchema)([{ ...qonto, baseUrl: '$token.instance_url' }])
    ).toThrow(/tokenFields/)
  })
})

describe('OperationBodySchema', () => {
  test('still accepts the three field encodings', () => {
    for (const body of ['json', 'form', 'multipart'] as const) {
      expect(Schema.decodeSync(OperationBodySchema)(body)).toBe(body)
    }
  })

  test('accepts a raw text body with a content type and placeholders', () => {
    const body = Schema.decodeSync(OperationBodySchema)({
      kind: 'raw',
      contentType: 'text/csv',
      content: 'reference,amount\n{{params.reference}},{{params.amount}}',
    })
    expect(body).toEqual({
      kind: 'raw',
      contentType: 'text/csv',
      content: 'reference,amount\n{{params.reference}},{{params.amount}}',
    })
  })

  test('accepts a raw body carrying the bytes of a file', () => {
    const body = Schema.decodeSync(OperationBodySchema)({
      kind: 'raw',
      contentType: '{{params.mimeType}}',
      file: '{{params.file}}',
    })
    expect(body).toMatchObject({ kind: 'raw', file: '{{params.file}}' })
  })

  test('accepts a multipart-related body with ordered parts', () => {
    const body = Schema.decodeSync(OperationBodySchema)({
      kind: 'multipart-related',
      parts: [
        {
          contentType: 'application/json; charset=UTF-8',
          content: '{"name": {{params.name}}, "parents": {{params.parents}}}',
        },
        { contentType: '{{params.mimeType}}', file: '{{params.file}}' },
      ],
    })
    expect(body).toMatchObject({ kind: 'multipart-related' })
    expect((body as { readonly parts: readonly unknown[] }).parts).toHaveLength(2)
  })

  test('refuses a raw body without a content type', () => {
    expect(() =>
      Schema.decodeUnknownSync(OperationBodySchema)({ kind: 'raw', content: 'hello' })
    ).toThrow()
  })

  test('refuses a multipart-related body without parts', () => {
    expect(() =>
      Schema.decodeUnknownSync(OperationBodySchema)({ kind: 'multipart-related', parts: [] })
    ).toThrow()
  })

  test('refuses an unknown body kind', () => {
    expect(() =>
      Schema.decodeUnknownSync(OperationBodySchema)({ kind: 'xml', contentType: 'text/xml' })
    ).toThrow()
  })

  test('is accepted as the body of an operation', () => {
    const operation = Schema.decodeSync(ConnectionOperationSchema)({
      name: 'upload-file',
      method: 'POST',
      path: '/upload/drive/v3/files?uploadType=multipart',
      params: {
        name: { in: 'body', type: 'string', required: true },
        file: { in: 'body', type: 'string', required: true },
      },
      body: {
        kind: 'multipart-related',
        parts: [
          { contentType: 'application/json; charset=UTF-8', content: '{"name": {{params.name}}}' },
          { contentType: 'application/octet-stream', file: '{{params.file}}' },
        ],
      },
    })
    expect(operation.body).toMatchObject({ kind: 'multipart-related' })
  })
})

describe('fitsParamType', () => {
  test('a file literal is a string; a runtime file value may also be an attachment object or list', () => {
    expect(fitsParamType('devis/q.txt', 'file')).toBe(true)
    expect(fitsParamType({ key: 'devis/q.txt' }, 'file')).toBe(false)
    expect(fitsParamType({ key: 'devis/q.txt' }, 'file', 'runtime')).toBe(true)
    expect(fitsParamType([{ key: 'devis/q.txt' }], 'file', 'runtime')).toBe(true)
    expect(fitsParamType(42, 'file', 'runtime')).toBe(false)
    expect(fitsParamType(null, 'file', 'runtime')).toBe(false)
  })

  test('the other types read one table at load and at run time alike', () => {
    expect(fitsParamType(3, 'integer')).toBe(true)
    expect(fitsParamType(3.5, 'integer', 'runtime')).toBe(false)
    expect(fitsParamType(Number.NaN, 'number')).toBe(false)
    expect(fitsParamType([], 'array')).toBe(true)
    expect(fitsParamType({}, 'object', 'runtime')).toBe(true)
    expect(fitsParamType([], 'object')).toBe(false)
  })
})

describe('callIssue, email format', () => {
  const notify = {
    ...qonto,
    operations: [
      {
        name: 'notify',
        method: 'POST',
        path: '/notify',
        params: { to: { in: 'query', type: 'string', required: true, format: 'email' } },
      },
    ],
  }
  const connections = Schema.decodeUnknownSync(ConnectionsSchema)([notify])
  const call = (to: string) =>
    callIssue({ connection: 'qonto', operation: 'notify', params: { to } }, connections)

  test('accepts an address and refuses one longer than 254 characters', () => {
    expect(call('ada@example.org')).toBeUndefined()
    expect(call(`${'a'.repeat(250)}@example.org`)).toContain('expects the email format')
  })
})
