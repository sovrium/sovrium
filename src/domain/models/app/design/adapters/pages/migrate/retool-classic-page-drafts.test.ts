/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { draftSiblings, type Draft, type NodeDraft } from './retool-classic-page-drafts'
import { readToolScript, type RsxElement } from './retool-toolscript-read'
import type { RetoolPositions } from './retool-classic-export-read'

const elements = (source: string): readonly RsxElement[] => {
  const read = readToolScript(source)
  if (!read.ok) throw new Error(read.reason)
  return read.elements
}

const draft = (source: string, positions: RetoolPositions = new Map()): readonly Draft[] =>
  draftSiblings(elements(source), { positions })

const node = (value: Draft | undefined): NodeDraft => {
  if (value?.kind !== 'node') throw new Error(`not a node: ${JSON.stringify(value)}`)
  return value
}

const at = (row: number, col: number, width: number) => ({ row, col, width })

describe('draftSiblings: the mapping table decides', () => {
  test('a component the table holds becomes its kit node, its literal text carried', () => {
    const [text, button] = draft(
      '<Text id="t" value="Customers" /><Button id="b" text="Refresh" />'
    )
    expect(node(text).node).toEqual({ type: 'text', element: 'p', content: 'Customers' })
    expect(node(button).node).toEqual({ type: 'button', content: 'Refresh' })
  })

  test('a component the table does not hold is a ghost, and nothing under it is read', () => {
    expect(draft('<Chart id="c"><Series datasource="{{ q.data }}" /></Chart>')).toEqual([
      { kind: 'ghost', component: 'Chart' },
    ])
  })

  test('a key-value list fed by a binding is a ghost missing its items, never an empty list', () => {
    expect(draft('<KeyValue id="kv" data="{{ table.selectedRow }}" />')).toEqual([
      { kind: 'ghost', component: 'KeyValue', missing: 'items' },
    ])
  })

  test('a collapsible takes its trigger label from its header text, else it is a ghost', () => {
    const [labelled] = draft(
      '<CollapsibleContainer id="c"><Header><Text id="t" value="Shipping" /></Header></CollapsibleContainer>'
    )
    expect(node(labelled).node).toMatchObject({ type: 'collapsible', triggerLabel: 'Shipping' })
    expect(draft('<CollapsibleContainer id="c" />')).toEqual([
      { kind: 'ghost', component: 'CollapsibleContainer', missing: 'triggerLabel' },
    ])
  })

  test('transparent wrappers vanish, their children drafted in their place', () => {
    const [form] = draft(
      '<Form id="f"><Header><Text id="t" value="Item" /></Header><Body><TextInput id="i" /></Body><Footer><Button id="b" text="Submit" /></Footer></Form>'
    )
    expect(node(form).node).toEqual({ type: 'form' })
    expect(node(form).children.map((child) => node(child).node.type)).toEqual([
      'text',
      'input',
      'button',
    ])
  })
})

describe('draftSiblings: bindings', () => {
  test('lists a string expression verbatim, and never a JSX object prop', () => {
    const [table] = draft(
      '<Table id="t" data="{{ getCustomers.data }}" defaultSelectedRow={{ mode: "index" }} />'
    )
    expect(node(table).bindings).toEqual([
      { component: 'Table', expression: '{{ getCustomers.data }}' },
    ])
  })

  test('lists the bindings of the parts a node absorbs and of its handlers on that node', () => {
    const [table] = draft(`<Table id="t">
  <Column id="c" valueOverride="{{ _.startCase(item) }}" editableOptions={{ showStepper: true }} />
  <ToolbarButton id="1a"><Event event="click" params={{}} pluginId="{{ handler.id }}" /></ToolbarButton>
</Table>`)
    expect(node(table).children).toEqual([])
    expect(node(table).bindings).toEqual([
      { component: 'Column', expression: '{{ _.startCase(item) }}' },
      { component: 'Event', expression: '{{ handler.id }}' },
    ])
  })

  test('a text whose value holds an expression arrives without content, the value listed', () => {
    const [text] = draft('<Text id="t" value="Hello {{ current_user.firstName }}" />')
    expect(node(text).node).toEqual({ type: 'text', element: 'p' })
    expect(node(text).bindings[0]?.expression).toBe('Hello {{ current_user.firstName }}')
  })
})

