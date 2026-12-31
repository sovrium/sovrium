/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Schema } from 'effect'
import { ComponentsSchema } from '.'
import type { TemplateEncoded, WithPlaceholders } from '.'

describe('ComponentsSchema', () => {
  test('should accept empty components array', () => {
    // GIVEN: Empty components array
    const components: unknown[] = []

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentsSchema)(components)

    // THEN: Empty array should be accepted
    expect(result).toEqual([])
  })

  test('should accept array with single component template', () => {
    // GIVEN: Array with one component template
    const components = [
      {
        name: 'simple-component',
        type: 'container',
      },
    ]

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentsSchema)(components)

    // THEN: Array should be accepted
    expect(result).toHaveLength(1)
    expect(result[0]?.name).toBe('simple-component')
  })

  test('should accept array with multiple component templates', () => {
    // GIVEN: Array with multiple component templates
    const components = [
      {
        name: 'icon-badge',
        type: 'badge',
      },
      {
        name: 'section-header',
        type: 'container',
      },
      {
        name: 'feature-card',
        type: 'card',
      },
    ]

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentsSchema)(components)

    // THEN: All component templates should be accepted
    expect(result).toHaveLength(3)
    expect(result[0]?.name).toBe('icon-badge')
    expect(result[1]?.name).toBe('section-header')
    expect(result[2]?.name).toBe('feature-card')
  })

  test('should accept component templates with props', () => {
    // GIVEN: Component templates with props containing variables
    const components = [
      {
        name: 'cta-button',
        type: 'button',
        props: {
          variant: '$variant',
        },
        content: '$label',
      },
    ]

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentsSchema)(components)

    // THEN: Component template with props should be accepted
    expect(result[0]?.props?.variant).toBe('$variant')
    expect(result[0]?.content).toBe('$label')
  })

  test('should accept component templates with children', () => {
    // GIVEN: Component templates with nested children
    const components = [
      {
        name: 'card-with-header',
        type: 'card',
        children: [
          {
            type: 'container',
            props: {
              className: 'card-header',
            },
            children: [
              {
                type: 'text',
                props: {
                  level: 'h3',
                },
                content: '$title',
              },
            ],
          },
        ],
      },
    ]

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentsSchema)(components)

    // THEN: Component template with children should be accepted
    expect(result[0]?.children).toHaveLength(1)
    expect(result[0]?.children?.[0]?.type).toBe('container')
  })

  test('should accept icon-badge and section-header component template examples', () => {
    // GIVEN: Example component templates from schema
    const components = [
      {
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
      },
      {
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
      },
    ]

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentsSchema)(components)

    // THEN: Both example component templates should be accepted
    expect(result).toHaveLength(2)
    expect(result[0]?.name).toBe('icon-badge')
    expect(result[1]?.name).toBe('section-header')
  })

  test('should accept component templates with various types', () => {
    // GIVEN: Component templates with different types
    const components = [
      { name: 'layout', type: 'container' },
      { name: 'row', type: 'flex' },
      { name: 'columns', type: 'grid' },
      { name: 'panel', type: 'card' },
      { name: 'heading', type: 'text' },
      { name: 'cta', type: 'button' },
    ]

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentsSchema)(components)

    // THEN: All types should be accepted
    expect(result).toHaveLength(6)
    expect(result.map((c) => c.type)).toEqual([
      'container',
      'flex',
      'grid',
      'card',
      'text',
      'button',
    ])
  })

  test('should accept component templates for DRY principle', () => {
    // GIVEN: Component template that can be reused
    const components = [
      {
        name: 'cta-button',
        type: 'button',
        props: {
          variant: '$variant',
        },
        content: '$label',
      },
    ]

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentsSchema)(components)

    // THEN: Reusable component template should be accepted
    expect(result).toHaveLength(1)
    expect(result[0]?.name).toBe('cta-button')
    expect(result[0]?.props?.variant).toBe('$variant')
  })

  test('should accept component templates as component library', () => {
    // GIVEN: Multiple component templates defining UI patterns
    const components = [
      {
        name: 'cta-button',
        type: 'button',
        content: '$label',
      },
      {
        name: 'icon-badge',
        type: 'badge',
        props: {
          color: '$color',
        },
      },
      {
        name: 'feature-card',
        type: 'card',
        children: [],
      },
    ]

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentsSchema)(components)

    // THEN: Component template library should be accepted
    expect(result).toHaveLength(3)
    expect(result.map((c) => c.name)).toEqual(['cta-button', 'icon-badge', 'feature-card'])
  })

  test('should accept component templates with complex nested structures', () => {
    // GIVEN: Component template with deeply nested children
    const components = [
      {
        name: 'card-with-header',
        type: 'card',
        children: [
          {
            type: 'container',
            props: {
              className: 'card-header',
            },
            children: [
              {
                type: 'text',
                props: {
                  level: 'h3',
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
          },
          {
            type: 'container',
            props: {
              className: 'card-body',
            },
            content: '$bodyText',
          },
        ],
      },
    ]

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentsSchema)(components)

    // THEN: Complex nested structure should be accepted
    expect(result[0]?.children).toHaveLength(2)
    expect(result[0]?.children?.[0]?.children).toHaveLength(2)
  })

  test('should reject component templates with duplicate names', () => {
    // GIVEN: Components array with duplicate component names
    const components = [
      {
        name: 'duplicate-name',
        type: 'container',
      },
      {
        name: 'duplicate-name',
        type: 'text',
        element: 'span',
      },
    ]

    // WHEN: Schema validation is performed
    // THEN: Validation should fail with uniqueness error
    expect(() => {
      Schema.decodeSync(ComponentsSchema)(components)
    }).toThrow(/unique/i)
  })

  test('should accept component templates with unique names', () => {
    // GIVEN: Components array with unique names
    const components = [
      {
        name: 'component-1',
        type: 'container',
      },
      {
        name: 'component-2',
        type: 'text',
        element: 'span',
      },
    ]

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentsSchema)(components)

    // THEN: All component templates should be accepted
    expect(result).toHaveLength(2)
    expect(result[0]?.name).toBe('component-1')
    expect(result[1]?.name).toBe('component-2')
  })
})

