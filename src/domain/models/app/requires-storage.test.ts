/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe } from 'bun:test'
import { appUsesStorage } from './requires-storage'
import type { App } from '.'

const baseApp = (overrides: Record<string, unknown>): App =>
  ({
    name: 'Test App',
    ...overrides,
  }) as unknown as App

describe('appUsesStorage', () => {
  const cases: ReadonlyArray<{
    readonly name: string
    readonly app: App
    readonly expected: boolean
  }> = [
    {
      name: 'a bare app names no storage surface → false',
      app: baseApp({}),
      expected: false,
    },
    {
      // Declaring a bucket IS the statement that this app stores files.
      name: 'a declared bucket → true',
      app: baseApp({ buckets: [{ name: 'files' }] }),
      expected: true,
    },
    {
      name: 'an empty buckets array → false',
      app: baseApp({ buckets: [] }),
      expected: false,
    },
    {
      name: 'a single-attachment column → true',
      app: baseApp({
        tables: [
          { id: 1, name: 'docs', fields: [{ id: 1, name: 'file', type: 'single-attachment' }] },
        ],
      }),
      expected: true,
    },
    {
      name: 'a multiple-attachments column → true',
      app: baseApp({
        tables: [
          {
            id: 1,
            name: 'docs',
            fields: [{ id: 1, name: 'files', type: 'multiple-attachments' }],
          },
        ],
      }),
      expected: true,
    },
    {
      name: 'a table with no attachment column → false',
      app: baseApp({
        tables: [
          { id: 1, name: 'docs', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
      }),
      expected: false,
    },
    {
      // A standalone `attachment` input is a file upload with NO column behind
      // it, which is exactly why the column list cannot answer for it.
      name: 'a standalone attachment form field → true',
      app: baseApp({
        forms: [
          {
            name: 'apply',
            path: '/apply',
            fields: [{ kind: 'standalone', name: 'cv', inputType: 'attachment' }],
          },
        ],
      }),
      expected: true,
    },
    {
      name: 'a standalone non-attachment form field → false',
      app: baseApp({
        forms: [
          {
            name: 'apply',
            path: '/apply',
            fields: [{ kind: 'standalone', name: 'note', inputType: 'long-text' }],
          },
        ],
      }),
      expected: false,
    },
    {
      // The `kind` half of the pair is load-bearing: a table-bound field also
      // carries an `inputType`-shaped world, and matching on the literal alone
      // would let an unrelated field answer for storage.
      name: 'a non-standalone field spelling `attachment` → false',
      app: baseApp({
        forms: [
          {
            name: 'apply',
            path: '/apply',
            fields: [{ kind: 'section', heading: 'attachment' }],
          },
        ],
      }),
      expected: false,
    },
  ]

  cases.forEach(({ name, app, expected }) => {
    test(name, () => {
      expect(appUsesStorage(app)).toBe(expected)
    })
  })
})
