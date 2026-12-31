/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateAllComponentSlots } from './component-slot-validation'

const shell = {
  name: 'app-shell',
  type: 'flex',
  children: [
    { type: 'sidebar', groups: [] },
    { type: 'container', element: 'main', children: '$children' },
  ],
}

const card = { name: 'stat-card', type: 'card', children: [{ type: 'text', content: '$label' }] }

const pageWith = (components: readonly unknown[]) => ({
  pages: [{ name: 'invoices', path: '/invoices', components }],
})

describe('validateAllComponentSlots', () => {
  test('should accept a placement filling the slot of a template that has one', () => {
    // GIVEN: The shell placed with the page's components
    const app = {
      components: [shell],
      ...pageWith([{ component: 'app-shell', children: [{ type: 'text', content: 'Invoices' }] }]),
    }

    // WHEN / THEN: Accepted
    expect(validateAllComponentSlots(app)).toBe(true)
  })

  test('should accept a slotted template placed without children (the slot renders empty)', () => {
    // GIVEN: The shell placed bare, in both forms
    const app = {
      components: [shell],
      ...pageWith([{ component: 'app-shell' }, { $ref: 'app-shell' }]),
    }

    // WHEN / THEN: Accepted
    expect(validateAllComponentSlots(app)).toBe(true)
  })

  test('should refuse children passed to a template without a slot, in both forms', () => {
    // GIVEN: A slotless card handed page components, by `component:` and by `$ref`
    const byComponent = {
      components: [card],
      ...pageWith([{ component: 'stat-card', vars: { label: 'Paid' }, children: ['x'] }]),
    }
    const byRef = { components: [card], ...pageWith([{ $ref: 'stat-card', children: ['x'] }]) }

    // WHEN / THEN: Each is refused, naming the template and the missing slot
    expect(validateAllComponentSlots(byComponent)).toContain(
      "component: stat-card passes children, but template 'stat-card' has no slot"
    )
    expect(validateAllComponentSlots(byRef)).toContain(
      "$ref: stat-card passes children, but template 'stat-card' has no slot"
    )
  })

  test('should refuse children to a slotless template even when nested inside another placement', () => {
    // GIVEN: The slotless card placed with children INSIDE the shell's slotted children
    const app = {
      components: [shell, card],
      ...pageWith([
        {
          component: 'app-shell',
          children: [{ component: 'stat-card', vars: { label: 'x' }, children: ['y'] }],
        },
      ]),
    }

    // WHEN / THEN: The inner placement is still checked where it is written
    expect(validateAllComponentSlots(app)).toContain("template 'stat-card' has no slot")
  })

  test('should refuse a template that declares two slots', () => {
    // GIVEN: A template with a slot in its header and another in its main region
    const twoSlots = {
      name: 'split-shell',
      type: 'flex',
      children: [
        { type: 'container', element: 'header', children: '$children' },
        { type: 'container', element: 'main', children: '$children' },
      ],
    }

    // WHEN / THEN: Refused, counting the slots
    expect(validateAllComponentSlots({ components: [twoSlots] })).toContain(
      "Template 'split-shell' declares 2 slots"
    )
  })

  test('should refuse filling a slot through a value named children', () => {
    // GIVEN: The shell placed with `vars.children` and with `variables.children`
    const viaVars = {
      components: [shell],
      ...pageWith([{ component: 'app-shell', vars: { children: 'Invoices' } }]),
    }
    const viaVariables = {
      components: [shell],
      ...pageWith([{ component: 'app-shell', variables: { children: { title: 'Invoices' } } }]),
    }

    // WHEN / THEN: Both are refused, pointing at the placement's own children list
    expect(validateAllComponentSlots(viaVars)).toContain('passes a value named children')
    expect(validateAllComponentSlots(viaVariables)).toContain('passes a value named children')
  })

  test('should accept a value named children on a template without a slot', () => {
    // GIVEN: A slotless template whose placeholder happens to be called $children
    const legacy = { name: 'kids-badge', type: 'badge', content: '$children' }
    const app = {
      components: [legacy],
      ...pageWith([{ component: 'kids-badge', vars: { children: '3 children' } }]),
    }

    // WHEN / THEN: Nothing to collide with — accepted
    expect(validateAllComponentSlots(app)).toBe(true)
  })

  test('should refuse a slot inside a node that binds rows or repeats, including the slot node itself', () => {
    // GIVEN: Three templates whose slot sits under dataSource, under repeat, and on a contentFrom node
    const underRows = {
      name: 'rows-shell',
      type: 'list',
      dataSource: { table: 'invoices' },
      children: [{ type: 'container', children: '$children' }],
    }
    const underRepeat = {
      name: 'repeat-shell',
      type: 'container',
      repeat: { over: '$record.lines', as: 'line' },
      children: [{ type: 'container', children: '$children' }],
    }
    const onBinding = {
      name: 'code-shell',
      type: 'container',
      contentFrom: { table: 'snippets' },
      children: '$children',
    }

    // WHEN / THEN: Each is refused, naming the key that would rebind the page's components
    expect(validateAllComponentSlots({ components: [underRows] })).toContain(
      "Template 'rows-shell' places its slot (children: $children) inside a node that declares dataSource"
    )
    expect(validateAllComponentSlots({ components: [underRepeat] })).toContain('declares repeat')
    expect(validateAllComponentSlots({ components: [onBinding] })).toContain('declares contentFrom')
  })

  test('should leave an unknown template name to the reference check', () => {
    // GIVEN: A placement with children naming no template
    const app = { components: [shell], ...pageWith([{ component: 'app-shel', children: ['x'] }]) }

    // WHEN / THEN: Not this check's to report
    expect(validateAllComponentSlots(app)).toBe(true)
  })
  test('should refuse a placement whose children do not match the panels of a tabs slot', () => {
    // GIVEN: A tab-set template whose tabs node is the slot, with two panels
    const tabset = {
      name: 'tab-set',
      type: 'tabs',
      panels: [{ label: 'One' }, { label: 'Two' }],
      children: '$children',
    }
    const short = { components: [tabset], ...pageWith([{ component: 'tab-set', children: ['a'] }]) }
    const exact = {
      components: [tabset],
      ...pageWith([{ component: 'tab-set', children: ['a', 'b'] }]),
    }

    // WHEN / THEN: One child for two panels is refused; two are accepted
    expect(validateAllComponentSlots(short)).toContain(
      "component: tab-set passes 1 children, but template 'tab-set' holds its slot in a `tabs` that declares 2 `panels`"
    )
    expect(validateAllComponentSlots(exact)).toBe(true)
  })
})

