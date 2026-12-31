/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  ActionSchema,
  CardClickActionSchema,
  ListRowClickActionSchema,
  RowClickActionSchema,
} from './action'

describe('ActionSchema (discriminated union)', () => {
  test('should discriminate clipboard action by type', () => {
    const result = Schema.decodeSync(ActionSchema)({
      type: 'clipboard',
      value: '$record.url',
    })
    expect('type' in result && result.type).toBe('clipboard')
  })

  test('should discriminate auth action by type', () => {
    const result = Schema.decodeSync(ActionSchema)({
      type: 'auth',
      method: 'login',
      strategy: 'email',
    })
    expect('type' in result && result.type).toBe('auth')
  })

  test('should discriminate crud action by type', () => {
    const result = Schema.decodeSync(ActionSchema)({
      type: 'crud',
      operation: 'create',
      table: 'posts',
    })
    expect('type' in result && result.type).toBe('crud')
  })

  test('should discriminate automation action by type', () => {
    const result = Schema.decodeSync(ActionSchema)({
      type: 'automation',
      name: 'send-welcome-email',
    })
    expect('type' in result && result.type).toBe('automation')
  })

  test('refuses the removed filter action', () => {
    expect(() =>
      Schema.decodeUnknownSync(ActionSchema)({
        type: 'filter',
        targetDataSource: 'list',
        field: 'status',
      })
    ).toThrow()
  })

  test('should discriminate openSheet action by action key', () => {
    const result = Schema.decodeSync(ActionSchema)({
      action: 'openSheet',
      component: 'record-detail',
      props: { width: 600 },
    })
    expect('action' in result && result.action).toBe('openSheet')
  })

  test('should discriminate a confirm-gated operate fetch action by type', () => {
    const result = Schema.decodeSync(ActionSchema)({
      type: 'fetch',
      url: '/api/auth/admin/ban-user',
      method: 'POST',
      confirm: true,
      confirmMessage: 'Bannir ce compte ?',
      responseEnvelope: 'better-auth',
    })
    expect('type' in result && result.type).toBe('fetch')
  })

  test('should discriminate a download-mode fetch action by type', () => {
    const result = Schema.decodeSync(ActionSchema)({
      type: 'fetch',
      mode: 'download',
      url: '/api/buckets/default/files/report.pdf',
      filename: 'report.pdf',
    })
    expect('type' in result && result.type).toBe('fetch')
  })

  test('should reject unknown action type', () => {
    expect(() =>
      Schema.decodeUnknownSync(ActionSchema)({
        type: 'unknown',
      })
    ).toThrow()
  })

  test('should reject action without type', () => {
    expect(() =>
      Schema.decodeUnknownSync(ActionSchema)({
        method: 'login',
      })
    ).toThrow()
  })
})

describe('RowClickActionSchema (narrowed union)', () => {
  test('should accept a navigate action', () => {
    const result = Schema.decodeSync(RowClickActionSchema)({
      type: 'navigate',
      path: '/deals/$record.id',
    })
    expect(result).toEqual({ type: 'navigate', path: '/deals/$record.id' })
  })

  test('should accept an openSheet action', () => {
    const result = Schema.decodeSync(RowClickActionSchema)({
      action: 'openSheet',
      component: 'record-detail',
    })
    expect(result).toEqual({ action: 'openSheet', component: 'record-detail' })
  })

  test('should reject the Action variants the row-click handler ignores', () => {
    for (const ignored of [
      { type: 'toast', message: 'nope' },
      { type: 'fetch', url: '/api/x', method: 'POST' },
      { type: 'auth', method: 'logout' },
    ]) {
      expect(() => Schema.decodeUnknownSync(RowClickActionSchema)(ignored)).toThrow()
    }
  })
})

describe('CardClickActionSchema (the click a board or gallery card takes)', () => {
  const decode = Schema.decodeUnknownSync(CardClickActionSchema)

  test('accepts a navigate path carrying record and page tokens', () => {
    expect(decode({ type: 'navigate', path: '/groups/$param.id/members/$record.id' })).toEqual({
      type: 'navigate',
      path: '/groups/$param.id/members/$record.id',
    })
  })

  test('accepts openSheet naming the drawer to open the record in', () => {
    expect(decode({ action: 'openSheet', component: 'person-detail' })).toEqual({
      action: 'openSheet',
      component: 'person-detail',
    })
  })

  test('refuses the actions a card click never runs, each valid as an action elsewhere', () => {
    for (const ignored of [
      { type: 'crud', operation: 'delete', table: 'people' },
      { type: 'fetch', url: '/api/ping' },
      { type: 'auth', method: 'logout' },
    ]) {
      expect(() => Schema.decodeUnknownSync(ActionSchema)(ignored)).not.toThrow()
      expect(() => decode(ignored)).toThrow()
    }
  })
})

describe('fill in the action unions', () => {
  const fill = { type: 'fill', target: 'composer', field: 'body', value: '$record.content' }

  test('ActionSchema accepts a fill action (a button anywhere on the page)', () => {
    const result = Schema.decodeUnknownSync(ActionSchema)(fill)
    expect('type' in result && result.type).toBe('fill')
  })

  test('ListRowClickActionSchema accepts fill, navigate and openSheet', () => {
    expect(Schema.decodeUnknownSync(ListRowClickActionSchema)(fill)).toMatchObject(fill)
    expect(
      Schema.decodeSync(ListRowClickActionSchema)({ type: 'navigate', path: '/x' })
    ).toMatchObject({ type: 'navigate' })
    expect(
      Schema.decodeSync(ListRowClickActionSchema)({
        action: 'openSheet',
        component: 'detail',
      })
    ).toMatchObject({ action: 'openSheet' })
  })

  test('ListRowClickActionSchema still refuses an action a list item never runs', () => {
    expect(() =>
      Schema.decodeUnknownSync(ListRowClickActionSchema)({ type: 'toast', message: 'Hi' })
    ).toThrow()
  })

  test('the grid row click and the card click do not accept fill', () => {
    expect(() => Schema.decodeUnknownSync(RowClickActionSchema)(fill)).toThrow()
    expect(() => Schema.decodeUnknownSync(CardClickActionSchema)(fill)).toThrow()
  })
})

describe('seek in the action unions', () => {
  const seek = { type: 'seek', target: 'call-player', time: '$record.start' }

  test('ActionSchema accepts a seek action (a button anywhere on the page)', () => {
    const result = Schema.decodeUnknownSync(ActionSchema)(seek)
    expect('type' in result && result.type).toBe('seek')
  })

  test('the list item, grid row and card clicks accept seek', () => {
    expect(Schema.decodeUnknownSync(ListRowClickActionSchema)(seek)).toMatchObject(seek)
    expect(Schema.decodeUnknownSync(RowClickActionSchema)(seek)).toMatchObject(seek)
    expect(Schema.decodeUnknownSync(CardClickActionSchema)(seek)).toMatchObject(seek)
  })
})
