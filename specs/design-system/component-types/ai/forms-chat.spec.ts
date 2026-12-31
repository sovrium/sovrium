/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectTokenBound, expectTokenValue } from '@/specs/fixtures/token-contract'
import type { Locator } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Design-System Theming Guarantees — Forms & Chat (AI Chat)
 *
 * Source: src/presentation/islands/ai-chat-island/index.tsx
 *         src/presentation/islands/ai-chat-island/chat-input-row.tsx
 *         src/presentation/render/registry/ai-chat-component.tsx
 *         src/infrastructure/css/theme/default-theme-layer.ts
 *
 * These lock the cross-cutting styling guarantees for the prebuilt AI-chat island:
 *
 *  - ISLAND-DEFAULTS  zero-config renders a styled, non-transparent chat surface
 *  - ISLAND-RETHEME   an author `border` token reaches the migrated chat chrome
 *
 * AI chat hydrates standalone (`ai-chat` is in ISLAND_COMPONENT_TYPES). The
 * `data-component="ai-chat"` container is SSR-rendered (`bg-card`,
 * `border border-border`) and the island client mounts INTO it rather than
 * replacing it, so the asserted container survives hydration. The send button
 * (`bg-primary`, `text-primary-foreground`) is part of the migrated input row.
 *
 * The crud form has its own file, `crud-form.spec.ts`: it hydrates from a table-bound form section
 * rather than from a `type` field.
 */

/** The chat surface binds the card role. */
const CARD_TOKENS = ['--color-card', '--card'] as const
/** Chrome borders bind the border role. */
const BORDER_TOKENS = ['--color-border', '--border'] as const
/** The send button fill binds the primary role. */
const PRIMARY_TOKENS = ['--color-primary', '--primary'] as const

/**
 * Asserts the element actually draws a border. Every element paints its border
 * colour in the border role whether or not it has a border, so a colour read
 * alone cannot tell a bordered surface from a borderless one: the box can.
 */
async function expectDrawnBorder(locator: Locator): Promise<void> {
  const borderBox = await locator.evaluate(
    (el) => (el as HTMLElement).offsetHeight - (el as HTMLElement).clientHeight
  )
  expect(borderBox, 'the element draws a border').toBeGreaterThan(0)
}

/** Builds an AI-chat app schema; `design` is spread in when provided. */
function aiChatAppSchema(design?: Record<string, unknown>) {
  return {
    name: 'island-theming-ai-chat',
    ...(design ? { design } : {}),
    auth: {
      strategies: [{ type: 'emailAndPassword' }],
    },
    agents: [{ name: 'helper', role: 'member', systemPrompt: 'You are helpful.' }],
    pages: [
      {
        id: '1',
        name: 'chat',
        path: '/',
        components: [{ type: 'ai-chat', props: { agent: 'helper' } }],
      },
    ],
  } as const
}

test.describe('US-THEMING-ISLANDS-FORMS-CHAT: Forms & Chat (AI Chat) Theming Guarantees', () => {
  // ==========================================================================
  // CONTRACT — ISLAND-DEFAULTS: zero-config renders a styled chat surface.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-001: zero-config ai-chat renders a non-transparent, styled chat surface',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app with NO design tokens set at all — pure zero-config
      await startServerWithSchema(aiChatAppSchema())

      // WHEN: the page renders the ai-chat island container
      await page.goto('/')
      const container = page.locator('[data-component="ai-chat"]')
      await expect(container).toBeVisible()

      // THEN: the always-present default token layer styles the chat surface —
      // it paints the card role, never a transparent hole.
      await expectTokenBound(container, 'background-color', CARD_TOKENS)

      // AND: the container draws a border, painted in the border role.
      await expectDrawnBorder(container)
      await expectTokenBound(container, 'border-top-color', BORDER_TOKENS)

      // AND: the send button fill paints the primary role.
      const send = page.locator('[data-testid="chat-send"]')
      await expect(send).toBeVisible()
      await expectTokenBound(send, 'background-color', PRIMARY_TOKENS)
    }
  )

  // ==========================================================================
  // CONTRACT — ISLAND-RETHEME: an author token reaches the chat chrome.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-002: author border + primary tokens recolor the ai-chat chrome',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a theme with explicit author `border` + `primary` tokens.
      await startServerWithSchema(
        aiChatAppSchema({ colors: { primary: '#7c3aed', border: '#cccccc' } })
      )

      // WHEN: the page renders the ai-chat island container
      await page.goto('/')
      const container = page.locator('[data-component="ai-chat"]')
      await expect(container).toBeVisible()

      // THEN: the border role carries the author border, and the chat surface's
      // border paints it. This is the path where author surface intent flows
      // through to the migrated chrome.
      await expectTokenValue(container, BORDER_TOKENS, '#cccccc')
      await expectTokenBound(container, 'border-top-color', BORDER_TOKENS)

      // AND: the primary role carries the author primary, and the send button
      // fill paints it.
      const send = page.locator('[data-testid="chat-send"]')
      await expectTokenValue(send, PRIMARY_TOKENS, '#7c3aed')
      await expectTokenBound(send, 'background-color', PRIMARY_TOKENS)

      // AND: the surface still paints the card role (never collapses).
      await expectTokenBound(container, 'background-color', CARD_TOKENS)
    }
  )
})

// ============================================================================
// @regression — combined ai-chat (forms & chat) theming workflow.
// Consolidates every @spec contract in this file as a test.step() section.
// ============================================================================

test.describe('US-THEMING-ISLANDS-FORMS-CHAT: Forms & Chat Theming Regression', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-REGRESSION: zero-config and author-token ai-chat surfaces stay styled',
    { tag: ['@regression', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-001: zero-config ai-chat renders a non-transparent, styled chat surface', async () => {
        await startServerWithSchema(aiChatAppSchema())
        await page.goto('/')
        const container = page.locator('[data-component="ai-chat"]')
        await expect(container).toBeVisible()
        await expectTokenBound(container, 'background-color', CARD_TOKENS)
        await expectDrawnBorder(container)
        await expectTokenBound(container, 'border-top-color', BORDER_TOKENS)
        const send = page.locator('[data-testid="chat-send"]')
        await expect(send).toBeVisible()
        await expectTokenBound(send, 'background-color', PRIMARY_TOKENS)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-002: author border + primary tokens recolor the ai-chat chrome', async () => {
        await startServerWithSchema(
          aiChatAppSchema({ colors: { primary: '#7c3aed', border: '#cccccc' } })
        )
        await page.goto('/')
        const container = page.locator('[data-component="ai-chat"]')
        await expect(container).toBeVisible()
        await expectTokenValue(container, BORDER_TOKENS, '#cccccc')
        await expectTokenBound(container, 'border-top-color', BORDER_TOKENS)
        const send = page.locator('[data-testid="chat-send"]')
        await expectTokenValue(send, PRIMARY_TOKENS, '#7c3aed')
        await expectTokenBound(send, 'background-color', PRIMARY_TOKENS)
        await expectTokenBound(container, 'background-color', CARD_TOKENS)
      })
    }
  )
})
