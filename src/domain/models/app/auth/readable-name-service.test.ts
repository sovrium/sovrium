/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  entityLabelFor,
  groupLabelFor,
  readableName,
  roleLabelFor,
  tableLabelsFor,
  withReadableTableLabels,
} from './readable-name-service'

describe('readableName', () => {
  test('capitalises the first letter of a single word', () => {
    expect(readableName('admin')).toBe('Admin')
    expect(readableName('viewer')).toBe('Viewer')
  })

  test('reads hyphens and underscores as spaces', () => {
    expect(readableName('admin-viewer')).toBe('Admin viewer')
    expect(readableName('equipe-a')).toBe('Equipe a')
    expect(readableName('quote_reviewer')).toBe('Quote reviewer')
  })

  test('reads dots as spaces, as a tool name is written', () => {
    expect(readableName('record.read')).toBe('Record read')
    expect(readableName('records.bulk_update')).toBe('Records bulk update')
  })

  test('keeps the rest of the name as written', () => {
    expect(readableName('comptabilité')).toBe('Comptabilité')
    expect(readableName('ops-EU')).toBe('Ops EU')
  })

  test('reads a camelCase boundary as a space', () => {
    expect(readableName('renderInvoice')).toBe('Render invoice')
    expect(readableName('markReminded')).toBe('Mark reminded')
    expect(readableName('site_visits')).toBe('Site visits')
    expect(readableName('fetchAPI')).toBe('Fetch API')
  })

  test('reads a known abbreviation, and its plural, in capitals', () => {
    expect(readableName('vat_number')).toBe('VAT number')
    expect(readableName('tax_id')).toBe('Tax ID')
    expect(readableName('api_url')).toBe('API URL')
    expect(readableName('user_ids')).toBe('User IDs')
    expect(readableName('id')).toBe('ID')
    expect(readableName('pdf_export')).toBe('PDF export')
    expect(readableName('customerId')).toBe('Customer ID')
    expect(readableName('ip-address')).toBe('IP address')
    expect(readableName('siret')).toBe('SIRET')
    expect(readableName('order_skus')).toBe('Order SKUs')
  })

  test('keeps the capitals a camelCase name already carries, as one word', () => {
    expect(readableName('taxID')).toBe('Tax ID')
    expect(readableName('customerURL')).toBe('Customer URL')
    expect(readableName('parseHTMLBody')).toBe('Parse HTML body')
    expect(readableName('userIDs')).toBe('User IDs')
  })

  test('reads in capitals only the words of its short list', () => {
    expect(readableName('html_body')).toBe('Html body')
    expect(readableName('seo_title')).toBe('Seo title')
    expect(readableName('ai_summary')).toBe('Ai summary')
  })

  test('leaves a word that only contains an abbreviation as written', () => {
    expect(readableName('video')).toBe('Video')
    expect(readableName('identity')).toBe('Identity')
    expect(readableName('renderInvoice')).toBe('Render invoice')
    expect(readableName('ops-EU')).toBe('Ops EU')
  })

  test('returns a name made only of separators unchanged', () => {
    expect(readableName('-')).toBe('-')
  })
})

/** A translator that leaves every label as written. */
const asWritten = (text: string): string => text

describe('roleLabelFor', () => {
  const auth = {
    roles: [
      { name: 'accounting-read', label: 'Accounting (read only)' },
      { name: 'viewer', label: '$t:roles.viewer' },
      { name: 'quote-reviewer' },
    ],
  }
  const words: Readonly<Record<string, string>> = { '$t:roles.viewer': 'Read only' }
  const translate = (text: string) => words[text] ?? text

  test('prefers the declared label, read through the translator', () => {
    expect(roleLabelFor(auth, 'accounting-read', 'en', translate)).toBe('Accounting (read only)')
    expect(roleLabelFor(auth, 'viewer', 'en', translate)).toBe('Read only')
  })

  test('uses the console words for a role every app carries, without a label', () => {
    expect(roleLabelFor(auth, 'member', 'en', translate)).toBe('Member')
    expect(roleLabelFor(auth, 'admin-viewer', 'en', translate)).toBe('Admin (read-only)')
    expect(roleLabelFor(auth, 'member', 'fr', translate)).toBe('Membre')
    expect(roleLabelFor(undefined, 'admin', 'de', translate)).toBe('Admin')
  })

  test('uses the console words for the admin-tier roles the invite dialog offers', () => {
    expect(roleLabelFor(undefined, 'admin-editor', 'en', translate)).toBe('Admin editor')
    expect(roleLabelFor(undefined, 'operator', 'en', translate)).toBe('Operator')
    expect(roleLabelFor(undefined, 'admin-editor', 'fr', translate)).toBe(
      'Administrateur (édition)'
    )
    expect(roleLabelFor(undefined, 'admin-viewer', 'fr', translate)).toBe(
      'Administrateur (lecture seule)'
    )
    expect(roleLabelFor(undefined, 'admin', 'fr', translate)).toBe('Administrateur')
    expect(roleLabelFor(undefined, 'operator', 'fr', translate)).toBe('Opérateur')
  })

  test('makes any other name readable', () => {
    expect(roleLabelFor(auth, 'quote-reviewer', 'en', translate)).toBe('Quote reviewer')
    expect(roleLabelFor(auth, 'admin-editor', 'en', translate)).toBe('Admin editor')
  })
})

