/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { inlineSvgLiteralViolations, inlineSvgSourceViolations } from './component-rule-validation'
import { collectPageBindingViolations } from './page-binding-validation'

/** A one-preset period rail carrying whatever marker keys the case is about. */
const rail = (extra: Record<string, unknown>) => ({
  name: 'analytics',
  path: '/analytics',
  window: { presets: ['7d', '30d'], default: '7d' },
  components: [{ type: 'link', content: '7 days', props: { href: '?period=7d' }, ...extra }],
})

describe('collectPageBindingViolations — the current-item marker', () => {
  test('accepts a marker comparing a $-reference against a literal', () => {
    expect(
      collectPageBindingViolations(
        rail({
          activeWhen: { value: '$window.id', equals: '7d' },
          activeProps: { 'aria-current': 'page' },
        })
      )
    ).toEqual([])
  })

  test('accepts a marker comparing two $-references', () => {
    expect(
      collectPageBindingViolations(
        rail({
          activeWhen: { value: '$query.tab', equals: '$window.id' },
          activeProps: { 'aria-current': 'page' },
        })
      )
    ).toEqual([])
  })

  test('rejects activeProps without activeWhen — a merge that never happens', () => {
    const [violation] = collectPageBindingViolations(
      rail({ activeProps: { 'aria-current': 'page' } })
    )
    expect(violation).toContain('activeProps without activeWhen')
  })

  test('rejects activeWhen without activeProps — a comparison with nothing to do', () => {
    const [violation] = collectPageBindingViolations(
      rail({ activeWhen: { value: '$window.id', equals: '7d' } })
    )
    expect(violation).toContain('activeWhen without activeProps')
  })

  test('rejects a comparison between two literals, naming both sides', () => {
    // Every render answers the same, so in a rail of three presets either all
    // three are current or none is.
    const [violation] = collectPageBindingViolations(
      rail({
        activeWhen: { value: '7d', equals: '7d' },
        activeProps: { 'aria-current': 'page' },
      })
    )
    expect(violation).toContain('comparing two literals')
    expect(violation).toContain('"7d" against "7d"')
  })

  test('leaves a link carrying neither key alone', () => {
    expect(collectPageBindingViolations(rail({}))).toEqual([])
  })
})

/** One component carrying whatever visibility declaration the case is about. */
const gated = (visibility: Record<string, unknown>) => ({
  name: 'automations',
  path: '/automations',
  components: [{ type: 'empty', visibility }],
})

describe('collectPageBindingViolations — visibility polarity', () => {
  test('accepts the two halves of an alternating body on sibling components', () => {
    expect(
      collectPageBindingViolations({
        name: 'automations',
        path: '/automations',
        components: [
          { type: 'table', visibility: { declares: 'automations' } },
          { type: 'empty', visibility: { unlessDeclares: 'automations' } },
        ],
      })
    ).toEqual([])
  })

  test('accepts declares and unlessDeclares naming DIFFERENT capabilities', () => {
    // "for apps that automate but have no agents" is meaningful; refusing it
    // would be a false refusal.
    expect(
      collectPageBindingViolations(gated({ declares: 'automations', unlessDeclares: 'agents' }))
    ).toEqual([])
  })

  test('rejects requiring the same capability to be declared and not declared', () => {
    const [violation] = collectPageBindingViolations(
      gated({ declares: 'automations', unlessDeclares: 'automations' })
    )
    expect(violation).toContain('AND to not declare it')
    expect(violation).toContain('automations')
  })
})

/** A container cloning `children` once per row of a system read endpoint. */
const systemRows = (children: readonly unknown[]) => ({
  name: 'agents',
  path: '/agents',
  components: [
    {
      type: 'container',
      props: { id: 'agent-rows' },
      dataSource: { system: { endpoint: '/api/admin/agents', rowsKey: 'agents' } },
      children,
    },
  ],
})

