/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { drawerFields } from './drawer'
import {
  RecordDrawerFieldSchema,
  RecordDrawerActionSchema,
  RecordDrawerRoleSchema,
} from './record-drawer'

/**
 * The record-binding half of `drawer`, and the shapes it reads.
 *
 * A record-bound drawer is a `drawer` with a `dataSource`; these shapes live
 * here because `table`'s row-expand renders the same field list.
 * The tests below therefore assert against `drawerFields` for the keys and
 * against this module for the shapes.
 */
describe('the record-bound drawer', () => {
  test('RecordDrawerFieldSchema decodes a { name, type } field', () => {
    const decode = Schema.decodeUnknownSync(RecordDrawerFieldSchema)
    expect(decode({ name: 'email', type: 'single-line-text' })).toEqual({
      name: 'email',
      type: 'single-line-text',
    })
  })

  test('RecordDrawerFieldSchema rejects a field missing its type', () => {
    const decode = Schema.decodeUnknownSync(RecordDrawerFieldSchema)
    expect(() => decode({ name: 'email' })).toThrow()
  })

  test('drawerFields carries every key a `record-drawer` config holds', () => {
    // A config that renames its `record-drawer` type to `drawer` keeps every
    // key, so each must be here.
    expect('props' in drawerFields).toBe(true)
    expect('id' in drawerFields).toBe(true)
    expect('dataSource' in drawerFields).toBe(true)
    expect('recordFields' in drawerFields).toBe(true)
    expect('canEdit' in drawerFields).toBe(true)
    // The footer actions and the accessible role
    expect('actions' in drawerFields).toBe(true)
    expect('role' in drawerFields).toBe(true)
    // …and keeps its own.
    expect('drawerSide' in drawerFields).toBe(true)
    expect('drawerSize' in drawerFields).toBe(true)
  })

  describe('renderAs (structured-display selector)', () => {
    const decode = Schema.decodeUnknownSync(RecordDrawerFieldSchema)

    test('a field still decodes WITHOUT renderAs (backward-compatible)', () => {
      expect(decode({ name: 'steps', type: 'json' })).toEqual({ name: 'steps', type: 'json' })
    })

    test.each(['text', 'json', 'list', 'key-value', 'code'] as const)(
      'a field decodes with renderAs: %s',
      (renderAs) => {
        expect(decode({ name: 'steps', type: 'json', renderAs }).renderAs).toBe(renderAs)
      }
    )

    test('rejects an unknown renderAs value', () => {
      expect(() => decode({ name: 'steps', type: 'json', renderAs: 'table' })).toThrow()
    })
  })

  describe('actions (footer action slot)', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct({ actions: drawerFields.actions }))

    test('decodes a confirm-gated fetch action button (the run-retry shape)', () => {
      const result = decode({
        actions: [
          {
            label: 'Réessayer',
            confirm: 'Confirmer la nouvelle tentative',
            action: {
              type: 'fetch',
              method: 'POST',
              url: '/api/admin/automations/runs/$record.id/retry',
            },
          },
        ],
      })
      expect(result.actions?.[0]?.label).toBe('Réessayer')
      expect(result.actions?.[0]?.confirm).toBe('Confirmer la nouvelle tentative')
      const firstAction = result.actions?.[0]?.action
      // `action` is the full ActionSchema union; only the typed variants carry `type`.
      expect(firstAction && 'type' in firstAction ? firstAction.type : undefined).toBe('fetch')
    })

    test('a footer action without confirm decodes (fires immediately)', () => {
      const result = Schema.decodeSync(RecordDrawerActionSchema)({
        label: 'Exporter',
        action: { type: 'fetch', mode: 'download', url: '/api/buckets/default/files/$record.key' },
      })
      expect(result.confirm).toBeUndefined()
    })

    test('rejects a footer action missing its action', () => {
      expect(() =>
        Schema.decodeUnknownSync(RecordDrawerActionSchema)({ label: 'Réessayer' })
      ).toThrow()
    })

    test('a footer action may name the capability the host must declare for it to be drawn', () => {
      const result = Schema.decodeSync(RecordDrawerActionSchema)({
        label: 'Who has access',
        declares: 'auth.scopeTables',
        action: { type: 'fetch', mode: 'navigate', url: '/access/$record.id' },
      })
      expect(result.declares).toBe('auth.scopeTables')
    })

    test('refuses a footer action naming a capability outside the closed set', () => {
      expect(() =>
        Schema.decodeUnknownSync(RecordDrawerActionSchema)({
          label: 'Who has access',
          declares: 'auth.scopes',
          action: { type: 'fetch', mode: 'navigate', url: '/access/$record.id' },
        })
      ).toThrow()
    })
  })

  describe('role (accessible role selector)', () => {
    const decode = Schema.decodeUnknownSync(RecordDrawerRoleSchema)

    test('decodes the dialog (default) and region roles', () => {
      expect(decode('dialog')).toBe('dialog')
      expect(decode('region')).toBe('region')
    })

    test('rejects an unsupported role', () => {
      expect(() => decode('banner')).toThrow()
    })
  })

  test('canEdit accepts a boolean', () => {
    const schema = Schema.Struct({ canEdit: drawerFields.canEdit })
    const decode = Schema.decodeUnknownSync(schema)
    expect(decode({ canEdit: false }).canEdit).toBe(false)
    expect(decode({ canEdit: true }).canEdit).toBe(true)
  })

  describe('dataSource (DB-table OR system detail binding)', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct({ dataSource: drawerFields.dataSource }))

    test('still accepts the unchanged { table } DB-table binding', () => {
      const result = decode({ dataSource: { table: 'contacts' } })
      expect(result.dataSource).toEqual({ table: 'contacts' })
    })

    test('accepts a { system } detail-endpoint binding (list → detail drill-down)', () => {
      const result = decode({
        dataSource: {
          system: { endpoint: '/api/admin/automations/runs/:runId', param: 'runId' },
        },
      })
      expect(result.dataSource).toEqual({
        system: { endpoint: '/api/admin/automations/runs/:runId', param: 'runId' },
      })
    })

    test('rejects a binding that is neither { table } nor { system }', () => {
      expect(() =>
        decode({ dataSource: { endpoint: '/api/admin/automations/runs/:runId' } })
      ).toThrow()
    })
  })
})

