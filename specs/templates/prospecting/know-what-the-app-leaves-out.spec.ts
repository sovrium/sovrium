/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@/specs/fixtures/hermetic'
import { templatesDir } from '@/specs/fixtures/templates'
import { newSequence, openPage, useWorkshop } from './brindlecote'
import type { Workshop } from './brindlecote'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the prospecting template: know what the app leaves out
 *
 * Source: docs/user-stories/template-apps/prospecting/stories.md (US-TEMPLATE-PROSPECTING-012),
 * what the app says it does not do, and the words it never uses.
 */

/** APP-TEMPLATE-PROSPECTING-049 */
async function expectReadsNoMailbox(workshop: Workshop, page: Page): Promise<void> {
  await openPage(page, workshop, '/my-mailbox')
  await expect(page.getByText(/sends nothing by itself/i)).toBeVisible()
  await expect(page.getByText(/does not read your mailbox/i)).toBeVisible()
}

/** APP-TEMPLATE-PROSPECTING-050 */
async function expectThreeKinds(workshop: Workshop): Promise<void> {
  const { nell } = workshop
  const sequence = await newSequence(workshop, { on: false })
  const step = (kind: string) =>
    nell.post('/api/tables/steps/records', {
      data: { fields: { sequence: sequence.id, position: 9, kind } },
    })
  expect((await step('Invitation')).ok()).toBe(false)
  for (const kind of ['Email', 'Call', 'By hand']) expect((await step(kind)).status()).toBe(201)
}

/** APP-TEMPLATE-PROSPECTING-051 */
async function expectNoClaim(): Promise<void> {
  const claim = /\b(complian(t|ce)|certified|certification|approved by|conforme|certifi\u00e9e?)\b/i
  const denied = /\b(not|never|no|nor|cannot|pas|jamais|aucune?|ni)\b/i
  const root = join(templatesDir(), 'prospecting')
  const names = await readdir(root, { recursive: true })
  const texts = names.filter((name) => /\.(ya?ml|md|json)$/.test(name))
  expect(texts.length).toBeGreaterThan(0)
  const claims: string[] = []
  for (const name of texts) {
    const lines = (await readFile(join(root, name), 'utf8')).split('\n')
    claims.push(
      ...lines
        .filter((line) => claim.test(line) && !denied.test(line))
        .map((line) => `${name}: ${line}`)
    )
  }
  expect(claims).toEqual([])
}

test.describe('US-TEMPLATE-PROSPECTING-012: Know what the app leaves out', () => {
  const workshop = useWorkshop()

  test(
    'APP-TEMPLATE-PROSPECTING-049: the app says that it does not read her mailbox, and that she tells it who answered',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Nell on the page of her mailbox
      // WHEN: she reads it
      // THEN: it says that nothing leaves by itself, and that the app does not see the answers
      await expectReadsNoMailbox(workshop(), page)
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-050: a step is an email, a call or something she does herself, and nothing else',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a sequence of the demo
      // WHEN: somebody adds a step the app would do by itself on a social network
      // THEN: the app refuses it
      await expectThreeKinds(workshop())
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-051: nothing in the app says that it is compliant, certified or approved',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: every file the template gives, the notes for the AI included
      // WHEN: each line is read
      // THEN: a line that uses such a word denies it
      await expectNoClaim()
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-KNOW-WHAT-THE-APP-LEAVES-OUT-REGRESSION: Know what the app leaves out',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-PROSPECTING-049: the app says that it does not read her mailbox, and that she tells it who answered', async () => {
        await expectReadsNoMailbox(workshop(), page)
      })

      await test.step('APP-TEMPLATE-PROSPECTING-050: a step is an email, a call or something she does herself, and nothing else', async () => {
        await expectThreeKinds(workshop())
      })

      await test.step('APP-TEMPLATE-PROSPECTING-051: nothing in the app says that it is compliant, certified or approved', async () => {
        await expectNoClaim()
      })
    }
  )
})
