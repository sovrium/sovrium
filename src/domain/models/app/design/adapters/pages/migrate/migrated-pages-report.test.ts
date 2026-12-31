/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { migratedPagesReportSchema } from './migrated-pages-report'

/** A Retool classic migration: one page written, one table reported unbound, one chart unmapped. */
const RETOOL_REPORT = {
  status: 'converted',
  source: 'retool-classic',
  facts: 'retool/classic-2026-10-19',
  created: [{ name: 'customers', path: '/customers', file: 'main.rsx', nodes: 4 }],
  refused: [],
  unbound: [
    {
      page: 'customers',
      node: 'customers:/components/0/children/1',
      component: 'Table',
      expression: '{{ getCustomers.data }}',
    },
  ],
  unmapped: [
    {
      page: 'customers',
      at: 'customers:/components/0/children/2',
      component: 'Chart',
      reason: 'not-in-table',
    },
  ],
  offScale: [],
  forms: [],
  literalTokens: [],
  leftBehind: [],
  structure: [
    {
      page: 'customers',
      nodes: 4,
      depth: 2,
      types: { container: 1, text: 1, table: 1, button: 1 },
    },
  ],
  templates: { created: false },
}

describe('the pages section of the migration report', () => {
  test('decodes a converted Retool classic section', () => {
    expect(decodeSafe(migratedPagesReportSchema)(RETOOL_REPORT).success).toBe(true)
  })

  test('decodes a Webflow section that names its form and its token stylesheet', () => {
    const webflow = {
      ...RETOOL_REPORT,
      source: 'webflow',
      facts: 'webflow/2.2.2',
      created: [{ name: 'contact', path: '/contact', file: 'contact.html', nodes: 6 }],
      unbound: [],
      unmapped: [],
      offScale: [
        {
          page: 'contact',
          node: 'contact:/components/0',
          property: 'gap',
          value: '13px',
          nearestToken: 'spacing.3',
        },
      ],
      forms: [
        {
          page: 'contact',
          node: 'contact:/components/0/children/1',
          form: 'contact',
          sourceId: '/contact#form-0',
        },
      ],
      structure: [
        { page: 'contact', nodes: 6, depth: 3, types: { container: 2, text: 3, form: 1 } },
      ],
      tokens: {
        stylesheet: 'css/harbour-studio.webflow.css',
        command: 'sovrium design-system import ./site/css/harbour-studio.webflow.css --from css',
      },
    }
    expect(decodeSafe(migratedPagesReportSchema)(webflow).success).toBe(true)
  })

  test('decodes a refused page collision', () => {
    const refused = {
      ...RETOOL_REPORT,
      created: [],
      refused: [
        {
          page: 'customers',
          reason: 'page-name-collision',
          detail: 'The config already holds a page named "customers".',
        },
      ],
      structure: [],
    }
    expect(decodeSafe(migratedPagesReportSchema)(refused).success).toBe(true)
  })

  test('decodes the foreign text written escaped, one entry per token-like run', () => {
    const notion = {
      ...RETOOL_REPORT,
      source: 'notion',
      facts: 'notion/2026-10-19',
      literalTokens: [
        {
          page: 'customers',
          node: 'customers:/components/0/children/0',
          token: '$app.name',
        },
        {
          page: 'customers',
          node: 'customers:/components/0/children/0',
          token: '$t:greeting',
        },
      ],
    }
    expect(decodeSafe(migratedPagesReportSchema)(notion).success).toBe(true)
  })

  test('refuses a section that does not say which foreign text it escaped', () => {
    const { literalTokens: _omitted, ...silent } = RETOOL_REPORT
    expect(decodeSafe(migratedPagesReportSchema)(silent).success).toBe(false)
  })

  test('refuses a literal token entry with a key the contract does not declare', () => {
    const extra = {
      ...RETOOL_REPORT,
      literalTokens: [
        {
          page: 'customers',
          node: 'customers:/components/0',
          token: '$app.name',
          resolved: 'harbour-studio',
        },
      ],
    }
    expect(decodeSafe(migratedPagesReportSchema)(extra).success).toBe(false)
  })

  test('refuses a section that claims a template was created', () => {
    const lying = { ...RETOOL_REPORT, templates: { created: true } }
    expect(decodeSafe(migratedPagesReportSchema)(lying).success).toBe(false)
  })

  test('refuses the pending placeholder, which is not a converted section', () => {
    const pending = { status: 'pending', message: 'pages: pending the pages converter' }
    expect(decodeSafe(migratedPagesReportSchema)(pending).success).toBe(false)
  })

  test('refuses a key the contract does not declare', () => {
    expect(
      decodeSafe(migratedPagesReportSchema)({ ...RETOOL_REPORT, translated: [] }).success
    ).toBe(false)
  })

  test('refuses Airtable Interfaces, a deferred source', () => {
    const airtable = { ...RETOOL_REPORT, source: 'airtable-interfaces' }
    expect(decodeSafe(migratedPagesReportSchema)(airtable).success).toBe(false)
  })
})
