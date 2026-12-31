/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  embeddedJsonInputOf,
  expandTemplateInputs,
  fillTemplateText,
  substitutableInputsOf,
} from './template-input-service'
import { interpolateTemplateVariables } from './template-variable-service'

const GRID = {
  name: 'app-grid',
  type: 'table',
  render: 'transparent',
  inputs: {
    label: { kind: 'text', required: true },
    dataSource: { kind: 'json', required: true },
    columns: { kind: 'json' },
    emptyMessage: { kind: 'text' },
    trail: { kind: 'slot' },
  },
  props: { 'aria-label': '$label', id: 'grid-$label' },
  dataSource: '$dataSource',
  columns: '$columns',
  emptyMessage: '$emptyMessage',
} as const

const expand = (
  template: Readonly<Record<string, unknown>>,
  vars: Readonly<Record<string, unknown>> | undefined,
  rest?: (text: string) => string
) => {
  const inputs = substitutableInputsOf(template)
  if (inputs === undefined) throw new Error('the template declares no inputs')
  return expandTemplateInputs(template, inputs, vars, rest)
}

describe('substitutableInputsOf', () => {
  test('returns undefined for a template without inputs', () => {
    expect(substitutableInputsOf({ name: 'a', type: 'text' })).toBeUndefined()
  })

  test('leaves slot inputs out, and returns undefined when only slots are declared', () => {
    expect([...(substitutableInputsOf(GRID)?.keys() ?? [])]).toEqual([
      'label',
      'dataSource',
      'columns',
      'emptyMessage',
    ])
    expect(substitutableInputsOf({ inputs: { trail: { kind: 'slot' } } })).toBeUndefined()
  })

  test('reads required as false when it is not written', () => {
    expect(substitutableInputsOf(GRID)?.get('columns')).toEqual({ kind: 'json', required: false })
    expect(substitutableInputsOf(GRID)?.get('label')).toEqual({ kind: 'text', required: true })
  })
})

describe('expandTemplateInputs — whole values', () => {
  test('replaces a whole-value token by a value of any JSON type', () => {
    const dataSource = { table: 'invoices' }
    const columns = [{ field: 'number', label: 'Number' }]
    const { node } = expand(GRID, { label: 'Invoices', dataSource, columns })
    expect(node['dataSource']).toEqual(dataSource)
    expect(node['columns']).toEqual(columns)
    expect(node['props']).toEqual({ 'aria-label': 'Invoices', id: 'grid-Invoices' })
  })

  test('records where each input filled a whole field', () => {
    const { drawn } = expand(GRID, { label: 'L', dataSource: { table: 't' }, columns: [] })
    expect(drawn).toEqual([
      { input: 'label', pointer: ['props', 'aria-label'] },
      { input: 'dataSource', pointer: ['dataSource'] },
      { input: 'columns', pointer: ['columns'] },
    ])
  })

  test('removes the key of an optional input left out', () => {
    const { node } = expand(GRID, { label: 'L', dataSource: { table: 't' } })
    expect(Object.hasOwn(node, 'columns')).toBe(false)
    expect(Object.hasOwn(node, 'emptyMessage')).toBe(false)
  })

  test('drops an array element that is only an absent input, and indexes what is left', () => {
    const template = {
      name: 'list',
      type: 'container',
      inputs: { first: { kind: 'json' }, second: { kind: 'json' } },
      children: ['$first', '$second'],
    }
    const { node, drawn } = expand(template, { second: { type: 'text', content: 'B' } })
    expect(node['children']).toEqual([{ type: 'text', content: 'B' }])
    expect(drawn).toEqual([{ input: 'second', pointer: ['children', 0] }])
  })

  test('substitutes at any depth, including activeWhen and nested placements', () => {
    const template = {
      name: 'nav',
      type: 'container',
      inputs: { current: { kind: 'text' }, items: { kind: 'json' } },
      children: [
        {
          type: 'link',
          activeWhen: { value: '$current', equals: 'home' },
          children: [{ component: 'inner', vars: { list: '$items' } }],
        },
      ],
    }
    const { node } = expand(template, { current: 'home', items: [1, 2] })
    expect(node['children']).toEqual([
      {
        type: 'link',
        activeWhen: { value: 'home', equals: 'home' },
        children: [{ component: 'inner', vars: { list: [1, 2] } }],
      },
    ])
  })

  test('keeps the template’s own keys as they are', () => {
    const { node } = expand(GRID, { label: 'L', dataSource: {} })
    expect(node['name']).toBe('app-grid')
    expect(node['render']).toBe('transparent')
    expect(node['inputs']).toEqual(GRID.inputs)
  })

  test('never substitutes an object key', () => {
    const template = {
      name: 'k',
      type: 'container',
      inputs: { label: { kind: 'text' } },
      props: { $label: 'kept' },
    }
    expect(expand(template, { label: 'x' }).node['props']).toEqual({ $label: 'kept' })
  })

  test('leaves the slot markers for the slot fill', () => {
    const template = {
      name: 's',
      type: 'container',
      inputs: { label: { kind: 'text' } },
      children: [
        { type: 'container', children: '$children' },
        { type: 'container', children: '$slots.trail' },
      ],
    }
    expect(expand(template, { label: 'x' }).node['children']).toEqual(template.children)
  })
})