describe('collectPageBindingViolations — system row templates are read-only', () => {
  test('accepts a read-only row template', () => {
    expect(
      collectPageBindingViolations(
        systemRows([
          { type: 'text', props: { 'data-testid': 'row-$record.name' }, content: '$record.name' },
        ])
      )
    ).toEqual([])
  })

  test('rejects a form inside the template, naming the type and the way out', () => {
    const [violation] = collectPageBindingViolations(systemRows([{ type: 'form', fields: [] }]))
    expect(violation).toContain('clones a `form` once per row of a system source')
    expect(violation).toContain('page of its own')
  })

  test('refuses at ANY depth — a form three levels down is the same live control', () => {
    const [violation] = collectPageBindingViolations(
      systemRows([
        {
          type: 'container',
          children: [{ type: 'container', children: [{ type: 'form', table: 'x' }] }],
        },
      ])
    )
    expect(violation).toContain('form')
  })

  test('leaves a childless system binding alone — a grid is not a row template', () => {
    expect(
      collectPageBindingViolations({
        name: 'agents',
        path: '/agents',
        components: [
          {
            type: 'table',
            dataSource: { system: { endpoint: '/api/admin/agents', rowsKey: 'agents' } },
            columns: [{ field: 'name' }],
          },
        ],
      })
    ).toEqual([])
  })

  test('leaves a TABLE-bound row template alone, form and all', () => {
    // A table-bound row has an identity the platform knows, a write path it
    // owns, and field permissions enforced on the way through. None of that is
    // true of a system row, which is the whole distinction.
    expect(
      collectPageBindingViolations({
        name: 'posts',
        path: '/posts',
        components: [
          {
            type: 'container',
            dataSource: { table: 'posts' },
            children: [{ type: 'form', fields: [] }],
          },
        ],
      })
    ).toEqual([])
  })
})

/** A well-formed fold: one templated line per table, joined by a newline. */
const codeBlock = (extra: Record<string, unknown> = {}) => ({
  type: 'code',
  props: { language: 'http' },
  contentFrom: {
    endpoint: '/api/admin/tables/overview',
    rowsKey: 'by_table',
    template: 'GET /api/tables/$record.name/records',
  },
  ...extra,
})

/** A page holding one `contentFrom` case, the shape every fold test varies. */
const pageWith = (component: Record<string, unknown>) => ({
  name: 'api-docs',
  path: '/api',
  components: [component],
})

describe('codeContentFromViolations', () => {
  test('accepts a code block that composes its content from an endpoint', () => {
    expect(collectPageBindingViolations(pageWith(codeBlock()))).toEqual([])
  })

  test('refuses a block declaring BOTH a literal content and a fold', () => {
    const [violation] = collectPageBindingViolations(
      pageWith(codeBlock({ content: 'GET /api/tables/clients/records' }))
    )
    expect(violation).toContain('both `content` and `contentFrom`')
  })

  test('refuses children beside a fold — the renderer would never reach them', () => {
    const [violation] = collectPageBindingViolations(
      pageWith(codeBlock({ children: [{ type: 'text', content: 'unreachable' }] }))
    )
    expect(violation).toContain('would never render')
  })

  test('refuses a template with no $record reference', () => {
    // The positive control is the accepting case above: the SAME shape with a
    // `$record.` token passes, so this refusal turns on the token and not on
    // the fold being present at all.
    const [violation] = collectPageBindingViolations(
      pageWith(
        codeBlock({
          contentFrom: {
            endpoint: '/api/admin/tables/overview',
            template: 'GET /api/tables/{table}/records',
          },
        })
      )
    )
    expect(violation).toContain('no `$record.` reference')
  })

  test('accepts a template that is a $t: key — its translation carries the reference', () => {
    expect(
      collectPageBindingViolations(
        pageWith(
          codeBlock({
            contentFrom: { endpoint: '/api/admin/tables/overview', template: '$t:api.listLine' },
          })
        )
      )
    ).toEqual([])
  })

  test('refuses a fold nested inside a system row template', () => {
    const [violation] = collectPageBindingViolations(
      pageWith({
        type: 'list',
        dataSource: { system: { endpoint: '/api/admin/agents', rowsKey: 'agents' } },
        children: [{ type: 'container', element: 'div', children: [codeBlock()] }],
      })
    )
    expect(violation).toContain('one render-path read per row')
  })

  test('leaves a code block with a plain literal content alone', () => {
    // The overwhelming majority of code blocks in the corpus. None of the four
    // refusals may fire on a node that never mentions the field.
    expect(
      collectPageBindingViolations(
        pageWith({ type: 'code', props: { language: 'bash' }, content: 'curl https://example.com' })
      )
    ).toEqual([])
  })

  test('leaves a fold under a TABLE-bound row template alone', () => {
    // The nesting refusal is about a SYSTEM row template, whose every clone
    // would make its own render-path read. A table-bound list is expanded from
    // records the page already fetched, so it is not the same hazard — and
    // scoping the refusal to `dataSource.system` is what keeps it honest.
    expect(
      collectPageBindingViolations(
        pageWith({ type: 'container', dataSource: { table: 'posts' }, children: [codeBlock()] })
      )
    ).toEqual([])
  })
})

