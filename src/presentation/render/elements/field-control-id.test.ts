/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { extractFirstChildId, placeIdOf, withFieldControlId } from './field-control-id'
import type { Component } from '@/domain/models/app/pages/components'

const field = (fieldLabel: string, children: readonly unknown[]): Component =>
  ({ type: 'field', fieldLabel, children }) as unknown as Component

describe('withFieldControlId', () => {
  test('mints a readable id from the render id and the control name', () => {
    const minted = withFieldControlId(
      field('Status', [{ type: 'input', props: { name: 'status' } }]),
      '«r1»'
    )
    expect(extractFirstChildId(minted)).toBe('field-r1-status')
  })

  test('folds accents and never leaves an empty id', () => {
    expect(
      extractFirstChildId(withFieldControlId(field('Prénom', [{ type: 'input' }]), ':r2:'))
    ).toBe('field-r2-prenom')
    expect(
      extractFirstChildId(withFieldControlId(field('名前', [{ type: 'input' }]), ':r3:'))
    ).toBe('field-r3')
  })

  test('two fields with one label get two ids', () => {
    const a = extractFirstChildId(withFieldControlId(field('Notes', [{ type: 'input' }]), ':r4:'))
    const b = extractFirstChildId(withFieldControlId(field('Notes', [{ type: 'input' }]), ':r5:'))
    expect(a).not.toBe(b)
  })

  test('writes the id on the control inside a layout wrapper, and keeps an authored id', () => {
    const wrapped = field('Priority', [
      { type: 'container', children: [{ type: 'select', props: { name: 'priority' } }] },
    ])
    const minted = withFieldControlId(wrapped, ':r6:') as unknown as {
      children: [{ props?: { id?: string }; children: [{ props: { id: string } }] }]
    }
    expect(minted.children[0].props?.id).toBeUndefined()
    expect(minted.children[0].children[0].props.id).toBe('field-r6-priority')
    const authored = field('Role', [{ type: 'input', props: { id: 'role' } }])
    expect(withFieldControlId(authored, ':r7:')).toBe(authored)
  })
})

describe('placeIdOf', () => {
  test('names a component by its place in the page, the same in every render root', () => {
    expect(placeIdOf('1.0.1', ':r0:')).toBe('place-1.0.1')
    expect(placeIdOf('1.0.1', ':r9:')).toBe(placeIdOf('1.0.1', ':r0:'))
    expect(placeIdOf('2.0.1', ':r0:')).not.toBe(placeIdOf('1.0.1', ':r0:'))
    const field = { type: 'field', fieldLabel: 'Quantity', children: [{ type: 'input' }] }
    const minted = withFieldControlId(field as never, placeIdOf('1.1', ':r0:')) as never as {
      children: { props: { id: string } }[]
    }
    expect(minted.children[0]!.props.id).toBe('field-place-1-1-quantity')
  })

  test('falls back to the render id off a page', () => {
    expect(placeIdOf(undefined, ':r3:')).toBe(':r3:')
  })
})
