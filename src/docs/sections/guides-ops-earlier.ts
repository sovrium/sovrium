/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import upgrade030032Body from '@/docs/guides/upgrade-0-30-0-32.md' with { type: 'file' }
import upgrade031Body from '@/docs/guides/upgrade-0-31.md' with { type: 'file' }
import upgrade033036Body from '@/docs/guides/upgrade-0-33-0-36.md' with { type: 'file' }
import upgrade038KeysBody from '@/docs/guides/upgrade-0-38-keys.md' with { type: 'file' }
import upgrade038Body from '@/docs/guides/upgrade-0-38.md' with { type: 'file' }
import upgrade039Body from '@/docs/guides/upgrade-0-39.md' with { type: 'file' }
import upgrade040044Body from '@/docs/guides/upgrade-0-40-0-44.md' with { type: 'file' }
import upgrade045047Body from '@/docs/guides/upgrade-0-45-0-47.md' with { type: 'file' }
import upgrade046ServerBody from '@/docs/guides/upgrade-0-46-server.md' with { type: 'file' }
import upgrade046Body from '@/docs/guides/upgrade-0-46.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/**
 * The upgrade notes of Sovrium 0.30 to 0.47, one request each, split out of
 * `upgrade-notes-earlier`. Not spread into `guides-ops`: a rail group holds at
 * most twenty articles, so these are filed in a rail group of their own.
 */
export const upgradeEarlierArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'upgrade-0-45-0-47',
    title: 'Upgrade to 0.45 and 0.47: link tables and signatures',
    description:
      'What to change when a Sovrium app moves to 0.47 (signatures written by the server) or to 0.45 (one link table per many-to-many field).',
    keywords: ['sovrium', 'upgrade', '0.47', '0.45', 'signature', 'link tables'],
    order: 10_660,
    sidebarLabel: '0.45 & 0.47',
    body: upgrade045047Body,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-0-46',
    title: 'Upgrade to 0.46: closed defaults',
    description:
      'Sovrium 0.46 closes five defaults and rewrites some data at first start: settle sign-up, verification, table access, uploads, analytics and run history first.',
    keywords: ['sovrium', 'upgrade', '0.46', 'allowSignUp', 'conditions', 'lock'],
    order: 10_661,
    sidebarLabel: '0.46: closed defaults',
    body: upgrade046Body,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-0-46-server',
    title: 'Upgrade to 0.46: server settings and data changes',
    description:
      'The server variables a Sovrium app may need from 0.46 on, and the memberships, API keys, agents, steps, webhooks and connections 0.46 changes.',
    keywords: ['sovrium', 'upgrade', '0.46', 'SMTP_ALLOW_PLAINTEXT', 'API keys'],
    order: 10_662,
    sidebarLabel: '0.46: server settings',
    body: upgrade046ServerBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-0-40-0-44',
    title: 'Upgrade to 0.40, 0.41 and 0.44: buckets, code blocks and form fields',
    description:
      'What to change for Sovrium 0.40 (attachment fields name a bucket), 0.41 (`design.codeBlock` refused) and 0.44 (`visibleWhen` on form fields, renamed variables).',
    keywords: ['sovrium', 'upgrade', '0.44', '0.41', '0.40', 'visibleWhen', 'bucket'],
    order: 10_663,
    sidebarLabel: '0.40 to 0.44',
    body: upgrade040044Body,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-0-39',
    title: 'Upgrade to 0.39: search, filters and toolbars',
    description:
      'Sovrium 0.39 stops a data component from drawing its own search, filters or export: compose them on the page.',
    keywords: ['sovrium', 'upgrade', '0.39', 'toolbar', 'search-input', 'sharedFilter'],
    order: 10_664,
    sidebarLabel: '0.39: search & toolbars',
    body: upgrade039Body,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-0-38',
    title: 'Upgrade to 0.38: shadcn component names',
    description:
      'Sovrium 0.38 takes the names shadcn/ui gives its components: each old component type and action with its new spelling.',
    keywords: ['sovrium', 'upgrade', '0.38', 'shadcn', 'separator', 'sheet'],
    order: 10_665,
    sidebarLabel: '0.38: component names',
    body: upgrade038Body,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-0-38-keys',
    title: 'Upgrade to 0.38: shadcn keys, variants and colour scheme',
    description:
      'The select, input, gallery, card, size and zone keys Sovrium 0.38 renames after shadcn/ui, the colour scheme to declare, and what validation cannot catch.',
    keywords: ['sovrium', 'upgrade', '0.38', 'size', 'combobox', 'colorScheme'],
    order: 10_666,
    sidebarLabel: '0.38: keys & colour scheme',
    body: upgrade038KeysBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-0-33-0-36',
    title: 'Upgrade to 0.33, 0.35 and 0.36: steps and unique fields',
    description:
      'What to change for Sovrium 0.36 (`unique` enforced on existing tables), 0.34 and 0.35 (steps that now fail) and 0.33 (document steps and long waits).',
    keywords: ['sovrium', 'upgrade', '0.36', 'unique', 'document/generatePdf'],
    order: 10_667,
    sidebarLabel: '0.33 to 0.36',
    body: upgrade033036Body,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-0-31',
    title: 'Upgrade to 0.31: grids and views',
    description:
      "Sovrium 0.31 moves views to the table: a grid no longer switches to a board, calendar or gallery, and its toolbar's view, column, density and grouping menus go.",
    keywords: ['sovrium', 'upgrade', '0.31', 'views', 'kanbanGroupBy', 'toolbar'],
    order: 10_668,
    sidebarLabel: '0.31: grids & views',
    body: upgrade031Body,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-0-30-0-32',
    title: 'Upgrade to 0.30 and 0.32: page forms and permissions',
    description:
      'What to change for Sovrium 0.31 and 0.32 (a page `form` no longer creates records, one address per email value) and 0.30 (answers follow table permissions).',
    keywords: ['sovrium', 'upgrade', '0.32', '0.30', 'formRef', 'permissions'],
    order: 10_669,
    sidebarLabel: '0.30 & 0.32: forms',
    body: upgrade030032Body,
    documents: [],
    stories: [],
  }),
]