/** A template over a per-row endpoint, for nesting inside another. */
const innerTemplate = (children: readonly unknown[]) => ({
  type: 'container',
  dataSource: {
    system: { endpoint: '/api/admin/agents/runs', query: { agent: '$record.name' } },
  },
  children,
})

describe('collectPageBindingViolations — system row templates nest one level', () => {
  test('accepts one template inside another — a card listing its own rows', () => {
    // The shape with a real consumer, and the one thing a single flat rows
    // binding cannot express: `rowsKey` is one flat `body[key]` lookup and
    // `$record.` walks no path, so a card's own sub-rows have nowhere else to
    // come from.
    expect(
      collectPageBindingViolations(
        systemRows([innerTemplate([{ type: 'text', content: '$record.startedAt' }])])
      )
    ).toEqual([])
  })

  test('refuses a third level, naming the fan-out and the bound', () => {
    const [violation] = collectPageBindingViolations(
      systemRows([
        innerTemplate([
          {
            type: 'container',
            dataSource: { system: { endpoint: '/api/admin/agents/runs/steps' } },
            children: [{ type: 'text', content: '$record.step' }],
          },
        ]),
      ])
    )
    expect(violation).toContain('more than 2 levels deep')
    expect(violation).toContain('N x M')
  })

  test('reports an over-deep chain ONCE, from its outermost template', () => {
    // `nodes` is the caller's flattened walk, so every template on the chain is
    // offered to the rule. The middle link finds only two levels below itself
    // and must stay silent, or one mistake would be reported as several.
    const violations = collectPageBindingViolations(
      systemRows([
        innerTemplate([
          {
            type: 'container',
            dataSource: { system: { endpoint: '/api/admin/agents/runs/steps' } },
            children: [{ type: 'text', content: '$record.step' }],
          },
        ]),
      ])
    ).filter((message) => message.includes('levels deep'))
    expect(violations).toHaveLength(1)
  })

  test('does not count the plain containers between a card and its list', () => {
    // Depth is counted in TEMPLATES, not nodes: an author nests markup freely
    // and only a second data binding costs anything.
    expect(
      collectPageBindingViolations(
        systemRows([
          {
            type: 'container',
            children: [
              { type: 'container', children: [innerTemplate([{ type: 'text', content: 'x' }])] },
            ],
          },
        ])
      )
    ).toEqual([])
  })

  test('leaves two SIBLING templates alone — neither is inside the other', () => {
    // The precedent this must not break: `/design-system/voice` binds a page
    // record AND component rows, and several pages bind several rows sources
    // side by side. Siblings cost one read each, not one per row.
    expect(
      collectPageBindingViolations({
        name: 'voice',
        path: '/voice',
        components: [
          {
            type: 'container',
            dataSource: { system: { endpoint: '/api/admin/design-system/guidance' } },
            children: [{ type: 'text', content: '$record.path' }],
          },
          {
            type: 'container',
            dataSource: { system: { endpoint: '/api/admin/design-system/zones' } },
            children: [{ type: 'text', content: '$record.pattern' }],
          },
        ],
      })
    ).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// `repeat` placement
// ---------------------------------------------------------------------------

/**
 * A page holding a record-bound drawer whose `children` slot is whatever the
 * case is about — the ONE position `repeat` is supported in.
 */
const drawerSlot = (children: readonly unknown[]) => ({
  name: 'board',
  path: '/board',
  components: [
    {
      type: 'sheet',
      id: 'task-detail',
      dataSource: { table: 'tasks' },
      canEdit: false,
      recordFields: [{ name: 'title', type: 'single-line-text' }],
      children,
    },
  ],
})

const stepRail = (extra: Record<string, unknown> = {}) => ({
  type: 'container',
  element: 'section',
  repeat: { record: 'steps' },
  children: [{ type: 'text', content: '$record.name' }],
  ...extra,
})

describe('collectPageBindingViolations — repeat placement', () => {
  test('accepts a repeat inside a record-bound drawer slot', () => {
    // THE POSITIVE CONTROL for every refusal below. Without it each of them
    // would also pass against a build that refuses `repeat` everywhere, which
    // refuses the supported position too.
    expect(collectPageBindingViolations(drawerSlot([stepRail()]))).toEqual([])
  })

  test('accepts a drawer slot with no repeat at all — the default is untouched', () => {
    expect(
      collectPageBindingViolations(
        drawerSlot([{ type: 'text', content: 'Suivi de : $record.title' }])
      )
    ).toEqual([])
  })

  test('refuses a repeat on a page, outside any drawer', () => {
    const [violation] = collectPageBindingViolations({
      name: 'board',
      path: '/board',
      components: [stepRail()],
    })
    expect(violation).toContain('`repeat`')
    expect(violation).toContain('record-bound')
    // The message says v1, not never — the position is a scope decision, and
    // an author told "never" stops looking for the version that lifts it.
    expect(violation).toContain('v1')
  })

  test('refuses a repeat under a drawer that binds NO record', () => {
    // A plain drawer has no record, so its slot has no array to iterate. The
    // binding is what opens the position, not the component type.
    const [violation] = collectPageBindingViolations({
      name: 'board',
      path: '/board',
      components: [{ type: 'sheet', id: 'plain', children: [stepRail()] }],
    })
    expect(violation).toContain('`repeat`')
  })

  test('refuses a repeat in a drawer`s recordFields or actions, not just on the page', () => {
    // `inDrawerSlot` is set for `children` ALONE. The record's own facts and
    // the footer are not the slot, and a repeat in either is just as inert.
    const violations = collectPageBindingViolations({
      name: 'board',
      path: '/board',
      components: [
        {
          type: 'sheet',
          id: 'task-detail',
          dataSource: { table: 'tasks' },
          actions: [{ label: 'Archiver', children: [stepRail()] }],
        },
      ],
    })
    expect(violations).toHaveLength(1)
  })

  test('refuses a repeat nested inside a repeat that declares no `as`', () => {
    // The refusal covers the unnamed parent only: the message names the key
    // that lifts it, since a named parent may carry a second level.
    const [violation] = collectPageBindingViolations(
      drawerSlot([stepRail({ children: [stepRail()] })])
    )
    expect(violation).toContain('declares no `repeat.as`')
  })

  test('refuses visibility.record ON a repeat container', () => {
    const [violation] = collectPageBindingViolations(
      drawerSlot([stepRail({ visibility: { record: { field: 'status', equals: 'failed' } } })])
    )
    expect(violation).toContain('`visibility.record`')
    expect(violation).toContain('v1')
  })

  test('refuses visibility.record INSIDE a repeat, at any depth', () => {
    const [violation] = collectPageBindingViolations(
      drawerSlot([
        stepRail({
          children: [
            {
              type: 'card',
              children: [
                {
                  type: 'text',
                  content: '$record.name',
                  visibility: { record: { field: 'status', equals: 'failed' } },
                },
              ],
            },
          ],
        }),
      ])
    )
    expect(violation).toContain('`visibility.record`')
  })

  test('leaves visibility.record alone OUTSIDE a repeat', () => {
    // The scope control: the refusal is about the repeat, not about the key.
    expect(
      collectPageBindingViolations({
        name: 'board',
        path: '/board',
        components: [
          {
            type: 'container',
            dataSource: { system: { endpoint: '/api/admin/runs', rowsKey: 'runs' } },
            children: [
              {
                type: 'text',
                content: '$record.name',
                visibility: { record: { field: 'status', equals: 'failed' } },
              },
            ],
          },
        ],
      })
    ).toEqual([])
  })

  test('refuses a $record-carrying system read inside the drawer slot — the silent-empty trap', () => {
    const [violation] = collectPageBindingViolations(
      drawerSlot([
        {
          type: 'container',
          dataSource: {
            system: { endpoint: '/api/admin/automations/runs/$record.id', rowsKey: 'steps' },
          },
          children: [{ type: 'text', content: '$record.name' }],
        },
      ])
    )
    expect(violation).toContain('`$record.`')
    expect(violation).toContain('EMPTY')
    // It must point at the key that DOES work, or the author is only told no.
    expect(violation).toContain('repeat')
  })

  test('leaves a STATIC system read inside the drawer slot alone', () => {
    // The scope control that stops the trap rule from refusing a working page:
    // a static endpoint expands correctly at SSR and shows the same rows for
    // every record, which is a real thing to want.
    expect(
      collectPageBindingViolations(
        drawerSlot([
          {
            type: 'container',
            dataSource: { system: { endpoint: '/api/admin/automations/runs', rowsKey: 'runs' } },
            children: [{ type: 'text', content: '$record.name' }],
          },
        ])
      )
    ).toEqual([])
  })

  test('finds the $record reference wherever under `system` it is written', () => {
    // Not only `endpoint`: a `query` value carries the same token and the same
    // SSR timing, so the search is over the whole binding.
    const [violation] = collectPageBindingViolations(
      drawerSlot([
        {
          type: 'container',
          dataSource: {
            system: {
              endpoint: '/api/admin/automations/runs',
              rowsKey: 'runs',
              query: { runId: '$record.id' },
            },
          },
          children: [{ type: 'text', content: '$record.name' }],
        },
      ])
    )
    expect(violation).toContain('`$record.`')
  })

  test('tolerates a page that is not an object tree at all', () => {
    expect(collectPageBindingViolations(undefined)).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// `repeat.as`, nesting, and the page position
// ---------------------------------------------------------------------------

/** A leg rail whose copies carry a stop rail — the two-level shape. */
const legRail = (legRepeat: Record<string, unknown>, stopRepeat: Record<string, unknown>) => ({
  type: 'container',
  repeat: legRepeat,
  children: [
    { type: 'text', content: '$leg.from' },
    {
      type: 'container',
      repeat: stopRepeat,
      children: [{ type: 'text', content: '$stop.city, leg from $leg.from' }],
    },
  ],
})

/** A page bound to one record whose components are whatever the case is about. */
const boundPage = (components: readonly unknown[], dataSource: unknown) => ({
  name: 'trip',
  path: '/trips/:id',
  dataSource,
  components,
})

const dbBinding = { table: 'trips', mode: 'single', param: 'id' }

describe('collectPageBindingViolations — named and nested repeats', () => {
  test('accepts two named levels, every token inside its own repeat', () => {
    // THE POSITIVE CONTROL for every refusal below.
    expect(
      collectPageBindingViolations(
        drawerSlot([legRail({ record: 'legs', as: 'leg' }, { record: 'stops', as: 'stop' })])
      )
    ).toEqual([])
  })

  test('accepts an unnamed inner repeat under a named outer one', () => {
    expect(
      collectPageBindingViolations(
        drawerSlot([
          {
            type: 'container',
            repeat: { record: 'legs', as: 'leg' },
            children: [stepRail()],
          },
        ])
      )
    ).toEqual([])
  })

  test.each(['record', 'param', 'currentUser', 'window'])(
    'refuses `as: %s`, a namespace the grammar already reads',
    (name) => {
      const violations = collectPageBindingViolations(
        drawerSlot([stepRail({ repeat: { record: 'steps', as: name } })])
      )
      expect(violations.join('\n')).toContain(`\`repeat.as: \`${name}\`\``)
    }
  )

  test('refuses an `as` that is not a plain identifier', () => {
    const violations = collectPageBindingViolations(
      drawerSlot([stepRail({ repeat: { record: 'steps', as: 'my-leg' } })])
    )
    expect(violations.join('\n')).toContain('`repeat.as: `my-leg``')
  })

  test('refuses an inner `as` an enclosing repeat already uses', () => {
    const violations = collectPageBindingViolations(
      drawerSlot([legRail({ record: 'legs', as: 'leg' }, { record: 'stops', as: 'leg' })])
    )
    expect(violations.join('\n')).toContain('a name an enclosing repeat already uses')
  })

  test('refuses a named token outside the repeat that declares it, naming the token', () => {
    const violations = collectPageBindingViolations(
      drawerSlot([
        {
          type: 'container',
          repeat: { record: 'legs', as: 'leg' },
          children: [
            { type: 'text', content: 'first stop $stop.city' },
            {
              type: 'container',
              repeat: { record: 'stops', as: 'stop' },
              children: [{ type: 'text', content: '$stop.city' }],
            },
          ],
        },
      ])
    )
    expect(violations).toHaveLength(1)
    expect(violations[0]).toContain('`$stop.city`')
  })

  test('leaves an undeclared namespace alone — the rule is about names a repeat owns', () => {
    expect(
      collectPageBindingViolations(
        drawerSlot([stepRail({ children: [{ type: 'text', content: 'Price: $price.eur' }] })])
      )
    ).toEqual([])
  })

  test('refuses a third level', () => {
    const violations = collectPageBindingViolations(
      drawerSlot([
        {
          type: 'container',
          repeat: { record: 'legs', as: 'leg' },
          children: [
            {
              type: 'container',
              repeat: { record: 'stops', as: 'stop' },
              children: [stepRail({ repeat: { record: 'platforms', as: 'platform' } })],
            },
          ],
        },
      ])
    )
    expect(violations.join('\n')).toMatch(/deeper than two/i)
  })

  test.each([
    ['a DB record', dbBinding],
    ['a system record', { system: { endpoint: '/api/trips/:id', param: 'id', recordKey: 'trip' } }],
  ])('accepts a repeat directly under a page bound to %s', (_, dataSource) => {
    expect(collectPageBindingViolations(boundPage([stepRail()], dataSource))).toEqual([])
  })

  test('refuses a repeat on a page bound to a LIST, which has no one record', () => {
    const [violation] = collectPageBindingViolations(
      boundPage([stepRail()], { table: 'trips', mode: 'list' })
    )
    expect(violation).toContain('record-bound')
  })

  test('refuses a repeat inside a row template on a bound page', () => {
    const [violation] = collectPageBindingViolations(
      boundPage(
        [{ type: 'container', dataSource: { table: 'trips' }, children: [stepRail()] }],
        dbBinding
      )
    )
    expect(violation).toMatch(/row template/i)
  })
})

// ---------------------------------------------------------------------------
// `repeat` on a collection page and under a single-mode component
// ---------------------------------------------------------------------------

/** A trip collection page whose components are whatever the case is about. */
const collectionPage = (components: readonly unknown[]) => ({
  name: 'journey',
  path: '/journeys/:slug',
  collection: { table: 'trips', slugField: 'slug' },
  components,
})

/** A page bound to nothing whose components are whatever the case is about. */
const unboundPage = (components: readonly unknown[]) => ({
  name: 'featured',
  path: '/featured',
  components,
})

const ownTrip = {
  table: 'trips',
  mode: 'single',
  filter: [{ field: 'slug', operator: 'eq', value: 'milan-weekend' }],
}

describe('collectPageBindingViolations — repeat under one record read on the server', () => {
  test('accepts a repeat directly under a collection page', () => {
    expect(collectPageBindingViolations(collectionPage([stepRail()]))).toEqual([])
  })

  test('accepts a repeat on a container carrying its own single-mode binding', () => {
    expect(collectPageBindingViolations(unboundPage([stepRail({ dataSource: ownTrip })]))).toEqual(
      []
    )
  })

  test('accepts a repeat nested under a single-mode container, at any depth', () => {
    expect(
      collectPageBindingViolations(
        unboundPage([
          {
            type: 'container',
            dataSource: ownTrip,
            children: [{ type: 'container', children: [stepRail()] }],
          },
        ])
      )
    ).toEqual([])
  })

  test('refuses a repeat inside a row template on a collection page', () => {
    const [violation] = collectPageBindingViolations(
      collectionPage([
        { type: 'container', dataSource: { table: 'trips' }, children: [stepRail()] },
      ])
    )
    expect(violation).toMatch(/inside a row template/i)
  })

  test('refuses a single-mode container carrying a repeat inside a list row template', () => {
    const [violation] = collectPageBindingViolations(
      unboundPage([
        {
          type: 'container',
          dataSource: { table: 'trips' },
          children: [stepRail({ dataSource: ownTrip })],
        },
      ])
    )
    expect(violation).toMatch(/inside a row template/i)
  })

  test('still refuses a repeat under a list-mode container on an unbound page, naming the positions', () => {
    const [violation] = collectPageBindingViolations(
      unboundPage([
        { type: 'container', dataSource: { table: 'trips', mode: 'list' }, children: [stepRail()] },
      ])
    )
    expect(violation).toContain('collection')
    expect(violation).not.toMatch(/inside a row template/i)
  })

  test('accepts visibility.item under a repeat on a collection page and under a single-mode container', () => {
    const gated = {
      type: 'container',
      repeat: { record: 'legs', as: 'leg' },
      children: [
        { type: 'text', content: '$leg.to', visibility: { item: { field: 'to', eq: 'Paris' } } },
      ],
    }
    expect(collectPageBindingViolations(collectionPage([gated]))).toEqual([])
    expect(collectPageBindingViolations(unboundPage([{ ...gated, dataSource: ownTrip }]))).toEqual(
      []
    )
  })
})

// ---------------------------------------------------------------------------
// `visibility.item`, the per-element gate
// ---------------------------------------------------------------------------

const itemGated = (item: Record<string, unknown>) => ({
  type: 'container',
  repeat: { record: 'legs', as: 'leg' },
  children: [{ type: 'text', content: '$leg.from', visibility: { item } }],
})

describe('collectPageBindingViolations — visibility.item', () => {
  test('accepts an item gate under a repeat on a page bound to one record', () => {
    // THE POSITIVE CONTROL for every refusal below.
    expect(
      collectPageBindingViolations(boundPage([itemGated({ field: 'from', eq: 'Lyon' })], dbBinding))
    ).toEqual([])
  })

  test('refuses an item gate with no repeat around it', () => {
    const [violation] = collectPageBindingViolations(
      boundPage(
        [{ type: 'text', content: 'Lyon', visibility: { item: { field: 'from', eq: 'Lyon' } } }],
        dbBinding
      )
    )
    expect(violation).toContain('`visibility.item`')
    expect(violation).toContain('outside any `repeat`')
  })

  test('refuses an item gate in a record-bound drawer, whose copies the browser builds', () => {
    const [violation] = collectPageBindingViolations(
      drawerSlot([itemGated({ field: 'from', eq: 'Lyon' })])
    )
    expect(violation).toContain('`visibility.item`')
    expect(violation).toContain('record-bound drawer')
  })

  test('refuses an item gate with a field but no operator', () => {
    const [violation] = collectPageBindingViolations(
      boundPage([itemGated({ field: 'from' })], dbBinding)
    )
    expect(violation).toContain('no operator')
  })
})

describe('inlineSvgSourceViolations', () => {
  test.each(['src', 'srcDark', 'srcset'])('refuses inlineSvg beside props.%s', (key) => {
    const [violation] = inlineSvgSourceViolations(
      [{ type: 'image', inlineSvg: '/a.svg', props: { alt: 'A', [key]: '/b.svg' } }],
      'page "plans"'
    )
    expect(violation).toContain('page "plans"')
    expect(violation).toContain('inlineSvg "/a.svg"')
    expect(violation).toContain(`props.${key}`)
  })

  test('refuses inlineSvg beside a language’s own props.src', () => {
    const [violation] = inlineSvgSourceViolations(
      [{ type: 'image', inlineSvg: '/a.svg', i18n: { fr: { props: { src: '/fr.svg' } } } }],
      'page "plans"'
    )
    expect(violation).toContain('props.src')
  })

  test('a node naming one or the other is fine', () => {
    expect(
      inlineSvgSourceViolations(
        [
          { type: 'image', inlineSvg: '/a.svg', props: { alt: 'A', width: 10 } },
          { type: 'image', inlineSvg: '/a.svg' },
          { type: 'image', props: { src: '/b.svg', srcDark: '/c.svg' } },
        ],
        'page "plans"'
      )
    ).toEqual([])
  })
})

describe('inlineSvgLiteralViolations', () => {
  test('refuses a token in a slot the schema leaves open, quoting it', () => {
    const image = { type: 'image', inlineSvg: '$record.plan' }
    const [violation] = inlineSvgLiteralViolations({
      pages: [{ components: [{ type: 'container', responsive: { md: { children: [image] } } }] }],
    })
    expect(violation).toContain('inlineSvg "$record.plan"')
  })

  test('accepts a literal path and a template input', () => {
    expect(
      inlineSvgLiteralViolations({
        pages: [{ components: [{ type: 'image', inlineSvg: '/a.svg' }] }],
        components: [{ name: 'c', type: 'image', inlineSvg: '$plan' }],
      })
    ).toEqual([])
    expect(inlineSvgLiteralViolations(undefined)).toEqual([])
  })
})
