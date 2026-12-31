/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Schema } from 'effect'
import {
  ComponentTypeSchema,
  ComponentSchema,
  PageComponentItemSchema,
  PageComponentsSchema,
  type ComponentOfType,
  type ComponentType,
  type PageComponentItem,
  type TypedComponent,
} from '.'

/** The branch `type` names; any other branch fails the test. */
const ofType = <K extends ComponentType>(
  component: TypedComponent,
  type: K
): ComponentOfType<K> => {
  if (component.type !== type) throw new Error(`expected a ${type}, got ${component.type}`)
  return component as ComponentOfType<K>
}

/** The direct component a tree entry holds; a reference or a text entry fails the test. */
const direct = (item: PageComponentItem | string | undefined): TypedComponent => {
  if (typeof item !== 'object' || !('type' in item)) throw new Error('expected a direct component')
  return item
}

/** The `$ref` reference a tree entry holds; anything else fails the test. */
const reference = (item: PageComponentItem | undefined) => {
  if (item === undefined || !('$ref' in item)) throw new Error('expected a $ref reference')
  return item
}

const firstChild = (component: TypedComponent): TypedComponent => direct(component.children?.[0])

describe('ComponentTypeSchema', () => {
  test('should accept all layout component types', () => {
    // GIVEN: Layout component types
    const layoutTypes = ['container', 'flex', 'grid', 'card'] as const

    // WHEN: Schema validation is performed on each
    const results = layoutTypes.map((type) => Schema.decodeSync(ComponentTypeSchema)(type))

    // THEN: All layout types should be accepted
    expect(results).toEqual([...layoutTypes])
  })

  test('should accept all content component types', () => {
    // GIVEN: Content component types
    const contentTypes = ['text', 'icon', 'image', 'customHTML'] as const

    // WHEN: Schema validation is performed on each
    const results = contentTypes.map((type) => Schema.decodeSync(ComponentTypeSchema)(type))

    // THEN: All content types should be accepted
    expect(results).toEqual([...contentTypes])
  })

  test('should accept all interactive component types', () => {
    // GIVEN: Interactive component types
    const interactiveTypes = ['button', 'link', 'accordion'] as const

    // WHEN: Schema validation is performed on each
    const results = interactiveTypes.map((type) => Schema.decodeSync(ComponentTypeSchema)(type))

    // THEN: All interactive types should be accepted
    expect(results).toEqual([...interactiveTypes])
  })

  test('should accept all grouping component types', () => {
    // GIVEN: Grouping component types
    const groupingTypes = ['card', 'badge', 'timeline'] as const

    // WHEN: Schema validation is performed on each
    const results = groupingTypes.map((type) => Schema.decodeSync(ComponentTypeSchema)(type))

    // THEN: All grouping types should be accepted
    expect(results).toEqual([...groupingTypes])
  })

  test('should accept all media component types', () => {
    // GIVEN: Media component types
    const mediaTypes = ['video', 'audio', 'iframe'] as const

    // WHEN: Schema validation is performed on each
    const results = mediaTypes.map((type) => Schema.decodeSync(ComponentTypeSchema)(type))

    // THEN: All media types should be accepted
    expect(results).toEqual([...mediaTypes])
  })

  test('should accept all form component types', () => {
    // GIVEN: Form component types
    const formTypes = ['form', 'input'] as const

    // WHEN: Schema validation is performed on each
    const results = formTypes.map((type) => Schema.decodeSync(ComponentTypeSchema)(type))

    // THEN: All form types should be accepted
    expect(results).toEqual([...formTypes])
  })

  test('should reject invalid component type', () => {
    // GIVEN: Invalid component type
    const componentType = 'invalid'

    // WHEN: Schema validation is performed
    // THEN: Should be rejected
    expect(() => Schema.decodeUnknownSync(ComponentTypeSchema)(componentType)).toThrow()
  })
})

