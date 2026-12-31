/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { PUBLIC_README_BODY } from './scaffold-content'

const TEMPLATES_DIR = resolve(import.meta.dir, '../../../templates')

/**
 * How many templates the catalogue registers: the floor every walk below must
 * reach. Read from `catalog.json` rather than written as a number, so adding
 * or retiring a template never leaves a stale floor behind.
 */
const CATALOG_TEMPLATE_COUNT = Object.keys(
  JSON.parse(readFileSync(join(TEMPLATES_DIR, 'catalog.json'), 'utf-8')) as Record<string, unknown>
).length

const templateSlugs = (): readonly string[] =>
  readdirSync(TEMPLATES_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()

/**
 * The drift guard for `public/README.md`: both exits write {@link
 * PUBLIC_README_BODY}, so no template checks in a copy of its own that could
 * drift from it.
 */
describe('PUBLIC_README_BODY', () => {
  test('is the only source: no template checks in a public/README.md', () => {
    const slugs = templateSlugs()

    // FLOOR: an empty walk would read as "none checked in".
    expect(slugs.length, `found too few templates under ${TEMPLATES_DIR}`).toBeGreaterThanOrEqual(
      CATALOG_TEMPLATE_COUNT
    )

    const checkedIn = slugs.filter((slug) =>
      existsSync(join(TEMPLATES_DIR, slug, 'public', 'README.md'))
    )

    expect(
      checkedIn,
      `these templates check in a public/README.md, a second source beside ` +
        `PUBLIC_README_BODY that the scaffold would copy instead: ${checkedIn.join(', ')}.`
    ).toEqual([])
    expect(PUBLIC_README_BODY.length).toBeGreaterThan(0)
  })
})
