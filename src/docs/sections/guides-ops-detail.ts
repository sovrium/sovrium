/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import upgrade048AiBody from '@/docs/guides/upgrade-0-48-ai.md' with { type: 'file' }
import upgrade048AuthBody from '@/docs/guides/upgrade-0-48-auth.md' with { type: 'file' }
import upgrade048BehaviourDataBody from '@/docs/guides/upgrade-0-48-behaviour-data.md' with { type: 'file' }
import upgrade048BehaviourIndexesBody from '@/docs/guides/upgrade-0-48-behaviour-indexes.md' with { type: 'file' }
import upgrade048BehaviourPagesBody from '@/docs/guides/upgrade-0-48-behaviour-pages.md' with { type: 'file' }
import upgrade048ComponentsBody from '@/docs/guides/upgrade-0-48-components.md' with { type: 'file' }
import upgrade048EmailLimitsBody from '@/docs/guides/upgrade-0-48-email-limits.md' with { type: 'file' }
import upgrade048FormsBody from '@/docs/guides/upgrade-0-48-forms.md' with { type: 'file' }
import upgrade048GridBody from '@/docs/guides/upgrade-0-48-grid.md' with { type: 'file' }
import upgrade048IndexesBody from '@/docs/guides/upgrade-0-48-indexes.md' with { type: 'file' }
import upgrade048LiveDataBody from '@/docs/guides/upgrade-0-48-live-data.md' with { type: 'file' }
import upgrade048PageHeadBody from '@/docs/guides/upgrade-0-48-page-head.md' with { type: 'file' }
import upgrade048RefusedAutomationsBody from '@/docs/guides/upgrade-0-48-refused-automations.md' with { type: 'file' }
import upgrade048RefusedFormulasBody from '@/docs/guides/upgrade-0-48-refused-formulas.md' with { type: 'file' }
import upgrade048SearchBody from '@/docs/guides/upgrade-0-48-search.md' with { type: 'file' }
import upgrade048StepsBody from '@/docs/guides/upgrade-0-48-steps.md' with { type: 'file' }
import upgrade048TablesBody from '@/docs/guides/upgrade-0-48-tables.md' with { type: 'file' }
import upgrade048Body from '@/docs/guides/upgrade-0-48.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/**
 * The upgrade notes of Sovrium 0.48, one request each, split out of the
 * `guides-ops` upgrade guide. Not spread into `guides-ops`: a rail group holds
 * at most twenty articles, so these are filed in a rail group of their own.
 */
