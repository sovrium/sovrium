/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the one-time-code input, `type: input-otp`
 *
 * User Story: US-PAGES-FORM-CONTROLS-ONE-TIME-CODE
 * Source: src/domain/models/app/pages/components/component-types/form-controls/input-otp.ts
 * Decision: DEC-139 — a component type of its own, under the shadcn name; `inputType:
 * one-time-code` is refused naming it (`-006`)
 *
 * `auth.emailTemplates.emailOtp` mails a verification code; this is the control to TYPE that code
 * back.
 *
 * ─── WHY THE AUTOFILL ATTRIBUTES ARE THE WHOLE POINT ───────────────────────
 *
 * A code box that is merely `type="text"` works and is miserable: the phone
 * that just received the SMS will not offer the code, and the keyboard comes
 * up alphabetic. `autocomplete="one-time-code"` plus a numeric `inputmode` is
 * what platforms key their autofill on, so `-002` asserts them rather than
 * treating them as styling.
 */

const otpApp = (input: Record<string, unknown>) => ({
  name: 'one-time-code-app',
  pages: [
    {
      id: '1',
      name: 'verify',
      path: '/verify',
      meta: { lang: 'en-US', title: 'Verify', description: 'Enter your code' },
      components: [
        {
          type: 'input-otp',
          props: { 'data-testid': 'code', label: 'Verification code' },
          ...input,
        },
      ],
    },
  ],
})

/**
 * The same verification page, its code box declared by the shadcn name.
 * Typed loosely on purpose: the literal joins the component union with its
 * renderer, and the refusal case carries a key the type refuses.
 */
const otpTypeApp = (input: Record<string, unknown>) =>
  ({
    name: 'input-otp-app',
    pages: [
      {
        id: '1',
        name: 'verify',
        path: '/verify',
        meta: { lang: 'en-US', title: 'Verify', description: 'Enter your code' },
        components: [
          {
            type: 'input-otp',
            props: { 'data-testid': 'code', label: 'Verification code' },
            ...input,
          },
        ],
      },
    ],
  }) as unknown as AppEncoded

