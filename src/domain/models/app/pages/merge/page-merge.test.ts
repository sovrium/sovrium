/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isReshapedUnstampedDrawing, planPageMerge, type PageMergeInput } from './page-merge'
import type { DrawnNode, DrawnPage } from '../page-drawing'
import type { PageDesignTreeNode } from '@/domain/models/api/admin/design-system/page-design-tree'

const HASH = '0'.repeat(64)
const id = (...path: readonly (string | number)[]): string => `dash:/components/${path.join('/')}`

const PAGE = {
  name: 'dash',
  path: '/dash',
  components: [
    { type: 'text', key: 'title', content: '$t:dash.title' },
    {
      type: 'flex',
      key: 'row',
      props: { className: 'flex flex-row gap-4 p-6' },
      responsive: { md: { props: { className: 'flex flex-row gap-8 p-6' } } },
      children: [
        { component: 'stat', key: 'a', vars: { label: 'Open', value: '42' } },
        { component: 'stat', key: 'b', vars: { label: 'Done', value: '17' } },
      ],
    },
    { type: 'button', key: 'btn', variant: 'outline', size: 'sm', children: ['Export'] },
    { type: 'text', key: 'intro', content: 'Every ticket.' },
    { type: 'text', key: 'welcome', content: 'Hi $currentUser.name' },
    { type: 'table', key: 'grid', dataSource: { table: 'tickets' } },
  ],
}

const ROW_LAYOUT = {
  direction: { value: 'row' },
  gap: { value: '1rem', token: 'spacing.4' },
  padding: { value: '1.5rem', token: 'spacing.6' },
}
const MD_LAYOUT = {
  direction: { value: 'row' },
  gap: { value: '2rem', token: 'spacing.8' },
  padding: { value: '1.5rem', token: 'spacing.6' },
}

const TREE: readonly PageDesignTreeNode[] = [
  { id: id(0), key: 'title', type: 'text', children: [] },
  {
    id: id(1),
    key: 'row',
    type: 'flex',
    layout: ROW_LAYOUT,
    responsive: { md: MD_LAYOUT },
    children: [
      { id: id(1, 'children', 0), key: 'a', type: 'card', locked: 'template', children: [] },
      { id: id(1, 'children', 1), key: 'b', type: 'card', locked: 'template', children: [] },
    ],
  },
  {
    id: id(2),
    key: 'btn',
    type: 'button',
    variant: 'outline',
    size: 'sm',
    content: 'Export',
    children: [],
  },
  { id: id(3), key: 'intro', type: 'text', content: 'Every ticket.', children: [] },
  { id: id(4), key: 'welcome', type: 'text', children: [] },
  { id: id(5), key: 'grid', type: 'table', locked: 'island', children: [] },
]

const NODE_MAP: PageMergeInput['nodeMap'] = {
  name: 'dash',
  path: '/dash',
  nodes: [
    {
      id: id(0),
      key: 'title',
      type: 'text',
      contentHash: HASH,
      translations: [{ property: 'content', key: '$t:dash.title' }],
    },
    { id: id(1), key: 'row', type: 'flex', contentHash: HASH },
    {
      id: id(1, 'children', 0),
      key: 'a',
      type: 'card',
      contentHash: HASH,
      provenance: { kind: 'template', name: 'stat', placement: id(1, 'children', 0) },
    },
    {
      id: id(1, 'children', 1),
      key: 'b',
      type: 'card',
      contentHash: HASH,
      provenance: { kind: 'template', name: 'stat', placement: id(1, 'children', 1) },
    },
    { id: id(2), key: 'btn', type: 'button', contentHash: HASH },
    { id: id(3), key: 'intro', type: 'text', contentHash: HASH },
    {
      id: id(4),
      key: 'welcome',
      type: 'text',
      contentHash: HASH,
      bindings: [
        {
          property: 'content',
          expression: 'Hi $currentUser.name',
          references: ['currentUser.name'],
        },
      ],
    },
    { id: id(5), key: 'grid', type: 'table', contentHash: HASH, island: { seed: 'synthetic' } },
  ],
}

