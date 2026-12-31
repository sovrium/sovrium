/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  substituteChildrenVariables,
  substituteOptionValues,
  substitutePlacementValues,
  substitutePropsVariables,
} from './variable-substitution'
import type { ComponentEntry } from '@/presentation/render/resolve/component-rewrite'

describe('substitutePlacementValues', () => {
  test("feeds the enclosing template's variables into a placement's vars", () => {
    const placement = { component: 'cta', vars: { to: '$signupPath', text: 'Choose $plan' } }
    expect(
      substitutePlacementValues(placement, { plan: 'Team', signupPath: '/signup?plan=team' })
    ).toEqual({ vars: { to: '/signup?plan=team', text: 'Choose Team' } })
  })

  test('reads the `variables` spelling and the `$ref` form too', () => {
    expect(
      substitutePlacementValues({ $ref: 'cta', variables: { text: '$label' } }, { label: 'Go' })
    ).toEqual({ variables: { text: 'Go' } })
  })

  test('keeps the names as written and descends nested values', () => {
    const placement = { component: 'card', vars: { ariaLabel: '$label', meta: { tags: ['$tag'] } } }
    expect(substitutePlacementValues(placement, { label: 'Plans', tag: 'new' })).toEqual({
      vars: { ariaLabel: 'Plans', meta: { tags: ['new'] } },
    })
  })

  test('never reads a substituted value a second time', () => {
    const placement = { component: 'cta', vars: { text: 'Choose $plan' } }
    expect(substitutePlacementValues(placement, { plan: '$signupPath', signupPath: '/x' })).toEqual(
      { vars: { text: 'Choose $signupPath' } }
    )
  })

  test('leaves a node that is not a placement alone', () => {
    expect(substitutePlacementValues({ type: 'text', vars: { a: '$b' } }, { b: 'c' })).toEqual({})
  })
})

describe('substituteOptionValues', () => {
  test("fills a node's type-specific options, at any depth", () => {
    const node = {
      type: 'table',
      columns: [{ field: 'amount', label: '$amountLabel' }],
      emptyMessage: 'No invoices for $team',
    }
    expect(substituteOptionValues(node, { amountLabel: 'Amount due', team: 'Sales' })).toEqual({
      columns: [{ field: 'amount', label: 'Amount due' }],
      emptyMessage: 'No invoices for Sales',
    })
  })

  test('keeps what the node is, and leaves the keys with their own pass out', () => {
    const node = {
      type: '$kind',
      element: '$tag',
      component: '$which',
      props: { title: '$x' },
      content: '$x',
      children: ['$x'],
      vars: { a: '$x' },
      activeWhen: { value: '$x', equals: 'y' },
    }
    expect(substituteOptionValues(node, { kind: 'k', tag: 'h1', which: 'w', x: 'y' })).toEqual({})
  })

  test('keeps bindings and `$$` as written', () => {
    expect(
      substituteOptionValues(
        { filename: '$record.path', caption: '$$', label: '$currentUser.name' },
        { file: 'a.sh' }
      )
    ).toEqual({ filename: '$record.path', caption: '$$', label: '$currentUser.name' })
  })

  test('substitutes nothing without placement values', () => {
    expect(substituteOptionValues({ filename: '$file' })).toEqual({})
  })
})

describe('substituteChildrenVariables — type-specific options of a child', () => {
  test('fills a nested code block filename beside its content', () => {
    const children = [
      { type: 'text', element: 'h2', content: '$title' },
      { type: 'code', filename: '$file', content: '$body' },
    ]
    const substituted: unknown = substituteChildrenVariables(
      children as unknown as readonly ComponentEntry[],
      {
        title: 'Declare a table',
        file: 'app.yaml',
        body: 'tables: []',
      }
    )
    expect(substituted).toEqual([
      {
        type: 'text',
        element: 'h2',
        content: 'Declare a table',
        props: undefined,
        children: undefined,
      },
      {
        type: 'code',
        filename: 'app.yaml',
        content: 'tables: []',
        props: undefined,
        children: undefined,
      },
    ])
  })
})

describe('substitutePropsVariables', () => {
  test('fills the strings a list under props holds, at any depth', () => {
    const props = {
      visibility: { roles: ['$role', 'admin'] },
      marks: [{ ariaLabel: 'About $team', sizes: ['$size', 3] }],
    }
    expect(substitutePropsVariables(props, { role: 'baker', team: 'Sales', size: 'lg' })).toEqual({
      visibility: { roles: ['baker', 'admin'] },
      marks: [{ ariaLabel: 'About Sales', sizes: ['lg', 3] }],
    })
  })

  test('leaves a name the placement does not pass as written', () => {
    const props = { visibility: { roles: ['$role'] }, tags: ['$record.kind'] }
    expect(substitutePropsVariables(props, { team: 'Sales' })).toEqual(props)
  })
})
