/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import printThePageBody from '@/presentation/api/tables/print-the-page.docs.md' with { type: 'file' }
import recordsAiDraftsBody from '@/presentation/api/tables/records-ai-drafts.docs.md' with { type: 'file' }
import recordsEmailExportBody from '@/presentation/api/tables/records-email-export.docs.md' with { type: 'file' }
import recordsExportBody from '@/presentation/api/tables/records-export.docs.md' with { type: 'file' }
import sheetFormulasBody from '@/presentation/api/tables/sheet-formulas.docs.md' with { type: 'file' }
import sheetLimitsBody from '@/presentation/api/tables/sheet-limits.docs.md' with { type: 'file' }
import sheetOperationsBody from '@/presentation/api/tables/sheet-operations.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/** The Records API articles on sheets, exports, printing and AI drafts. */
export const recordSheetAndExportArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'sheet-operations',
    title: 'Sheet Operations',
    description:
      'Every operation a sheet batch takes: content, clean-up, moving rows and sheets, layout, and find and replace, with what each one does.',
    keywords: ['sovrium', 'sheet', 'splitText', 'removeDuplicates', 'findReplace', 'layout'],
    order: 2412.3,
    sidebarLabel: 'Sheet Operations',
    body: sheetOperationsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'sheet-formulas',
    title: 'Sheet Formulas',
    description:
      'What a formula in a sheet field can read and compute, the error values it shows, and goal seek, which finds the input that reaches a target.',
    keywords: ['sovrium', 'sheet formulas', 'goal seek', '#NAME?', 'named ranges'],
    order: 2412.5,
    sidebarLabel: 'Sheet Formulas',
    body: sheetFormulasBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'sheet-limits',
    title: 'Sheet Limits and Refusals',
    description:
      'The ceilings a sheet batch is held to and every refusal code it can answer, each with what triggered it.',
    keywords: ['sovrium', 'sheet limits', 'refusal codes', 'maxCells', 'maxBytes'],
    order: 2412.7,
    sidebarLabel: 'Sheet Limits',
    body: sheetLimitsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'records-export',
    title: 'Records Export and Clipboard',
    description:
      'Download a table as a CSV or JSON file that re-imports cleanly, and copy or paste rows between a grid and a spreadsheet.',
    keywords: ['sovrium', 'export', 'CSV', 'JSON', 'clipboard', 'paste'],
    order: 2471,
    sidebarLabel: 'Export & Clipboard',
    body: recordsExportBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'records-email-export',
    title: 'Emailing a List as a File',
    description:
      "A button that emails a table or view as a CSV or Excel file to one to ten people, with a message, under the sender's own permissions.",
    keywords: ['sovrium', 'openEmailExport', 'email export', 'Excel', 'CSV'],
    order: 2471.5,
    sidebarLabel: 'Email a List',
    body: recordsEmailExportBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'print-the-page',
    title: 'Printing the Page',
    description:
      'A button that prints the page as the reader sees it, charts included, or saves it as a PDF, and components shown only on paper or on screen.',
    keywords: ['sovrium', 'print', 'PDF', 'media print', 'visibility'],
    order: 2473,
    sidebarLabel: 'Print the Page',
    body: printThePageBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'records-ai-drafts',
    title: 'AI Drafts',
    description:
      'A button where a person describes the records she wants and an agent drafts them for her to review before anything is created.',
    keywords: ['sovrium', 'openAiDrafts', 'AI drafts', 'agent'],
    order: 2475,
    sidebarLabel: 'AI Drafts',
    body: recordsAiDraftsBody,
    documents: [],
    stories: [],
  }),
]