/**
 * `TemplateEncoded` is a TYPE: its cases are checked by the compiler, and the
 * `@ts-expect-error` lines are the negative cases — each one fails the
 * typecheck the moment the type stops refusing it. The runtime assertions only
 * keep the values in use, and decode them where the decoder accepts them.
 */
describe('TemplateEncoded', () => {
  test('admits an input placeholder where a list or an object belongs', () => {
    // GIVEN: a template writing `$panels` where `tabs` expects a list of panels,
    // and `$children` as its slot
    const tabs = {
      name: 'section-tabs',
      type: 'tabs',
      inputs: { panels: { kind: 'json', required: true }, defaultTab: { kind: 'text' } },
      tabsVariant: 'line',
      defaultTab: '$defaultTab',
      panels: '$panels',
      props: { 'aria-label': '$label' },
      children: '$children',
    } satisfies TemplateEncoded

    // WHEN: the template is decoded as one entry of `components`
    const [decoded] = Schema.decodeSync(ComponentsSchema)([tabs])

    // THEN: the placeholders survive as written, for the placement to fill
    expect(decoded.panels).toBe('$panels')
    expect(decoded.children).toBe('$children')
  })

  test('types the nodes inside a template, at any depth', () => {
    // GIVEN: a card whose children are typed nodes and text, one carrying a placeholder
    const card = {
      name: 'facts-card',
      type: 'card',
      inputs: { title: { kind: 'text', required: true } },
      children: [
        { type: 'text', element: 'h2', content: '$title' },
        { type: 'icon', props: { name: 'database', size: 4 } },
        'Plain text child',
      ],
    } satisfies TemplateEncoded

    // THEN: it decodes
    expect(Schema.decodeSync(ComponentsSchema)([card])).toHaveLength(1)
  })

  test('still refuses what is wrong without a placeholder', () => {
    const refusals: readonly TemplateEncoded[] = [
      // A number where `tabs` expects a list of panels is not an input.
      // @ts-expect-error -- `panels` takes a list or a `$name`, never a number
      { name: 'bad-panels', type: 'tabs', panels: 42 },
      // A string not written `$name` is a value of the wrong shape, not an input.
      // @ts-expect-error -- `panels` takes a list or a `$name`, never a bare string
      { name: 'bad-panels-text', type: 'tabs', panels: 'panels' },
      // A literal outside the declared set.
      // @ts-expect-error -- `tabsVariant` is 'default' or 'line'
      { name: 'bad-variant', type: 'tabs', tabsVariant: 'zigzag' },
      // A misspelt key.
      // @ts-expect-error -- `tabVariant` is not a key of `tabs`
      { name: 'bad-key', type: 'tabs', tabVariant: 'line' },
      // `children` on a type that takes none.
      // @ts-expect-error -- an `icon` is not a container
      { name: 'bad-children', type: 'icon', children: [] },
      // A template without its name.
      // @ts-expect-error -- `name` is required
      { type: 'tabs' },
      // A node nested inside, wrong in the same way.
      // @ts-expect-error -- the nested `tabs` refuses a number for `panels`
      { name: 'bad-nested', type: 'card', children: [{ type: 'tabs', panels: 42 }] },
    ]

    expect(refusals).toHaveLength(7)
  })

  test('WithPlaceholders admits `$name` at every value position, and only there', () => {
    type Shape = { readonly columns: readonly { readonly field: string }[]; readonly size: 1 | 2 }

    const whole: WithPlaceholders<Shape> = '$shape'
    const list: WithPlaceholders<Shape> = { columns: '$columns', size: 1 }
    const item: WithPlaceholders<Shape> = { columns: ['$first', { field: 'name' }], size: '$size' }
    // @ts-expect-error -- `size` takes 1, 2 or a `$name`
    const wrong: WithPlaceholders<Shape> = { columns: [], size: 3 }

    expect([whole, list, item, wrong]).toHaveLength(4)
  })
})
