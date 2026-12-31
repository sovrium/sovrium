/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  createTempConfigFile,
  cleanupTempConfigFile,
} from '@/specs/fixtures/cli'
import { expectTokenBound } from '@/specs/fixtures/token-contract'

/**
 * E2E Tests for the customisation contract
 *
 * User Story: US-DESIGN-CUSTOMISATION-CONTRACT
 * Source: src/domain/models/app/design/components.ts (`design.components`)
 *         src/domain/models/app/component-style.ts (`classes`)
 *         src/domain/models/app/design/removed-keys.ts (refusals naming a replacement)
 *         src/domain/models/app/pages/components/component-types/retired-types.ts (retired literals)
 *         src/domain/models/app/pages/components/component-types/display/avatar.ts (the size values)
 *         src/docs/guides/upgrade-notes-earlier.md (the 0.38 Removed | Replace with rows)
 *
 * The words an author restyles Sovrium with are shadcn/ui's, and they are
 * public API: the component literal, the `design.components` key, the variant
 * value and the role utility. A spelling that leaves that vocabulary is retired
 * with a named replacement, and is refused at the earliest point able to see
 * it — at decode for a literal, a key or a value; never at decode for a role
 * utility, which no schema can read inside a class string, so the upgrade guide
 * is the only notice an author outside this repository gets.
 *
 * WHY THE RETIRED SPELLINGS ARE ASSEMBLED AT RUNTIME
 * --------------------------------------------------
 * The refusal fixtures below must hold the OLD spelling, and two tools read
 * `specs/**` looking for exactly those spellings: the rename codemod, which
 * would migrate the fixture into the very input it no longer refuses, and the
 * `Part Vocabulary` gate, which would fail this file from the commit that fills
 * the retired set. So no retired spelling appears in this file as a literal —
 * not in a config, not in an assertion, not in a comment. Each one is joined
 * from pieces in the constants below; keep it that way when extending the file.
 */

/** The retired component literal and `design.components` key whose replacement is `separator`. */
const RETIRED_TYPE = ['divi', 'der'].join('')

/** The retired size value whose replacement is shadcn's `default`. */
const RETIRED_SIZE = ['m', 'd'].join('')

/** The retired role utility whose replacement is `text-muted-foreground`. */
const RETIRED_UTILITY = ['text', 'foreground', 'muted'].join('-')

const HOME_META = { lang: 'en-US', title: 'Home', description: 'Customisation contract' }

/** A config written entirely in shadcn vocabulary — the positive half of the contract. */
const shadcnVocabularyConfig = {
  name: 'shadcn-vocabulary-app',
  design: { components: { separator: { parts: { root: 'bg-border' } } } },
  pages: [
    {
      name: 'home',
      path: '/',
      meta: HOME_META,
      components: [
        { type: 'text', element: 'h1', content: 'Workspace' },
        { type: 'separator' },
        { type: 'avatar', size: 'default', label: 'Ada Lovelace' },
        {
          type: 'text',
          element: 'p',
          content: 'Last synced two minutes ago',
          props: { className: 'text-muted-foreground' },
        },
        {
          type: 'container',
          props: { className: 'bg-card ring-1 ring-ring rounded-lg p-4' },
          children: [{ type: 'text', element: 'p', content: 'Workspace usage' }],
        },
      ],
    },
  ],
}

