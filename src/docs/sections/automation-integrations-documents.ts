/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { DocumentActionSchema } from '@/domain/models/app/automations/actions/document'
import automationDocumentActionsBody from '@/domain/models/app/automations/actions/document-actions.docs.md' with { type: 'file' }
import automationDocumentConvertBody from '@/domain/models/app/automations/actions/document-convert.docs.md' with { type: 'file' }
import automationDocumentImagesBody from '@/domain/models/app/automations/actions/document-images.docs.md' with { type: 'file' }
import automationDocumentOfficeBody from '@/domain/models/app/automations/actions/document-office-actions.docs.md' with { type: 'file' }
import automationDocumentOutputBody from '@/domain/models/app/automations/actions/document-output.docs.md' with { type: 'file' }
import { PdfActionSchema } from '@/domain/models/app/automations/actions/pdf'
import automationPdfActionsBody from '@/domain/models/app/automations/actions/pdf-actions.docs.md' with { type: 'file' }
import automationPdfFormsBody from '@/domain/models/app/automations/actions/pdf-forms.docs.md' with { type: 'file' }
import automationPdfMarksBody from '@/domain/models/app/automations/actions/pdf-marks.docs.md' with { type: 'file' }
import automationPdfPagesBody from '@/domain/models/app/automations/actions/pdf-pages.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/**
 * The document-producing actions, as articles of the Integrations section.
 *
 * Generating documents and working on existing PDFs live in their own module
 * rather than in `automation-integrations.ts` because that file is at its
 * line ceiling. They stay part of Integrations, in their published order,
 * and the section assembles them by spread.
 */
