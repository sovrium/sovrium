/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { ComputerActionSchema } from '@/domain/models/app/automations/actions'
import automationComputerActionsBody from '@/domain/models/app/automations/actions/computer-actions.docs.md' with { type: 'file' }
import automationComputerFilesBody from '@/domain/models/app/automations/actions/computer-files-actions.docs.md' with { type: 'file' }
import automationComputerFoldersBody from '@/domain/models/app/automations/actions/computer-folders.docs.md' with { type: 'file' }
import automationComputerOpenClipboardBody from '@/domain/models/app/automations/actions/computer-open-clipboard.docs.md' with { type: 'file' }
import automationComputerSearchPrintBody from '@/domain/models/app/automations/actions/computer-search-print.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/**
 * The computer actions, as articles of the Actions section: what an
 * automation does on the machine Sovrium runs on, what it opens or copies,
 * and its files, folders, search and printing. Their own module so
 * `automation-actions.ts` stays under its line ceiling; the section spreads
 * them in their published order.
 */
export const computerActionArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'automation-computer-actions',
    title: 'Computer Actions',
    description:
      'Act on the computer Sovrium runs on: show a notification, keep it awake, or read its power and network state.',
    keywords: [
      'sovrium',
      'computer action',
      'desktop notification',
      'keep awake',
      'prevent sleep',
      'computer/notify',
      'computer/keepAwake',
      'SOVRIUM_COMPUTER_ACCESS',
      'SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS',
      'battery',
      'power source',
      'computer/status',
    ],
    order: 5250,
    sidebarLabel: 'Computer Actions',
    body: automationComputerActionsBody,
    documents: [ComputerActionSchema],
    stories: [
      'US-AUTOMATIONS-ACTIONS-COMPUTER-ACCESS',
      'US-AUTOMATIONS-ACTIONS-COMPUTER-NOTIFY',
      'US-AUTOMATIONS-ACTIONS-COMPUTER-KEEP-AWAKE',
      'US-AUTOMATIONS-ACTIONS-COMPUTER-STATUS',
    ],
  }),
  defineArticle({
    slug: 'automation-computer-open-clipboard',
    title: 'Open & Clipboard',
    description:
      "Open a web page, an email draft, a document or a folder on the person's screen, or put text on the clipboard, from an automation.",
    keywords: [
      'sovrium',
      'open document',
      'open url',
      'mailto',
      'computer/open',
      'clipboard',
      'copy to clipboard',
      'computer/clipboard',
      'text_too_large',
    ],
    order: 5250.5,
    sidebarLabel: 'Open & Clipboard',
    body: automationComputerOpenClipboardBody,
    documents: [],
    stories: ['US-AUTOMATIONS-ACTIONS-COMPUTER-OPEN', 'US-AUTOMATIONS-ACTIONS-COMPUTER-CLIPBOARD'],
  }),
  defineArticle({
    slug: 'automation-computer-files',
    title: 'Computer Files',
    description:
      'Work with files in folders the person chose on the computer Sovrium runs on: list, read, write, move, copy, or bridge them with a bucket.',
    keywords: [
      'sovrium',
      'computer files',
      'folder',
      'computer/write',
      'computer/import',
      'computer/export',
      'SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES',
    ],
    order: 5251,
    sidebarLabel: 'Computer Files',
    body: automationComputerFilesBody,
    documents: [],
    stories: ['US-AUTOMATIONS-ACTIONS-COMPUTER-FILES'],
  }),
  defineArticle({
    slug: 'automation-computer-folders',
    title: 'Computer Folders',
    description:
      "Let an automation reach a folder on the person's computer: name it in the config, bind the name to a real folder, and know what stays private.",
    keywords: [
      'sovrium',
      'computer folders',
      'grant folder',
      'folder_not_bound',
      'folder_unavailable',
      'path_refused',
      'SOVRIUM_COMPUTER_FOLDER',
    ],
    order: 5251.3,
    sidebarLabel: 'Computer Folders',
    body: automationComputerFoldersBody,
    documents: [],
    stories: ['US-AUTOMATIONS-ACTIONS-COMPUTER-FOLDERS'],
  }),
  defineArticle({
    slug: 'automation-computer-search-print',
    title: 'Find & Print Files',
    description:
      "Find a file by name in a folder on the person's computer, and print a file to its default printer.",
    keywords: ['sovrium', 'computer/search', 'find file', 'computer/print', 'print', 'printer'],
    order: 5251.6,
    sidebarLabel: 'Find & Print Files',
    body: automationComputerSearchPrintBody,
    documents: [],
    stories: ['US-AUTOMATIONS-ACTIONS-COMPUTER-SEARCH', 'US-AUTOMATIONS-ACTIONS-COMPUTER-PRINT'],
  }),
]
