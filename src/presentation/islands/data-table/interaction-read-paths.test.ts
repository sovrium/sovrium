/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A sort, a filter from a control, a page turn and a page size send their read
 * at once: no timer stands between the reader's press and the request. Only a
 * typed search term waits, and its wait is not decided in these files. Read
 * off the source of the paths a sort or a filter travels, so a debounce added
 * to any of them fails here.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'

const ISLANDS = join(import.meta.dir, '..')

/** The modules a sort, a filter, a page turn or a page size goes through before its read. */
const INTERACTION_READ_PATHS = [
  'data-table/use-data-table-query.ts',
  'data-table/data-table-fetch.ts',
  'data-table/island/setup/use-records-query.ts',
  'data-table/island/setup/use-effective-query.ts',
  'data-table/island/setup/use-page-reset-on-narrowing.ts',
  'hooks/use-records-query.ts',
  'hooks/use-shared-filter.ts',
  'hooks/use-lazy-shared-filter.ts',
  'runtime/shared-filter-param.ts',
] as const

/** A wait of any kind: a timer, a debounced value, a throttle. */
const WAIT = /\b(?:setTimeout|setInterval|requestIdleCallback|useDebounced\w*|debounce|throttle)\b/

describe('a sort, a filter and a page turn read at once', () => {
  for (const path of INTERACTION_READ_PATHS) {
    test(`${path} holds no timer`, () => {
      const source = readFileSync(join(ISLANDS, path), 'utf8')
      expect(source.length).toBeGreaterThan(0)
      expect(source.match(WAIT)?.[0]).toBeUndefined()
    })
  }
})
