/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateAllFillTargets } from './fill-target-validation'

const fill = (target: string) => ({ type: 'fill', target, field: 'body', value: '$record.content' })
const composer = { type: 'form', props: { id: 'composer' }, formRef: 'new-message' }
const inbox = (components: readonly unknown[]) => ({ pages: [{ name: 'inbox', components }] })

describe('validateAllFillTargets', () => {
  test('accepts a fill whose target is a component id on its page', () => {
    expect(
      validateAllFillTargets(inbox([{ type: 'list', onRowClick: fill('composer') }, composer]))
    ).toBe(true)
  })

  test('refuses a fill whose target names no component on its page, naming target and page', () => {
    const result = validateAllFillTargets(
      inbox([{ type: 'list', onRowClick: fill('composr') }, composer])
    )
    expect(result).toContain("fill: target 'composr' (on page 'inbox')")
  })

  test('finds a fill at any depth: a row button, a board drop hook', () => {
    const rowButton = {
      type: 'list',
      children: [{ type: 'button', action: fill('nowhere') }],
    }
    expect(validateAllFillTargets(inbox([rowButton, composer]))).toContain("'nowhere'")
    const board = {
      type: 'kanban',
      drag: { onDrop: [{ when: { value: 'Lost' }, action: fill('loss-notes') }] },
    }
    expect(validateAllFillTargets(inbox([board, composer]))).toContain("'loss-notes'")
  })

  test('counts a target inside a closed dialog as on the page', () => {
    const dialog = { type: 'dialog', props: { id: 'compose' }, children: [composer] }
    expect(
      validateAllFillTargets(inbox([{ type: 'list', onRowClick: fill('composer') }, dialog]))
    ).toBe(true)
  })

  test('does not reach across pages', () => {
    const app = {
      pages: [
        { name: 'inbox', components: [{ type: 'list', onRowClick: fill('composer') }] },
        { name: 'compose', components: [composer] },
      ],
    }
    expect(validateAllFillTargets(app)).toContain("(on page 'inbox')")
  })

  test('leaves what cannot be known statically alone', () => {
    expect(
      validateAllFillTargets(inbox([{ type: 'list', onRowClick: fill('reply-$record.id') }]))
    ).toBe(true)
    const dynamicId = { type: 'textarea', props: { id: 'reply-{{ id }}' } }
    expect(
      validateAllFillTargets(inbox([{ type: 'list', onRowClick: fill('composer') }, dynamicId]))
    ).toBe(true)
    expect(
      validateAllFillTargets(
        inbox([{ type: 'list', onRowClick: fill('composer') }, { $ref: 'composer-card' }])
      )
    ).toBe(true)
  })

  test('ignores an openSheet action and a page with no fill', () => {
    const drawerClick = { type: 'list', onRowClick: { action: 'openSheet', component: 'edit' } }
    expect(validateAllFillTargets(inbox([drawerClick]))).toBe(true)
    expect(validateAllFillTargets({})).toBe(true)
  })
})
