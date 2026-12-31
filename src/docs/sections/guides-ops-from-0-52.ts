/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import upgradeFrom052AccessBody from '@/docs/guides/upgrade-from-0-52-access.md' with { type: 'file' }
import upgradeFrom052AiEditorBody from '@/docs/guides/upgrade-from-0-52-ai-editor.md' with { type: 'file' }
import upgradeFrom052AutomationsBody from '@/docs/guides/upgrade-from-0-52-automations.md' with { type: 'file' }
import upgradeFrom052CommandsBody from '@/docs/guides/upgrade-from-0-52-commands.md' with { type: 'file' }
import upgradeFrom052PagesBody from '@/docs/guides/upgrade-from-0-52-pages.md' with { type: 'file' }
import upgradeFrom052PostgresBody from '@/docs/guides/upgrade-from-0-52-postgres.md' with { type: 'file' }
import upgradeFrom052RecordPagesBody from '@/docs/guides/upgrade-from-0-52-record-pages.md' with { type: 'file' }
import upgradeFrom052RefusedBody from '@/docs/guides/upgrade-from-0-52-refused.md' with { type: 'file' }
import upgradeFrom052RequestsBody from '@/docs/guides/upgrade-from-0-52-requests.md' with { type: 'file' }
import upgradeFrom052RunsBody from '@/docs/guides/upgrade-from-0-52-runs.md' with { type: 'file' }
import upgradeFrom052TablesBody from '@/docs/guides/upgrade-from-0-52-tables.md' with { type: 'file' }
import upgradeFrom052Body from '@/docs/guides/upgrade-from-0-52.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/**
 * The upgrade notes from Sovrium 0.52, one request each, in a rail group of
 * their own as those from 0.51 are.
 */