describe('validateAllComponentSlots — named slots', () => {
  const trailShell = {
    name: 'trail-shell',
    type: 'flex',
    inputs: { trail: { kind: 'slot' } },
    children: [
      { type: 'container', element: 'header', children: '$slots.trail' },
      { type: 'container', children: '$children' },
    ],
  }

  test('should accept a placement filling a declared named slot and the default slot', () => {
    // GIVEN: The shell placed with a trail and a body
    const app = {
      components: [trailShell],
      ...pageWith([
        {
          component: 'trail-shell',
          key: 'shell',
          slots: { trail: [{ type: 'text', content: 'Invoices' }] },
          children: [{ type: 'text', content: 'Body' }],
        },
      ]),
    }

    // WHEN / THEN: Accepted
    expect(validateAllComponentSlots(app)).toBe(true)
  })

  test('should refuse a slots entry naming a slot the template does not declare', () => {
    // GIVEN: The shell placed with an undeclared `actions` slot
    const app = {
      components: [trailShell],
      ...pageWith([{ component: 'trail-shell', slots: { actions: [{ type: 'button' }] } }]),
    }

    // WHEN / THEN: Refused, naming the template and the slot
    expect(validateAllComponentSlots(app)).toMatch(/trail-shell[\s\S]*actions[\s\S]*not a slot/)
  })

  test('should refuse a marked slot the template does not declare, and a declared one it never marks', () => {
    // GIVEN: A template marking `$slots.actions` undeclared, and one declaring `trail` unmarked
    const marked = {
      ...trailShell,
      children: [...trailShell.children, { type: 'container', children: '$slots.actions' }],
    }
    const unmarked = { ...trailShell, children: [trailShell.children[1]] }

    // WHEN / THEN: Each is refused by its template
    expect(validateAllComponentSlots({ components: [marked] })).toMatch(
      /trail-shell[\s\S]*\$slots\.actions[\s\S]*not declared/
    )
    expect(validateAllComponentSlots({ components: [unmarked] })).toContain(
      "declares the slot input 'trail' but marks no node"
    )
  })

  test('should refuse a named slot marked twice, or inside a data node', () => {
    // GIVEN: The trail marked twice, and the trail marked under a node reading rows
    const twice = {
      ...trailShell,
      children: [...trailShell.children, { type: 'container', children: '$slots.trail' }],
    }
    const bound = {
      ...trailShell,
      children: [
        { type: 'list', dataSource: { table: 'invoices' }, children: '$slots.trail' },
        trailShell.children[1],
      ],
    }

    // WHEN / THEN: Both are refused
    expect(validateAllComponentSlots({ components: [twice] })).toContain(
      'marks the slot $slots.trail more than once'
    )
    expect(validateAllComponentSlots({ components: [bound] })).toContain(
      'children: $slots.trail) inside a node that declares dataSource'
    )
  })
})
