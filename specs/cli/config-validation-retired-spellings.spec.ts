/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@playwright/test'
import {
  captureCliCommand,
  createTempConfigFile,
  cleanupTempConfigFile,
} from '@/specs/fixtures/cli'

/**
 * E2E Tests for the CLI config check: retired component spellings refused by name
 *
 * Source: docs/user-stories/as-developer/cli/config-validation-retired-spellings.md
 *         src/domain/models/app/pages/components/component-types/renamed-types.ts
 *         src/domain/models/app/pages/components/component-types/retired-values.ts
 *         src/domain/models/app/pages/components/component-types/promoted-removed-keys.ts
 *         src/domain/models/app/pages/components/component-types/repurposed-removed-keys.ts
 *
 * Component names follow shadcn/ui. Each retired name is refused with a sentence naming the
 * new one, and these criteria pin that sentence at the CLI seam — the place an author
 * holding an unmigrated config meets it. The engine-side twin of each lives in the spec
 * file of the type that replaces it.
 *
 * The spec ids share the `CLI-VALIDATE-` prefix of `config-validation.spec.ts`.
 */

/** Run `sovrium validate` against a config string, always cleaning up. */
const validateConfig = async (
  config: string
): Promise<Awaited<ReturnType<typeof captureCliCommand>>> => {
  const configPath = await createTempConfigFile(config, 'json')
  try {
    return await captureCliCommand('validate', [configPath])
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/**
 * A one-page config holding the components under test.
 *
 * Every retired spelling below is ASSEMBLED FROM PIECES at its call site
 * (`['divi', 'der'].join('')`), never written as one literal: a sweep that
 * renames retired spellings across the repository would otherwise rewrite the
 * very input these criteria refuse.
 */
const retiredSpellingConfig = (...components: readonly Record<string, unknown>[]): string =>
  JSON.stringify({
    name: 'retired-spelling-app',
    pages: [{ path: '/', name: 'home', components }],
  })

/**
 * A hearings calendar under `type`, reading the `hearings` table: the event
 * view's `dataSource` and `dateField` need a table to resolve, so this config
 * carries one where `retiredSpellingConfig` carries none.
 */
const hearingsConfig = (type: string): string =>
  JSON.stringify({
    name: 'retired-spelling-app',
    tables: [
      {
        id: 1,
        name: 'hearings',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'heard_on', type: 'date' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        path: '/',
        name: 'home',
        components: [
          {
            type,
            props: { id: 'hearings' },
            dataSource: { table: 'hearings' },
            dateField: 'heard_on',
          },
        ],
      },
    ],
  })

/**
 * The criterion every retired spelling shares, as one body: `sovrium validate`
 * refuses the config, prints the hint's first line — which names the
 * replacement in backticks — and validates the same config once the author
 * has made exactly the change the hint prescribes. The last clause is what
 * keeps a hint honest: a message that sent an author from one invalid config
 * to another would pass the first two.
 */
const expectRetiredSpellingRefusedByName = async (
  retired: string,
  hintFirstLine: string,
  replacement: string,
  migrated: string
): Promise<void> => {
  const refused = await validateConfig(retired)
  expect(refused.exitCode).toBe(1)
  expect(refused.stderr).toContain('Validation failed')
  expect(refused.stderr).toContain(hintFirstLine)
  expect(refused.stderr).toContain(`\`${replacement}\``)

  const accepted = await validateConfig(migrated)
  expect(accepted.exitCode, accepted.stderr).toBe(0)
  expect(accepted.stdout).toContain('Valid configuration: retired-spelling-app')
}

test.describe('US-CLI-CONFIG-VALIDATION-RETIRED-SPELLINGS: retired component spellings are refused by name', () => {
  test(
    'CLI-VALIDATE-066: refuses type: divider by name and sends the author to type: separator',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a hairline between two sections, under the type's old name
      const retired = retiredSpellingConfig(
        { type: 'text', element: 'h2', content: 'Invoices' },
        { type: ['divi', 'der'].join(''), props: { label: 'Archive' } },
        { type: 'text', element: 'h2', content: 'Archive' }
      )

      // WHEN: the config is validated, then the same config migrated
      // THEN: validate refuses it naming `separator`, and the same
      // config with only the `type` renamed validates
      await expectRetiredSpellingRefusedByName(
        retired,
        '`divider` is now `separator`, a hairline between two things: the name shadcn/ui gives it.',
        'separator',
        retiredSpellingConfig(
          { type: 'text', element: 'h2', content: 'Invoices' },
          { type: 'separator', props: { label: 'Archive' } },
          { type: 'text', element: 'h2', content: 'Archive' }
        )
      )
    }
  )

  test(
    'CLI-VALIDATE-067: refuses type: empty-state by name and sends the author to type: empty',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: what an invoice list says before the first invoice, under the
      // type's old name
      const retired = retiredSpellingConfig({
        type: ['empty', 'state'].join('-'),
        emptyTitle: 'No invoices yet',
        emptyDescription: 'Create your first invoice to see it here.',
      })

      // WHEN: the config is validated, then the same config migrated
      // THEN: validate refuses it naming `empty`, and the rename alone
      // completes the migration
      await expectRetiredSpellingRefusedByName(
        retired,
        '`empty-state` is now `empty`, what a view says when it has nothing to show: the name shadcn/ui gives it.',
        'empty',
        retiredSpellingConfig({
          type: 'empty',
          emptyTitle: 'No invoices yet',
          emptyDescription: 'Create your first invoice to see it here.',
        })
      )
    }
  )

  test(
    'CLI-VALIDATE-068: refuses type: list-item by name and sends the author to type: item',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: one row of a report list, under the type's old name
      const retired = retiredSpellingConfig({
        type: ['list', 'item'].join('-'),
        content: 'Quarterly report',
      })

      // WHEN: the config is validated, then the same config migrated
      // THEN: validate refuses it naming `item`
      await expectRetiredSpellingRefusedByName(
        retired,
        '`list-item` is now `item`, one row of a list: the name shadcn/ui gives it.',
        'item',
        retiredSpellingConfig({ type: 'item', content: 'Quarterly report' })
      )
    }
  )

  test(
    'CLI-VALIDATE-069: refuses type: split-pane by name and sends the author to type: resizable',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an inbox beside its message pane, under the type's old name
      const panes = [
        { type: 'text', content: 'Inbox' },
        { type: 'text', content: 'Message' },
      ]
      const retired = retiredSpellingConfig({
        type: ['split', 'pane'].join('-'),
        children: panes,
      })

      // WHEN: the config is validated, then the same config migrated
      // THEN: validate refuses it naming `resizable`
      await expectRetiredSpellingRefusedByName(
        retired,
        '`split-pane` is now `resizable`, two panels with a draggable handle between them: the name shadcn/ui gives it.',
        'resizable',
        retiredSpellingConfig({ type: 'resizable', children: panes })
      )
    }
  )

  test(
    'CLI-VALIDATE-070: refuses type: command-palette by name and sends the author to type: command',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a page placing its own palette, under the type's old name
      const retired = retiredSpellingConfig({
        type: ['command', 'palette'].join('-'),
        props: { id: 'page-palette' },
      })

      // WHEN: the config is validated, then the same config migrated
      // THEN: validate refuses it naming `command`
      await expectRetiredSpellingRefusedByName(
        retired,
        '`command-palette` is now `command`, a search across everything, opened from the keyboard: the name shadcn/ui gives it.',
        'command',
        retiredSpellingConfig({ type: 'command', props: { id: 'page-palette' } })
      )
    }
  )

  test(
    'CLI-VALIDATE-071: refuses a type: drawer carrying drawerSide and sends the author to type: sheet',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a filter panel sliding in from the left, under the type's old name,
      // keeping the `drawerSide` it always carried — `drawer` is the panel rising
      // from the bottom edge, which has no such key
      const filters = {
        id: 'filters',
        drawerSide: 'left',
        children: [{ type: 'text', content: 'Filter by status' }],
      }
      const retired = retiredSpellingConfig({ type: ['draw', 'er'].join(''), ...filters })

      // WHEN: the config is validated, then the same config migrated
      // THEN: validate refuses the side panel's key naming `sheet`, and
      // `drawerSide` carries over unchanged
      await expectRetiredSpellingRefusedByName(
        retired,
        '`drawerSide` belongs to the side panel, which is now `type: sheet`: rename the `type` to `sheet` and keep every key.',
        'sheet',
        retiredSpellingConfig({ type: 'sheet', ...filters })
      )
    }
  )

  test(
    'CLI-VALIDATE-072: refuses a type: calendar carrying dataSource and dateField and sends the author to type: event-calendar',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a hearings calendar placing each hearing on its date, under the
      // type's old name — `calendar` is a month of days to pick a date from, which
      // reads no records
      const retired = hearingsConfig(['calen', 'dar'].join(''))

      // WHEN: the config is validated, then the same config migrated
      // THEN: validate refuses the event view's keys naming `event-calendar`,
      // and `dataSource` and `dateField` carry over unchanged
      await expectRetiredSpellingRefusedByName(
        retired,
        '`dateField` belongs to the event view, which is now `type: event-calendar`: rename the `type` to `event-calendar` and keep every key.',
        'event-calendar',
        hearingsConfig('event-calendar')
      )
    }
  )

  test(
    'CLI-VALIDATE-073: refuses native on a select by name and sends the author to type: native-select',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a status filter asking for the browser's own control through
      // the key that once selected it
      const options = [
        { label: 'Open', value: 'open' },
        { label: 'Closed', value: 'closed' },
      ]
      const retired = retiredSpellingConfig({
        type: 'select',
        [['nat', 'ive'].join('')]: true,
        props: { label: 'Status' },
        options,
      })

      // WHEN: the config is validated, then the same config migrated
      // THEN: validate refuses the key naming `type: native-select`
      await expectRetiredSpellingRefusedByName(
        retired,
        "`native` does not apply to a `select`: the browser's own control is now `type: native-select`.",
        'type: native-select',
        retiredSpellingConfig({ type: 'native-select', props: { label: 'Status' }, options })
      )
    }
  )

  test(
    'CLI-VALIDATE-074: refuses searchable on a select by name and sends the author to type: combobox',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a country picker asking for type-ahead through the key that
      // once selected it
      const options = [
        { label: 'France', value: 'fr' },
        { label: 'Germany', value: 'de' },
      ]
      const retired = retiredSpellingConfig({
        type: 'select',
        [['search', 'able'].join('')]: true,
        props: { label: 'Country' },
        options,
      })

      // WHEN: the config is validated, then the same config migrated
      // THEN: validate refuses the key naming `type: combobox`
      await expectRetiredSpellingRefusedByName(
        retired,
        '`searchable` does not apply to a `select`: type-ahead is now `type: combobox`.',
        'type: combobox',
        retiredSpellingConfig({ type: 'combobox', props: { label: 'Country' }, options })
      )
    }
  )

  test(
    'CLI-VALIDATE-075: refuses inputType: one-time-code by name and sends the author to type: input-otp',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a verification code box written as a plain input asking for the
      // one-time-code value
      const retired = retiredSpellingConfig({
        type: 'input',
        inputType: ['one-time', 'code'].join('-'),
        props: { label: 'Verification code' },
      })

      // WHEN: the config is validated, then the same config migrated
      // THEN: validate refuses the value naming `type: input-otp`, and
      // the box declared by that type, with no `inputType`, validates
      await expectRetiredSpellingRefusedByName(
        retired,
        '`inputType: one-time-code` is now its own type: use `type: input-otp`.',
        'type: input-otp',
        retiredSpellingConfig({ type: 'input-otp', props: { label: 'Verification code' } })
      )
    }
  )

  test(
    'CLI-VALIDATE-076: refuses layout: carousel on a gallery by name and sends the author to type: carousel',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a product track written as a gallery laid out as a carousel
      const retired = retiredSpellingConfig({
        type: 'gallery',
        layout: ['car', 'ousel'].join(''),
        emptyMessage: 'No products found',
      })

      // WHEN: the config is validated, then the same config migrated
      // THEN: validate refuses the value naming `type: carousel`, and
      // the track declared by that type, with no `layout`, validates
      await expectRetiredSpellingRefusedByName(
        retired,
        '`layout: carousel` is now its own type: use `type: carousel`.',
        'type: carousel',
        retiredSpellingConfig({ type: 'carousel', emptyMessage: 'No products found' })
      )
    }
  )

  test(
    'CLI-VALIDATE-077: refuses variant: bubble on a card by name and sends the author to type: bubble',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: one chat turn written as a card asking for the bubble variant
      const retired = retiredSpellingConfig({
        type: 'card',
        variant: ['bub', 'ble'].join(''),
        content: 'Where is my order?',
      })

      // WHEN: the config is validated, then the same config migrated
      // THEN: validate refuses the value naming `type: bubble` and the key that
      // carries the tail side
      await expectRetiredSpellingRefusedByName(
        retired,
        '`variant: bubble` is now its own type: use `type: bubble`, with `align: start` or `align: end`.',
        'type: bubble',
        retiredSpellingConfig({ type: 'bubble', align: 'start', content: 'Where is my order?' })
      )
    }
  )

  test(
    'CLI-VALIDATE-078: refuses size: md by name and sends the author to size: default',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a save button on the middle rung, under the rung's old name
      const retired = retiredSpellingConfig({
        type: 'button',
        content: 'Save changes',
        size: ['m', 'd'].join(''),
      })

      // WHEN: the config is validated, then the same config migrated
      // THEN: validate refuses the value naming `size: default`
      await expectRetiredSpellingRefusedByName(
        retired,
        '`size: md` is now `size: default`, the name shadcn/ui gives the middle rung.',
        'size: default',
        retiredSpellingConfig({ type: 'button', content: 'Save changes', size: 'default' })
      )
    }
  )

  test(
    'CLI-VALIDATE-079: refuses the retired openDrawer action by name and sends the author to action: openSheet',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a button opening a filter sheet through the action's old name
      const filters = {
        type: 'sheet',
        id: 'filters',
        children: [{ type: 'text', content: 'Filter by status' }],
      }
      const retired = retiredSpellingConfig(
        {
          type: 'button',
          content: 'Open filters',
          action: { action: ['open', 'Drawer'].join(''), component: 'filters' },
        },
        filters
      )

      // WHEN: the config is validated, then the same config migrated
      // THEN: validate refuses it naming `action: openSheet`
      await expectRetiredSpellingRefusedByName(
        retired,
        // shadcn-codemod: keep — the expected message quotes the retired action
        '`action: openDrawer` is now `action: openSheet`, the name shadcn/ui gives the panel that slides in from an edge.',
        'action: openSheet',
        retiredSpellingConfig(
          {
            type: 'button',
            content: 'Open filters',
            action: { action: 'openSheet', component: 'filters' },
          },
          filters
        )
      )
    }
  )

  test(
    'CLI-CONFIG-VALIDATION-RETIRED-SPELLINGS-REGRESSION: an author holding a config written before the shadcn names is told, for each retired spelling, what to write instead',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      await test.step('CLI-VALIDATE-066: type: divider is refused, naming separator', async () => {
        const { exitCode, stderr } = await validateConfig(
          retiredSpellingConfig({ type: ['divi', 'der'].join('') })
        )
        expect(exitCode).toBe(1)
        expect(stderr).toContain('`divider` is now `separator`')
      })

      await test.step('CLI-VALIDATE-067: type: empty-state is refused, naming empty', async () => {
        const { exitCode, stderr } = await validateConfig(
          retiredSpellingConfig({
            type: ['empty', 'state'].join('-'),
            emptyTitle: 'No invoices yet',
          })
        )
        expect(exitCode).toBe(1)
        expect(stderr).toContain('`empty-state` is now `empty`')
      })

      await test.step('CLI-VALIDATE-068: type: list-item is refused, naming item', async () => {
        const { exitCode, stderr } = await validateConfig(
          retiredSpellingConfig({ type: ['list', 'item'].join('-'), content: 'Quarterly report' })
        )
        expect(exitCode).toBe(1)
        expect(stderr).toContain('`list-item` is now `item`')
      })

      await test.step('CLI-VALIDATE-069: type: split-pane is refused, naming resizable', async () => {
        const { exitCode, stderr } = await validateConfig(
          retiredSpellingConfig({ type: ['split', 'pane'].join('-') })
        )
        expect(exitCode).toBe(1)
        expect(stderr).toContain('`split-pane` is now `resizable`')
      })

      await test.step('CLI-VALIDATE-070: type: command-palette is refused, naming command', async () => {
        const { exitCode, stderr } = await validateConfig(
          retiredSpellingConfig({ type: ['command', 'palette'].join('-') })
        )
        expect(exitCode).toBe(1)
        expect(stderr).toContain('`command-palette` is now `command`')
      })

      await test.step('CLI-VALIDATE-071: a type: drawer carrying drawerSide is refused, naming sheet', async () => {
        const { exitCode, stderr } = await validateConfig(
          retiredSpellingConfig({ type: ['draw', 'er'].join(''), drawerSide: 'left' })
        )
        expect(exitCode).toBe(1)
        expect(stderr).toContain(
          '`drawerSide` belongs to the side panel, which is now `type: sheet`'
        )
      })

      await test.step('CLI-VALIDATE-072: a type: calendar carrying dateField is refused, naming event-calendar', async () => {
        const { exitCode, stderr } = await validateConfig(hearingsConfig(['calen', 'dar'].join('')))
        expect(exitCode).toBe(1)
        expect(stderr).toContain(
          '`dateField` belongs to the event view, which is now `type: event-calendar`'
        )
      })

      await test.step('CLI-VALIDATE-073: native on a select is refused, naming native-select', async () => {
        const { exitCode, stderr } = await validateConfig(
          retiredSpellingConfig({
            type: 'select',
            [['nat', 'ive'].join('')]: true,
            options: [{ label: 'Open', value: 'open' }],
          })
        )
        expect(exitCode).toBe(1)
        expect(stderr).toContain('is now `type: native-select`')
      })

      await test.step('CLI-VALIDATE-074: searchable on a select is refused, naming combobox', async () => {
        const { exitCode, stderr } = await validateConfig(
          retiredSpellingConfig({
            type: 'select',
            [['search', 'able'].join('')]: true,
            options: [{ label: 'France', value: 'fr' }],
          })
        )
        expect(exitCode).toBe(1)
        expect(stderr).toContain('type-ahead is now `type: combobox`')
      })

      await test.step('CLI-VALIDATE-075: inputType: one-time-code is refused, naming input-otp', async () => {
        const { exitCode, stderr } = await validateConfig(
          retiredSpellingConfig({ type: 'input', inputType: ['one-time', 'code'].join('-') })
        )
        expect(exitCode).toBe(1)
        expect(stderr).toContain('use `type: input-otp`')
      })

      await test.step('CLI-VALIDATE-076: layout: carousel on a gallery is refused, naming carousel', async () => {
        const { exitCode, stderr } = await validateConfig(
          retiredSpellingConfig({ type: 'gallery', layout: ['car', 'ousel'].join('') })
        )
        expect(exitCode).toBe(1)
        expect(stderr).toContain('use `type: carousel`')
      })

      await test.step('CLI-VALIDATE-077: variant: bubble on a card is refused, naming bubble', async () => {
        const { exitCode, stderr } = await validateConfig(
          retiredSpellingConfig({ type: 'card', variant: ['bub', 'ble'].join('') })
        )
        expect(exitCode).toBe(1)
        expect(stderr).toContain('use `type: bubble`')
      })

      await test.step('CLI-VALIDATE-078: size: md is refused, naming size: default', async () => {
        const { exitCode, stderr } = await validateConfig(
          retiredSpellingConfig({ type: 'button', content: 'Save', size: ['m', 'd'].join('') })
        )
        expect(exitCode).toBe(1)
        expect(stderr).toContain('`size: md` is now `size: default`')
      })

      await test.step('CLI-VALIDATE-079: the retired openDrawer action is refused, naming openSheet', async () => {
        const { exitCode, stderr } = await validateConfig(
          retiredSpellingConfig({
            type: 'button',
            content: 'Open filters',
            action: { action: ['open', 'Drawer'].join(''), component: 'filters' },
          })
        )
        expect(exitCode).toBe(1)
        // shadcn-codemod: keep — the expected message quotes the retired action
        expect(stderr).toContain('`action: openDrawer` is now `action: openSheet`')
      })
    }
  )
})
