/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Schema } from 'effect'
import {
  ComponentTemplateNameSchema,
  ComponentTemplateSchema,
  RESERVED_TEMPLATE_INPUT_NAMES,
  TemplateInputsSchema,
} from './component'

describe('ComponentTemplateNameSchema', () => {
  test('should accept kebab-case names', () => {
    // GIVEN: Valid kebab-case component template names
    const names = ['icon-badge', 'section-header', 'feature-card', 'cta-button-2']

    // WHEN: Schema validation is performed on each
    const results = names.map((name) => Schema.decodeSync(ComponentTemplateNameSchema)(name))

    // THEN: All names should be accepted
    expect(results).toEqual(names)
  })

  test('should accept names starting with lowercase letter', () => {
    // GIVEN: Name starting with lowercase
    const name = 'button'

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentTemplateNameSchema)(name)

    // THEN: Name should be accepted
    expect(result).toBe('button')
  })

  test('should accept names with numbers', () => {
    // GIVEN: Component template names with numbers
    const names = ['component1', 'section-2', 'card-3']

    // WHEN: Schema validation is performed on each
    const results = names.map((name) => Schema.decodeSync(ComponentTemplateNameSchema)(name))

    // THEN: All names should be accepted
    expect(results).toEqual(names)
  })

  test('should reject names starting with uppercase', () => {
    // GIVEN: Name starting with uppercase
    const name = 'IconBadge'

    // WHEN: Schema validation is performed
    // THEN: Name should be rejected
    expect(() => Schema.decodeSync(ComponentTemplateNameSchema)(name)).toThrow()
  })

  test('should reject names with underscores', () => {
    // GIVEN: Name with underscores
    const name = 'icon_badge'

    // WHEN: Schema validation is performed
    // THEN: Name should be rejected (only hyphens allowed)
    expect(() => Schema.decodeSync(ComponentTemplateNameSchema)(name)).toThrow()
  })

  test('should reject names starting with number', () => {
    // GIVEN: Name starting with number
    const name = '2-columns'

    // WHEN: Schema validation is performed
    // THEN: Name should be rejected
    expect(() => Schema.decodeSync(ComponentTemplateNameSchema)(name)).toThrow()
  })

  test('should reject names with spaces', () => {
    // GIVEN: Name with spaces
    const name = 'section header'

    // WHEN: Schema validation is performed
    // THEN: Name should be rejected
    expect(() => Schema.decodeSync(ComponentTemplateNameSchema)(name)).toThrow()
  })

  test('should reject empty string', () => {
    // GIVEN: Empty name
    const name = ''

    // WHEN: Schema validation is performed
    // THEN: Empty name should be rejected
    expect(() => Schema.decodeSync(ComponentTemplateNameSchema)(name)).toThrow()
  })
})

