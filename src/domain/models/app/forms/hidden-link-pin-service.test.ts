/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { classifyPinSource, pinnedFieldsOf, readsAddress } from './hidden-link-pin-service'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

const tickets = {
  id: 2,
  name: 'tickets',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' },
    { id: 2, name: 'project', type: 'relationship', relatedTable: 'projects' },
    { id: 3, name: 'filed_by', type: 'user' },
    { id: 4, name: 'source', type: 'single-line-text' },
  ],
}

const reportIssue = {
  id: 1,
  name: 'report-issue',
  title: 'Report an issue',
  submitTo: { table: 'tickets' },
  prefill: { filed_by: '$user.id' },
  fields: [
    { kind: 'table-field', column: 'title' },
    { kind: 'table-field', column: 'project', hidden: true },
    { kind: 'table-field', column: 'filed_by', hidden: true },
    { kind: 'table-field', column: 'source', hidden: true, defaultValue: 'portal' },
  ],
} as unknown as Form

const app = { name: 'portal', tables: [tickets], forms: [reportIssue] } as unknown as App

describe('classifyPinSource', () => {
  test('reads a literal, a number and a list as the ids they name', () => {
    expect(classifyPinSource('101')).toEqual({ kind: 'literal', values: ['101'] })
    expect(classifyPinSource(101)).toEqual({ kind: 'literal', values: ['101'] })
    expect(classifyPinSource(['1', 2, true])).toEqual({ kind: 'literal', values: ['1', '2'] })
  })

  test('reads the submitter, the page record and the query string by their tokens', () => {
    expect(classifyPinSource('$user.id')).toEqual({ kind: 'user', prop: 'id' })
    expect(classifyPinSource('$parent.id')).toEqual({ kind: 'record', column: 'id' })
    expect(classifyPinSource('$record.owner')).toEqual({ kind: 'record', column: 'owner' })
    expect(classifyPinSource('$query.project')).toEqual({ kind: 'query' })
  })

  test('reads a page address parameter as the visitor-written address, and a bare $param as nothing', () => {
    expect(classifyPinSource('$param.id')).toEqual({ kind: 'param' })
    expect(classifyPinSource('$param.')).toEqual({ kind: 'none' })
  })

  test('reads nothing a link could hold from $now, a deeper path or a boolean', () => {
    expect(classifyPinSource('$now')).toEqual({ kind: 'none' })
    expect(classifyPinSource('$parent.client.id')).toEqual({ kind: 'none' })
    expect(classifyPinSource('$user.')).toEqual({ kind: 'none' })
    expect(classifyPinSource(true)).toEqual({ kind: 'none' })
    expect(classifyPinSource(undefined)).toEqual({ kind: 'none' })
  })
})

describe('readsAddress', () => {
  test('is true only for the query string and a page address parameter', () => {
    expect(readsAddress({ kind: 'query' })).toBe(true)
    expect(readsAddress({ kind: 'param' })).toBe(true)
    expect(readsAddress({ kind: 'user', prop: 'id' })).toBe(false)
    expect(readsAddress({ kind: 'none' })).toBe(false)
  })
})

describe('pinnedFieldsOf', () => {
  test('pins only hidden fields bound to a link or an account', () => {
    const pins = pinnedFieldsOf(app, reportIssue)
    expect(pins.map((pin) => pin.column)).toEqual(['project', 'filed_by'])
    expect(pins[0]?.formSource).toEqual({ kind: 'none' })
    expect(pins[1]?.formSource).toEqual({ kind: 'user', prop: 'id' })
  })

  test('carries the field default beside the form prefill, which it always accepts', () => {
    const withDefault = {
      ...reportIssue,
      prefill: { project: '$query.project', filed_by: '$user.id' },
      fields: [
        { kind: 'table-field', column: 'project', hidden: true },
        { kind: 'table-field', column: 'filed_by', hidden: true, defaultValue: 'owner-1' },
      ],
    } as unknown as Form
    expect(pinnedFieldsOf(app, withDefault)).toEqual([
      {
        column: 'project',
        formSource: { kind: 'query' },
        defaultSource: { kind: 'none' },
        relatedTable: 'projects',
      },
      {
        column: 'filed_by',
        formSource: { kind: 'user', prop: 'id' },
        defaultSource: { kind: 'literal', values: ['owner-1'] },
      },
    ])
  })

  test('pins a link the form fills from the query string to its linked table', () => {
    const fromQuery = { ...reportIssue, prefill: { project: '$query.project' } } as unknown as Form
    expect(pinnedFieldsOf(app, fromQuery)[0]).toEqual({
      column: 'project',
      formSource: { kind: 'query' },
      defaultSource: { kind: 'none' },
      relatedTable: 'projects',
    })
  })

  test('leaves the linked table to the field option source when it lists one', () => {
    const offered = {
      ...reportIssue,
      prefill: { project: '$query.project' },
      fields: [
        {
          kind: 'table-field',
          column: 'project',
          hidden: true,
          optionsSource: { table: 'projects' },
        },
      ],
    } as unknown as Form
    expect(pinnedFieldsOf(app, offered)).toEqual([
      { column: 'project', formSource: { kind: 'query' }, defaultSource: { kind: 'none' } },
    ])
  })

  test('pins nothing on a form bound to no table it can find', () => {
    const unbound = { ...reportIssue, submitTo: { table: 'elsewhere' } } as unknown as Form
    expect(pinnedFieldsOf(app, unbound)).toEqual([])
  })
})
