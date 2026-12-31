/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { captureCliCommand } from '@/specs/fixtures/cli'
import { expect, test } from '@/specs/fixtures/hermetic'
import { waitForIslandReady } from '@/specs/fixtures/island'
import {
  CONFIG_PATH,
  englishOnlyWords,
  isoDay,
  logCall,
  NORA,
  opened,
  part,
  press,
  rows,
  RUTH,
  say,
  TOM,
  typedDay,
  unique,
  useTemplate,
} from './demo'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the crm template: the storyline
 *
 * Source: docs/user-stories/template-apps/crm/stories.md (US-TEMPLATE-CRM-001)
 *
 * One file per story: each job, then each area, has its own beside this one.
 */

const app = useTemplate()

async function expectEachRoleLandsAtWork(page: Page): Promise<void> {
  const validated = await captureCliCommand('validate', [CONFIG_PATH])
  expect(validated.exitCode, validated.stderr).toBe(0)
  await (await app.as(page, TOM)).open('/')
  await expect(page).toHaveURL(/\/today/)
  await expect(part(page, say('today.late')).getByRole('listitem').first()).toBeVisible()
  await (await app.as(page, RUTH)).open('/')
  await expect(page).toHaveURL(/\/figures/)
}

/** The amount won lately, as the figures show it. */
async function amountWon(page: Page): Promise<number> {
  const figure = page.locator('[data-component-type="kpi"]').filter({ hasText: say('figures.won') })
  await expect(figure).toHaveText(/,\d{3}\s*$/)
  return Number((await figure.innerText()).trim().split(/\s/).at(-1)!.replaceAll(',', ''))
}

async function expectAWorkingDay(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const { contactId, dealId, deal } = await tom.customer()
  const late = unique('Hear what they think of the quote')
  const said = unique('They sign if we start in spring')
  const next = unique('Send the spring dates')
  await tom.add('tasks', {
    title: late,
    due_date: isoDay(-2),
    contact: Number(contactId),
    deal: Number(dealId),
  })
  await tom.open('/figures')
  const before = await amountWon(page)

  await tom.open('/today')
  const lateTasks = part(page, say('today.late'))
  await press(lateTasks.getByRole('listitem').filter({ hasText: late }), say('task.tick-log'))
  await expect(page).toHaveURL(/\/calls\/new\?/)
  await logCall(page.getByRole('main').locator('form'), { said, next, nextDay: typedDay(0) })
  await tom.openUntil('/today', () =>
    expect(part(page, say('today.due'))).toContainText(next, { timeout: 2000 })
  )
  await expect(lateTasks).not.toContainText(late)

  await tom.open(`/deals/${dealId}`)
  await expect(part(page, say('activities.many'))).toContainText(said)
  await press(page, say('stage.won'))
  await tom.openUntil('/deals/list?tab=won', () =>
    expect(rows(page).filter({ hasText: deal })).toHaveCount(1, { timeout: 2000 })
  )
  await tom.openUntil('/figures', async () => {
    expect(await amountWon(page)).toBe(before + 34_500)
  })
}

/** Put the app in French, with the button at the foot of the menu. */
async function readInFrench(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'English' }).click()
  await page.getByRole('menuitemradio', { name: 'Français' }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', /^fr/)
}

async function expectACallInFrench(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const { contactId } = await tom.customer()
  const said = unique('Veut poser les panneaux au printemps')
  const next = unique('Envoyer les dates')
  await tom.open(`/contacts/${contactId}`)
  await readInFrench(page)
  await press(page, say('action.log-call', 'fr'))
  await logCall(opened(page), { said, next, nextDay: typedDay(3) }, 'fr')
  await tom.openUntil(`/contacts/${contactId}`, () =>
    expect(part(page, say('section.next', 'fr'))).toContainText(next, { timeout: 2000 })
  )
  await expect(part(page, say('section.next', 'fr'))).toContainText('dans 3 jours')
  const history = part(page, say('activities.many', 'fr'))
  await expect(history).toContainText(said)
  await expect(history).toContainText(say('outcome.spoke', 'fr'))
}

const PAGES = {
  '/today': 'today.title',
  '/tasks': 'tasks.many',
  '/calls': 'activities.many',
  '/calls/new': 'log.title',
  '/contacts': 'contacts.many',
  '/companies': 'companies.many',
  '/deals': 'deals.many',
  '/deals/list': 'deals.all',
  '/deals/calendar': 'nav.calendar',
  '/enquiries': 'enquiries.many',
  '/figures': 'figures.title',
  '/bring-in': 'bring.title',
  '/bin': 'bin.title',
}

async function expectEveryPageInFrench(page: Page): Promise<void> {
  const nora = await app.as(page, NORA)
  await nora.open('/today')
  await readInFrench(page)
  const english = englishOnlyWords()
  for (const [path, title] of Object.entries(PAGES)) {
    await nora.open(path)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(say(title, 'fr'))
    await waitForIslandReady(page)
    const lines = (await page.locator('body').innerText()).split(/\n|\t/).map((line) => line.trim())
    expect(
      lines.filter((line) => line.includes('$t:') || english.has(line)),
      path
    ).toEqual([])
  }
}

test(
  'APP-TEMPLATE-CRM-152: the template validates, boots with its demo, and opens on Today for a salesperson and on Figures for a reader',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: the template, booted with its demo
    // WHEN: a salesperson, then a reader, opens the app
    // THEN: the first starts with her late tasks, the second with the figures
    await expectEachRoleLandsAtWork(page)
  }
)

test(
  'APP-TEMPLATE-CRM-153: in one working day a late task is done and its call logged, the next step joins the tasks, and the deal is won and counted',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a task two days late, about a deal whose quote is sent
    // WHEN: a salesperson does it, logs the call with a next step, and wins the deal
    // THEN: the step is due, the call is on the deal, and the figures count what was won
    await expectAWorkingDay(page)
  }
)

test(
  'APP-TEMPLATE-CRM-154: the same call and next step are logged in French, and the contact page shows them in French',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a salesperson who reads the app in French
    // WHEN: she logs a call with a next step
    // THEN: the page of the contact shows both under French titles
    await expectACallInFrench(page)
  }
)

test(
  'APP-TEMPLATE-CRM-155: every page of the app has its French title, with no raw key left on it',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: an admin who reads the app in French
    // WHEN: she opens every page of the menu
    // THEN: each has its French title, with no English wording and no raw key
    await expectEveryPageInFrench(page)
  }
)

test(
  'APP-TEMPLATE-CRM-REGRESSION: the CRM template carries a small business through its day, in two languages',
  { tag: ['@regression', '@domain:templates'] },
  async ({ page }) => {
    test.setTimeout(300_000)

    await test.step('APP-TEMPLATE-CRM-152: each role lands at work', () =>
      expectEachRoleLandsAtWork(page))

    await test.step('APP-TEMPLATE-CRM-153: a working day', () => expectAWorkingDay(page))

    await test.step('APP-TEMPLATE-CRM-154: a call in French', () => expectACallInFrench(page))

    await test.step('APP-TEMPLATE-CRM-155: every page in French', () =>
      expectEveryPageInFrench(page))
  }
)
