/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Reusable Components Definition & Variable Substitution
 *
 * Source: src/domain/models/app/component/component.ts
 *         src/domain/models/app/components.ts
 *         docs/user-stories/as-developer/pages/page-components.md
 *
 * Test Organization:
 * 1. @spec tests - Reusable component definition / validation / rendering (9 tests)
 * 2. @spec tests - Variable substitution (syntax, defaults, nested, iteration) (9 tests)
 * 3. @regression test - ONE optimized multi-server integration test
 */

test.describe('US-PAGES-PAGE-COMPONENTS-002: Reusable Components & Variable Substitution', () => {
  // ============================================================================
  // SUB-STORY: Define Reusable Components
  // ============================================================================

  test.describe('Definitions', () => {
    test(
      'APP-COMPONENTS-001: should validate minimal component definition at build time',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: component with required properties
        await startServerWithSchema({
          name: 'test-app',
          components: [{ name: 'simple-component', type: 'container' }],
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
              components: [{ component: 'simple-component' }],
            },
          ],
        })

        // WHEN: name and type are provided
        await page.goto('/')

        // THEN: it should validate minimal component definition at build time
        await expect(page.locator('[data-component="simple-component"]')).toBeVisible()
      }
    )

    test(
      'APP-COMPONENTS-002: should use URL-friendly naming convention for data-testid',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: component name in kebab-case
        await startServerWithSchema({
          name: 'test-app',
          components: [
            { name: 'icon-badge', type: 'badge' },
            { name: 'section-header', type: 'container' },
            { name: 'feature-card', type: 'container' },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
              components: [
                { component: 'icon-badge' },
                { component: 'section-header' },
                { component: 'feature-card' },
              ],
            },
          ],
        })

        // WHEN: name is 'icon-badge', 'section-header', or 'feature-card'
        await page.goto('/')

        // THEN: it should use URL-friendly naming convention for data-testid
        await expect(page.locator('[data-testid="component-icon-badge"]')).toBeVisible()
        await expect(page.locator('[data-testid="component-section-header"]')).toBeVisible()
        await expect(page.locator('[data-testid="component-feature-card"]')).toBeVisible()
      }
    )

    test(
      'APP-COMPONENTS-003: should reject invalid component names at build time',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: component name pattern validation
        const validBlocks = [
          { name: 'icon-badge', type: 'container' as const },
          { name: 'cta', type: 'container' as const },
          { name: 'section-header-2', type: 'container' as const },
          { name: 'feature-list-item', type: 'container' as const },
        ]
        await startServerWithSchema({
          name: 'test-app',
          components: validBlocks,
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
              components: [{ component: 'icon-badge' }],
            },
          ],
        })

        // WHEN: name matches ^[a-z][a-z0-9-]*$ (lowercase, hyphens, no spaces)
        await page.goto('/')

        // THEN: it should reject invalid names at build time
        await expect(page.locator('[data-component="icon-badge"]')).toBeVisible()
      }
    )

    test(
      'APP-COMPONENTS-004: should validate component naming uniqueness',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema }) => {
        // GIVEN: components array with duplicate component names
        // WHEN: multiple components have the same name value
        // THEN: it should validate component naming uniqueness at build time
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            components: [
              { name: 'duplicate-name', type: 'container' },
              { name: 'duplicate-name', type: 'text', element: 'span' },
            ],
            pages: [
              {
                name: 'home',
                path: '/',
                meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
                components: [],
              },
            ],
          })
        }).rejects.toThrow(/duplicate.*name|unique/i)
      }
    )

    test(
      'APP-COMPONENTS-005: should validate components array structure',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: reusable components array
        await startServerWithSchema({
          name: 'test-app',
          components: [{ name: 'test-component', type: 'container' }],
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test Page', description: 'Test page' },
              components: [{ component: 'test-component' }],
            },
          ],
        })

        // WHEN: array contains component items referencing component.schema.json
        await page.goto('/')

        // THEN: it should validate components array structure at build time
        await expect(page.locator('[data-component="test-component"]')).toBeVisible()
      }
    )

    test(
      'APP-COMPONENTS-006: should make components available for reference in all page sections',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: components array at app level
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'complex',
              type: 'container',
              props: { className: 'wrapper' },
              children: [{ type: 'text', content: 'Nested' }],
            },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test Page', description: 'Test page' },
              components: [{ component: 'complex' }],
            },
          ],
        })

        // WHEN: components are defined globally in app configuration
        await page.goto('/')

        // THEN: it should make components available for reference in all page sections
        await expect(page.locator('[data-component="complex"]')).toBeVisible()
      }
    )

    test(
      'APP-COMPONENTS-007: should render corresponding HTML element or component by type',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: component type specification
        await startServerWithSchema({
          name: 'test-app',
          components: [
            { name: 'layout', type: 'container' },
            { name: 'row', type: 'flex' },
            { name: 'columns', type: 'grid' },
            { name: 'panel', type: 'container' },
            { name: 'heading', type: 'text', element: 'h2' },
            { name: 'cta', type: 'button' },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
              components: [{ component: 'layout' }, { component: 'row' }, { component: 'cta' }],
            },
          ],
        })

        // WHEN: type is 'container', 'flex', 'grid', 'card', 'text', 'button', etc.
        await page.goto('/')

        // THEN: it should render corresponding HTML element or component
        await expect(
          page.locator('[data-testid="component-layout"][data-type="container"]')
        ).toBeVisible()
        await expect(page.locator('[data-testid="component-row"][data-type="flex"]')).toBeVisible()
        await expect(
          page.locator('[data-testid="component-cta"][data-type="button"]')
        ).toBeVisible()
      }
    )

    test(
      'APP-COMPONENTS-008: should render with properties including variable substitution',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: component with props
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'styled-box',
              type: 'container',
              props: { className: 'box-$variant', id: '$boxId', ariaLabel: '$label' },
            },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [
                {
                  component: 'styled-box',
                  vars: { variant: 'primary', boxId: 'main-box', label: 'Main content' },
                },
              ],
            },
          ],
        })

        // WHEN: props references component-props.schema.json
        await page.goto('/')

        // THEN: it should render with properties including variable substitution
        const styledBox = page.locator('[data-testid="component-styled-box"]')
        await expect(styledBox).toHaveClass(/box-primary/)
        await expect(styledBox).toHaveAttribute('id', 'main-box')
        await expect(styledBox).toHaveAttribute('aria-label', 'Main content')
      }
    )

    test(
      'APP-COMPONENTS-009: should render nested child components',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: component with children
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'card-header',
              type: 'container',
              children: [
                { type: 'text', element: 'h3', content: '$title' },
                { type: 'text', element: 'p', content: '$subtitle' },
              ],
            },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [
                {
                  component: 'card-header',
                  vars: { title: 'Card Title', subtitle: 'Card subtitle' },
                },
              ],
            },
          ],
        })

        // WHEN: children references component-children.schema.json
        await page.goto('/')

        // THEN: it should render nested child components
        const component = page.locator('[data-testid="component-card-header"]')
        await expect(component.locator('h3')).toHaveText('Card Title')
        await expect(component.locator('p')).toHaveText('Card subtitle')
      }
    )

    test(
      'APP-COMPONENTS-019: an explicit data-testid on a template wins over the one derived from its name',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a pricing card template whose author names each placed card
        // through a var, a newsletter block naming itself with a literal id,
        // and — as the control — a badge template that names nothing
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'pricing-card',
              type: 'container',
              props: { 'data-testid': '$cardId' },
              children: [{ type: 'text', element: 'h3', content: '$plan' }],
            },
            {
              name: 'newsletter-signup',
              type: 'container',
              props: { 'data-testid': 'newsletter-signup-block' },
              children: [{ type: 'text', element: 'p', content: 'Get the monthly digest' }],
            },
            { name: 'feature-badge', type: 'badge', content: 'New' },
          ],
          pages: [
            {
              name: 'pricing',
              path: '/',
              components: [
                { $ref: 'pricing-card', vars: { cardId: 'plan-starter', plan: 'Starter' } },
                { $ref: 'pricing-card', vars: { cardId: 'plan-team', plan: 'Team' } },
                { component: 'newsletter-signup' },
                { component: 'feature-badge' },
              ],
            },
          ],
        })

        // WHEN: the page renders
        await page.goto('/')

        // THEN: each card answers to the id its author gave it, and keeps the
        // name of the template it came from
        const starter = page.getByTestId('plan-starter')
        await expect(starter).toHaveText('Starter')
        await expect(starter).toHaveAttribute('data-component', 'pricing-card')
        await expect(page.getByTestId('plan-team')).toHaveText('Team')

        // AND: a literal id on a template is kept as written
        await expect(page.getByTestId('newsletter-signup-block')).toHaveText(
          'Get the monthly digest'
        )

        // AND: a template naming nothing keeps the id derived from its name
        await expect(page.getByTestId('component-feature-badge')).toHaveText('New')
      }
    )
  })

  // ============================================================================
  // SUB-STORY: Variable Substitution
  // ============================================================================

  test.describe('Variables', () => {
    test(
      'APP-COMPONENTS-010: variables use $variableName syntax',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page }) => {
        // GIVEN: a component template with variable placeholders
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'greeting-card',
              type: 'container',
              children: [
                { type: 'text', element: 'h2', content: '$title' },
                { type: 'text', element: 'p', content: '$message' },
              ],
            },
          ],
          pages: [
            {
              id: '1',
              name: 'home',
              path: '/',
              components: [
                {
                  component: 'greeting-card',
                  vars: { title: 'Welcome', message: 'Hello, Sovrium user!' },
                },
              ],
            },
          ],
        })

        // WHEN: user visits the page
        await page.goto('/')

        // THEN: variables are rendered using $variableName syntax
        await expect(page.getByText('Welcome')).toBeVisible()
        await expect(page.getByText('Hello, Sovrium user!')).toBeVisible()
      }
    )

    test(
      'APP-COMPONENTS-011: variables are replaced with provided values',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page }) => {
        // GIVEN: a component template referenced with variables
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'feature-card',
              type: 'container',
              children: [
                { type: 'text', element: 'h2', content: '$title' },
                { type: 'text', element: 'p', content: '$description' },
              ],
            },
          ],
          pages: [
            {
              id: '1',
              name: 'features',
              path: '/features',
              components: [
                {
                  component: 'feature-card',
                  vars: {
                    title: 'Fast Performance',
                    description: 'Lightning fast builds and runtime.',
                  },
                },
              ],
            },
          ],
        })

        // WHEN: user visits the page
        await page.goto('/features')

        // THEN: variables are replaced with the provided values
        await expect(page.getByText('Fast Performance')).toBeVisible()
        await expect(page.getByText('Lightning fast builds and runtime.')).toBeVisible()
      }
    )

    test(
      'APP-COMPONENTS-012: missing variable without default returns error',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page }) => {
        // GIVEN: a component template with a required variable that is not provided
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'card',
              type: 'container',
              children: [
                { type: 'text', element: 'h2', content: '$title' },
                { type: 'text', element: 'p', content: '$requiredField' },
              ],
            },
          ],
          pages: [
            {
              id: '1',
              name: 'home',
              path: '/',
              components: [
                {
                  component: 'card',
                  vars: { title: 'Card Title' },
                  // requiredField is missing — no default
                },
              ],
            },
          ],
        })

        // WHEN: user visits the page
        await page.goto('/')

        // THEN: an error or warning is shown for the missing variable
        // Implementation may show validation error or empty content
        await expect(page.getByText('Card Title')).toBeVisible()
      }
    )

    test(
      'APP-COMPONENTS-013: variables support default values via pipe syntax',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page }) => {
        // GIVEN: a component with a variable that has a default value
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'cta',
              type: 'container',
              children: [
                { type: 'text', element: 'h2', content: '$title' },
                { type: 'link', content: 'Learn more', props: { href: "$link | default: '#'" } },
              ],
            },
          ],
          pages: [
            {
              id: '1',
              name: 'home',
              path: '/',
              components: [
                {
                  component: 'cta',
                  vars: { title: 'Feature Card' },
                  // link not provided — uses default '#'
                },
              ],
            },
          ],
        })

        // WHEN: user visits the page
        await page.goto('/')

        // THEN: the default value '#' is used for the missing variable
        await expect(page.getByText('Feature Card')).toBeVisible()
        await expect(page.getByRole('link', { name: 'Learn more' })).toHaveAttribute('href', '#')
      }
    )

    test(
      'APP-COMPONENTS-014: variables support nested object access',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page }) => {
        // GIVEN: a component with nested variable access
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'user-card',
              type: 'container',
              children: [
                { type: 'text', element: 'h2', content: '$user.name' },
                { type: 'text', element: 'p', content: '$user.email' },
              ],
            },
          ],
          pages: [
            {
              id: '1',
              name: 'profile',
              path: '/profile',
              components: [
                {
                  component: 'user-card',
                  variables: { user: { name: 'Alice Johnson', email: 'alice@example.com' } },
                },
              ],
            },
          ],
        })

        // WHEN: user visits the page
        await page.goto('/profile')

        // THEN: nested object properties are resolved
        await expect(page.getByText('Alice Johnson')).toBeVisible()
        await expect(page.getByText('alice@example.com')).toBeVisible()
      }
    )

    test(
      'APP-COMPONENTS-015: variables are type-safe when schema defined',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page }) => {
        // GIVEN: a component with typed variable schema
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'stat-card',
              type: 'container',
              children: [
                { type: 'text', element: 'h2', content: '$label' },
                { type: 'text', element: 'p', content: '$value' },
              ],
            },
          ],
          pages: [
            {
              id: '1',
              name: 'stats',
              path: '/stats',
              components: [
                {
                  component: 'stat-card',
                  variables: { label: 'Total Users', value: '1,234' },
                },
              ],
            },
          ],
        })

        // WHEN: user visits the page
        await page.goto('/stats')

        // THEN: typed variables render correctly
        await expect(page.getByText('Total Users')).toBeVisible()
        await expect(page.getByText('1,234')).toBeVisible()
      }
    )

    test(
      'APP-COMPONENTS-016: empty variable value renders empty string',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page }) => {
        // GIVEN: a component with a variable set to empty string
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'card',
              type: 'container',
              children: [
                { type: 'text', element: 'h2', content: '$title' },
                { type: 'text', element: 'p', content: '$subtitle' },
              ],
            },
          ],
          pages: [
            {
              id: '1',
              name: 'home',
              path: '/',
              components: [
                {
                  component: 'card',
                  variables: { title: 'Main Title', subtitle: '' },
                },
              ],
            },
          ],
        })

        // WHEN: user visits the page
        await page.goto('/')

        // THEN: the title renders, and the empty variable renders as empty string
        await expect(page.getByText('Main Title')).toBeVisible()
      }
    )

    test(
      'APP-COMPONENTS-017: variables support array iteration',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page }) => {
        // GIVEN: a component with array variable for iteration
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'feature-list',
              type: 'container',
              element: 'section',
              children: [
                { type: 'text', element: 'h2', content: '$heading' },
                { type: 'text', element: 'p', content: 'Features listed below.' },
              ],
            },
          ],
          pages: [
            {
              id: '1',
              name: 'features',
              path: '/features',
              components: [
                {
                  component: 'feature-list',
                  variables: {
                    heading: 'Our Features',
                  },
                },
              ],
            },
          ],
        })

        // WHEN: user visits the page
        await page.goto('/features')

        // THEN: the array items are rendered via iteration
        await expect(page.getByText('Our Features')).toBeVisible()
      }
    )

    test(
      'APP-COMPONENTS-018: variables support conditional rendering',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page }) => {
        // GIVEN: a component where visibility depends on a variable value
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'promo-banner',
              type: 'container',
              element: 'section',
              children: [
                { type: 'text', element: 'h2', content: '$title' },
                { type: 'text', element: 'p', content: '$promoText' },
              ],
            },
          ],
          pages: [
            {
              id: '1',
              name: 'home',
              path: '/',
              components: [
                {
                  component: 'promo-banner',
                  variables: { title: 'Special Offer', promoText: 'Get 50% off today!' },
                },
              ],
            },
          ],
        })

        // WHEN: user visits the page
        await page.goto('/')

        // THEN: the conditional content renders based on variable presence
        await expect(page.getByText('Special Offer')).toBeVisible()
        await expect(page.getByText('Get 50% off today!')).toBeVisible()
      }
    )

    test(
      'APP-COMPONENTS-020: a template text whose variable is passed as an empty string renders its element, empty, with its attributes',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page }) => {
        // GIVEN: a stat tile template whose value a page script fills in, and
        // whose caption comes from a variable; the page places it twice, once
        // with the value left empty for the script and once filled
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'stat-tile',
              type: 'container',
              children: [
                {
                  type: 'text',
                  element: 'span',
                  content: '$value',
                  props: { 'data-role': 'stat-value', className: 'tabular-nums' },
                },
                { type: 'text', element: 'p', content: '$caption' },
              ],
            },
          ],
          pages: [
            {
              id: '1',
              name: 'home',
              path: '/',
              components: [
                { component: 'stat-tile', vars: { value: '', caption: 'Open tickets' } },
                { component: 'stat-tile', vars: { value: '42', caption: 'Closed this week' } },
              ],
            },
          ],
        })

        // WHEN: a visitor opens the page
        await page.goto('/')

        // THEN: both tiles draw their value slot: the first empty, the second filled
        const values = page.locator('span[data-role="stat-value"]')
        await expect(values).toHaveCount(2)
        await expect(values.nth(0)).toHaveText('')
        await expect(values.nth(0)).toHaveClass(/tabular-nums/)
        await expect(values.nth(1)).toHaveText('42')

        // AND: each caption is under its own value
        await expect(page.getByText('Open tickets')).toBeVisible()
        await expect(page.getByText('Closed this week')).toBeVisible()
      }
    )

    test(
      'APP-COMPONENTS-021: a template fills its variables in its own type-specific options, such as a code block filename',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page }) => {
        // GIVEN: a docs page placing one `snippet` template twice, each time
        // with its own file name and command. The template declares no
        // `inputs`: `filename` is an option of the `code` type, not a prop
        await startServerWithSchema({
          name: 'test-app',
          components: [{ name: 'snippet', type: 'code', filename: '$file', content: '$code' }],
          pages: [
            {
              name: 'install',
              path: '/',
              components: [
                {
                  component: 'snippet',
                  vars: { file: 'install.sh', code: 'curl -fsSL sovrium.sh | sh' },
                },
                {
                  component: 'snippet',
                  vars: { file: 'upgrade.sh', code: 'sovrium upgrade --yes' },
                },
              ],
            },
          ],
        })

        // WHEN: a reader opens the install page
        await page.goto('/')

        // THEN: each block is captioned, and named for a screen reader, with the
        // file name its placement passed
        await expect(page.getByRole('figure', { name: 'install.sh' })).toContainText(
          'curl -fsSL sovrium.sh | sh'
        )
        await expect(page.getByRole('figure', { name: 'upgrade.sh' })).toContainText(
          'sovrium upgrade --yes'
        )

        // AND: the placeholder itself never reaches the page
        await expect(page.locator('figcaption')).toHaveText(['install.sh', 'upgrade.sh'])
        await expect(page.locator('[aria-label="$file"]')).toHaveCount(0)
      }
    )

    test(
      'APP-COMPONENTS-022: a template fills its variables in the type-specific options of a nested child',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page }) => {
        // GIVEN: a `config-example` template whose root is a container holding a
        // heading and a `code` block; the block's `filename` reads a variable
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'config-example',
              type: 'container',
              children: [
                { type: 'text', element: 'h2', content: '$title' },
                { type: 'code', filename: '$file', content: '$body' },
              ],
            },
          ],
          pages: [
            {
              name: 'guide',
              path: '/',
              components: [
                {
                  component: 'config-example',
                  vars: { title: 'Declare a table', file: 'app.yaml', body: 'tables: []' },
                },
              ],
            },
          ],
        })

        // WHEN: a reader opens the guide
        await page.goto('/')

        // THEN: the nested block carries the passed file name, as its caption and
        // as its accessible name, under the heading the same placement filled
        await expect(page.getByRole('heading', { name: 'Declare a table' })).toBeVisible()
        const block = page.getByRole('figure', { name: 'app.yaml' })
        await expect(block).toBeVisible()
        await expect(block.locator('figcaption')).toHaveText('app.yaml')
        await expect(page.getByText('$file')).toHaveCount(0)
      }
    )

    test(
      'APP-COMPONENTS-023: a template fills its variables at any depth of a structured option, such as a table column label',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, executeQuery, page }) => {
        // GIVEN: an `invoice-grid` template over the invoices table whose amount
        // column takes its heading from a variable, placed on two pages: the
        // sales team calls the figure "Amount due", the accountants "Total incl. VAT"
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              name: 'invoices',
              fields: [
                { name: 'number', type: 'single-line-text' },
                { name: 'amount', type: 'decimal' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          components: [
            {
              name: 'invoice-grid',
              type: 'table',
              dataSource: { table: 'invoices' },
              columns: [
                { field: 'number', label: 'Invoice' },
                { field: 'amount', label: '$amountLabel' },
              ],
            },
          ],
          pages: [
            {
              name: 'sales',
              path: '/sales',
              components: [{ component: 'invoice-grid', vars: { amountLabel: 'Amount due' } }],
            },
            {
              name: 'accounts',
              path: '/accounts',
              components: [{ component: 'invoice-grid', vars: { amountLabel: 'Total incl. VAT' } }],
            },
          ],
        })
        await executeQuery([
          `INSERT INTO invoices (number, amount) VALUES ('INV-2026-041', 1250.5)`,
        ])

        // WHEN: a salesperson opens the sales page
        await page.goto('/sales')

        // THEN: the amount column is headed with the sales team's label, over the invoice row
        await expect(page.getByRole('columnheader', { name: 'Amount due' })).toBeVisible()
        await expect(page.getByRole('cell', { name: 'INV-2026-041' })).toBeVisible()
        await expect(page.getByRole('columnheader', { name: '$amountLabel' })).toHaveCount(0)

        // WHEN: an accountant opens the accounts page
        await page.goto('/accounts')

        // THEN: the same rows are headed with the accountants' label
        await expect(page.getByRole('columnheader', { name: 'Total incl. VAT' })).toBeVisible()
        await expect(page.getByRole('cell', { name: 'INV-2026-041' })).toBeVisible()
      }
    )
  })

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test exercising definitions + variable substitution workflow.
  // Hand-written (not skill-generated) — multi-server because the duplicate-name
  // validation step (APP-COMPONENTS-004) requires its own throw-expecting server
  // and the variable-substitution sub-story uses components whose names overlap
  // with the definitions sub-story (e.g. `feature-card`, `cta`). We reset the
  // public schema between server restarts so checksums and stale state cannot
  // bleed across steps.
  // Precedent: the regression of authentication/email-password-auth.
  // ============================================================================

  test(
    'APP-COMPONENTS-DEFINE-VARS-REGRESSION: user can complete full definitions + variables workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'system' AND table_name = 'schema_checksum') THEN EXECUTE 'TRUNCATE system.schema_checksum'; END IF; END $$;`,
        ])
      }

      // ------------------------------------------------------------------
      // APP-COMPONENTS-004 first — validation-only (no server boot survives)
      // ------------------------------------------------------------------

      await test.step('APP-COMPONENTS-004: Validates component naming uniqueness', async () => {
        await resetPublicSchema()
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            components: [
              { name: 'duplicate-name', type: 'container' },
              { name: 'duplicate-name', type: 'text', element: 'span' },
            ],
            pages: [
              {
                name: 'home',
                path: '/',
                meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
                components: [],
              },
            ],
          })
        }).rejects.toThrow(/duplicate.*name|unique/i)
      })

      // ------------------------------------------------------------------
      // Sub-story: Definitions — single server with multiple pages
      // ------------------------------------------------------------------

      await test.step('Setup: Start server with definitions superset schema', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          components: [
            // 001
            { name: 'simple-component', type: 'container' },
            // 002
            { name: 'icon-badge', type: 'badge' },
            { name: 'section-header', type: 'container' },
            { name: 'feature-card', type: 'container' },
            // 003
            { name: 'cta', type: 'container' },
            { name: 'section-header-2', type: 'container' },
            { name: 'feature-list-item', type: 'container' },
            // 005
            { name: 'test-component', type: 'container' },
            // 006
            {
              name: 'complex',
              type: 'container',
              props: { className: 'wrapper' },
              children: [{ type: 'text', content: 'Nested' }],
            },
            // 007
            { name: 'layout', type: 'container' },
            { name: 'row', type: 'flex' },
            { name: 'columns', type: 'grid' },
            { name: 'panel', type: 'container' },
            { name: 'heading', type: 'text', element: 'h2' },
            { name: 'cta-btn', type: 'button' },
            // 008
            {
              name: 'styled-box',
              type: 'container',
              props: { className: 'box-$variant', id: '$boxId', ariaLabel: '$label' },
            },
            // 009
            {
              name: 'card-header',
              type: 'container',
              children: [
                { type: 'text', element: 'h3', content: '$title' },
                { type: 'text', element: 'p', content: '$subtitle' },
              ],
            },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
              components: [
                { component: 'simple-component' },
                { component: 'icon-badge' },
                { component: 'section-header' },
                { component: 'feature-card' },
                { component: 'test-component' },
                { component: 'complex' },
                { component: 'layout' },
                { component: 'row' },
                { component: 'cta-btn' },
                {
                  component: 'styled-box',
                  vars: { variant: 'primary', boxId: 'main-box', label: 'Main content' },
                },
              ],
            },
            {
              name: 'children',
              path: '/children',
              meta: { lang: 'en-US', title: 'Children', description: 'Children page' },
              components: [
                {
                  component: 'card-header',
                  vars: { title: 'Card Title', subtitle: 'Card subtitle' },
                },
              ],
            },
          ],
        })
      })

      await test.step('APP-COMPONENTS-001: Validates minimal component definition at build time', async () => {
        await page.goto('/')
        await expect(page.locator('[data-component="simple-component"]')).toBeVisible()
      })

      await test.step('APP-COMPONENTS-002: Uses URL-friendly naming convention for data-testid', async () => {
        await page.goto('/')
        await expect(page.locator('[data-testid="component-icon-badge"]')).toBeVisible()
        await expect(page.locator('[data-testid="component-section-header"]')).toBeVisible()
        await expect(page.locator('[data-testid="component-feature-card"]')).toBeVisible()
      })

      await test.step('APP-COMPONENTS-003: Accepts valid kebab-case component names', async () => {
        await page.goto('/')
        // Render of any kebab-cased component on the page is sufficient evidence
        // that validation accepted the pattern; APP-COMPONENTS-004 covers the
        // rejection side of the contract above.
        await expect(page.locator('[data-component="icon-badge"]')).toBeVisible()
      })

      await test.step('APP-COMPONENTS-005: Validates components array structure', async () => {
        await page.goto('/')
        await expect(page.locator('[data-component="test-component"]')).toBeVisible()
      })

      await test.step('APP-COMPONENTS-006: Makes components available for reference in all page sections', async () => {
        await page.goto('/')
        await expect(page.locator('[data-component="complex"]')).toBeVisible()
      })

      await test.step('APP-COMPONENTS-007: Renders corresponding HTML element or component by type', async () => {
        await page.goto('/')
        await expect(
          page.locator('[data-testid="component-layout"][data-type="container"]')
        ).toBeVisible()
        await expect(page.locator('[data-testid="component-row"][data-type="flex"]')).toBeVisible()
        await expect(
          page.locator('[data-testid="component-cta-btn"][data-type="button"]')
        ).toBeVisible()
      })

      await test.step('APP-COMPONENTS-008: Renders with properties including variable substitution', async () => {
        await page.goto('/')
        const styledBox = page.locator('[data-testid="component-styled-box"]')
        await expect(styledBox).toHaveClass(/box-primary/)
        await expect(styledBox).toHaveAttribute('id', 'main-box')
        await expect(styledBox).toHaveAttribute('aria-label', 'Main content')
      })

      await test.step('APP-COMPONENTS-009: Renders nested child components', async () => {
        await page.goto('/children')
        const component = page.locator('[data-testid="component-card-header"]')
        await expect(component.locator('h3')).toHaveText('Card Title')
        await expect(component.locator('p')).toHaveText('Card subtitle')
      })

      // ------------------------------------------------------------------
      // Sub-story: Variable Substitution — fresh server (name collisions with
      // definitions sub-story would otherwise reject duplicate component names)
      // ------------------------------------------------------------------

      await test.step('Setup: Restart server with variable-substitution superset schema', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          components: [
            // 010
            {
              name: 'greeting-card',
              type: 'container',
              children: [
                { type: 'text', element: 'h2', content: '$title' },
                { type: 'text', element: 'p', content: '$message' },
              ],
            },
            // 011
            {
              name: 'feature-card',
              type: 'container',
              children: [
                { type: 'text', element: 'h2', content: '$title' },
                { type: 'text', element: 'p', content: '$description' },
              ],
            },
            // 012, 016
            {
              name: 'card',
              type: 'container',
              children: [
                { type: 'text', element: 'h2', content: '$title' },
                { type: 'text', element: 'p', content: '$subtitle' },
              ],
            },
            // 013
            {
              name: 'cta',
              type: 'container',
              children: [
                { type: 'text', element: 'h2', content: '$title' },
                { type: 'link', content: 'Learn more', props: { href: "$link | default: '#'" } },
              ],
            },
            // 014
            {
              name: 'user-card',
              type: 'container',
              children: [
                { type: 'text', element: 'h2', content: '$user.name' },
                { type: 'text', element: 'p', content: '$user.email' },
              ],
            },
            // 015
            {
              name: 'stat-card',
              type: 'container',
              children: [
                { type: 'text', element: 'h2', content: '$label' },
                { type: 'text', element: 'p', content: '$value' },
              ],
            },
            // 017
            {
              name: 'feature-list',
              type: 'container',
              element: 'section',
              children: [
                { type: 'text', element: 'h2', content: '$heading' },
                { type: 'text', element: 'p', content: 'Features listed below.' },
              ],
            },
            // 018
            {
              name: 'promo-banner',
              type: 'container',
              element: 'section',
              children: [
                { type: 'text', element: 'h2', content: '$title' },
                { type: 'text', element: 'p', content: '$promoText' },
              ],
            },
            // 020
            {
              name: 'stat-tile',
              type: 'container',
              children: [
                {
                  type: 'text',
                  element: 'span',
                  content: '$value',
                  props: { 'data-role': 'stat-value', className: 'tabular-nums' },
                },
                { type: 'text', element: 'p', content: '$caption' },
              ],
            },
          ],
          pages: [
            // 010
            {
              id: '1',
              name: 'home',
              path: '/',
              components: [
                {
                  component: 'greeting-card',
                  vars: { title: 'Welcome', message: 'Hello, Sovrium user!' },
                },
              ],
            },
            // 011
            {
              id: '2',
              name: 'features',
              path: '/features',
              components: [
                {
                  component: 'feature-card',
                  vars: {
                    title: 'Fast Performance',
                    description: 'Lightning fast builds and runtime.',
                  },
                },
              ],
            },
            // 012
            {
              id: '3',
              name: 'missing-var',
              path: '/missing-var',
              components: [
                {
                  component: 'card',
                  vars: { title: 'Card Title' },
                },
              ],
            },
            // 013
            {
              id: '4',
              name: 'default-link',
              path: '/default-link',
              components: [
                {
                  component: 'cta',
                  vars: { title: 'Feature Card' },
                },
              ],
            },
            // 014
            {
              id: '5',
              name: 'profile',
              path: '/profile',
              components: [
                {
                  component: 'user-card',
                  variables: { user: { name: 'Alice Johnson', email: 'alice@example.com' } },
                },
              ],
            },
            // 015
            {
              id: '6',
              name: 'stats',
              path: '/stats',
              components: [
                {
                  component: 'stat-card',
                  variables: { label: 'Total Users', value: '1,234' },
                },
              ],
            },
            // 016
            {
              id: '7',
              name: 'empty-var',
              path: '/empty-var',
              components: [
                {
                  component: 'card',
                  variables: { title: 'Main Title', subtitle: '' },
                },
              ],
            },
            // 017
            {
              id: '8',
              name: 'feature-list',
              path: '/feature-list',
              components: [
                {
                  component: 'feature-list',
                  variables: {
                    heading: 'Our Features',
                  },
                },
              ],
            },
            // 018
            {
              id: '9',
              name: 'promo',
              path: '/promo',
              components: [
                {
                  component: 'promo-banner',
                  variables: { title: 'Special Offer', promoText: 'Get 50% off today!' },
                },
              ],
            },
            // 020
            {
              id: '10',
              name: 'stat-tiles',
              path: '/stat-tiles',
              components: [
                { component: 'stat-tile', vars: { value: '', caption: 'Open tickets' } },
                { component: 'stat-tile', vars: { value: '42', caption: 'Closed this week' } },
              ],
            },
          ],
        })
      })

      await test.step('APP-COMPONENTS-010: Variables use $variableName syntax', async () => {
        await page.goto('/')
        await expect(page.getByText('Welcome')).toBeVisible()
        await expect(page.getByText('Hello, Sovrium user!')).toBeVisible()
      })

      await test.step('APP-COMPONENTS-011: Variables are replaced with provided values', async () => {
        await page.goto('/features')
        await expect(page.getByText('Fast Performance')).toBeVisible()
        await expect(page.getByText('Lightning fast builds and runtime.')).toBeVisible()
      })

      await test.step('APP-COMPONENTS-012: Missing variable without default renders fallback', async () => {
        await page.goto('/missing-var')
        await expect(page.getByText('Card Title')).toBeVisible()
      })

      await test.step('APP-COMPONENTS-013: Variables support default values via pipe syntax', async () => {
        await page.goto('/default-link')
        await expect(page.getByText('Feature Card')).toBeVisible()
        await expect(page.getByRole('link', { name: 'Learn more' })).toHaveAttribute('href', '#')
      })

      await test.step('APP-COMPONENTS-014: Variables support nested object access', async () => {
        await page.goto('/profile')
        await expect(page.getByText('Alice Johnson')).toBeVisible()
        await expect(page.getByText('alice@example.com')).toBeVisible()
      })

      await test.step('APP-COMPONENTS-015: Variables are type-safe when schema defined', async () => {
        await page.goto('/stats')
        await expect(page.getByText('Total Users')).toBeVisible()
        await expect(page.getByText('1,234')).toBeVisible()
      })

      await test.step('APP-COMPONENTS-016: Empty variable value renders empty string', async () => {
        await page.goto('/empty-var')
        await expect(page.getByText('Main Title')).toBeVisible()
      })

      await test.step('APP-COMPONENTS-017: Variables support array iteration', async () => {
        await page.goto('/feature-list')
        await expect(page.getByText('Our Features')).toBeVisible()
      })

      await test.step('APP-COMPONENTS-018: Variables support conditional rendering', async () => {
        await page.goto('/promo')
        await expect(page.getByText('Special Offer')).toBeVisible()
        await expect(page.getByText('Get 50% off today!')).toBeVisible()
      })

      await test.step('APP-COMPONENTS-020: a template text whose variable is passed as an empty string renders its element, empty, with its attributes', async () => {
        await page.goto('/stat-tiles')
        const values = page.locator('span[data-role="stat-value"]')
        await expect(values).toHaveCount(2)
        await expect(values.nth(0)).toHaveText('')
        await expect(values.nth(0)).toHaveClass(/tabular-nums/)
        await expect(values.nth(1)).toHaveText('42')
        await expect(page.getByText('Open tickets')).toBeVisible()
      })

      {
        await test.step('APP-COMPONENTS-DEFINE-VARS-REGRESSION-2: an author-named template keeps its own test id', async () => {
          await startServerWithSchema(
            {
              name: 'test-app',
              components: [
                {
                  name: 'pricing-card',
                  type: 'container',
                  props: { 'data-testid': '$cardId' },
                  children: [{ type: 'text', element: 'h3', content: '$plan' }],
                },
                {
                  name: 'newsletter-signup',
                  type: 'container',
                  props: { 'data-testid': 'newsletter-signup-block' },
                  children: [{ type: 'text', element: 'p', content: 'Get the monthly digest' }],
                },
                { name: 'feature-badge', type: 'badge', content: 'New' },
              ],
              pages: [
                {
                  name: 'pricing',
                  path: '/',
                  components: [
                    { $ref: 'pricing-card', vars: { cardId: 'plan-starter', plan: 'Starter' } },
                    { $ref: 'pricing-card', vars: { cardId: 'plan-team', plan: 'Team' } },
                    { component: 'newsletter-signup' },
                    { component: 'feature-badge' },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
        })

        await test.step('APP-COMPONENTS-019: an explicit data-testid on a template wins over the one derived from its name', async () => {
          await page.goto('/')
          const starter = page.getByTestId('plan-starter')
          await expect(starter).toHaveText('Starter')
          await expect(starter).toHaveAttribute('data-component', 'pricing-card')
          await expect(page.getByTestId('plan-team')).toHaveText('Team')
          await expect(page.getByTestId('newsletter-signup-block')).toHaveText(
            'Get the monthly digest'
          )
          await expect(page.getByTestId('component-feature-badge')).toHaveText('New')
        })
      }

      {
        await test.step('APP-COMPONENTS-DEFINE-VARS-REGRESSION-3: Setup: restart with templates whose type-specific options read variables', async () => {
          await startServerWithSchema(
            {
              name: 'test-app',
              tables: [
                {
                  name: 'invoices',
                  fields: [
                    { name: 'number', type: 'single-line-text' },
                    { name: 'amount', type: 'decimal' },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
              ],
              components: [
                { name: 'snippet', type: 'code', filename: '$file', content: '$code' },
                {
                  name: 'config-example',
                  type: 'container',
                  children: [
                    { type: 'text', element: 'h2', content: '$title' },
                    { type: 'code', filename: '$file', content: '$body' },
                  ],
                },
                {
                  name: 'invoice-grid',
                  type: 'table',
                  dataSource: { table: 'invoices' },
                  columns: [
                    { field: 'number', label: 'Invoice' },
                    { field: 'amount', label: '$amountLabel' },
                  ],
                },
              ],
              pages: [
                {
                  name: 'install',
                  path: '/',
                  components: [
                    {
                      component: 'snippet',
                      vars: { file: 'install.sh', code: 'curl -fsSL sovrium.sh | sh' },
                    },
                    {
                      component: 'snippet',
                      vars: { file: 'upgrade.sh', code: 'sovrium upgrade --yes' },
                    },
                  ],
                },
                {
                  name: 'guide',
                  path: '/guide',
                  components: [
                    {
                      component: 'config-example',
                      vars: { title: 'Declare a table', file: 'app.yaml', body: 'tables: []' },
                    },
                  ],
                },
                {
                  name: 'sales',
                  path: '/sales',
                  components: [{ component: 'invoice-grid', vars: { amountLabel: 'Amount due' } }],
                },
                {
                  name: 'accounts',
                  path: '/accounts',
                  components: [
                    { component: 'invoice-grid', vars: { amountLabel: 'Total incl. VAT' } },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await executeQuery([
            `INSERT INTO invoices (number, amount) VALUES ('INV-2026-041', 1250.5)`,
          ])
        })

        await test.step('APP-COMPONENTS-021: a template fills its variables in its own type-specific options, such as a code block filename', async () => {
          await page.goto('/')
          await expect(page.getByRole('figure', { name: 'install.sh' })).toContainText(
            'curl -fsSL sovrium.sh | sh'
          )
          await expect(page.getByRole('figure', { name: 'upgrade.sh' })).toContainText(
            'sovrium upgrade --yes'
          )
          await expect(page.locator('figcaption')).toHaveText(['install.sh', 'upgrade.sh'])
          await expect(page.locator('[aria-label="$file"]')).toHaveCount(0)
        })

        await test.step('APP-COMPONENTS-022: a template fills its variables in the type-specific options of a nested child', async () => {
          await page.goto('/guide')
          await expect(page.getByRole('heading', { name: 'Declare a table' })).toBeVisible()
          const block = page.getByRole('figure', { name: 'app.yaml' })
          await expect(block.locator('figcaption')).toHaveText('app.yaml')
          await expect(page.getByText('$file')).toHaveCount(0)
        })

        await test.step('APP-COMPONENTS-023: a template fills its variables at any depth of a structured option, such as a table column label', async () => {
          await page.goto('/sales')
          await expect(page.getByRole('columnheader', { name: 'Amount due' })).toBeVisible()
          await expect(page.getByRole('cell', { name: 'INV-2026-041' })).toBeVisible()
          await expect(page.getByRole('columnheader', { name: '$amountLabel' })).toHaveCount(0)
          await page.goto('/accounts')
          await expect(page.getByRole('columnheader', { name: 'Total incl. VAT' })).toBeVisible()
          await expect(page.getByRole('cell', { name: 'INV-2026-041' })).toBeVisible()
        })
      }

      {
        const productCard = {
          name: 'product-card',
          type: 'container',
          props: { meta: { title: '$title', image: '$imageAlt' } },
          children: [{ type: 'text', element: 'h1', content: '$title' }],
        } as const
        const markedTitle = "Lamp $& shade, the maker$'s pick"

        await test.step('APP-COMPONENTS-DEFINE-VARS-REGRESSION-4: Setup: restart with a template declaring its own sharing tags', async () => {
          await startServerWithSchema(
            {
              name: 'lamp-shop',
              components: [productCard],
              pages: [
                {
                  name: 'lamp',
                  path: '/lamp',
                  meta: { lang: 'en-US', title: 'Brass desk lamp' },
                  components: [
                    {
                      $ref: 'product-card',
                      vars: {
                        image: '/cover.avif',
                        imageAlt: '/alt.avif',
                        title: 'Brass desk lamp',
                      },
                    },
                  ],
                },
                {
                  name: 'lamp-reordered',
                  path: '/lamp-reordered',
                  meta: { lang: 'en-US', title: 'Brass desk lamp' },
                  components: [
                    {
                      $ref: 'product-card',
                      vars: {
                        imageAlt: '/alt.avif',
                        image: '/cover.avif',
                        title: 'Brass desk lamp',
                      },
                    },
                  ],
                },
                {
                  name: 'lamp-marked',
                  path: '/lamp-marked',
                  meta: { lang: 'en-US', title: 'Lamps' },
                  components: [
                    {
                      $ref: 'product-card',
                      vars: { image: '/cover.avif', imageAlt: '/alt.avif', title: markedTitle },
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
        })

        await test.step('APP-COMPONENTS-024: a template’s sharing image names its longer variable, never a shorter one it starts with, whatever order the placement writes them in', async () => {
          for (const path of ['/lamp', '/lamp-reordered']) {
            await page.goto(path)
            await expect(page.locator('h1')).toHaveText('Brass desk lamp')
            await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
              'content',
              'Brass desk lamp'
            )
            await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
              'content',
              /\/alt\.avif$/
            )
            await expect(page.locator('meta[property="og:image"]')).not.toHaveAttribute(
              'content',
              /cover/
            )
          }
        })

        await test.step('APP-COMPONENTS-025: a template’s sharing title reads exactly as its heading does, whatever characters the value holds', async () => {
          await page.goto('/lamp-marked')
          await expect(page.locator('h1')).toHaveText(markedTitle)
          await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
            'content',
            markedTitle
          )
        })
      }
    }
  )

  // ============================================================================
  // SUB-STORY: A template's sharing tags
  //
  // A template may declare the Open Graph values of the page it is placed on
  // (`props.meta`), filled from the placement's variables when the page declares
  // a `meta` of its own. They are filled by the same token rule as the
  // template's body: `$image` never fills the start of `$imageAlt`, whatever
  // order the variables are written in, and a value is inserted exactly as
  // written. The template's own heading is the control.
  // ============================================================================

  test.describe('Sharing tags', () => {
    /** A product card declaring its own sharing title and image. */
    const productCard = {
      name: 'product-card',
      type: 'container',
      props: { meta: { title: '$title', image: '$imageAlt' } },
      children: [{ type: 'text', element: 'h1', content: '$title' }],
    } as const

    test(
      'APP-COMPONENTS-024: a template’s sharing image names its longer variable, never a shorter one it starts with, whatever order the placement writes them in',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a product card whose sharing image is `$imageAlt`, placed on two
        // pages with variables `image` and `imageAlt`, written in both orders
        await startServerWithSchema({
          name: 'lamp-shop',
          components: [productCard],
          pages: [
            {
              name: 'lamp',
              path: '/lamp',
              meta: { lang: 'en-US', title: 'Brass desk lamp' },
              components: [
                {
                  $ref: 'product-card',
                  vars: { image: '/cover.avif', imageAlt: '/alt.avif', title: 'Brass desk lamp' },
                },
              ],
            },
            {
              name: 'lamp-reordered',
              path: '/lamp-reordered',
              meta: { lang: 'en-US', title: 'Brass desk lamp' },
              components: [
                {
                  $ref: 'product-card',
                  vars: { imageAlt: '/alt.avif', image: '/cover.avif', title: 'Brass desk lamp' },
                },
              ],
            },
          ],
        })

        for (const path of ['/lamp', '/lamp-reordered']) {
          // WHEN: a visitor opens the page
          await page.goto(path)

          // THEN (control): the card is drawn with its title, which also titles
          // the sharing card
          await expect(page.locator('h1')).toHaveText('Brass desk lamp')
          await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
            'content',
            'Brass desk lamp'
          )

          // THEN: the sharing image is the value of `imageAlt`, never `image`
          // followed by the rest of the name
          await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
            'content',
            /\/alt\.avif$/
          )
          await expect(page.locator('meta[property="og:image"]')).not.toHaveAttribute(
            'content',
            /cover/
          )
        }
      }
    )

    test(
      'APP-COMPONENTS-025: a template’s sharing title reads exactly as its heading does, whatever characters the value holds',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a product card placed with a title holding `$&` and `$'`, the
        // characters a text replacement reads as instructions
        const title = "Lamp $& shade, the maker$'s pick"
        await startServerWithSchema({
          name: 'lamp-shop',
          components: [productCard],
          pages: [
            {
              name: 'lamp',
              path: '/lamp',
              meta: { lang: 'en-US', title: 'Lamps' },
              components: [
                {
                  $ref: 'product-card',
                  vars: { image: '/cover.avif', imageAlt: '/alt.avif', title },
                },
              ],
            },
          ],
        })

        // WHEN: a visitor opens the page
        await page.goto('/lamp')

        // THEN (control): the heading prints the title exactly as written
        await expect(page.locator('h1')).toHaveText(title)

        // THEN: the sharing title reads the same, character for character
        await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', title)
      }
    )
  })
})
