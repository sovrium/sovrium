/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { FolderTriggerSchema } from '@/domain/models/app/automations/trigger'
import triggerFolderBody from '@/domain/models/app/automations/trigger/folder-trigger.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/**
 * The folder trigger, as an article of the Triggers section: a run started by
 * a file arriving in a folder of the person's computer. Its own module so
 * `automation-triggers.ts` stays under its line ceiling.
 */
export const folderTriggerArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'trigger-folder',
    title: 'Folder Trigger',
    description:
      'Start a run when a file finishes arriving in a folder the person granted: a scanned receipt, a downloaded statement.',
    keywords: [
      'sovrium',
      'folder trigger',
      'watch folder',
      'new file',
      'scanned receipt',
      'downloads',
      'fileTypes',
      'trigger.data.file',
      'SOVRIUM_COMPUTER_FOLDER',
    ],
    order: 5125,
    sidebarLabel: 'Folder',
    body: triggerFolderBody,
    documents: [FolderTriggerSchema],
    stories: ['US-AUTOMATIONS-TRIGGERS-FOLDER'],
  }),
]