/** The unedited drawing: what a parser reads off an unedited export. */
const BASELINE: DrawnPage = {
  page: 'dash',
  title: 'Dash',
  stamp: TREE.flatMap(function stampOf(node): DrawnPage['stamp'] {
    return [
      { id: node.id, ...(node.key === undefined ? {} : { key: node.key }), contentHash: HASH },
      ...node.children.flatMap(stampOf),
    ]
  }),
  nodes: [
    { id: id(0), type: 'text', content: 'Support', children: [] },
    {
      id: id(1),
      type: 'flex',
      layout: {
        direction: { value: 'row' },
        gap: { value: '16px', token: 'spacing/4' },
        padding: { value: '24px' },
      },
      responsive: { md: { gap: { value: '32px', token: 'spacing/8' } } },
      children: [
        {
          id: id(1, 'children', 0),
          type: 'card',
          vars: { label: 'Open', value: '42' },
          inside: 'open-42',
          children: [],
        },
        {
          id: id(1, 'children', 1),
          type: 'card',
          vars: { label: 'Done', value: '17' },
          inside: 'done-17',
          children: [],
        },
      ],
    },
    { id: id(2), type: 'button', variant: 'outline', size: 'sm', content: 'Export', children: [] },
    { id: id(3), type: 'text', content: 'Every ticket.', children: [] },
    { id: id(4), type: 'text', content: 'Hi Ada Lovelace', children: [] },
    { id: id(5), type: 'table', inside: 'seed-rows', children: [] },
  ],
}

const KIT = {
  types: new Set(['text', 'flex', 'card', 'button', 'badge', 'table']),
  contentTypes: new Set(['text']),
}

const SPACING = { '3': '0.75rem', '4': '1rem', '6': '1.5rem', '8': '2rem', '12': '3rem' }

/** A deep, mutable copy of the baseline for a test to edit as a designer would. */
type Editable = { -readonly [K in Exclude<keyof DrawnNode, 'children'>]?: DrawnNode[K] } & {
  children: Editable[]
}
const editDrawing = (
  edit: (nodes: Editable[], page: Record<string, unknown>) => void
): DrawnPage => {
  const copy = structuredClone(BASELINE) as unknown as { nodes: Editable[] } & Record<
    string,
    unknown
  >
  edit(copy.nodes, copy)
  return copy as unknown as DrawnPage
}

const merge = (drawn: DrawnPage, overrides: Partial<PageMergeInput> = {}) =>
  planPageMerge({
    page: PAGE,
    tree: TREE,
    nodeMap: NODE_MAP,
    drawn,
    baseline: BASELINE,
    spacing: SPACING,
    kit: KIT,
    ...overrides,
  })

const at = (nodes: Editable[], ...path: readonly number[]): Editable =>
  path.reduce<Editable>((node, index) => node.children[index] as Editable, {
    children: nodes,
  } as Editable)