export const upgradeFrom052Articles: readonly DocArticle[] = [
  defineArticle({
    slug: 'upgrade-from-0-52',
    title: 'Upgrade from 0.52: start here',
    description:
      'The order in which to take an app from Sovrium 0.52 to 0.53, and which page says what changes for what you use.',
    keywords: ['sovrium', 'upgrade', '0.52', '0.53', 'validate', 'sovrium update'],
    order: 10_611.1,
    sidebarLabel: 'From 0.52: start here',
    body: upgradeFrom052Body,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-from-0-52-refused',
    title: 'Upgrade from 0.52: refused configs',
    description:
      'The config shapes Sovrium 0.53 refuses and 0.52 started, each with the fix, and the three it still starts with a warning.',
    keywords: ['sovrium', 'upgrade', '0.52', '0.53', 'breaking changes', 'sovrium validate'],
    order: 10_611.2,
    sidebarLabel: 'From 0.52: refused configs',
    body: upgradeFrom052RefusedBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-from-0-52-tables',
    title: 'Upgrade from 0.52: tables and fields',
    description:
      'Which edits of a table Sovrium 0.53 asks about before it touches the values, and how to make the edits it refuses in one go.',
    keywords: [
      'sovrium',
      'upgrade',
      '0.52',
      '0.53',
      'allowDestructive',
      'field type',
      'rename',
      'formula',
    ],
    order: 10_611.3,
    sidebarLabel: 'From 0.52: tables & fields',
    body: upgradeFrom052TablesBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-from-0-52-access',
    title: 'Upgrade from 0.52: roles and row rules',
    description:
      'Which role counts on a table and on one record in Sovrium 0.53, and how a row rule reads a time, a date, a number, a link or an empty value.',
    keywords: [
      'sovrium',
      'upgrade',
      '0.52',
      '0.53',
      'user_access',
      'scopeTables',
      'rowLevelPermissions',
      'timeZone',
      'neq',
    ],
    order: 10_611.35,
    sidebarLabel: 'From 0.52: roles & row rules',
    body: upgradeFrom052AccessBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-from-0-52-postgres',
    title: 'Upgrade from 0.52: PostgreSQL',
    description:
      'What to repair by hand after Sovrium 0.51 or 0.52 on PostgreSQL: a table that refuses new records, records without their number, a field left as text.',
    keywords: [
      'sovrium',
      'upgrade',
      '0.52',
      '0.53',
      'postgresql',
      'autonumber',
      'row-level security',
      'repair',
    ],
    order: 10_611.4,
    sidebarLabel: 'From 0.52: PostgreSQL',
    body: upgradeFrom052PostgresBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-from-0-52-pages',
    title: 'Upgrade from 0.52: pages, views and forms',
    description:
      'What a page, a view or a form draws differently in Sovrium 0.53 with the same config, and the key to write when a reader should see more.',
    keywords: [
      'sovrium',
      'upgrade',
      '0.52',
      '0.53',
      'page path',
      'views',
      'forms',
      'permissions',
      'bucket',
    ],
    order: 10_611.5,
    sidebarLabel: 'From 0.52: pages & forms',
    body: upgradeFrom052PagesBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-from-0-52-record-pages',
    title: 'Upgrade from 0.52: record pages and signatures',
    description:
      'Which record pages the sitemap lists in Sovrium 0.53, how a page prints a value from a linked record, and what signing a record asks of the page and drawing.',
    keywords: [
      'sovrium',
      'upgrade',
      '0.52',
      '0.53',
      'sitemap',
      'lookup',
      '$record',
      'signature-pad',
      'STATEMENT_CHANGED',
      'IMAGE_INVALID',
    ],
    order: 10_611.55,
    sidebarLabel: 'From 0.52: record pages',
    body: upgradeFrom052RecordPagesBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-from-0-52-automations',
    title: 'Upgrade from 0.52: automations and buttons',
    description:
      'Whose press of a button starts an automation in Sovrium 0.53, who may start a run over, which conditions read differently, and the pictures of a PDF step.',
    keywords: [
      'sovrium',
      'upgrade',
      '0.52',
      '0.53',
      'permissions.trigger',
      'button',
      'replay',
      'condition',
      'pdf',
    ],
    order: 10_611.6,
    sidebarLabel: 'From 0.52: automations',
    body: upgradeFrom052AutomationsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-from-0-52-runs',
    title: 'Upgrade from 0.52: what a run answers and calls',
    description:
      'What the press of a button receives from its run in Sovrium 0.53, what code may call in a run started by an email, and which settings a run reads.',
    keywords: [
      'sovrium',
      'upgrade',
      '0.52',
      '0.53',
      '$response',
      'trigger',
      'message-derived-destination',
      'code',
      'fromStore',
    ],
    order: 10_611.65,
    sidebarLabel: 'From 0.52: runs & code',
    body: upgradeFrom052RunsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-from-0-52-requests',
    title: 'Upgrade from 0.52: files, invitations and requests',
    description:
      'What an export, an import, an invitation, a purge, a list of allowed hosts or a program that calls the app finds changed in Sovrium 0.53.',
    keywords: [
      'sovrium',
      'upgrade',
      '0.52',
      '0.53',
      'csv',
      'export',
      'import',
      'invitationSent',
      'purge',
      'SOVRIUM_EGRESS_ALLOW_HOSTS',
      'api',
    ],
    order: 10_611.7,
    sidebarLabel: 'From 0.52: files & requests',
    body: upgradeFrom052RequestsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-from-0-52-ai-editor',
    title: 'Upgrade from 0.52: the AI editor',
    description:
      'What the AI that edits an app no longer does, asks first, or writes elsewhere in Sovrium 0.53: in the desktop app, with sovrium op or through sovrium mcp.',
    keywords: [
      'sovrium',
      'upgrade',
      '0.52',
      '0.53',
      'config_undo',
      'sovrium op',
      'sovrium mcp',
      'desktop app',
      'History',
    ],
    order: 10_611.8,
    sidebarLabel: 'From 0.52: the AI editor',
    body: upgradeFrom052AiEditorBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-from-0-52-commands',
    title: 'Upgrade from 0.52: templates and commands',
    description:
      'The new name of each template, and what sovrium init, update and reload answer differently in Sovrium 0.53, for a person or a script.',
    keywords: [
      'sovrium',
      'upgrade',
      '0.52',
      '0.53',
      'templates',
      'sovrium init',
      'sovrium update',
      'sovrium reload',
    ],
    order: 10_611.9,
    sidebarLabel: 'From 0.52: templates & commands',
    body: upgradeFrom052CommandsBody,
    documents: [],
    stories: [],
  }),
]