export const documentActionArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'automation-document-actions',
    title: 'Document Actions',
    description:
      'Generate a PDF from an HTML template filled with your data, with page size, margins, header and footer, for the next step, an email or a record.',
    keywords: [
      'sovrium',
      'automation document action',
      'generatePdf',
      'html to pdf',
      'document template',
      'page numbers footer',
    ],
    order: 5414,
    sidebarLabel: 'Document Actions',
    body: automationDocumentActionsBody,
    documents: [DocumentActionSchema],
    stories: ['US-AUTOMATIONS-ACTIONS-DOCUMENT-GENERATE-PDF'],
  }),
  defineArticle({
    slug: 'automation-document-output',
    title: 'Generated File Output',
    description:
      "Decide where a generated document goes: a temporary file for the next step, a bucket key, or a record's attachment field, and what happens if a file is there.",
    keywords: ['sovrium', 'attachTo', 'ifExists', 'output', 'STORAGE_TEMP_CLEANUP_AFTER'],
    order: 5414.1,
    sidebarLabel: 'Generated File Output',
    body: automationDocumentOutputBody,
    documents: [],
    stories: ['US-AUTOMATIONS-ACTIONS-DOCUMENT-OUTPUT'],
  }),
  defineArticle({
    slug: 'automation-document-images',
    title: 'Generated Images',
    description:
      'Render an SVG or HTML template filled with your data into a PNG, JPEG or WebP picture, such as a social card for each article.',
    keywords: [
      'sovrium',
      'generateImage',
      'svg to png',
      'social card',
      'og image',
      'allowRemoteAssets',
      'renderer_unavailable',
    ],
    order: 5414.2,
    sidebarLabel: 'Generated Images',
    body: automationDocumentImagesBody,
    documents: [],
    stories: [
      'US-AUTOMATIONS-ACTIONS-DOCUMENT-GENERATE-IMAGE',
      'US-AUTOMATIONS-ACTIONS-DOCUMENT-SOCIAL-CARD',
    ],
  }),
  defineArticle({
    slug: 'automation-document-office',
    title: 'Word & Workbooks',
    description:
      'Fill a Word or Excel template with your data, or write an Excel workbook from rows, inside Sovrium with no office engine.',
    keywords: ['sovrium', 'generateDocx', 'word template', 'generateXlsx', 'xlsx', 'excel export'],
    order: 5414.5,
    sidebarLabel: 'Word & Workbooks',
    body: automationDocumentOfficeBody,
    documents: [],
    stories: [
      'US-AUTOMATIONS-ACTIONS-DOCUMENT-GENERATE-DOCX',
      'US-AUTOMATIONS-ACTIONS-DOCUMENT-GENERATE-XLSX',
      'US-AUTOMATIONS-ACTIONS-DOCUMENT-XLSX-TEMPLATE',
    ],
  }),
  defineArticle({
    slug: 'automation-document-convert',
    title: 'Convert to PDF',
    description:
      'Turn a Word, Excel, PowerPoint or OpenDocument file, an HTML page or a picture into a PDF, and keep it for the next step or a record.',
    keywords: [
      'sovrium',
      'convert to pdf',
      'word to pdf',
      'office engine',
      'office_unavailable',
      'OFFICE_TIMEOUT_MS',
    ],
    order: 5414.7,
    sidebarLabel: 'Convert to PDF',
    body: automationDocumentConvertBody,
    documents: [],
    stories: ['US-AUTOMATIONS-ACTIONS-DOCUMENT-CONVERT'],
  }),
  defineArticle({
    slug: 'automation-pdf-actions',
    title: 'PDF Actions',
    description:
      'Merge PDFs you already have, or chosen pages of them, into one file, with no outside engine, and the file references every PDF step reads.',
    keywords: [
      'sovrium',
      'automation pdf action',
      'merge pdf',
      'page ranges',
      'pdf/merge',
      'RENDERER_MAX_PAGES',
    ],
    order: 5416,
    sidebarLabel: 'PDF Actions',
    body: automationPdfActionsBody,
    documents: [PdfActionSchema],
    stories: ['US-AUTOMATIONS-ACTIONS-PDF-MERGE'],
  }),
  defineArticle({
    slug: 'automation-pdf-pages',
    title: 'Split & Rearrange PDF Pages',
    description:
      'Cut one PDF into several files, or delete, extract, reorder or rotate its pages, with no outside engine.',
    keywords: ['sovrium', 'split pdf', 'rotate pdf', 'reorder pages', 'delete page', 'pdf/split'],
    order: 5416.2,
    sidebarLabel: 'Split & Rearrange Pages',
    body: automationPdfPagesBody,
    documents: [],
    stories: ['US-AUTOMATIONS-ACTIONS-PDF-SPLIT', 'US-AUTOMATIONS-ACTIONS-PDF-PAGES'],
  }),
  defineArticle({
    slug: 'automation-pdf-marks',
    title: 'Watermarks, Stamps & Page Numbers',
    description:
      "Draw a translucent watermark across a PDF's pages, or place text, a picture or page numbers at a precise spot, with no outside engine.",
    keywords: ['sovrium', 'watermark pdf', 'page numbers', 'stamp pdf', 'pdf/stamp'],
    order: 5416.4,
    sidebarLabel: 'Watermarks & Stamps',
    body: automationPdfMarksBody,
    documents: [],
    stories: ['US-AUTOMATIONS-ACTIONS-PDF-WATERMARK', 'US-AUTOMATIONS-ACTIONS-PDF-STAMP'],
  }),
  defineArticle({
    slug: 'automation-pdf-forms',
    title: 'PDF Forms, Inspection & Pictures',
    description:
      'Fill a PDF form with your data, read what a PDF holds, or make a PDF from pictures, with no outside engine.',
    keywords: ['sovrium', 'fill pdf form', 'inspect pdf', 'images to pdf', 'pdf/fillForm'],
    order: 5416.6,
    sidebarLabel: 'Forms, Inspection & Pictures',
    body: automationPdfFormsBody,
    documents: [],
    stories: [
      'US-AUTOMATIONS-ACTIONS-PDF-FILL-FORM',
      'US-AUTOMATIONS-ACTIONS-PDF-INSPECT',
      'US-AUTOMATIONS-ACTIONS-PDF-FROM-IMAGES',
    ],
  }),
]