describe('planPageMerge', () => {
  test('an unedited drawing changes nothing and writes nothing', () => {
    const plan = merge(BASELINE)
    expect(plan.patch).toBeUndefined()
    expect(plan.report).toMatchObject({
      moved: [],
      added: [],
      removed: [],
      changes: [],
      offScale: [],
      refused: [],
      translations: [],
      ignored: [],
    })
    expect(plan.report.matched).toHaveLength(8)
    expect(plan.templatesFound).toBe(2)
  })

  test('a literal text edit is written, and the node keeps everything else', () => {
    const plan = merge(editDrawing((nodes) => void (at(nodes, 3).content = 'Oldest first.')))
    expect(plan.report.changes).toEqual([
      { node: id(3), property: 'content', before: 'Every ticket.', after: 'Oldest first.' },
    ])
    expect((plan.patch?.['components'] as unknown[])[3]).toEqual({
      type: 'text',
      key: 'intro',
      content: 'Oldest first.',
    })
  })

  test('a node is found by its stamped key after the config moved it, and an unseen node is kept', () => {
    const notice = { type: 'text', content: 'Maintenance tonight.' }
    const page = { ...PAGE, components: [notice, ...PAGE.components] }
    const shift = (node: PageDesignTreeNode): PageDesignTreeNode => ({
      ...node,
      id: node.id.replace(
        /^dash:\/components\/(\d+)/,
        (_m, n: string) => `dash:/components/${Number(n) + 1}`
      ),
      children: node.children.map(shift),
    })
    const tree = [
      { id: id(0), type: 'text', content: 'Maintenance tonight.', children: [] },
      ...TREE.map(shift),
    ]
    const nodeMap = {
      ...NODE_MAP,
      nodes: [
        { id: id(0), type: 'text', contentHash: HASH },
        ...NODE_MAP.nodes.map((entry) => ({
          ...entry,
          id: shift({ id: entry.id, type: '', children: [] }).id,
        })),
      ],
    }
    const baseline = {
      ...BASELINE,
      nodes: [
        { id: id(0), type: 'text', content: 'Maintenance tonight.', children: [] },
        ...BASELINE.nodes.map((node) => ({
          ...node,
          id: shift({ id: node.id ?? '', type: '', children: [] }).id,
        })),
      ],
    }
    const plan = merge(
      editDrawing((nodes) => void (at(nodes, 3).content = 'Oldest first.')),
      { page, tree, nodeMap, baseline }
    )
    expect(plan.report.changes).toEqual([
      { node: id(4), property: 'content', before: 'Every ticket.', after: 'Oldest first.' },
    ])
    expect(plan.report.removed).toEqual([])
    expect(plan.report.moved).toEqual([])
    expect((plan.patch?.['components'] as unknown[])[0]).toEqual(notice)
  })

  test('a different type at a path is a removal and an addition', () => {
    const page = { name: 'set', path: '/set', components: [{ type: 'button', children: ['Save'] }] }
    const tree = [{ id: 'set:/components/0', type: 'button', content: 'Save', children: [] }]
    const nodeMap = {
      name: 'set',
      path: '/set',
      nodes: [{ id: 'set:/components/0', type: 'button', contentHash: HASH }],
    }
    const baseline: DrawnPage = {
      page: 'set',
      stamp: [{ id: 'set:/components/0', contentHash: HASH }],
      nodes: [{ id: 'set:/components/0', type: 'button', content: 'Save', children: [] }],
    }
    const drawn: DrawnPage = {
      ...baseline,
      nodes: [{ id: 'set:/components/0', type: 'badge', content: 'Save', children: [] }],
    }
    const plan = merge(drawn, { page, tree, nodeMap, baseline })
    expect(plan.report.removed).toEqual(['set:/components/0'])
    expect(plan.report.added).toEqual([{ node: 'set:/components/0', type: 'badge' }])
    expect(plan.report.changes).toEqual([])
    expect(plan.patch?.['components']).toEqual([{ type: 'badge', children: ['Save'] }])
  })

  test('a reorder and a move into another parent are moves, the bindings carried along', () => {
    const plan = merge(
      editDrawing((nodes) => {
        const row = at(nodes, 1)
        row.children.reverse()
        const [welcome] = nodes.splice(4, 1)
        if (welcome !== undefined) row.children.push(welcome)
      })
    )
    expect(plan.report.moved).toContainEqual({
      node: id(1, 'children', 1),
      to: id(1, 'children', 0),
    })
    expect(plan.report.moved).toContainEqual({ node: id(4), to: id(1, 'children', 2) })
    expect(plan.report.moved).not.toContainEqual(expect.objectContaining({ node: id(5) }))
    const row = (plan.patch?.['components'] as Record<string, unknown>[])[1]
    expect((row?.['children'] as Record<string, unknown>[]).map((node) => node['key'])).toEqual([
      'b',
      'a',
      'welcome',
    ])
    expect((row?.['children'] as Record<string, unknown>[])[2]?.['content']).toBe(
      'Hi $currentUser.name'
    )
  })

  test('a node deleted from the drawing is removed', () => {
    const plan = merge(editDrawing((nodes) => void nodes.splice(3, 1)))
    expect(plan.report.removed).toEqual([id(3)])
    expect(
      (plan.patch?.['components'] as Record<string, unknown>[]).map((node) => node['key'])
    ).toEqual(['title', 'row', 'btn', 'welcome', 'grid'])
  })

  test('a variant and a size are written, sorted by property', () => {
    const plan = merge(
      editDrawing((nodes) => Object.assign(at(nodes, 2), { variant: 'destructive', size: 'lg' }))
    )
    expect(plan.report.changes).toEqual([
      { node: id(2), property: 'size', before: 'sm', after: 'lg' },
      { node: id(2), property: 'variant', before: 'outline', after: 'destructive' },
    ])
    expect((plan.patch?.['components'] as unknown[])[2]).toMatchObject({
      variant: 'destructive',
      size: 'lg',
    })
  })

  test('a gap on the scale is written as its utility at the base and at a breakpoint', () => {
    const plan = merge(
      editDrawing((nodes) => {
        const row = at(nodes, 1)
        Object.assign(row, {
          layout: { ...row.layout, gap: { value: '24px', token: 'spacing/6' } },
          responsive: { md: { gap: { value: '48px', token: 'spacing/12' } } },
        })
      })
    )
    expect(plan.report.changes).toEqual([
      { node: id(1), property: 'layout.gap', before: '1rem', after: '1.5rem' },
      { node: id(1), property: 'responsive.md.gap', before: '2rem', after: '3rem' },
    ])
    const row = (plan.patch?.['components'] as Record<string, unknown>[])[1] as {
      props: { className: string }
      responsive: { md: { props: { className: string } } }
    }
    expect(row.props.className).toBe('flex flex-row gap-6 p-6')
    expect(row.responsive.md.props.className).toBe('flex flex-row gap-12 p-6')
  })

  test('a value off the scale is reported with its nearest step and never written', () => {
    const plan = merge(
      editDrawing((nodes) => {
        const row = at(nodes, 1)
        Object.assign(row, { layout: { ...row.layout, padding: { value: '13px' } } })
      })
    )
    expect(plan.report.offScale).toEqual([
      { node: id(1), property: 'layout.padding', value: '13px', nearestToken: 'spacing.3' },
    ])
    expect(plan.report.changes).toEqual([])
    expect(plan.patch).toBeUndefined()
  })

  test('a new kit node is added unbound, and a layer that is no kit component is refused by name', () => {
    const plan = merge(
      editDrawing((nodes) => {
        nodes.splice(
          4,
          0,
          { type: 'button', variant: 'secondary', size: 'sm', content: 'Assign', children: [] },
          { name: 'Hero illustration', children: [] }
        )
      })
    )
    expect(plan.report.added).toEqual([{ node: id(4), type: 'button' }])
    expect(plan.report.refused).toEqual([
      expect.objectContaining({
        code: 'NOT_A_KIT_COMPONENT',
        reason: expect.stringContaining('Hero illustration'),
      }),
    ])
    const components = plan.patch?.['components'] as unknown[]
    expect(components[4]).toEqual({
      type: 'button',
      variant: 'secondary',
      size: 'sm',
      children: ['Assign'],
    })
    expect(components).toHaveLength(PAGE.components.length + 1)
  })

  test('bound text is refused and translated text is reported, the page written neither', () => {
    const plan = merge(
      editDrawing((nodes) => {
        at(nodes, 4).content = 'Hi Grace'
        at(nodes, 0).content = 'At a glance'
      })
    )
    expect(plan.report.refused).toEqual([
      expect.objectContaining({ node: id(4), code: 'BINDING_EDIT' }),
    ])
    expect(plan.report.translations).toEqual([
      expect.objectContaining({
        node: id(0),
        key: '$t:dash.title',
        before: 'Support',
        after: 'At a glance',
      }),
    ])
    expect(plan.patch).toBeUndefined()
  })

  test("an edit inside a template is refused, while a placement's own variable is written", () => {
    const plan = merge(
      editDrawing((nodes) => {
        at(nodes, 1, 0).inside = 'open-edited'
        at(nodes, 1, 1).vars = { label: 'Done', value: '19' }
      })
    )
    expect(plan.report.refused).toEqual([
      expect.objectContaining({ node: id(1, 'children', 0), code: 'TEMPLATE_EDIT_OUT_OF_SCOPE' }),
    ])
    expect(plan.report.changes).toEqual([
      { node: id(1, 'children', 1), property: 'vars.value', before: '17', after: '19' },
    ])
    const row = (plan.patch?.['components'] as Record<string, unknown>[])[1]
    expect((row?.['children'] as unknown[])[1]).toEqual({
      component: 'stat',
      key: 'b',
      vars: { label: 'Done', value: '19' },
    })
  })

  test("an island's internals are listed as not read, and nothing is written", () => {
    const plan = merge(editDrawing((nodes) => void (at(nodes, 5).inside = 'typed-over')))
    expect(plan.report.ignored.map((entry) => entry.node)).toEqual([id(5)])
    expect(plan.report.refused).toEqual([])
    expect(plan.patch).toBeUndefined()
  })

  test('a retitled page is a refused settings edit', () => {
    const plan = merge(editDrawing((_nodes, page) => void (page['title'] = 'Other')))
    expect(plan.report.refused).toEqual([
      expect.objectContaining({ node: 'dash:/meta/title', code: 'PAGE_SETTINGS_EDIT' }),
    ])
    expect(plan.patch).toBeUndefined()
  })

  test('a finding the parser worded is reported only when the unedited drawing lacks it', () => {
    const stray = { node: id(1), reason: 'a sketch drawn outside any kit component' }
    const seen = { node: id(2), reason: 'a style that is not layout' }
    const plan = merge(
      { ...BASELINE, reported: { notAKitComponent: [stray], unread: [seen] } },
      { baseline: { ...BASELINE, reported: { unread: [seen] } } }
    )
    expect(plan.report.refused).toEqual([{ ...stray, code: 'NOT_A_KIT_COMPONENT' }])
    expect(plan.report.ignored).toEqual([])
  })
})

