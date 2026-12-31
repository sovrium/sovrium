/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  importToolCoverage,
  parseTemplateVendors,
  TemplateVendorsError,
  vendorInSlug,
  vendorInText,
  vendorSlug,
} from './template-vendors'

const LIST = `
vendors:
  - name: Google Sheets
    importTools: [google-sheets]
  - name: Retool
    importTools: [retool-database, retool-workflows]
  - name: Make
    importTools: [make]
    onlyAs: [make.com]
  - name: Notion
  - name: n8n
fileFormats: [csv]
`
const { vendors } = parseTemplateVendors(LIST)

describe('parseTemplateVendors', () => {
  test('reads names, import tools and the prose forms of an everyday word', () => {
    expect(vendors[1]).toEqual({
      name: 'Retool',
      importTools: ['retool-database', 'retool-workflows'],
    })
    expect(vendors[2]).toEqual({ name: 'Make', importTools: ['make'], onlyAs: ['make.com'] })
    expect(vendors[3]).toEqual({ name: 'Notion', importTools: [] })
  })

  test.each([
    ['no vendors', 'fileFormats: [csv]', 'non-empty list'],
    ['a nameless vendor', 'vendors: [{ importTools: [x] }]', 'no name'],
    ['an unknown key', 'vendors: [{ name: A, tool: x }]', 'unknown key(s): tool'],
    ['a vendor listed twice', 'vendors: [{ name: Big Co }, { name: big co }]', 'big-co is listed'],
    [
      'a tool placed twice',
      'vendors: [{ name: A, importTools: [csv] }]\nfileFormats: [csv]',
      'csv is listed twice',
    ],
    ['an empty onlyAs', 'vendors: [{ name: A, onlyAs: [] }]', 'onlyAs is empty'],
  ])('refuses %s', (_label, text, message) => {
    expect(() => parseTemplateVendors(text)).toThrow(TemplateVendorsError)
    expect(() => parseTemplateVendors(text)).toThrow(message)
  })
})

describe('vendorInSlug', () => {
  test('finds a vendor as a whole hyphen-bounded part, an everyday word included', () => {
    expect(vendorSlug('Google Sheets')).toBe('google-sheets')
    expect(vendorInSlug('google-sheets-alternative', vendors)).toBe('Google Sheets')
    expect(vendorInSlug('notion', vendors)).toBe('Notion')
    expect(vendorInSlug('move-off-n8n', vendors)).toBe('n8n')
    expect(vendorInSlug('make-flows', vendors)).toBe('Make')
  })

  test('leaves a job name alone, a vendor inside a longer word included', () => {
    for (const slug of ['crm', 'maker-space', 'notions', 'google-forms', 'sheets']) {
      expect(vendorInSlug(slug, vendors), slug).toBeUndefined()
    }
  })
})

describe('vendorInText', () => {
  test('finds a whole, case-sensitive word', () => {
    expect(vendorInText('Replace Google Sheets.', vendors)).toBe('Google Sheets')
    expect(vendorInText('Import de «Notion».', vendors)).toBe('Notion')
    expect(vendorInText('Make flows', vendors)).toBe('Make')
    expect(vendorInText('Une notion simple, to make and Notions', vendors)).toBeUndefined()
  })
})

describe('importToolCoverage', () => {
  test('names the tools missing on either side', () => {
    const list = parseTemplateVendors(LIST)
    expect(
      importToolCoverage(list, ['google-sheets', 'retool-database', 'make', 'csv', 'pipeline'])
    ).toEqual({ unlisted: ['pipeline'], unknown: ['retool-workflows'] })
  })
})
