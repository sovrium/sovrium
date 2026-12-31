/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectPageBindingViolations } from './page-binding-validation'

const menu = (component: string) => ({
  type: 'dropdown-menu',
  triggerLabel: 'Account',
  menuItems: [{ label: 'Keyboard shortcuts', action: { action: 'openDialog', component } }],
})

const dialog = { type: 'dialog', props: { id: 'shortcuts-dialog', title: 'Keyboard shortcuts' } }

const pageWith = (components: readonly unknown[]) => ({ name: 'home', path: '/', components })

describe('collectPageBindingViolations — openDialog targets', () => {
  test('accepts an openDialog naming a dialog declared on the page', () => {
    expect(collectPageBindingViolations(pageWith([menu('shortcuts-dialog'), dialog]))).toEqual([])
  })

  test('refuses an openDialog naming no dialog of the page, naming the id', () => {
    const [violation, ...rest] = collectPageBindingViolations(
      pageWith([menu('shortcut-dialog'), dialog])
    )
    expect(rest).toEqual([])
    expect(violation).toContain('openDialog action naming "shortcut-dialog"')
  })

  test('refuses an id carried by a sheet rather than a dialog', () => {
    const sheet = { type: 'sheet', props: { id: 'shortcuts-dialog' } }
    expect(collectPageBindingViolations(pageWith([menu('shortcuts-dialog'), sheet]))).toHaveLength(
      1
    )
  })

  test('does not judge a page placing a template, which may hold the dialog', () => {
    expect(
      collectPageBindingViolations(pageWith([menu('shortcuts-dialog'), { $ref: 'shortcuts' }]))
    ).toEqual([])
  })
})