/** A drawing of the usage page no export stamped. */
const drawnPage = (nodes: readonly DrawnNode[]): DrawnPage => ({ page: 'usage', nodes, stamp: [] })

describe('planPageMerge, new nodes and unstamped drawings', () => {
  const NEW_PAGE = { name: 'usage', path: '/usage', components: [] }
  const REFERENCES = {
    tables: new Map([['customers', new Set(['name'])]]),
    forms: new Set(['escalate']),
    paths: new Set(['/dash']),
  }
  const KIT_WITH_FORMS = { ...KIT, types: new Set([...KIT.types, 'form']) }
  const mergeNew = (nodes: readonly DrawnNode[], page: Record<string, unknown> = NEW_PAGE) =>
    planPageMerge({
      page,
      tree: [],
      nodeMap: { name: 'usage', path: '/usage', nodes: [] },
      drawn: drawnPage(nodes),
      baseline: { page: 'usage', nodes: [], stamp: [] },
      spacing: SPACING,
      kit: KIT_WITH_FORMS,
      references: REFERENCES,
    })

  test("a new node's rules are written in the config's shape, the bound sample never read as copy", () => {
    const plan = mergeNew([
      {
        type: 'text',
        content: 'Customers of Ada Lovelace',
        rules: { bind: 'Customers of $currentUser.name' },
        children: [],
      },
      { type: 'table', rules: { source: '{"table":"customers"}' }, children: [] },
      { type: 'form', rules: { form: 'escalate' }, children: [] },
      { type: 'button', content: 'Back', rules: { href: '/dash' }, children: [] },
    ])
    expect(plan.report.refused).toEqual([])
    expect(plan.patch?.['components']).toEqual([
      { type: 'text', content: 'Customers of $currentUser.name' },
      { type: 'table', dataSource: { table: 'customers' } },
      { type: 'form', formRef: 'escalate' },
      { type: 'button', action: { type: 'navigate', path: '/dash' }, children: ['Back'] },
    ])
  })

  test('a new node naming what the config does not declare is refused by name and left out', () => {
    const plan = mergeNew([
      { type: 'text', content: 'Customers', children: [] },
      { type: 'table', rules: { source: '{"table":"deployments"}' }, children: [] },
      { type: 'form', rules: { form: 'refund' }, children: [] },
    ])
    expect(plan.report.refused).toEqual([
      expect.objectContaining({ node: 'usage:/components/1', code: 'UNDECLARED_REFERENCE' }),
      expect.objectContaining({ node: 'usage:/components/2', code: 'UNDECLARED_REFERENCE' }),
    ])
    expect(plan.report.added).toEqual([{ node: 'usage:/components/0', type: 'text' }])
    expect(plan.patch?.['components']).toEqual([{ type: 'text', content: 'Customers' }])
  })

  test('an unstamped drawing of a page it created is matched by position: nothing is added again', () => {
    const page = {
      ...NEW_PAGE,
      components: [
        { type: 'text', content: 'Seat usage' },
        { type: 'text', content: 'Seats used: 14' },
      ],
    }
    const nodes: readonly DrawnNode[] = [
      { type: 'text', content: 'Seat usage', children: [] },
      { type: 'text', content: 'Seats used: 14', children: [] },
    ]
    const tree: readonly PageDesignTreeNode[] = page.components.map((component, index) => ({
      id: `usage:/components/${index}`,
      type: 'text',
      content: component.content,
      children: [],
    }))
    const plan = planPageMerge({
      page,
      tree,
      nodeMap: {
        name: 'usage',
        path: '/usage',
        nodes: tree.map((node) => ({ id: node.id, type: 'text', contentHash: HASH })),
      },
      drawn: drawnPage(nodes),
      baseline: {
        page: 'usage',
        nodes: tree.map((node) => ({
          ...nodes[0],
          id: node.id,
          content: node.content,
          children: [],
        })),
        stamp: tree.map((node) => ({ id: node.id, contentHash: HASH })),
      },
      spacing: SPACING,
      kit: KIT,
    })
    expect(plan.report.added).toEqual([])
    expect(plan.report.matched).toEqual(['usage:/components/0', 'usage:/components/1'])
    expect(plan.patch).toBeUndefined()
  })
})