test.describe('US-PAGES-FORM-CONTROLS-ONE-TIME-CODE: One-Time Code Input', () => {
  test(
    'APP-PAGES-ONETIMECODE-001: should render a labelled code entry that accepts the mailed code',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a verification page carrying a one-time-code input
      await startServerWithSchema(otpApp({}))

      // WHEN: the page loads and the reader types the code they were sent
      await page.goto('/verify')
      const code = page.getByLabel('Verification code')
      await expect(code).toBeVisible()
      await code.fill('418902')

      // THEN: the value is held whole. However the control is segmented on
      // screen, what it SUBMITS is one string — a form reading six fields
      // would be a different contract from every other input.
      await expect(code).toHaveValue('418902')
    }
  )

  test(
    'APP-PAGES-ONETIMECODE-002: should carry the attributes a device keys its autofill on',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same page
      await startServerWithSchema(otpApp({}))

      // WHEN: it loads
      await page.goto('/verify')

      // THEN — THE REASON THIS IS A TYPE AND NOT A CSS CLASS. These two
      // attributes are the entire functional difference between this and a
      // text box: without them the phone that just received the code will not
      // offer it, and the reader gets an alphabetic keyboard for six digits.
      const code = page.getByLabel('Verification code')
      await expect(code).toHaveAttribute('autocomplete', 'one-time-code')
      await expect(code).toHaveAttribute('inputmode', 'numeric')

      // AND: it is not literally `type="one-time-code"`, which is not an HTML
      // input type and would make the browser fall back to `text` while
      // discarding the numeric keyboard.
      await expect(code).not.toHaveAttribute('type', 'one-time-code')
    }
  )

  // ── `type: input-otp` — the shadcn name for the same box ─────────────────
  //
  // The shadcn names are the only spelling, so `-001` and `-002` run on `type: input-otp` too.
  // `-003`..`-005` pin the type, and `-006` pins the refusal of `inputType: one-time-code`.

  test(
    'APP-PAGES-ONETIMECODE-003: type: input-otp is a labelled code entry that holds the mailed code as one value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a verification page whose code box is declared as `input-otp`
      await startServerWithSchema(otpTypeApp({}))

      // WHEN: the reader types the code they were sent
      await page.goto('/verify')
      const code = page.getByLabel('Verification code')
      await expect(code).toBeVisible()
      await code.fill('418902')

      // THEN: the code is held whole — one value, however the box is drawn
      await expect(code).toHaveValue('418902')
    }
  )

  test(
    'APP-PAGES-ONETIMECODE-004: type: input-otp carries the autofill hint and a numeric keyboard with no inputType declared',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same page, which declares no `inputType` anywhere
      await startServerWithSchema(otpTypeApp({}))

      // WHEN: it loads
      await page.goto('/verify')

      // THEN: the type alone is enough for the phone to offer the code it just
      // received and to bring up the digit keyboard
      const code = page.getByLabel('Verification code')
      await expect(code).toHaveAttribute('autocomplete', 'one-time-code')
      await expect(code).toHaveAttribute('inputmode', 'numeric')
      await expect(code).not.toHaveAttribute('type', 'one-time-code')
    }
  )

  test(
    'APP-PAGES-ONETIMECODE-005: inputType on an input-otp is refused at boot, saying the box is always a one-time code',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: an input-otp that also names an input type — whether the
      // one it already is or another one, the key has nothing to choose
      for (const inputType of ['one-time-code', 'text'] as const) {
        // THEN: the boot fails, and the message tells the author to drop it
        await expect(startServerWithSchema(otpTypeApp({ inputType })), inputType).rejects.toThrow(
          /`inputType`[\s\S]*an `input-otp` is always a one-time code; drop the key/
        )
      }
    }
  )

  test(
    'APP-PAGES-ONETIMECODE-006: inputType: one-time-code on an input is refused at boot, naming type: input-otp',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the verification page written with a plain `input` asking for the one-time-code
      // value. The value is assembled from pieces so no migration sweep rewrites the input under
      // test.
      const retiredValue = ['one-time', 'code'].join('-')
      const retiredPage = otpTypeApp({ type: 'input', inputType: retiredValue })

      // WHEN: the app boots
      // THEN: the boot fails, and the message names the type that replaces the value — the box is
      // `type: input-otp`, with no `inputType` at all
      await expect(startServerWithSchema(retiredPage)).rejects.toThrow(
        /`inputType: one-time-code` is now its own type: use `type: input-otp`\./
      )

      // AND: a plain `input` asking for an ordinary value still boots, so the
      // refusal is about the retired value and not about the key
      await startServerWithSchema(otpTypeApp({ type: 'input', inputType: 'text' }))
    }
  )

  test(
    'APP-PAGES-ONETIMECODE-REGRESSION: a reader receives a code, types it, and the field holds it whole',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await test.step('Setup: a verification page', async () => {
        await startServerWithSchema(otpApp({}))
        await page.goto('/verify')
      })

      await test.step('APP-PAGES-ONETIMECODE-002: the autofill attributes are present', async () => {
        const code = page.getByLabel('Verification code')
        await expect(code).toHaveAttribute('autocomplete', 'one-time-code')
        await expect(code).toHaveAttribute('inputmode', 'numeric')
      })

      await test.step('APP-PAGES-ONETIMECODE-001: the typed code is held whole', async () => {
        const code = page.getByLabel('Verification code')
        await code.fill('418902')
        await expect(code).toHaveValue('418902')
      })

      await test.step('APP-PAGES-ONETIMECODE-REGRESSION-2 + APP-PAGES-ONETIMECODE-005: inputType on an input-otp is refused at boot', async () => {
        await expect(
          // shadcn-codemod: keep — `inputType` on an `input-otp` is the refused input
          startServerWithSchema(otpTypeApp({ inputType: 'one-time-code' }))
        ).rejects.toThrow(/an `input-otp` is always a one-time code; drop the key/)
      })

      await test.step('APP-PAGES-ONETIMECODE-006: inputType: one-time-code on an input is refused at boot, naming type: input-otp', async () => {
        const retiredValue = ['one-time', 'code'].join('-')
        await expect(
          startServerWithSchema(otpTypeApp({ type: 'input', inputType: retiredValue }))
        ).rejects.toThrow(/`inputType: one-time-code` is now its own type: use `type: input-otp`\./)
      })

      await test.step('Setup: a verification page declaring type: input-otp', async () => {
        await startServerWithSchema(otpTypeApp({}))
        await page.goto('/verify')
      })

      await test.step('APP-PAGES-ONETIMECODE-004: the autofill attributes are present', async () => {
        const code = page.getByLabel('Verification code')
        await expect(code).toHaveAttribute('autocomplete', 'one-time-code')
        await expect(code).toHaveAttribute('inputmode', 'numeric')
      })

      await test.step('APP-PAGES-ONETIMECODE-003: the typed code is held whole', async () => {
        const code = page.getByLabel('Verification code')
        await code.fill('418902')
        await expect(code).toHaveValue('418902')
      })
    }
  )
})