describe('expandTemplateInputs — inside a longer string', () => {
  const template = {
    name: 'note',
    type: 'text',
    inputs: { count: { kind: 'number' }, label: { kind: 'text' }, on: { kind: 'boolean' } },
    content: '$label: $count items ($on)',
  }

  test('interpolates text, number and boolean values', () => {
    expect(expand(template, { label: 'Open', count: 3, on: true }).node['content']).toBe(
      'Open: 3 items (true)'
    )
  })

  test('draws an absent optional input as nothing', () => {
    expect(expand(template, { count: 3 }).node['content']).toBe(': 3 items ()')
  })

  test('does not take a longer name for a declared one', () => {
    const t = { ...template, content: '$labelled $label' }
    expect(expand(t, { label: 'x' }).node['content']).toBe('$labelled x')
  })

  test('keeps the token of a structured value, which has no text', () => {
    const t = { ...template, inputs: { list: { kind: 'json' } }, content: 'All: $list' }
    expect(expand(t, { list: [1] }).node['content']).toBe('All: $list')
  })
})

describe('expandTemplateInputs — escapes and no second read', () => {
  test('$$ writes a literal $', () => {
    const template = {
      name: 'p',
      type: 'text',
      inputs: { price: { kind: 'text' } },
      content: '$$price costs $price, $$5',
    }
    expect(expand(template, { price: '49 €' }).node['content']).toBe('$price costs 49 €, $5')
  })

  test('never substitutes a value a second time', () => {
    const template = {
      name: 'p',
      type: 'container',
      inputs: { price: { kind: 'text' }, header: { kind: 'json' }, note: { kind: 'text' } },
      children: '$header',
      props: { title: '$note' },
    }
    const header = [{ type: 'text', content: 'Write $price to show the price' }]
    const { node } = expand(template, { price: '49 €', header, note: 'see $price' })
    expect(node['children']).toEqual(header)
    expect(node['props']).toEqual({ title: 'see $price' })
  })

  test('leaves binding tokens inside a value for the page passes', () => {
    const template = {
      name: 'h',
      type: 'container',
      inputs: { header: { kind: 'json' } },
      children: '$header',
    }
    const header = [{ type: 'text', content: '$t:invoices.title — $query.period $record.name' }]
    expect(expand(template, { header }).node['children']).toEqual(header)
  })

  test('hands the text between declared tokens to interpolateRest, never a value', () => {
    const template = {
      name: 'u',
      type: 'text',
      inputs: { label: { kind: 'text' } },
      content: '$other and $label',
    }
    const seen: string[] = []
    const rest = (text: string) => {
      seen.push(text)
      return text.replace('$other', 'OTHER')
    }
    expect(expand(template, { label: '$other' }, rest).node['content']).toBe('OTHER and $other')
    expect(seen).toContain('$other and ')
    expect(seen).not.toContain('$other')
  })

  test('leaves an undeclared token as written when no rest is given', () => {
    const template = {
      name: 'u',
      type: 'text',
      inputs: { label: { kind: 'text' } },
      content: '$current $label',
    }
    expect(expand(template, { label: 'x', current: 'home' }).node['content']).toBe('$current x')
  })
})