/** An unstamped drawing merged onto the usage page as it now stands. */
const mergeOnto = (
  components: readonly { readonly type: string; readonly content: string }[],
  nodes: readonly DrawnNode[]
) => {
  const tree: readonly PageDesignTreeNode[] = components.map((component, index) => ({
    id: `usage:/components/${index}`,
    type: component.type,
    content: component.content,
    children: [],
  }))
  return planPageMerge({
    page: { name: 'usage', path: '/usage', components },
    tree,
    nodeMap: {
      name: 'usage',
      path: '/usage',
      nodes: tree.map((node) => ({ id: node.id, type: node.type, contentHash: HASH })),
    },
    drawn: drawnPage(nodes),
    baseline: { page: 'usage', nodes: [], stamp: [] },
    spacing: SPACING,
    kit: KIT,
  })
}

/** A drawn text node, no export stamped. */
const text = (content: string): DrawnNode => ({ type: 'text', content, children: [] })

describe('planPageMerge, an unstamped drawing edited since it created its page', () => {
  const CREATED = [
    { type: 'text', content: 'Seat usage' },
    { type: 'text', content: 'Seats used: 14' },
  ] as const

  test('a text edited in place, the shape unchanged, is an edit of the node at that place', () => {
    const plan = mergeOnto(CREATED, [text('Seat usage'), text('Seats used: 15')])
    expect(plan.report.added).toEqual([])
    expect(plan.patch?.['components']).toEqual([
      { type: 'text', content: 'Seat usage' },
      { type: 'text', content: 'Seats used: 15' },
    ])
  })

  test('a text inserted before two of the same type overwrites neither: nothing is matched', () => {
    const plan = mergeOnto(CREATED, [text('Inserted'), text('Seat usage'), text('Seats used: 14')])
    expect(plan.report.matched).toEqual([])
    const written = plan.patch?.['components'] as readonly unknown[] | undefined
    // Both page nodes are kept as they were, whatever is added beside them.
    expect(written?.slice(0, 2)).toEqual([...CREATED])
  })

  test('a node removed from the board matches nothing and removes nothing', () => {
    const plan = mergeOnto(CREATED, [text('Seats used: 14')])
    expect(plan.report.matched).toEqual([])
    expect(plan.report.removed).toEqual([])
    const written = plan.patch?.['components'] as readonly unknown[] | undefined
    expect(written?.slice(0, 2)).toEqual([...CREATED])
  })

  test('two siblings of one type swapped read as both edited in place: the page ends as drawn', () => {
    // The same shape, so no id-less reading can tell a swap from two edits.
    const plan = mergeOnto(CREATED, [text('Seats used: 14'), text('Seat usage')])
    expect(plan.report.added).toEqual([])
    expect(plan.patch?.['components']).toEqual([
      { type: 'text', content: 'Seats used: 14' },
      { type: 'text', content: 'Seat usage' },
    ])
  })

  test('a node of another type at a place matches nothing on the page', () => {
    const plan = mergeOnto(CREATED, [
      text('Seat usage'),
      { type: 'heading', content: 'Seats', children: [] },
    ])
    expect(plan.report.matched).toEqual([])
  })
})

