/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { PAGE_IMPORT_REPORT_FORMAT, pageImportReportSchema } from './page-import-report'

const report = {
  format: PAGE_IMPORT_REPORT_FORMAT,
  version: 1,
  source: { path: 'harbour-ops.penpot', format: 'penpot', forced: false },
  pages: [
    {
      name: 'dashboard',
      matched: ['dashboard:/components/0', 'dashboard:/components/1'],
      moved: [{ node: 'dashboard:/components/1', to: 'dashboard:/components/0' }],
      added: [{ node: 'dashboard:/components/2', type: 'badge' }],
      removed: ['dashboard:/components/3'],
      changes: [
        {
          node: 'dashboard:/components/0',
          property: 'variant',
          before: 'default',
          after: 'outline',
        },
        {
          node: 'dashboard:/components/0',
          property: 'layout.gap',
          before: '1rem',
          after: '1.5rem',
        },
      ],
      offScale: [
        {
          node: 'dashboard:/components/0',
          property: 'layout.padding',
          value: '13px',
          nearestToken: 'spacing.3',
        },
      ],
      refused: [
        {
          node: 'dashboard:/components/4',
          code: 'BINDING_EDIT',
          reason: 'The text is filled by $record.title.',
        },
        {
          node: 'dashboard:/components/5/children/0',
          code: 'TEMPLATE_EDIT_OUT_OF_SCOPE',
          reason: 'Inside stat-card.',
        },
      ],
      translations: [
        {
          node: 'dashboard:/components/6',
          key: '$t:dashboard.title',
          before: 'Overview',
          after: 'At a glance',
        },
      ],
      ignored: [{ node: 'dashboard:/components/7', reason: 'An island internals are never read.' }],
    },
  ],
  templates: { imported: false, found: 1 },
}

describe('pageImportReportSchema', () => {
  test('decodes a dry-run report holding every list', () => {
    expect(decodeSafe(pageImportReportSchema)(report).success).toBe(true)
  })

  test('decodes a write that changed nothing, and one that wrote a sidecar', () => {
    expect(
      decodeSafe(pageImportReportSchema)({ ...report, written: { config: 'app.yaml', bytes: 0 } })
        .success
    ).toBe(true)
    expect(
      decodeSafe(pageImportReportSchema)({
        ...report,
        written: {
          bytes: 812,
          sidecars: [
            {
              page: 'dashboard',
              path: 'pages/dashboard.page.json',
              importLine: "import dashboard from './dashboard.page.json'",
            },
          ],
        },
      }).success
    ).toBe(true)
  })

  test('refuses a report claiming templates were imported', () => {
    expect(
      decodeSafe(pageImportReportSchema)({ ...report, templates: { imported: true, found: 1 } })
        .success
    ).toBe(false)
  })

  test('refuses a source format the page import does not read, and an unknown refusal code', () => {
    expect(
      decodeSafe(pageImportReportSchema)({
        ...report,
        source: { ...report.source, format: 'style-dictionary' },
      }).success
    ).toBe(false)
    const [page] = report.pages
    expect(
      decodeSafe(pageImportReportSchema)({
        ...report,
        pages: [
          { ...page, refused: [{ node: 'dashboard:/components/4', code: 'GUESSED', reason: 'x' }] },
        ],
      }).success
    ).toBe(false)
  })

  test('decodes a round-trip report: conflicts, a new page, token changes, board verdicts and rewritten literals', () => {
    const [page] = report.pages
    const roundTrip = {
      ...report,
      pages: [
        {
          ...page,
          conflicts: [
            {
              node: 'dashboard:/components/1',
              property: 'layout.gap',
              kept: 'style',
              overridden: ['class', 'data-kit-layout'],
              value: '2rem',
            },
          ],
        },
        { ...page, name: 'usage', created: { path: '/settings/usage', like: 'settings' } },
      ],
      boards: [
        {
          drawing: 'dashboard/Dashboard.dc.html',
          page: 'dashboard',
          unchanged: false,
          carried: ['dashboard:/components/1'],
          kept: ['dashboard:/components/6'],
          refused: ['dashboard:/components/4'],
        },
      ],
      tokens: {
        changes: [{ token: 'primary', theme: 'light', before: '#3b5bdb', after: '#1c3faa' }],
        written: false,
        reason: 'A TypeScript config is never edited for tokens.',
      },
      written: {
        bytes: 31,
        literals: [
          {
            file: 'app.ts',
            line: 13,
            before: 'Every open ticket, newest first.',
            after: 'All open tickets, oldest first.',
          },
        ],
      },
    }
    expect(decodeSafe(pageImportReportSchema)(roundTrip).success).toBe(true)
  })

  test('decodes the two round-trip refusal codes, and refuses an unknown layout source', () => {
    const [page] = report.pages
    const refusals = {
      ...report,
      pages: [
        {
          ...page,
          refused: [
            {
              node: 'dashboard:/components/3',
              code: 'NOT_A_LITERAL',
              reason: 'The text is computed at shell.ts:6.',
            },
            {
              node: 'dashboard:/components/5',
              code: 'UNDECLARED_REFERENCE',
              reason: 'The source names the table deployments, which this config does not declare.',
            },
          ],
        },
      ],
    }
    expect(decodeSafe(pageImportReportSchema)(refusals).success).toBe(true)
    const guessed = {
      ...report,
      pages: [
        {
          ...page,
          conflicts: [
            {
              node: 'dashboard:/components/1',
              property: 'layout.gap',
              kept: 'tailwind',
              overridden: [],
              value: '2rem',
            },
          ],
        },
      ],
    }
    expect(decodeSafe(pageImportReportSchema)(guessed).success).toBe(false)
  })

  test('refuses a rewritten literal at line zero', () => {
    expect(
      decodeSafe(pageImportReportSchema)({
        ...report,
        written: { bytes: 1, literals: [{ file: 'app.ts', line: 0, before: 'a', after: 'b' }] },
      }).success
    ).toBe(false)
  })
})