const inputsOf = (template: Readonly<Record<string, unknown>>) => {
  const inputs = substitutableInputsOf(template)
  if (inputs === undefined) throw new Error('no inputs')
  return inputs
}

describe('embeddedJsonInputOf', () => {
  test('finds a json input written inside a longer string', () => {
    const template = {
      name: 'grid-summary',
      type: 'text',
      inputs: { columns: { kind: 'json' } },
      content: 'Columns: $columns',
    }
    expect(embeddedJsonInputOf(template, inputsOf(template))).toEqual({
      input: 'columns',
      text: 'Columns: $columns',
    })
  })

  test('accepts a json input as a whole value, an escaped one, and an embedded scalar', () => {
    const template = {
      name: 'ok',
      type: 'text',
      inputs: { columns: { kind: 'json' }, count: { kind: 'text' } },
      columns: '$columns',
      content: 'Columns: $count, write $$columns',
    }
    expect(embeddedJsonInputOf(template, inputsOf(template))).toBeUndefined()
  })
})

const fill = (value: unknown, vars: Readonly<Record<string, unknown>>) =>
  fillTemplateText(value, (text) => interpolateTemplateVariables(text, vars))

describe('fillTemplateText — a template that declares no input', () => {
  test('fills every string at any depth, in lists and objects alike', () => {
    expect(
      fill(
        {
          filename: '$file',
          columns: [{ field: 'amount', label: '$amountLabel' }],
          dataSource: { table: 'invoices', filter: { status: 'Due $when' } },
        },
        { file: 'install.sh', amountLabel: 'Amount due', when: 'today' }
      )
    ).toEqual({
      filename: 'install.sh',
      columns: [{ field: 'amount', label: 'Amount due' }],
      dataSource: { table: 'invoices', filter: { status: 'Due today' } },
    })
  })

  test('never substitutes an object key', () => {
    expect(fill({ $file: '$file' }, { file: 'a.sh' })).toEqual({ $file: 'a.sh' })
  })

  test('leaves a name the placement does not pass as written, bindings included', () => {
    expect(
      fill(
        { emptyMessage: 'No $record.title yet', owner: '$currentUser.name', at: '$today' },
        { file: 'a.sh' }
      )
    ).toEqual({ emptyMessage: 'No $record.title yet', owner: '$currentUser.name', at: '$today' })
  })

  test('keeps `$$` as written: the escape belongs to templates that declare inputs', () => {
    expect(fill({ note: 'costs $$ and $$5', price: '$$' }, { file: 'a.sh' })).toEqual({
      note: 'costs $$ and $$5',
      price: '$$',
    })
  })

  test('keeps the slot markers for the slot fill', () => {
    expect(
      fill({ children: '$children', footer: '$slots.footer' }, { children: 'x', slots: {} })
    ).toEqual({ children: '$children', footer: '$slots.footer' })
  })

  test('applies a default and reads a value once, never a second time', () => {
    expect(
      fill({ label: "$label | default: 'Total'", caption: '$a' }, { a: '$b', b: 'read twice' })
    ).toEqual({ label: 'Total', caption: '$b' })
  })

  test('walks into a nested placement and its nodes as plain values', () => {
    expect(
      fill(
        [
          {
            component: 'cta',
            vars: { text: 'Choose $plan' },
            slots: { icon: [{ title: '$plan' }] },
          },
        ],
        { plan: 'Team' }
      )
    ).toEqual([
      { component: 'cta', vars: { text: 'Choose Team' }, slots: { icon: [{ title: 'Team' }] } },
    ])
  })

  test('leaves numbers, booleans and null untouched', () => {
    expect(fill({ rows: 5, striped: true, empty: null }, { rows: 9 })).toEqual({
      rows: 5,
      striped: true,
      empty: null,
    })
  })
})