/** Whether an unstamped drawing of the usage page, as it now stands, is refused. */
const reshaped = (
  components: readonly { readonly type: string; readonly content: string }[],
  drawn: DrawnPage
): boolean => {
  const tree: readonly PageDesignTreeNode[] = components.map((component, index) => ({
    id: `usage:/components/${index}`,
    type: component.type,
    content: component.content,
    children: [],
  }))
  return isReshapedUnstampedDrawing({
    page: { name: 'usage', path: '/usage', components },
    tree,
    nodeMap: {
      name: 'usage',
      path: '/usage',
      nodes: tree.map((node) => ({ id: node.id, type: node.type, contentHash: HASH })),
    },
    drawn,
  })
}

describe('isReshapedUnstampedDrawing', () => {
  const CREATED = [
    { type: 'text', content: 'Seat usage' },
    { type: 'text', content: 'Seats used: 14' },
  ] as const

  test('a board in its page shape is not, whatever its texts say', () => {
    expect(reshaped(CREATED, drawnPage([text('Seat usage'), text('Seats used: 15')]))).toBe(false)
  })

  test('a node added or removed reshapes it', () => {
    expect(reshaped(CREATED, drawnPage([text('A'), text('B'), text('C')]))).toBe(true)
    expect(reshaped(CREATED, drawnPage([text('Seat usage')]))).toBe(true)
    expect(reshaped(CREATED, drawnPage([]))).toBe(true)
  })

  test('another component type at a place reshapes it', () => {
    const heading: DrawnNode = { type: 'heading', content: 'Seats', children: [] }
    expect(reshaped(CREATED, drawnPage([text('Seat usage'), heading]))).toBe(true)
  })

  test('a stamped board never is: its stamps match its nodes', () => {
    const stamped: DrawnPage = {
      ...drawnPage([text('Inserted'), text('Seat usage'), text('Seats used: 14')]),
      stamp: [{ id: 'usage:/components/0', contentHash: HASH }],
    }
    expect(reshaped(CREATED, stamped)).toBe(false)
  })
})
