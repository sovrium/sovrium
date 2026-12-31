/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the `message` component type
 *
 * User Story: US-DESIGN-SYSTEM-COMPONENT-TYPES-DISPLAY-MESSAGE
 * Reference: shadcn/ui Message
 * Source: src/domain/models/app/pages/components/component-types/display/message.ts
 *
 * One turn of a conversation: who said it, when, on which side of the thread,
 * and the surface that holds what was said, with an optional header above it
 * and footer below it. Consecutive turns by one author print the name once,
 * and the sides are logical, so a right-to-left page mirrors them.
 *
 * The thread is a fixed-width column so "start" and "end" are measurable as
 * the turn's distance to the column's two edges.
 */

const thread = (children: readonly unknown[]) => ({
  type: 'container',
  props: { 'data-testid': 'thread', style: 'width: 640px' },
  children,
})

/** A one-page app in the given language and direction. */
const buildApp = (
  lang: { readonly code: string; readonly locale: string; readonly direction: 'ltr' | 'rtl' },
  components: readonly unknown[]
) => ({
  name: 'kit-message-app',
  languages: {
    default: lang.code,
    supported: [
      { code: lang.code, locale: lang.locale, label: lang.code, direction: lang.direction },
    ],
  },
  pages: [
    {
      name: 'Kit',
      path: '/kit',
      meta: { lang: lang.locale, title: 'Kit', description: 'The message component type' },
      components,
    },
  ],
})

const FRENCH = { code: 'fr', locale: 'fr-FR', direction: 'ltr' } as const
const ARABIC = { code: 'ar', locale: 'ar-SA', direction: 'rtl' } as const

const clientTurn = {
  type: 'message',
  author: 'Léa Moreau',
  avatar: { initials: 'LM' },
  timestamp: '2026-10-12T09:14:00Z',
  props: { 'data-testid': 'client-turn' },
  header: [{ type: 'marker', content: 'Edited' }],
  children: [{ type: 'bubble', content: 'The invoice for September is attached.' }],
  footer: [{ type: 'attachment', name: 'invoice-2026-09.pdf', description: 'PDF, 180 KB' }],
}

const clientFollowUp = {
  type: 'message',
  author: 'Léa Moreau',
  avatar: { initials: 'LM' },
  timestamp: '2026-10-12T09:15:00Z',
  props: { 'data-testid': 'client-follow-up' },
  children: [{ type: 'bubble', content: 'It covers the two September workshops.' }],
}

const supportTurn = {
  type: 'message',
  author: 'Support',
  align: 'end',
  timestamp: '2026-10-12T09:20:00Z',
  props: { 'data-testid': 'support-turn' },
  children: [{ type: 'bubble', content: 'Thanks, the payment is scheduled for Friday.' }],
}