describe('ComponentSchema', () => {
  test('should accept component with type only', () => {
    // GIVEN: Minimal component with only type
    const component = {
      type: 'container',
      element: 'section',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentSchema)(component)

    // THEN: Component should be accepted
    expect(result.type).toBe('container')
  })

  test('should accept component with type and props', () => {
    // GIVEN: Component with props
    const component = {
      type: 'container',
      element: 'section',
      props: {
        id: 'hero',
        className: 'min-h-screen',
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentSchema)(component)

    // THEN: Component with props should be accepted
    expect(result.type).toBe('container')
    expect(result.props?.id).toBe('hero')
    expect(result.props?.className).toBe('min-h-screen')
  })

  test('should accept component with content', () => {
    // GIVEN: Text component with content
    const component = {
      type: 'text',
      content: 'Welcome to our platform',
    }

    // WHEN: Schema validation is performed
    const result = ofType(Schema.decodeSync(ComponentSchema)(component), 'text')

    // THEN: Component with content should be accepted
    expect(result.type).toBe('text')
    expect(result.content).toBe('Welcome to our platform')
  })

  test('should accept component with interactions', () => {
    // GIVEN: Component with hover interaction
    const component = {
      type: 'button',
      interactions: {
        hover: {
          transform: 'scale(1.05)',
          duration: '200ms',
        },
      },
    }

    // WHEN: Schema validation is performed
    const result = ofType(Schema.decodeSync(ComponentSchema)(component), 'button')

    // THEN: Component with interactions should be accepted
    expect(result.type).toBe('button')
    expect(result.interactions?.hover?.transform).toBe('scale(1.05)')
  })

  test('should accept component with responsive overrides', () => {
    // GIVEN: Component with responsive breakpoints
    const component = {
      type: 'container',
      element: 'section',
      props: {
        className: 'bg-white',
      },
      responsive: {
        md: {
          props: {
            className: 'bg-gray-100',
          },
        },
      },
    }

    // WHEN: Schema validation is performed
    const result = ofType(Schema.decodeSync(ComponentSchema)(component), 'container')

    // THEN: Component with responsive should be accepted
    expect(result.type).toBe('container')
    expect(result.responsive?.md?.props?.className).toBe('bg-gray-100')
  })

  test('should accept component with nested children', () => {
    // GIVEN: Component with children array
    const component = {
      type: 'container',
      element: 'section',
      children: [
        {
          type: 'text',
          content: 'Hello',
        },
      ],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentSchema)(component)

    // THEN: Component with children should be accepted
    expect(result.type).toBe('container')
    expect(result.children).toBeDefined()
    expect(result.children?.length).toBe(1)
  })

  test('should accept a context menu with the children it is attached to', () => {
    // GIVEN: A context menu whose children are the region a right click opens it over
    const component = {
      type: 'context-menu',
      menuItems: [{ label: 'Rename' }, { label: 'Delete' }],
      children: [{ type: 'card', children: [{ type: 'text', content: 'quarterly-report.pdf' }] }],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentSchema)(component)

    // THEN: The children are kept, beside the menu items
    expect(result.type).toBe('context-menu')
    expect(result.children?.length).toBe(1)
    expect(firstChild(result).type).toBe('card')
  })

  test('should accept deeply nested component structure', () => {
    // GIVEN: Deeply nested component tree
    const component = {
      type: 'container',
      element: 'section',
      props: {
        id: 'hero',
        className: 'min-h-screen',
      },
      children: [
        {
          type: 'container',
          props: {
            maxWidth: 'max-w-7xl',
          },
          children: [
            {
              type: 'flex',
              props: {
                direction: 'column',
              },
              children: [
                {
                  type: 'text',
                  element: 'h1',
                  content: 'Welcome',
                },
              ],
            },
          ],
        },
      ],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentSchema)(component)

    // THEN: Deeply nested structure should be accepted
    expect(result.type).toBe('container')
    expect(firstChild(result).type).toBe('container')
    expect(firstChild(firstChild(result)).type).toBe('flex')
    expect(firstChild(firstChild(firstChild(result))).type).toBe('text')
    expect(ofType(firstChild(firstChild(firstChild(result))), 'text').content).toBe('Welcome')
  })

  test('should accept component with visibility', () => {
    // GIVEN: Component visible only to authenticated users
    const component = {
      type: 'container',
      element: 'section',
      visibility: {
        when: 'authenticated',
      },
    }

    // WHEN: Schema validation is performed
    const result = ofType(Schema.decodeSync(ComponentSchema)(component), 'container')

    // THEN: Component with visibility should be accepted
    expect(result.type).toBe('container')
    expect(result.visibility?.when).toBe('authenticated')
  })

  test('should accept component with role-based visibility', () => {
    // GIVEN: Component visible only to admins
    const component = {
      type: 'button',
      content: 'Admin Action',
      visibility: {
        when: 'authenticated',
        roles: ['admin'],
      },
    }

    // WHEN: Schema validation is performed
    const result = ofType(Schema.decodeSync(ComponentSchema)(component), 'button')

    // THEN: Role-based visibility should be accepted
    expect(result.visibility?.roles).toEqual(['admin'])
  })

  test('should accept component with dataSource', () => {
    // GIVEN: Data-bound component with table data binding
    const component = {
      type: 'table',
      dataSource: {
        table: 'posts',
        mode: 'list',
        filter: [{ field: 'status', operator: 'eq', value: 'published' }],
        sort: [{ field: 'createdAt', direction: 'desc' }],
        pagination: {
          pageSize: 10,
          style: 'numbered',
        },
      },
    }

    // WHEN: Schema validation is performed
    const result = ofType(Schema.decodeSync(ComponentSchema)(component), 'table')

    // THEN: DataSource should be accepted
    const { dataSource } = result
    if (dataSource === undefined || !('table' in dataSource)) {
      throw new Error('expected a table data source')
    }
    expect(dataSource.table).toBe('posts')
    expect(dataSource.filter).toHaveLength(1)
    expect(dataSource.pagination?.pageSize).toBe(10)
  })

  test('should accept component with auth action', () => {
    // GIVEN: Form component with login action
    const component = {
      type: 'form',
      action: {
        type: 'auth',
        method: 'login',
        strategy: 'email',
        onSuccess: {
          navigate: '/dashboard',
          toast: { message: 'Welcome!', variant: 'success' },
        },
      },
    }

    // WHEN: Schema validation is performed
    const result = ofType(Schema.decodeSync(ComponentSchema)(component), 'form')

    // THEN: Auth action should be accepted
    const { action } = result
    if (action === undefined || !('type' in action) || action.type !== 'auth') {
      throw new Error('expected an auth action')
    }
    expect(action.type).toBe('auth')
    expect(action.method).toBe('login')
    expect(action.onSuccess?.navigate).toBe('/dashboard')
  })

  test('should accept component with crud action', () => {
    // GIVEN: Form component with create action
    const component = {
      type: 'form',
      action: {
        type: 'crud',
        operation: 'create',
        table: 'posts',
        onSuccess: {
          toast: { message: 'Post created!', variant: 'success' },
        },
      },
    }

    // WHEN: Schema validation is performed
    const result = ofType(Schema.decodeSync(ComponentSchema)(component), 'form')

    // THEN: CRUD action should be accepted
    const { action } = result
    if (action === undefined || !('type' in action) || action.type !== 'crud') {
      throw new Error('expected a crud action')
    }
    expect(action.type).toBe('crud')
    expect(action.operation).toBe('create')
    expect(action.table).toBe('posts')
  })

  test('should accept component with all properties configured', () => {
    // GIVEN: Complete component configuration (container supports all shared modules)
    const component = {
      type: 'container',
      props: {
        id: 'page-opener',
        className: 'min-h-screen bg-gradient',
      },
      children: [
        {
          type: 'text',
          props: {
            level: 'h1',
          },
          content: 'Welcome',
        },
      ],
      interactions: {
        entrance: {
          animation: 'fadeIn',
        },
      },
      responsive: {
        md: {
          props: {
            className: 'min-h-screen bg-gradient-2xl',
          },
        },
      },
    }

    // WHEN: Schema validation is performed
    const result = ofType(Schema.decodeSync(ComponentSchema)(component), 'container')

    // THEN: All properties should be accepted
    expect(result.type).toBe('container')
    expect(result.props?.id).toBe('page-opener')
    expect(result.children?.length).toBe(1)
    expect(result.interactions?.entrance?.animation).toBe('fadeIn')
    expect(result.responsive?.md?.props?.className).toBe('min-h-screen bg-gradient-2xl')
  })
})

describe('PageComponentItemSchema', () => {
  test('should accept direct component definition', () => {
    // GIVEN: Direct component
    const sectionItem = {
      type: 'container',
      element: 'section',
      props: {
        id: 'hero',
      },
      children: [
        {
          type: 'text',
          content: 'Welcome',
        },
      ],
    }

    // WHEN: Schema validation is performed
    const result = direct(Schema.decodeSync(PageComponentItemSchema)(sectionItem))

    // THEN: Direct component should be accepted
    expect(result.type).toBe('container')
  })

  test('should accept component reference', () => {
    // GIVEN: Component reference
    const sectionItem = {
      $ref: 'section-header',
      vars: {
        title: 'Our Features',
        subtitle: 'Everything you need',
      },
    }

    // WHEN: Schema validation is performed
    const result = reference(Schema.decodeSync(PageComponentItemSchema)(sectionItem))

    // THEN: Component reference should be accepted
    expect(result.$ref).toBe('section-header')
    expect(result.vars?.title).toBe('Our Features')
  })
})

describe('PageComponentsSchema', () => {
  test('should accept array of direct components', () => {
    // GIVEN: Array of components
    const sections = [
      {
        type: 'container',
        element: 'section',
        props: {
          id: 'hero',
        },
        children: [
          {
            type: 'text',
            content: 'Welcome',
          },
        ],
      },
      {
        type: 'container',
        element: 'section',
        props: {
          id: 'features',
        },
      },
    ]

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(PageComponentsSchema)(sections)

    // THEN: Array of components should be accepted
    expect(result.length).toBe(2)
    expect(direct(result[0]).type).toBe('container')
    expect(direct(result[1]).type).toBe('container')
  })

  test('should accept array of component references', () => {
    // GIVEN: Array of component references
    const sections = [
      {
        $ref: 'section-header',
        vars: {
          title: 'Welcome',
        },
      },
      {
        $ref: 'section-features',
        vars: {
          title: 'Features',
        },
      },
    ]

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(PageComponentsSchema)(sections)

    // THEN: Array of component references should be accepted
    expect(result.length).toBe(2)
    expect(reference(result[0]).$ref).toBe('section-header')
    expect(reference(result[1]).$ref).toBe('section-features')
  })

  test('should accept mixed array of components and component references', () => {
    // GIVEN: Mixed array
    const sections = [
      {
        type: 'container',
        element: 'section',
        props: {
          id: 'hero',
        },
        children: [
          {
            type: 'text',
            content: 'Welcome',
          },
        ],
      },
      {
        $ref: 'section-header',
        vars: {
          title: 'Our Features',
          subtitle: 'Everything you need to succeed',
        },
      },
    ]

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(PageComponentsSchema)(sections)

    // THEN: Mixed array should be accepted
    expect(result.length).toBe(2)
    expect(direct(result[0]).type).toBe('container')
    expect(reference(result[1]).$ref).toBe('section-header')
  })

  test('should accept empty sections array', () => {
    // GIVEN: Empty sections
    const sections: unknown[] = []

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(PageComponentsSchema)(sections)

    // THEN: Empty array should be accepted
    expect(result).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// TypedComponent — the closed replacement for `Component`
// ---------------------------------------------------------------------------

/**
 * `Component` is `any`, so `component.thisKeyDoesNotExistAnywhere` compiles and
 * every copy-paste drift between a component's schema and its decoder is
 * invisible. {@link TypedComponent} is the closed shape that ends that, derived
 * mechanically from the same `allComponents` tuple the decoder iterates.
 *
 * These are COMPILE-TIME assertions. They carry no runtime expectations worth
 * writing, and asserting them at runtime would prove nothing about the type —
 * so the check is the `@ts-expect-error` directives themselves, verified by
 * `bun run typecheck`. An `@ts-expect-error` that stops being an error is
 * itself reported (TS2578), so these fail in BOTH directions: if the guard
 * stops catching unknown keys, or if a legitimate key stops resolving.
 *
 * Declared at module scope rather than inside the test because it is checked by
 * `tsc`, not by the runner, so it captures nothing — which is exactly what
 * `unicorn/consistent-function-scoping` refuses to let an inner function do.
 */
function assertTypedComponentIsClosed(c: TypedComponent): void {
  // The discriminant resolves on every branch.
  const type: string = c.type
  void type

  // Narrowing by `type` exposes that branch's own keys.
  if (c.type === 'table') {
    void c.columns
    void c.rowColorField
    void c.autoSave
    void c.i18n
    void c.props
    void c.responsive
    void c.visibility
  }

  // Container types carry the injected `children`.
  if (c.type === 'container') void c.children

  // THE GUARD: a key that exists on no component must not compile.
  // @ts-expect-error - unknown component key
  void c.thisKeyDoesNotExistAnywhere

  // A key the table component does not carry must not compile on its branch: a
  // table does not switch view types, so it has no `views`.
  if (c.type === 'table') {
    // @ts-expect-error - the table component has no `views` key
    void c.views
  }

  // A REAL key read WITHOUT narrowing must not compile either.
  // @ts-expect-error - `columns` exists only on the branches that declare it
  void c.columns
}

describe('TypedComponent', () => {
  test('rejects unknown keys and resolves real ones (compile-time)', () => {
    // The assertion is the pair of `@ts-expect-error` directives above, checked
    // by `bun run typecheck`. This body only anchors them to a named test.
    expect(typeof assertTypedComponentIsClosed).toBe('function')
  })
})
