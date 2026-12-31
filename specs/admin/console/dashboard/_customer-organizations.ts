/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How the console specs of customer organisations read a page: its table by
 * column, its facts by name, its words in one language against another, and
 * what a phone shows. Used by `customer-organizations.spec.ts` and
 * `records-organization.spec.ts` beside it.
 */

import { items } from '@/specs/admin/_items'
import { expect } from '@/specs/fixtures'
import type { ScenePerson } from '@/specs/fixtures/organizations'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

/** What the console page itself draws, its menu and header aside. */
export const surface = (page: Page): Locator => page.getByRole('main')

/** Open an address of the console, which must be a page. */
export const openConsole = async (page: Page, address: string): Promise<void> => {
  const response = await page.goto(address)
  expect(response?.status(), `the page ${address}`).toBe(200)
}

/** The cell of a line under a column, found by the words of its header. */
export const cellUnder = async (line: Locator, column: string): Promise<Locator> => {
  const table = line.locator('xpath=ancestor::table[1]')
  const headers = await table.locator('thead th').allInnerTexts()
  const at = headers.findIndex((header) => header.trim().startsWith(column))
  expect(at, `the column ${column} among ${headers.join(', ')}`).toBeGreaterThanOrEqual(0)
  return line.locator('td').nth(at)
}

/** The columns a table draws, in order. */
export const columnsOf = async (list: Locator): Promise<readonly string[]> => {
  await expect(items(list).first()).toBeVisible()
  const headers = await list.locator('thead th').allInnerTexts()
  return headers.map((header) => header.trim()).filter((header) => header !== '')
}

/** What the page says of one fact. */
export const factOf = (page: Page, fact: string): Locator =>
  surface(page)
    .getByRole('term')
    .filter({ hasText: new RegExp(`^\\s*${fact}\\s*$`) })
    .locator('xpath=following-sibling::*[1]')

/** A dialog, by its title, whether or not it interrupts. */
export const dialogNamed = (page: Page, name: string | RegExp): Locator =>
  page.getByRole('dialog', { name }).or(page.getByRole('alertdialog', { name }))

/** Any dialog open on the page. */
export const anyDialog = (page: Page): Locator =>
  page.getByRole('dialog').or(page.getByRole('alertdialog'))

/** A day as the console writes it in English, whichever order its locale takes. */
export const onDay = (day: number, month: string, year: number): RegExp =>
  new RegExp(`\\b${day} ${month}[a-z]* ${year}\\b|\\b${month}[a-z]* ${day}, ${year}\\b`)

/** The documents the page loads from now on. */
export const countDocumentLoads = (page: Page): { readonly loads: () => number } => {
  const seen = { loads: 0 }
  page.on('request', (request) => {
    if (request.resourceType() === 'document' && request.frame() === page.mainFrame()) {
      seen.loads += 1
    }
  })
  return { loads: () => seen.loads }
}

/** The statements one request costs, asked a second time: the first pays for the session. */
export const statementsOf = async (
  request: APIRequestContext,
  address: string
): Promise<number> => {
  await request.get(address)
  const response = await request.get(address)
  expect(response.status(), address).toBe(200)
  const counted = response.headers()['x-sovrium-db-queries']
  expect(counted, 'the count of statements is reported').toBeDefined()
  return Number(counted)
}

/** Have the console, and what staff are answered, speak this language to her from now on. */
export const readIn = async (
  { request }: ScenePerson,
  language: 'en-US' | 'fr-FR'
): Promise<void> => {
  const saved = await request.post('/api/auth/update-user', { data: { language } })
  expect(saved.status(), await saved.text()).toBe(200)
}

/** Have the console speak French to her from the next page on. */
export const speakFrenchTo = (person: ScenePerson): Promise<void> => readIn(person, 'fr-FR')

/** Every line of words a person reads or hears inside `scope`, numbers and signs aside. */
export const wordsOf = async (scope: Locator): Promise<readonly string[]> => {
  const lines = await scope.evaluateAll((roots) =>
    roots.flatMap((root) => {
      const found: string[] = []
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        const parent = node.parentElement
        if (parent === null || parent.closest('script, style, template') !== null) continue
        // An option of a closed select is not drawn, and is read all the same.
        if (parent.closest('select') === null && !parent.checkVisibility()) continue
        found.push(node.textContent ?? '')
      }
      for (const element of [root, ...Array.from(root.querySelectorAll('*'))]) {
        for (const name of ['aria-label', 'placeholder', 'title']) {
          found.push(element.getAttribute(name) ?? '')
        }
      }
      return found
    })
  )
  return lines.map((line) => line.replace(/\s+/g, ' ').trim()).filter((line) => /\p{L}/u.test(line))
}

/**
 * No line of the French screens is one of the English ones, but the words both
 * languages share and what the app itself holds: names, addresses, titles.
 */
export const expectAllTranslated = (
  english: readonly string[],
  french: readonly string[],
  same: readonly string[]
): void => {
  expect(english.length, 'lines read in English').toBeGreaterThan(10)
  expect(french.length, 'lines read in French').toBeGreaterThan(10)
  const left = new Set(english)
  for (const line of same) left.delete(line)
  expect(
    french.filter((line) => left.has(line)),
    'English lines left on the French screens'
  ).toEqual([])
}

export const PHONE = { width: 390, height: 844 } as const

/** Every control and line of `scope` is within the width of the screen, and nothing moves sideways. */
export const expectWithinScreen = async (scope: Locator, what: string): Promise<void> => {
  await expect(scope).toBeVisible()
  const { drawn, outside, sideways } = await scope.evaluate((root) => {
    const inside = Array.from(root.querySelectorAll('*')).filter(
      (element) => element.checkVisibility() && element.getBoundingClientRect().width > 1
    )
    // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page: `evaluate` serialises this body alone
    const said = (element: Element) => (element.textContent ?? element.tagName).trim().slice(0, 60)
    const holdsWords = (element: Element) =>
      element.matches('button, a[href], input, select, textarea') ||
      Array.from(element.childNodes).some(
        (node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? '').trim() !== ''
      )
    const lines = inside.filter(holdsWords)
    return {
      drawn: lines.length,
      outside: lines
        .filter((element) => {
          const box = element.getBoundingClientRect()
          return box.left < -1 || box.right > window.innerWidth + 1
        })
        .map(said),
      sideways: [document.documentElement, root, ...inside]
        .filter(
          (element) =>
            (element === document.documentElement ||
              ['auto', 'scroll'].includes(getComputedStyle(element).overflowX)) &&
            element.scrollWidth > element.clientWidth + 1
        )
        .map((element) => element.getAttribute('data-testid') ?? said(element)),
    }
  })
  expect(drawn, `lines drawn ${what}`).toBeGreaterThan(0)
  expect(outside, `past the edge of the screen ${what}`).toEqual([])
  expect(sideways, `moves sideways ${what}`).toEqual([])
}
