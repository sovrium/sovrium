/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { adminTemplatePreviewResponseSchema, adminTemplatesResponseSchema } from './templates'

describe('adminTemplatesResponseSchema', () => {
  test('decodes the listed template assets', () => {
    const decoded = Schema.decodeSync(adminTemplatesResponseSchema)({
      templates: [
        {
          path: 'templates/invoice.html',
          previewPath: 'invoice.html',
          kind: 'html',
          label: 'Invoice',
          description: 'Invoice layout, A4',
          hasSampleData: true,
          usedBy: ['issue-invoice.renderInvoice'],
        },
        {
          path: 'mail/contract.docx',
          previewPath: 'mail/contract.docx',
          kind: 'docx',
          label: 'Contract',
          hasSampleData: false,
          usedBy: [],
        },
      ],
    })
    expect(decoded.templates.map((t) => t.path)).toEqual([
      'templates/invoice.html',
      'mail/contract.docx',
    ])
    expect(decoded.templates.map((t) => t.previewPath)).toEqual([
      'invoice.html',
      'mail/contract.docx',
    ])
    expect(decoded.templates.map((t) => t.label)).toEqual(['Invoice', 'Contract'])
  })

  test('refuses a listed template without its label', () => {
    expect(() =>
      Schema.decodeUnknownSync(adminTemplatesResponseSchema)({
        templates: [
          {
            path: 'templates/invoice.html',
            previewPath: 'invoice.html',
            kind: 'html',
            hasSampleData: true,
            usedBy: [],
          },
        ],
      })
    ).toThrow()
  })

  test('refuses a listed template without its preview path', () => {
    expect(() =>
      Schema.decodeUnknownSync(adminTemplatesResponseSchema)({
        templates: [
          { path: 'templates/invoice.html', kind: 'html', hasSampleData: true, usedBy: [] },
        ],
      })
    ).toThrow()
  })

  test('refuses a kind that is not a template', () => {
    expect(() =>
      Schema.decodeUnknownSync(adminTemplatesResponseSchema)({
        templates: [
          {
            path: 'images/logo.png',
            previewPath: 'images/logo.png',
            kind: 'image',
            label: 'Logo',
            hasSampleData: false,
            usedBy: [],
          },
        ],
      })
    ).toThrow()
  })
})

describe('adminTemplatePreviewResponseSchema', () => {
  test('decodes a rendered preview and a file-only template', () => {
    const decode = Schema.decodeSync(adminTemplatePreviewResponseSchema)
    const html = decode({
      path: 'templates/invoice.html',
      rendersAs: 'html',
      content: '<h1>Invoice INV-2026-042</h1>',
      usedSampleData: true,
    })
    expect(html.content).toContain('INV-2026-042')
    const docx = decode({
      path: 'templates/contract.docx',
      rendersAs: 'none',
      usedSampleData: false,
    })
    expect(docx.content).toBeUndefined()
  })
})