/** Distance from a turn to the left and to the right edge of the thread, in pixels. */
const gapsToThreadEdges = async (page: Page, testId: string) => {
  const threadBox = await page.getByTestId('thread').boundingBox()
  const turnBox = await page.getByTestId(testId).boundingBox()
  const threadLeft = threadBox?.x ?? 0
  const threadRight = threadLeft + (threadBox?.width ?? 0)
  const turnLeft = turnBox?.x ?? 0
  const turnRight = turnLeft + (turnBox?.width ?? 0)
  return { left: turnLeft - threadLeft, right: threadRight - turnRight }
}

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-DISPLAY-MESSAGE: message', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-001: should render the timestamp as a time element formatted in the page locale',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A French page carrying one client turn sent on 12 October
      await startServerWithSchema(buildApp(FRENCH, [thread([clientTurn])]))

      // WHEN: The page is opened
      await page.goto('/kit')
      const time = page.getByTestId('client-turn').locator('time')

      // THEN: The machine-readable instant is the declared one, unchanged …
      await expect(time).toHaveAttribute('datetime', '2026-10-12T09:14:00Z')

      // … and the reader sees the month in French
      await expect(time).toContainText(/oct\./)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-002: should set an end-aligned turn at the inline end and a start-aligned turn at the inline start',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A left-to-right thread with a client turn and a support reply
      await startServerWithSchema(buildApp(FRENCH, [thread([clientTurn, supportTurn])]))

      // WHEN: The page is opened
      await page.goto('/kit')

      // THEN: The client turn hugs the left edge and the reply hugs the right
      const client = await gapsToThreadEdges(page, 'client-turn')
      const support = await gapsToThreadEdges(page, 'support-turn')
      expect(client.left).toBeLessThan(client.right)
      expect(support.right).toBeLessThan(support.left)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-003: should print the author and draw the avatar initials when no picture is given',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A client turn whose avatar has initials and no picture
      await startServerWithSchema(buildApp(FRENCH, [thread([clientTurn])]))

      // WHEN: The page is opened
      await page.goto('/kit')
      const turn = page.getByTestId('client-turn')

      // THEN: The speaker is named and the avatar shows the initials, with no
      // broken image standing in for a picture that was never declared
      await expect(turn).toContainText('Léa Moreau')
      await expect(turn.locator('[data-component-type="avatar"]')).toContainText('LM')
      await expect(turn.locator('[data-component-type="avatar"] img')).toHaveCount(0)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-004: should print the author once for consecutive turns by the same author',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Two consecutive client turns, then a support reply
      await startServerWithSchema(
        buildApp(FRENCH, [thread([clientTurn, clientFollowUp, supportTurn])])
      )

      // WHEN: The page is opened
      await page.goto('/kit')
      const threadColumn = page.getByTestId('thread')

      // THEN: The client's name is printed once for the run of two turns …
      await expect(threadColumn.getByText('Léa Moreau', { exact: true })).toHaveCount(1)
      await expect(page.getByTestId('client-turn')).toContainText('Léa Moreau')
      await expect(page.getByTestId('client-follow-up')).not.toContainText('Léa Moreau')

      // … and a new speaker starts a new run with its own name
      await expect(page.getByTestId('support-turn')).toContainText('Support')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-005: should draw the header above the surface and the footer below it',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A client turn with an Edited marker above and an invoice below
      await startServerWithSchema(buildApp(FRENCH, [thread([clientTurn])]))

      // WHEN: The page is opened
      await page.goto('/kit')
      const turn = page.getByTestId('client-turn')
      const header = await turn.getByText('Edited').boundingBox()
      const surface = await turn.getByText('The invoice for September is attached.').boundingBox()
      const footer = await turn.getByText('invoice-2026-09.pdf').boundingBox()

      // THEN: Header, surface and footer read top to bottom in that order
      expect(header?.y ?? 0).toBeLessThan(surface?.y ?? 0)
      expect(surface?.y ?? 0).toBeLessThan(footer?.y ?? 0)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-006: should mirror start and end on a right-to-left page',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The same thread on an Arabic, right-to-left page
      await startServerWithSchema(buildApp(ARABIC, [thread([clientTurn, supportTurn])]))

      // WHEN: The page is opened
      await page.goto('/kit')

      // THEN: The sides swap, because start and end are logical
      const client = await gapsToThreadEdges(page, 'client-turn')
      const support = await gapsToThreadEdges(page, 'support-turn')
      expect(client.right).toBeLessThan(client.left)
      expect(support.left).toBeLessThan(support.right)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-REGRESSION: a reader follows an invoice exchange between a client and support, by speaker, side and time, in French and in a right-to-left language',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      await test.step('Setup: a French thread with two client turns and a support reply', async () => {
        await startServerWithSchema(
          buildApp(FRENCH, [thread([clientTurn, clientFollowUp, supportTurn])])
        )
        await page.goto('/kit')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-001: the time is a time element in French', async () => {
        const time = page.getByTestId('client-turn').locator('time')
        await expect(time).toHaveAttribute('datetime', '2026-10-12T09:14:00Z')
        await expect(time).toContainText(/oct\./)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-002: start and end sit on their sides', async () => {
        const client = await gapsToThreadEdges(page, 'client-turn')
        const support = await gapsToThreadEdges(page, 'support-turn')
        expect(client.left).toBeLessThan(client.right)
        expect(support.right).toBeLessThan(support.left)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-003: the author and the avatar initials', async () => {
        const turn = page.getByTestId('client-turn')
        await expect(turn).toContainText('Léa Moreau')
        await expect(turn.locator('[data-component-type="avatar"]')).toContainText('LM')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-004: the author is printed once per run', async () => {
        await expect(
          page.getByTestId('thread').getByText('Léa Moreau', { exact: true })
        ).toHaveCount(1)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-005: header above, footer below', async () => {
        const turn = page.getByTestId('client-turn')
        const header = await turn.getByText('Edited').boundingBox()
        const footer = await turn.getByText('invoice-2026-09.pdf').boundingBox()
        expect(header?.y ?? 0).toBeLessThan(footer?.y ?? 0)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-006: the sides mirror on a right-to-left page', async () => {
        await startServerWithSchema(buildApp(ARABIC, [thread([clientTurn, supportTurn])]))
        await page.goto('/kit')
        const client = await gapsToThreadEdges(page, 'client-turn')
        expect(client.right).toBeLessThan(client.left)
      })
    }
  )
})