describe('groupLabelFor', () => {
  test('prefers the declared label, else the readable name', () => {
    const auth = { groups: [{ name: 'comptabilite', label: 'Comptabilité' }] }
    expect(groupLabelFor(auth, 'comptabilite', asWritten)).toBe('Comptabilité')
    expect(groupLabelFor(auth, 'equipe-a', asWritten)).toBe('Equipe a')
  })
})

describe('entityLabelFor', () => {
  test('prefers the declared label, read through the translator', () => {
    const words: Readonly<Record<string, string>> = { '$t:auto.digest': 'Résumé hebdo' }
    const translate = (text: string) => words[text] ?? text
    expect(entityLabelFor({ name: 'weekly-digest', label: '$t:auto.digest' }, translate)).toBe(
      'Résumé hebdo'
    )
    expect(entityLabelFor({ name: 'quote-follow-up', label: 'Quote follow-up' })).toBe(
      'Quote follow-up'
    )
  })

  test('makes the name readable when no label, or a blank one, is declared', () => {
    expect(entityLabelFor({ name: 'quote-follow-up' })).toBe('Quote follow up')
    expect(entityLabelFor({ name: 'renderInvoice', label: '  ' })).toBe('Render invoice')
  })
})

describe('tableLabelsFor', () => {
  test('reads the declared labels, the plural falling back to the singular', () => {
    expect(
      tableLabelsFor(
        { name: 'invoice_lines', label: 'Invoice line', labelPlural: 'Invoice lines' },
        asWritten
      )
    ).toEqual({ label: 'Invoice line', labelPlural: 'Invoice lines' })
    expect(tableLabelsFor({ name: 'payment_terms', label: 'Payment term' }, asWritten)).toEqual({
      label: 'Payment term',
      labelPlural: 'Payment term',
    })
  })

  test('makes the plural readable when nothing is declared, and derives no singular', () => {
    expect(tableLabelsFor({ name: 'site_visits' }, asWritten)).toEqual({
      labelPlural: 'Site visits',
    })
  })
})

describe('withReadableTableLabels', () => {
  test('keeps the table and adds its plural as finished text', () => {
    const table: { readonly name: string; readonly fields: readonly { name: string }[] } = {
      name: 'site_visits',
      fields: [],
    }
    const labelled: Readonly<Record<string, unknown>> = withReadableTableLabels(table, asWritten)
    expect(labelled).toEqual({
      name: 'site_visits',
      fields: [],
      labelPlural: 'Site visits',
    })
  })

  test('names each field in sentence case where it declares no label, and keeps a declared one', () => {
    const table = {
      name: 'tasks',
      fields: [
        { name: 'due_date', type: 'date' },
        { name: 'estimatedHours', type: 'decimal' },
        { name: 'title', type: 'single-line-text', label: 'Task' },
      ],
    }
    expect(withReadableTableLabels(table, asWritten).fields).toEqual([
      { name: 'due_date', type: 'date', label: 'Due date' },
      { name: 'estimatedHours', type: 'decimal', label: 'Estimated hours' },
      { name: 'title', type: 'single-line-text', label: 'Task' },
    ])
  })

  test('translates each option label and leaves values and bare-string options as written', () => {
    const french: Readonly<Record<string, string>> = { '$t:stage.sent': 'Envoyé' }
    const table = {
      name: 'quotes',
      fields: [
        {
          name: 'status',
          label: 'Stage',
          options: [{ value: 'Sent', label: '$t:stage.sent', color: '#2563eb' }, 'Draft'],
        },
      ],
    }
    const view = withReadableTableLabels(table, (text) => french[text] ?? text)
    expect(view.fields[0]?.options).toEqual([
      { value: 'Sent', label: 'Envoyé', color: '#2563eb' },
      'Draft',
    ])
  })
})
