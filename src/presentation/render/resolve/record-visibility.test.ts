/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  filterChildrenForRecord,
  isVisibleForRecord,
  labelsFollowingRecord,
  omitRecordGatedEntries,
} from './record-visibility'
import type { Component } from '@/domain/models/app/pages/components'

/** A link carrying a per-row gate, in the schema's root-`visibility` convention. */
const gatedLink = (record: Record<string, unknown>): Component =>
  ({ type: 'link', visibility: { record } }) as unknown as Component

describe('isVisibleForRecord', () => {
  test('renders a node that declares no per-row gate', () => {
    expect(isVisibleForRecord({ type: 'link' } as unknown as Component, { declared: false })).toBe(
      true
    )
  })

  test('never gates a raw string child', () => {
    expect(isVisibleForRecord('some text', { declared: false })).toBe(true)
  })

  test('gates on the bound record, not the session', () => {
    const link = gatedLink({ field: 'declared', eq: false })
    expect(isVisibleForRecord(link, { declared: false })).toBe(true)
    expect(isVisibleForRecord(link, { declared: true })).toBe(false)
  })

  test('spends the shared operator vocabulary, not just equality', () => {
    const link = gatedLink({ field: 'status', in: ['expiring', 'expired'] })
    expect(isVisibleForRecord(link, { status: 'expiring' })).toBe(true)
    expect(isVisibleForRecord(link, { status: 'active' })).toBe(false)
  })

  test('reads the runtime `props.visibility` convention as well as the root one', () => {
    const link = { type: 'link', props: { visibility: { record: { field: 'n', gt: 5 } } } }
    expect(isVisibleForRecord(link as unknown as Component, { n: 9 })).toBe(true)
    expect(isVisibleForRecord(link as unknown as Component, { n: 2 })).toBe(false)
  })

  test('a checkbox read as a boolean matches its integer and text spellings too', () => {
    expect(isVisibleForRecord(gatedLink({ field: 'done', eq: 1 }), { done: true })).toBe(true)
    expect(isVisibleForRecord(gatedLink({ field: 'done', eq: 'false' }), { done: false })).toBe(
      true
    )
    expect(isVisibleForRecord(gatedLink({ field: 'done', neq: 1 }), { done: true })).toBe(false)
  })

  test('a dotted field reads the path a token walks, whole objects included', () => {
    const gate = gatedLink({ field: 'record.id', isNotEmpty: true })
    expect(isVisibleForRecord(gate, { record: { id: '7' } })).toBe(true)
    expect(isVisibleForRecord(gate, { record: null })).toBe(false)
    expect(isVisibleForRecord(gate, {})).toBe(false)
  })

  test('a missing field on the record fails the gate rather than passing it', () => {
    // The element must not appear on a row that cannot answer the question —
    // this gate exists to keep a link off rows it does not belong to.
    expect(isVisibleForRecord(gatedLink({ field: 'declared', eq: false }), {})).toBe(false)
  })
})

describe('filterChildrenForRecord', () => {
  test('drops the failing children and keeps everything else in order', () => {
    const children: readonly (Component | string)[] = [
      'label',
      gatedLink({ field: 'declared', eq: false }),
      { type: 'text' } as unknown as Component,
    ]
    expect(filterChildrenForRecord(children, { declared: true })).toEqual([
      'label',
      { type: 'text' } as unknown as Component,
    ])
    expect(filterChildrenForRecord(children, { declared: false })).toHaveLength(3)
  })
})

describe('omitRecordGatedEntries', () => {
  const gated = gatedLink({ field: 'declared', isEmpty: true })
  const plain = { type: 'text' } as unknown as Component

  test('drops a gated node whatever its operator, and keeps text and ungated nodes', () => {
    expect(omitRecordGatedEntries(['label', gated, plain])).toEqual(['label', plain])
  })

  test('reaches children, slots and breakpoint children', () => {
    const framed = {
      type: 'card',
      footer: [gated, plain],
      responsive: { md: { children: [gated, plain] } },
      children: [{ type: 'container', children: [gated, plain] }],
    } as unknown as Component
    expect(omitRecordGatedEntries([framed])).toEqual([
      {
        type: 'card',
        footer: [plain],
        responsive: { md: { children: [plain] } },
        children: [{ type: 'container', children: [plain] }],
      },
    ] as unknown as readonly Component[])
  })

  test('stops at a node with its own dataSource, but still reads that node own gate', () => {
    const rows = {
      type: 'list',
      dataSource: { table: 'posts' },
      children: [gated],
    } as unknown as Component
    expect(omitRecordGatedEntries([rows])).toEqual([rows])
    const gatedRows = {
      ...rows,
      visibility: { record: { field: 'state', eq: 'open' } },
    } as unknown as Component
    expect(omitRecordGatedEntries([gatedRows])).toEqual([])
  })
})

describe('labels follow their bodies', () => {
  const gated = gatedLink({ field: 'open', eq: true })
  const plain = { type: 'text' } as unknown as Component

  test('takes the label of a dropped body out of a tabs strip and a stepper rail', () => {
    expect(
      labelsFollowingRecord({ type: 'tabs', panels: ['a', 'b'] }, [plain, gated], { open: false })
    ).toEqual({ panels: ['a'] })
    expect(
      labelsFollowingRecord({ type: 'stepper', steps: ['a', 'b'] }, [gated, plain], { open: false })
    ).toEqual({ steps: ['b'] })
  })

  test('leaves a list of another length, and a type with no labels, alone', () => {
    expect(
      labelsFollowingRecord({ type: 'tabs', panels: ['a'] }, [plain, gated], { open: false })
    ).toEqual({})
    expect(
      labelsFollowingRecord({ type: 'container', panels: ['a', 'b'] }, [plain, gated], {
        open: false,
      })
    ).toEqual({})
  })

  test('drops the label when a page with no record drops the gated body', () => {
    const tabs = {
      type: 'tabs',
      panels: ['a', 'b'],
      children: [plain, gated],
    } as unknown as Component
    expect(omitRecordGatedEntries([tabs])).toEqual([
      { type: 'tabs', panels: ['a'], children: [plain] },
    ] as unknown as readonly Component[])
  })
})