describe('draftSiblings: a container with several views is a tab set', () => {
  const [tabs] = draft(`<Container id="tc" currentViewKey="{{ self.viewKeys[0] }}">
  <Header><Tabs id="strip" value="{{ self.values[0] }}"><Option id="o1" value="Tab 1" /></Tabs></Header>
  <View id="v1" label="Local" viewKey="local"><Table id="t" /></View>
  <View id="v2" viewKey="vendor"><Text id="a" value="One" /><Text id="b" value="Two" /></View>
  <View id="v3"><Chart id="c" /></View>
</Container>`)

  test('one panel per view, labelled by its label, else its key, else its place', () => {
    expect(node(tabs).node).toEqual({
      type: 'tabs',
      panels: [{ label: 'Local' }, { label: 'vendor' }, { label: 'Tab 3' }],
    })
  })

  test('each panel holds its view’s one node, else a container holding all it drew', () => {
    const [first, second, third] = node(tabs).children
    expect(node(first).node.type).toBe('table')
    expect(node(second).node.type).toBe('container')
    expect(node(second).children).toHaveLength(2)
    expect(node(third).children).toEqual([{ kind: 'ghost', component: 'Chart' }])
  })

  test('the header’s tab strip is absorbed, its binding listed on the tab set', () => {
    expect(node(tabs).bindings.map((binding) => binding.component)).toEqual(['Container', 'Tabs'])
  })

  test('a container with one view stays a container', () => {
    const [single] = draft('<Container id="c"><View id="v"><Table id="t" /></View></Container>')
    expect(node(single).node.type).toBe('container')
  })
})

describe('draftSiblings: positions', () => {
  const fields = '<TextInput id="b" /><TextArea id="a" /><Select id="c" />'

  test('orders siblings by row, then column, when every one has a position', () => {
    const positions = new Map([
      ['a', at(0, 0, 12)],
      ['b', at(2, 0, 12)],
      ['c', at(1, 0, 12)],
    ])
    expect(draft(fields, positions).map((value) => node(value).node.type)).toEqual([
      'textarea',
      'select',
      'input',
    ])
  })

  test('keeps the file order when a sibling has no position', () => {
    const positions = new Map([
      ['a', at(0, 0, 12)],
      ['b', at(2, 0, 12)],
    ])
    expect(draft(fields, positions).map((value) => node(value).node.type)).toEqual([
      'input',
      'textarea',
      'select',
    ])
  })

  test('nodes sharing a row become a 12-column grid, each on its own columns', () => {
    const positions = new Map([
      ['a', at(0, 0, 5)],
      ['b', at(0, 7, 5)],
    ])
    const [grid] = draft('<TextArea id="a" /><TextInput id="b" />', positions)
    expect(node(grid).node).toEqual({ type: 'grid', props: { className: 'grid-cols-12' } })
    expect(node(grid).children.map((child) => node(child).node.props?.['className'])).toEqual([
      'col-start-1 col-span-5',
      'col-start-8 col-span-5',
    ])
  })

  test('a lone node ending on the last column, after the first, is aligned to the end', () => {
    const [row] = draft('<Button id="b" text="Submit" />', new Map([['b', at(0, 8, 4)]]))
    expect(node(row).node).toEqual({ type: 'flex', props: { className: 'justify-end' } })
    expect(node(node(row).children[0]).node.content).toBe('Submit')
  })

  test('a full-width or left-aligned lone node is drawn as it is', () => {
    expect(node(draft('<Button id="b" />', new Map([['b', at(0, 0, 12)]]))[0]).node.type).toBe(
      'button'
    )
    expect(node(draft('<Button id="b" />', new Map([['b', at(0, 2, 4)]]))[0]).node.type).toBe(
      'button'
    )
  })

  test('a shared row of ghosts draws no grid, and never carries a height', () => {
    const positions = new Map([
      ['c1', at(0, 0, 5)],
      ['c2', at(0, 7, 5)],
    ])
    expect(draft('<Chart id="c1" /><Chart id="c2" />', positions)).toEqual([
      { kind: 'ghost', component: 'Chart' },
      { kind: 'ghost', component: 'Chart' },
    ])
  })
})