export const upgrade048Articles: readonly DocArticle[] = [
  defineArticle({
    slug: 'upgrade-0-48',
    title: 'Upgrade to 0.48: before you restart',
    description:
      'What to do before a Sovrium 0.47 app first starts on 0.48, and where each 0.48 change is described.',
    keywords: ['sovrium', 'upgrade', '0.48', '$currentUser', 'AI_RAG_SIMILARITY'],
    order: 10_640,
    sidebarLabel: '0.48: before you restart',
    body: upgrade048Body,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-0-48-tables',
    title: 'Upgrade to 0.48: table keys removed',
    description:
      'The table keys Sovrium 0.48 removes because the engine decides them: force delete, view refreshes, access methods, the activity log switch, guest comment spam.',
    keywords: ['sovrium', 'upgrade', '0.48', 'allowForceDelete', 'activityLog'],
    order: 10_641,
    sidebarLabel: '0.48: table keys',
    body: upgrade048TablesBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-0-48-indexes',
    title: 'Upgrade to 0.48: webhook and index keys removed',
    description:
      'The table webhook retry keys and the index keys Sovrium 0.48 removes: retries follow one backoff, and the engine builds the indexes its reads need.',
    keywords: ['sovrium', 'upgrade', '0.48', 'indexes', 'indexed', 'webhook retry'],
    order: 10_642,
    sidebarLabel: '0.48: webhook & index keys',
    body: upgrade048IndexesBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-0-48-auth',
    title: 'Upgrade to 0.48: sign-in and connection keys removed',
    description:
      'The sign-in and outside-database connection keys Sovrium 0.48 removes, now one value for every app.',
    keywords: ['sovrium', 'upgrade', '0.48', 'maxPasswordLength', 'connection pool'],
    order: 10_643,
    sidebarLabel: '0.48: sign-in & connection keys',
    body: upgrade048AuthBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-0-48-page-head',
    title: 'Upgrade to 0.48: page head, analytics and language keys removed',
    description:
      'The page head, analytics and language keys Sovrium 0.48 removes: preloading, privacy signals, sessions and the remembered language are now engine behaviour.',
    keywords: ['sovrium', 'upgrade', '0.48', 'meta.preload', 'respectDoNotTrack'],
    order: 10_644,
    sidebarLabel: '0.48: head, analytics & language',
    body: upgrade048PageHeadBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-0-48-ai',
    title: 'Upgrade to 0.48: AI keys removed',
    description:
      'The AI keys Sovrium 0.48 removes from steps, fields and agents: the model, the provider and the retrieval settings now come from the server.',
    keywords: ['sovrium', 'upgrade', '0.48', 'AI_MODEL', 'AI_PROVIDER', 'agents'],
    order: 10_645,
    sidebarLabel: '0.48: AI keys',
    body: upgrade048AiBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-0-48-email-limits',
    title: 'Upgrade to 0.48: AI sampling, email trigger and health check keys removed',
    description:
      'The AI sampling keys, inbound email trigger limits and instance health timeout that Sovrium 0.48 removes or moves to the server environment.',
    keywords: ['sovrium', 'upgrade', '0.48', 'temperature', 'email trigger'],
    order: 10_646,
    sidebarLabel: '0.48: sampling, email & health',
    body: upgrade048EmailLimitsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-0-48-steps',
    title: 'Upgrade to 0.48: automation step keys removed',
    description:
      'The automation step keys Sovrium 0.48 removes: queue sizes, call waiting and timeouts, retry delays and strategies, and retries on steps that run in memory.',
    keywords: ['sovrium', 'upgrade', '0.48', 'retry', 'automation/call', 'timeout'],
    order: 10_647,
    sidebarLabel: '0.48: step keys',
    body: upgrade048StepsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-0-48-components',
    title: 'Upgrade to 0.48: page keys removed',
    description:
      "The page and component keys Sovrium 0.48 removes: transitions, sidebar timers and folds, the composer's GIF provider, auto-save timing and dialog hydration.",
    keywords: ['sovrium', 'upgrade', '0.48', 'viewTransition', 'autoSave', 'dialog'],
    order: 10_648,
    sidebarLabel: '0.48: page keys',
    body: upgrade048ComponentsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-0-48-grid',
    title: 'Upgrade to 0.48: grid, board and control keys removed',
    description:
      "The grid, board, select and dictation keys Sovrium 0.48 removes: sortable and filterable columns, the board's save action, page sizes and voice input settings.",
    keywords: ['sovrium', 'upgrade', '0.48', 'sortable', 'kanban', 'pageSizeOptions'],
    order: 10_649,
    sidebarLabel: '0.48: grid & control keys',
    body: upgrade048GridBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-0-48-live-data',
    title: 'Upgrade to 0.48: live data keys removed',
    description:
      'The refresh, polling and refetch keys Sovrium 0.48 removes: a page now follows its tables live and refreshes what a write changed.',
    keywords: ['sovrium', 'upgrade', '0.48', 'refreshMode', 'pollIntervalMs', 'refetch'],
    order: 10_650,
    sidebarLabel: '0.48: live data keys',
    body: upgrade048LiveDataBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-0-48-search',
    title: 'Upgrade to 0.48: search and navigation keys removed',
    description:
      'The search timing, search engine and sidebar navigation keys Sovrium 0.48 removes: every search waits the same and every page change skips the reload.',
    keywords: ['sovrium', 'upgrade', '0.48', 'debounceMs', 'clientSideNavigation'],
    order: 10_651,
    sidebarLabel: '0.48: search & navigation keys',
    body: upgrade048SearchBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-0-48-forms',
    title: 'Upgrade to 0.48: form keys removed',
    description:
      'The form keys Sovrium 0.48 removes: redirect delays, anti-spam settings and busy-time calendar refresh are now the same on every app.',
    keywords: ['sovrium', 'upgrade', '0.48', 'antiSpam', 'delaySeconds', 'honeypot'],
    order: 10_652,
    sidebarLabel: '0.48: form keys',
    body: upgrade048FormsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-0-48-refused-formulas',
    title: 'Upgrade to 0.48: refused formulas and patterns',
    description:
      'The formulas, classes, patterns, SQL pieces, views and names Sovrium 0.48 refuses because it could not run them safely, each with its fix.',
    keywords: ['sovrium', 'upgrade', '0.48', 'formula', 'matches', 'class'],
    order: 10_653,
    sidebarLabel: '0.48: refused formulas',
    body: upgrade048RefusedFormulasBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-0-48-refused-automations',
    title: 'Upgrade to 0.48: refused automations',
    description:
      'The automations, templates, page settings and endpoints Sovrium 0.48 refuses: unsafe step starts, browser steps reading secrets, runaway templates.',
    keywords: ['sovrium', 'upgrade', '0.48', 'email/suppress', 'browser/run'],
    order: 10_654,
    sidebarLabel: '0.48: refused automations',
    body: upgrade048RefusedAutomationsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-0-48-behaviour-pages',
    title: 'Upgrade to 0.48: API, CLI and page behaviour',
    description:
      'What Sovrium 0.48 changes for API clients, the command line and pages with the same config: new status codes, the template list, live pages and form limits.',
    keywords: ['sovrium', 'upgrade', '0.48', '415', '202', 'templates'],
    order: 10_655,
    sidebarLabel: '0.48: API, CLI & pages',
    body: upgrade048BehaviourPagesBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-0-48-behaviour-data',
    title: 'Upgrade to 0.48: automation and data behaviour',
    description:
      'What Sovrium 0.48 changes with the same config in retries, webhook bodies, formulas, rich text, dates, uploads, agent budgets, record ids and date filters.',
    keywords: ['sovrium', 'upgrade', '0.48', 'webhook body', 'rich text', 'ids'],
    order: 10_656,
    sidebarLabel: '0.48: automation & data',
    body: upgrade048BehaviourDataBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-0-48-behaviour-indexes',
    title: 'Upgrade to 0.48: activity trail, index and grid behaviour',
    description:
      'What Sovrium 0.48 changes with the same config in the activity trail, its indexes, the first PostgreSQL start, unique rules and saved grid arrangements.',
    keywords: ['sovrium', 'upgrade', '0.48', 'activity trail', 'sovrium advise'],
    order: 10_657,
    sidebarLabel: '0.48: activity & indexes',
    body: upgrade048BehaviourIndexesBody,
    documents: [],
    stories: [],
  }),
]