/** Validate a JSON config through the real CLI, cleaning the temp file up whatever happens. */
const validateConfig = async (config: unknown) => {
  const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    return await captureCliCommand('validate', [configPath])
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/** The tokens each role utility reads: the Tailwind theme name first, shadcn's variable after. */
const CARD_TOKENS = ['--color-card', '--card']
const MUTED_FOREGROUND_TOKENS = ['--color-muted-foreground', '--muted-foreground']

test.describe('US-DESIGN-CUSTOMISATION-CONTRACT: restyle under shadcn names, never lose a spelling silently', () => {
  test(
    'APP-DESIGN-CUSTOMISATION-001: should validate a config written entirely in shadcn vocabulary',
    { tag: ['@spec', '@domain:design'] },
    async () => {
      // GIVEN: A config naming a separator component, its design.components
      // entry, an avatar sized `default`, and three role utilities — every word
      // as shadcn spells it
      // WHEN: The config is validated
      const result = await validateConfig(shadcnVocabularyConfig)

      // THEN: It is accepted. This is the half of the contract that makes the
      // refusals below a rename rather than a removal: the replacement each
      // refusal names must itself decode.
      expect(result.stderr).toBe('')
      expect(result.exitCode).toBe(0)
      expect(result.stdout).toContain('Valid configuration: shadcn-vocabulary-app')
    }
  )

  test(
    'APP-DESIGN-CUSTOMISATION-002: should paint the role utilities from the variables shadcn names',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A page with a card-coloured panel and a muted caption, styled
      // only through role utilities
      await startServerWithSchema({
        name: 'shadcn-role-utilities-app',
        pages: [
          {
            name: 'home',
            path: '/',
            meta: HOME_META,
            components: [
              {
                type: 'text',
                element: 'p',
                content: 'Workspace usage',
                props: { className: 'bg-card p-4', 'data-testid': 'usage-panel' },
              },
              {
                type: 'text',
                element: 'p',
                content: 'Last synced two minutes ago',
                props: { className: 'text-muted-foreground', 'data-testid': 'sync-note' },
              },
            ],
          },
        ],
      })

      // WHEN: The page renders
      await page.goto('/')
      const panel = page.getByTestId('usage-panel')
      const note = page.getByTestId('sync-note')
      await expect(panel).toBeVisible()
      await expect(note).toBeVisible()

      // THEN: `bg-card` paints the card role and `text-muted-foreground` the
      // muted-foreground role, read through the token each utility binds — so a
      // shadcn example copied into a config reads the same role it reads in
      // shadcn. The helper fails when no candidate token resolves, so two
      // undeclared variables cannot agree on an inherited default.
      await expectTokenBound(panel, 'background-color', CARD_TOKENS)
      await expectTokenBound(note, 'color', MUTED_FOREGROUND_TOKENS)
    }
  )

  test(
    'APP-DESIGN-CUSTOMISATION-003: should refuse a retired component literal and name the shadcn literal that replaced it',
    { tag: ['@spec', '@domain:design'] },
    async () => {
      // GIVEN: A page still using the component literal shadcn calls `separator`
      const config = {
        name: 'retired-literal-app',
        pages: [
          {
            name: 'home',
            path: '/',
            meta: HOME_META,
            components: [
              { type: 'text', element: 'h1', content: 'Workspace' },
              { type: RETIRED_TYPE },
            ],
          },
        ],
      }

      // WHEN: The config is validated
      const result = await validateConfig(config)

      // THEN: It is refused — never warned — and the message quotes the
      // retired literal back and names its replacement, so the author rewrites
      // one word instead of reading the list of every accepted type
      expect(result.exitCode).toBe(1)
      expect(result.stdout).not.toContain('Valid configuration')
      expect(result.stderr).toContain(RETIRED_TYPE)
      expect(result.stderr).toContain('`separator`')
    }
  )

  test(
    'APP-DESIGN-CUSTOMISATION-004: should refuse a retired design.components key and name the key that replaced it',
    { tag: ['@spec', '@domain:design'] },
    async () => {
      // GIVEN: An app-wide style block keyed by the retired literal. The page
      // itself is already migrated, which is exactly the half-done upgrade that
      // would otherwise leave every separator unstyled with no error at all.
      const config = {
        name: 'retired-design-key-app',
        design: { components: { [RETIRED_TYPE]: { parts: { root: 'bg-border' } } } },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: HOME_META,
            components: [
              { type: 'text', element: 'h1', content: 'Workspace' },
              { type: 'separator' },
            ],
          },
        ],
      }

      // WHEN: The config is validated
      const result = await validateConfig(config)

      // THEN: It is refused, and the message names the key the styles belong
      // under now
      expect(result.exitCode).toBe(1)
      expect(result.stdout).not.toContain('Valid configuration')
      expect(result.stderr).toContain(RETIRED_TYPE)
      expect(result.stderr).toContain('`design.components.separator`')
    }
  )

  test(
    'APP-DESIGN-CUSTOMISATION-005: should refuse a retired variant value and name the shadcn value that replaced it',
    { tag: ['@spec', '@domain:design'] },
    async () => {
      // GIVEN: An avatar sized with the retired spelling of the medium size,
      // which shadcn calls `default`
      const config = {
        name: 'retired-variant-app',
        pages: [
          {
            name: 'home',
            path: '/',
            meta: HOME_META,
            components: [{ type: 'avatar', size: RETIRED_SIZE, label: 'Ada Lovelace' }],
          },
        ],
      }

      // WHEN: The config is validated
      const result = await validateConfig(config)

      // THEN: It is refused at the `size` option, and the message names the
      // value to write instead
      expect(result.exitCode).toBe(1)
      expect(result.stdout).not.toContain('Valid configuration')
      expect(result.stderr).toContain('size')
      expect(result.stderr).toContain('`size: default`')
    }
  )

  test(
    'APP-DESIGN-CUSTOMISATION-006: should accept a retired role utility at validation and list its replacement in the upgrade guide',
    { tag: ['@spec', '@domain:design'] },
    async () => {
      // GIVEN: A caption styled with the retired spelling of the muted text
      // utility — a class string, which no schema reads
      const config = {
        name: 'retired-utility-app',
        pages: [
          {
            name: 'home',
            path: '/',
            meta: HOME_META,
            components: [
              {
                type: 'text',
                element: 'p',
                content: 'Last synced two minutes ago',
                props: { className: RETIRED_UTILITY },
              },
            ],
          },
        ],
      }

      // WHEN: The config is validated
      const result = await validateConfig(config)

      // THEN: It is NOT refused. This is the contract's accepted limit, pinned
      // so that it stays a decision: a refusal here would need a class-string
      // scan nobody chose, and its absence is why the guide below must exist.
      expect(result.exitCode).toBe(0)
      expect(result.stdout).toContain('Valid configuration: retired-utility-app')

      // WHEN: The author reads the upgrade guide the binary ships
      const guide = await captureCliCommand('docs', ['guides-ops/upgrade-notes-earlier'])
      expect(guide.exitCode).toBe(0)

      // THEN: One `Removed | Replace with` row names the retired utility and
      // its shadcn replacement together — the only notice an author outside
      // this repository gets before the caption loses its colour
      const rows = guide.stdout
        .split('\n')
        .filter((line) => line.startsWith('|') && line.includes(RETIRED_UTILITY))
      expect(rows).toHaveLength(1)
      expect(rows[0]).toContain('text-muted-foreground')
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ONE test walking the contract end to end. The decode criteria are CLI
  // validations of separate configs by necessity: a refused config has no page
  // to render, so it cannot share the server the rendering criterion boots.
  // ==========================================================================

  test(
    'APP-DESIGN-CUSTOMISATION-REGRESSION: an author restyles components under shadcn names, and every retired spelling is refused with its replacement or listed in the upgrade guide',
    { tag: ['@regression', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      await test.step('APP-DESIGN-CUSTOMISATION-001: should validate a config written entirely in shadcn vocabulary', async () => {
        const result = await validateConfig(shadcnVocabularyConfig)
        expect(result.exitCode).toBe(0)
        expect(result.stdout).toContain('Valid configuration: shadcn-vocabulary-app')
      })

      await test.step('APP-DESIGN-CUSTOMISATION-002: should paint the role utilities from the variables shadcn names', async () => {
        await startServerWithSchema({
          name: 'shadcn-role-utilities-app',
          pages: [
            {
              name: 'home',
              path: '/',
              meta: HOME_META,
              components: [
                {
                  type: 'text',
                  element: 'p',
                  content: 'Workspace usage',
                  props: { className: 'bg-card p-4', 'data-testid': 'usage-panel' },
                },
                {
                  type: 'text',
                  element: 'p',
                  content: 'Last synced two minutes ago',
                  props: { className: 'text-muted-foreground', 'data-testid': 'sync-note' },
                },
              ],
            },
          ],
        })
        await page.goto('/')
        const panel = page.getByTestId('usage-panel')
        const note = page.getByTestId('sync-note')
        await expect(panel).toBeVisible()
        await expectTokenBound(panel, 'background-color', CARD_TOKENS)
        await expectTokenBound(note, 'color', MUTED_FOREGROUND_TOKENS)
      })

      await test.step('APP-DESIGN-CUSTOMISATION-003: should refuse a retired component literal and name the shadcn literal that replaced it', async () => {
        const result = await validateConfig({
          name: 'retired-literal-app',
          pages: [
            { name: 'home', path: '/', meta: HOME_META, components: [{ type: RETIRED_TYPE }] },
          ],
        })
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('`separator`')
      })

      await test.step('APP-DESIGN-CUSTOMISATION-004: should refuse a retired design.components key and name the key that replaced it', async () => {
        const result = await validateConfig({
          name: 'retired-design-key-app',
          design: { components: { [RETIRED_TYPE]: { parts: { root: 'bg-border' } } } },
          pages: [
            { name: 'home', path: '/', meta: HOME_META, components: [{ type: 'separator' }] },
          ],
        })
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('`design.components.separator`')
      })

      await test.step('APP-DESIGN-CUSTOMISATION-005: should refuse a retired variant value and name the shadcn value that replaced it', async () => {
        const result = await validateConfig({
          name: 'retired-variant-app',
          pages: [
            {
              name: 'home',
              path: '/',
              meta: HOME_META,
              components: [{ type: 'avatar', size: RETIRED_SIZE, label: 'Ada Lovelace' }],
            },
          ],
        })
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('`size: default`')
      })

      await test.step('APP-DESIGN-CUSTOMISATION-006: should accept a retired role utility at validation and list its replacement in the upgrade guide', async () => {
        const result = await validateConfig({
          name: 'retired-utility-app',
          pages: [
            {
              name: 'home',
              path: '/',
              meta: HOME_META,
              components: [
                {
                  type: 'text',
                  element: 'p',
                  content: 'Synced',
                  props: { className: RETIRED_UTILITY },
                },
              ],
            },
          ],
        })
        expect(result.exitCode).toBe(0)
        const guide = await captureCliCommand('docs', ['guides-ops/upgrade-notes-earlier'])
        const rows = guide.stdout
          .split('\n')
          .filter((line) => line.startsWith('|') && line.includes(RETIRED_UTILITY))
        expect(rows).toHaveLength(1)
        expect(rows[0]).toContain('text-muted-foreground')
      })
    }
  )
})
