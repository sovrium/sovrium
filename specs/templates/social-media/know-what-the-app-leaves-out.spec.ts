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
import { openPage, useNursery } from './marrowfern'
import type { Nursery } from './marrowfern'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the social-media template: know what the app leaves out
 *
 * Source: docs/user-stories/template-apps/social-media/stories.md (US-TEMPLATE-SOCIAL-MEDIA-013),
 * what the app says it does not do, and the words it never uses.
 */

/** Every line of the template a person or her AI reads, with the file it is in. */
async function templateLines(): Promise<readonly string[]> {
  const root = join(templatesDir(), 'social-media')
  const names = (await readdir(root, { recursive: true })).filter((name) =>
    /\.(ya?ml|md)$/.test(name)
  )
  const texts = await Promise.all(
    names.map(async (name) => {
      const lines = (await readFile(join(root, name), 'utf8')).split('\n')
      return lines.map((line) => `${name}: ${line}`)
    })
  )
  return texts.flat()
}

/** The lines that say `claim` without denying it. */
const claimsOf = (lines: readonly string[], claim: RegExp): readonly string[] =>
  lines.filter((line) => claim.test(line) && !/\b(not|never|no|nor|none|cannot)\b/i.test(line))

/** APP-TEMPLATE-SOCIAL-MEDIA-056 */
async function expectByHandSaid(nursery: Nursery, page: Page): Promise<void> {
  for (const path of ['/', '/networks']) {
    await openPage(page, nursery, path)
    await expect(page.getByText(/you publish by hand/i).first()).toBeVisible()
    await expect(page.getByText(/it never publishes/i).first()).toBeVisible()
  }
}

/** APP-TEMPLATE-SOCIAL-MEDIA-057 */
async function expectConnectedToNothing(): Promise<void> {
  const lines = await templateLines()
  const having = (words: RegExp) => lines.filter((line) => words.test(line))
  expect(having(/type: ['"]?cron\b/)).not.toEqual([])
  expect(having(/: \s*connections:/)).toEqual([])
  expect(having(/type: ['"]?(http|webhook)\b/)).toEqual([])
}

/** APP-TEMPLATE-SOCIAL-MEDIA-058 */
async function expectNothingPromised(): Promise<void> {
  const lines = await templateLines()
  expect(lines.some((line) => /you publish by hand/i.test(line))).toBe(true)
  const alone =
    /\bpublish(es|ing)? (it |them )?(for (you|her)|automatically|by itself)|auto-?publish/i
  const allowed = /\b(complian(t|ce)|certified|certification|approved by|lawful|legally)\b/i
  expect(claimsOf(lines, alone)).toEqual([])
  expect(claimsOf(lines, allowed)).toEqual([])

  // A button is an order to the app, so none names what only she does, in either language
  const buttons = lines.flatMap(
    (line) => /languages\.yaml:\s+action\.[\w-]+: ['"](.+)['"]$/.exec(line)?.[1] ?? []
  )
  const order = /^post\b|\b(re)?(publish|publier)\b|\b(send|envoyer)\b/i
  expect(buttons).toEqual(expect.arrayContaining(['It is out', "C'est en ligne"]))
  expect('Publish it here after all').toMatch(order)
  expect(buttons.filter((words) => order.test(words))).toEqual([])
}

test.describe('US-TEMPLATE-SOCIAL-MEDIA-013: Know what the app leaves out', () => {
  const nursery = useNursery()

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-056: the app says that she publishes by hand, where she publishes and where she names her networks',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the demo
      // WHEN: Ines opens both pages
      // THEN: each says so
      await expectByHandSaid(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-057: the app asks for no password of a network, and nothing in it can reach one',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the configuration of the template
      // WHEN: its automations and its connections are read
      // THEN: its reminder is there, but no connection, and no step that calls an address
      await expectConnectedToNothing()
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-058: nothing in the app says that it publishes for her, or that a post is allowed',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: every file the template gives, the notes for the AI included
      // WHEN: each line is read
      // THEN: a line that uses such a word denies it, and no button tells the app to publish or to send
      await expectNothingPromised()
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-KNOW-WHAT-THE-APP-LEAVES-OUT-REGRESSION: Know what the app leaves out',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-056: the app says that she publishes by hand, where she publishes and where she names her networks', async () => {
        await expectByHandSaid(nursery(), page)
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-057: the app asks for no password of a network, and nothing in it can reach one', async () => {
        await expectConnectedToNothing()
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-058: nothing in the app says that it publishes for her, or that a post is allowed', async () => {
        await expectNothingPromised()
      })
    }
  )
})