describe('ComponentTemplateSchema', () => {
  test('should accept component template with only required properties', () => {
    // GIVEN: Minimal component template with name and type
    const template = {
      name: 'simple-component',
      type: 'container',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentTemplateSchema)(template)

    // THEN: Component template should be accepted
    expect(result.name).toBe('simple-component')
    expect(result.type).toBe('container')
    expect(result.props).toBeUndefined()
    expect(result.children).toBeUndefined()
    expect(result.content).toBeUndefined()
  })

  test('should accept component template with type variations', () => {
    // GIVEN: Component templates with different types
    const types = ['container', 'flex', 'grid', 'card', 'text', 'button'] as const

    // WHEN: Schema validation is performed on each
    const results = types.map((type) =>
      Schema.decodeSync(ComponentTemplateSchema)({ name: 'test', type })
    )

    // THEN: All types should be accepted
    expect(results.map((r) => r.type)).toEqual([...types])
  })

  test('should accept component template with props', () => {
    // GIVEN: Component template with props containing variable placeholders
    const template = {
      name: 'styled-box',
      type: 'container',
      props: {
        className: 'box-$variant',
        id: '$boxId',
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentTemplateSchema)(template)

    // THEN: Component template with props should be accepted
    expect(result.props?.className).toBe('box-$variant')
    expect(result.props?.id).toBe('$boxId')
  })

  test('should accept component template with children', () => {
    // GIVEN: Component template with nested children
    const template = {
      name: 'card-header',
      type: 'container',
      children: [
        {
          type: 'text',
          props: { level: 'h3' },
          content: '$title',
        },
        {
          type: 'text',
          props: { level: 'p' },
          content: '$subtitle',
        },
      ],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentTemplateSchema)(template)

    // THEN: Component template with children should be accepted
    expect(result.children).toHaveLength(2)
    expect(result.children?.[0]?.type).toBe('text')
    expect(result.children?.[1]?.type).toBe('text')
  })

  test('should accept component template with content', () => {
    // GIVEN: Component template with text content (span supports contentFields)
    const template = {
      name: 'alert-message',
      type: 'text',
      element: 'span',
      content: '$message',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentTemplateSchema)(template)

    // THEN: Component template with content should be accepted
    expect(result.content).toBe('$message')
  })

  test('should accept simple text component example', () => {
    // GIVEN: Simple text component template with className and content variables
    const template = {
      name: 'simple-text',
      type: 'text',
      props: {
        className: 'text-$color text-lg',
      },
      content: '$message',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentTemplateSchema)(template)

    // THEN: Component template should be accepted
    expect(result.name).toBe('simple-text')
    expect(result.type).toBe('text')
    expect(result.props?.className).toBe('text-$color text-lg')
    expect(result.content).toBe('$message')
  })

  test('should accept feature-list-item component example', () => {
    // GIVEN: Feature list item component with icon and text children
    const template = {
      name: 'feature-list-item',
      type: 'flex',
      props: {
        align: 'start',
        gap: 3,
      },
      children: [
        {
          type: 'icon',
          props: {
            name: '$icon',
            color: '$iconColor',
          },
        },
        {
          type: 'text',
          content: '$text',
        },
      ],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentTemplateSchema)(template)

    // THEN: Component template should be accepted
    expect(result.name).toBe('feature-list-item')
    expect(result.type).toBe('flex')
    expect(result.props?.align).toBe('start')
    expect(result.children).toHaveLength(2)
  })

  test('should accept component template with complete composition', () => {
    // GIVEN: Complete component template with layout, styling, and content
    const template = {
      name: 'complete-card',
      type: 'card',
      props: {
        className: 'card-$variant p-6 rounded-lg',
      },
      children: [
        {
          type: 'text',
          props: {
            level: 'h3',
            className: 'mb-2',
          },
          content: '$title',
        },
        {
          type: 'text',
          props: {
            level: 'p',
          },
          content: '$description',
        },
      ],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentTemplateSchema)(template)

    // THEN: All aspects should be accepted
    expect(result.name).toBe('complete-card')
    expect(result.type).toBe('card')
    expect(result.props?.className).toBe('card-$variant p-6 rounded-lg')
    expect(result.children).toHaveLength(2)
  })

  test('should accept icon-badge component example', () => {
    // GIVEN: Icon badge component from examples
    const template = {
      name: 'icon-badge',
      type: 'badge',
      props: {
        color: '$color',
      },
      children: [
        {
          type: 'icon',
          props: {
            name: '$icon',
            size: 4,
          },
        },
        {
          type: 'text',
          props: {
            level: 'span',
          },
          content: '$text',
        },
      ],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentTemplateSchema)(template)

    // THEN: Component template should be accepted
    expect(result.name).toBe('icon-badge')
    expect(result.type).toBe('badge')
    expect(result.props?.color).toBe('$color')
    expect(result.children).toHaveLength(2)
  })

  test('should accept section-header component example', () => {
    // GIVEN: Section header component from examples
    const template = {
      name: 'section-header',
      type: 'container',
      props: {
        className: 'text-center mb-12',
      },
      children: [
        {
          type: 'text',
          props: {
            level: 'h2',
            className: 'text-$titleColor text-4xl mb-4',
          },
          content: '$title',
        },
        {
          type: 'text',
          props: {
            level: 'p',
          },
          content: '$subtitle',
        },
      ],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentTemplateSchema)(template)

    // THEN: Component template should be accepted
    expect(result.name).toBe('section-header')
    expect(result.type).toBe('container')
    expect(result.children).toHaveLength(2)
  })

  test('should reject component template without name', () => {
    // GIVEN: Component template missing required name
    const template = {
      type: 'container',
    }

    // WHEN: Schema validation is performed
    // THEN: Component template should be rejected
    expect(() => Schema.decodeSync(ComponentTemplateSchema)(template)).toThrow()
  })

  test('should reject component template without type', () => {
    // GIVEN: Component template missing required type
    const template = {
      name: 'simple-component',
    }

    // WHEN: Schema validation is performed
    // THEN: Component template should be rejected
    expect(() => Schema.decodeSync(ComponentTemplateSchema)(template)).toThrow()
  })

  test('should reject component template with unknown type', () => {
    // GIVEN: Component template with a type not in the ComponentTypeSchema literal union
    const template = {
      name: 'bad-component',
      type: 'nonexistent-type',
    }

    // WHEN: Schema validation is performed
    // THEN: Component template should be rejected (strict type enforcement)
    expect(() => Schema.decodeSync(ComponentTemplateSchema)(template)).toThrow()
  })

  test('should accept data-table template with dataSource and columns', () => {
    // GIVEN: A data-table component template with data-binding properties
    const template = {
      name: 'users-table',
      type: 'table',
      dataSource: { table: 'users' },
      columns: [{ field: 'name', label: 'Name' }],
      pagination: { pageSize: 25 },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentTemplateSchema)(template)

    // THEN: Template with data-bound properties should be accepted
    expect(result.name).toBe('users-table')
    expect(result.type).toBe('table')
    expect(result.dataSource).toEqual({ table: 'users' })
    expect(result.columns).toHaveLength(1)
    expect(result.pagination).toEqual({ pageSize: 25 })
  })

  test('should accept kanban template with kanbanGroupBy', () => {
    // GIVEN: A kanban component template with kanban-specific properties
    const template = {
      name: 'tasks-board',
      type: 'kanban',
      dataSource: { table: 'tasks' },
      kanbanGroupBy: { field: 'status' },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentTemplateSchema)(template)

    // THEN: Template with kanban properties should be accepted
    expect(result.name).toBe('tasks-board')
    expect(result.type).toBe('kanban')
    expect(result.kanbanGroupBy).toEqual({ field: 'status' })
  })

  test('should accept chart template with chartType and series', () => {
    // GIVEN: A chart component template with chart-specific properties
    const template = {
      name: 'revenue-chart',
      type: 'chart',
      dataSource: { table: 'revenue' },
      chartType: 'bar',
      series: [{ field: 'amount', label: 'Revenue' }],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentTemplateSchema)(template)

    // THEN: Template with chart properties should be accepted
    expect(result.name).toBe('revenue-chart')
    expect(result.type).toBe('chart')
    expect(result.chartType).toBe('bar')
    expect(result.series).toHaveLength(1)
  })
})

describe('ComponentTemplateSchema — the slot', () => {
  test('should accept a template whose root is the slot', () => {
    // GIVEN: A frame template: a card around whatever the page passes
    const template = {
      name: 'panel-frame',
      type: 'card',
      props: { className: 'p-6' },
      children: '$children',
    }

    // WHEN: It is decoded
    const result = Schema.decodeSync(ComponentTemplateSchema)(template)

    // THEN: The root keeps the marker as its children
    expect(result.children).toBe('$children')
  })

  test('should accept the application shell of a signed-in space', () => {
    // GIVEN: A shell: a sidebar beside a main region that holds the slot
    const template = {
      name: 'varendouce-shell',
      type: 'flex',
      props: { className: 'min-h-screen flex flex-col lg:flex-row' },
      children: [
        {
          type: 'sidebar',
          groups: [
            { label: 'Espace', items: [{ label: 'Factures', href: '/varendouce/factures' }] },
          ],
        },
        { type: 'container', element: 'main', children: '$children' },
      ],
    }

    // WHEN: It is decoded
    const result = Schema.decodeSync(ComponentTemplateSchema)(template)

    // THEN: The main region carries the slot
    expect(result.children[1].children).toBe('$children')
  })
})

describe('ComponentTemplateSchema — render', () => {
  test('should accept a transparent template and default to a named one', () => {
    // GIVEN: The console grid as transparent furniture, and the same table with no render key
    const transparent = { name: 'console-grid', type: 'table', render: 'transparent' }
    const named = { name: 'audit-table', type: 'table' }

    // WHEN: Both are decoded
    // THEN: The render mode is kept when written, and absent otherwise
    expect(Schema.decodeSync(ComponentTemplateSchema)(transparent).render).toBe('transparent')
    expect(Schema.decodeSync(ComponentTemplateSchema)(named).render).toBeUndefined()
  })

  test('should refuse a render mode that does not exist', () => {
    // GIVEN: A template asking to be drawn "inline"
    const template = { name: 'console-grid', type: 'table', render: 'inline' }

    // WHEN / THEN: Only `named` and `transparent` are render modes
    expect(() => Schema.decodeSync(ComponentTemplateSchema)(template)).toThrow()
  })
})

describe('ComponentTemplateSchema — inputs', () => {
  test('should accept a template that names a json input where its type expects a list', () => {
    // GIVEN: The console grid, its columns and data source passed by each placement
    const template = {
      name: 'console-grid',
      type: 'table',
      render: 'transparent',
      rowActions: { display: 'menu' },
      inputs: {
        label: { kind: 'text', required: true },
        dataSource: { kind: 'json', required: true },
        columns: { kind: 'json', description: 'The grid columns, in order' },
      },
      props: { 'aria-label': '$label' },
      dataSource: '$dataSource',
      columns: '$columns',
    }

    // WHEN: It is decoded
    const result = Schema.decodeSync(ComponentTemplateSchema)(template)

    // THEN: Every field is kept as written, the tokens included
    expect(result).toMatchObject({ columns: '$columns', dataSource: '$dataSource' })
    expect(result.inputs.columns).toEqual({
      kind: 'json',
      description: 'The grid columns, in order',
    })
  })

  test('should still refuse a list field holding a token when the template declares no inputs', () => {
    // GIVEN: The same token with no inputs declared: the template keeps the
    // strict contract
    const template = { name: 'console-tabs', type: 'tabs', panels: '$panels' }

    // WHEN / THEN: A field of another shape is checked as on a page
    expect(() => Schema.decodeSync(ComponentTemplateSchema)(template)).toThrow()
  })

  test('should accept every input kind and refuse an unknown one', () => {
    // GIVEN: One input of each kind, then a kind that does not exist
    const inputs = {
      title: { kind: 'text' },
      count: { kind: 'number' },
      open: { kind: 'boolean' },
      panels: { kind: 'json', required: true },
      trail: { kind: 'slot' },
    } as const

    // WHEN / THEN: The five kinds decode, a sixth is refused
    expect(Schema.decodeSync(TemplateInputsSchema)(inputs)).toEqual(inputs)
    expect(() =>
      Schema.decodeUnknownSync(TemplateInputsSchema)({ panels: { kind: 'array' } })
    ).toThrow()
  })

  test('should refuse an input named after a binding source or a slot keyword', () => {
    // GIVEN: Every reserved name, then a name that only starts like one
    for (const name of RESERVED_TEMPLATE_INPUT_NAMES) {
      // WHEN / THEN: It would hide that source inside the template, so it is refused
      expect(
        () => Schema.decodeSync(TemplateInputsSchema)({ [name]: { kind: 'text' } }),
        name
      ).toThrow(/cannot be named/)
    }
    expect(Schema.decodeSync(TemplateInputsSchema)({ records: { kind: 'json' } })).toEqual({
      records: { kind: 'json' },
    })
  })

  test('should reserve every root a page resolves, and leave a template placeholder free', () => {
    // GIVEN: Roots the page renderer reads
    const roots = [
      'currentUser',
      'session',
      'user',
      'invitation',
      'design',
      'parent',
      'frontmatter',
      'vars',
      'collection',
      'form',
      'response',
      'env',
      'today',
      'now',
      'startOfMonth',
      'startOfNextMonth',
    ]
    // WHEN / THEN: Each is reserved, so an input can never shadow it
    for (const name of roots) expect(RESERVED_TEMPLATE_INPUT_NAMES, name).toContain(name)
    // AND: A template's own placeholder words name no binding and stay free
    for (const name of ['label', 'value']) {
      expect(Schema.decodeSync(TemplateInputsSchema)({ [name]: { kind: 'text' } })).toEqual({
        [name]: { kind: 'text' },
      })
    }
  })

  test('should refuse an input name that is not one token', () => {
    // GIVEN: Names a `$name` token could not be written as
    for (const name of ['data-source', '2columns', 'row_actions']) {
      // WHEN / THEN: Each is refused by name
      expect(
        () => Schema.decodeSync(TemplateInputsSchema)({ [name]: { kind: 'text' } }),
        name
      ).toThrow()
    }
  })
})
