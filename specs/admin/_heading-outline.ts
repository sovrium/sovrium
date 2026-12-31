/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The heading outline of a console page.
 *
 * Read off the page's main content in document order, so a surface asserting
 * "no level is skipped" says what a screen reader's headings list says, whatever
 * size the headings are painted at.
 */

import { expect, type Page } from '@playwright/test'

/** The heading levels inside `#admin-surface-content`, in document order. */
export const headingLevels = (page: Page): Promise<readonly number[]> =>
  page
    .locator('#admin-surface-content')
    .locator('h1, h2, h3, h4, h5, h6')
    .evaluateAll((headings) =>
      headings
        .filter((heading) => (heading as HTMLElement).offsetParent !== null)
        .map((heading) => Number(heading.tagName.slice(1)))
    )

/** Asserts the outline opens on one `h1` and never steps down more than one level. */
export async function expectNoSkippedHeadingLevel(page: Page): Promise<void> {
  await expect
    .poll(async () => {
      const levels = await headingLevels(page)
      const skipped = levels.filter((level, index) => index > 0 && level > levels[index - 1]! + 1)
      return { first: levels[0], skipped }
    })
    .toEqual({ first: 1, skipped: [] })
}