describe('a drawer footer action refuses fill', () => {
  test('refuses a fill action, naming the slot and where fill runs', () => {
    expect(() =>
      Schema.decodeUnknownSync(RecordDrawerActionSchema)({
        label: 'Insert',
        action: { type: 'fill', target: 'composer', field: 'body', value: '$record.content' },
      })
    ).toThrow(/drawer footer action[\s\S]*fill action runs only from a button/)
  })

  test('refuses a seek action, naming the slot and where seek runs', () => {
    expect(() =>
      Schema.decodeUnknownSync(RecordDrawerActionSchema)({
        label: 'Play from here',
        action: { type: 'seek', target: 'call-player', time: '$record.start' },
      })
    ).toThrow(/drawer footer action[\s\S]*a seek action only from a button/)
  })

  test('still accepts a fetch and an openSheet footer action', () => {
    const decode = Schema.decodeUnknownSync(RecordDrawerActionSchema)
    expect(
      decode({ label: 'Retry', action: { type: 'fetch', url: '/api/x', method: 'POST' } })
    ).toBeDefined()
    expect(
      decode({ label: 'Decide', action: { action: 'openSheet', component: 'decide' } })
    ).toBeDefined()
  })

  test('a record field and a footer action each take the per-record visibleWhen condition', () => {
    const field = Schema.decodeSync(RecordDrawerFieldSchema)({
      name: 'decision_reason',
      type: 'long-text',
      visibleWhen: { field: 'status', eq: 'Rejected' },
    })
    expect(field.visibleWhen).toEqual({ field: 'status', eq: 'Rejected' })

    const action = Schema.decodeSync(RecordDrawerActionSchema)({
      label: 'Approve',
      visibleWhen: { field: 'status', in: ['Pending'] },
      action: { type: 'fetch', url: '/api/tables/expenses/records/$record.id', method: 'PATCH' },
    })
    expect(action.visibleWhen).toEqual({ field: 'status', in: ['Pending'] })
  })

  test("a record field takes the grid column's valueLabels map", () => {
    const field = Schema.decodeSync(RecordDrawerFieldSchema)({
      name: 'status',
      type: 'single-line-text',
      valueLabels: { done: 'processed', processing: 'in progress' },
    })
    expect(field.valueLabels).toEqual({ done: 'processed', processing: 'in progress' })
  })

  test('valueLabels maps a stored value to words, never to anything else', () => {
    expect(() =>
      Schema.decodeUnknownSync(RecordDrawerFieldSchema)({
        name: 'status',
        type: 'single-line-text',
        valueLabels: { done: 1 },
      })
    ).toThrow()
  })

  test('visibleWhen names the record field it tests', () => {
    // The condition has no binding of its own, unlike a cell style: without
    // `field` there is no value to test.
    expect(() =>
      Schema.decodeUnknownSync(RecordDrawerFieldSchema)({
        name: 'decision_reason',
        type: 'long-text',
        visibleWhen: { eq: 'Rejected' },
      })
    ).toThrow()
  })
})
