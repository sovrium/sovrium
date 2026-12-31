/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import accountDeletionImmediateBody from '@/docs/operations/account-deletion-immediate.md' with { type: 'file' }
import answersKeptBody from '@/docs/operations/answers-kept-between-writes.md' with { type: 'file' }
import compressionAndImagesBody from '@/docs/operations/compression-and-images.md' with { type: 'file' }
import erasureCoverageBody from '@/docs/operations/erasure-coverage.md' with { type: 'file' }
import erasureResidualsBody from '@/docs/operations/erasure-residuals.md' with { type: 'file' }
import gdprDataExportBody from '@/docs/operations/gdpr-data-export.md' with { type: 'file' }
import memorySmallContainerBody from '@/docs/operations/memory-small-container.md' with { type: 'file' }
import metricsLoadSeriesBody from '@/docs/operations/metrics-load-series.md' with { type: 'file' }
import metricsSeriesBody from '@/docs/operations/metrics-series.md' with { type: 'file' }
import privacyByDefaultBody from '@/docs/operations/privacy-by-default.md' with { type: 'file' }
import serverTimingBody from '@/docs/operations/server-timing.md' with { type: 'file' }
import staticPageCacheBody from '@/docs/operations/static-page-cache.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/**
 * The Operations articles split out of the database, ecoconception, GDPR and
 * metrics articles, one request each: the page cache, kept answers, memory
 * sizing, compression, the data export, immediate deletion, what erasure
 * removes and leaves, privacy defaults, the metric series and server timing.
 * Not spread into `operations.ts`, which would pass 20 articles:
 * `operations-groups.ts` files this array into a rail group of its own.
 */
export const operationsDetailAArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'static-page-cache',
    title: 'Static Page Cache',
    description:
      'Pages the same for every visitor render once and are served from memory; which pages never are, and the cache headers a CDN sees.',
    keywords: [
      'sovrium',
      'page cache',
      'ECO_PAGE_CACHE',
      'ECO_PAGE_CACHE_MAX_MB',
      'X-Render-Cache',
      'Cache-Control',
      'ETag',
      'CDN',
    ],
    order: 1601,
    sidebarLabel: 'Static Page Cache',
    body: staticPageCacheBody,
    documents: [],
    stories: ['US-INFRASTRUCTURE-PAGE-RENDER-CACHE'],
  }),
  defineArticle({
    slug: 'answers-kept-between-writes',
    title: 'Answers Kept Between Writes',
    description:
      "A signed-in reader's reads kept in memory until a write changes them: what is kept, for whom, for how long, and with several servers.",
    keywords: [
      'sovrium',
      'read cache',
      'stale page',
      'several servers',
      'DATABASE_READ_REPLICA_URLS',
      'DATABASE_POOL_IDLE_TIMEOUT_SECONDS',
      'Server-Timing',
    ],
    order: 1602,
    sidebarLabel: 'Answers Kept Between Writes',
    body: answersKeptBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'memory-small-container',
    title: 'Memory in a Small Container',
    description:
      "Keep an instance inside a small container's memory limit by shrinking the page cache and sizing the heap below the limit.",
    keywords: [
      'sovrium',
      'memory',
      'container',
      'out of memory',
      'BUN_JSC_forceRAMSize',
      'ECO_PAGE_CACHE_MAX_MB',
      '512 MiB',
    ],
    order: 1603,
    sidebarLabel: 'Memory in a Small Container',
    body: memorySmallContainerBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'gdpr-data-export',
    title: "Exporting a User's Data",
    description:
      'What GET /api/account/export returns to a signed-in user, section by section, and what it leaves out.',
    keywords: [
      'sovrium',
      'GDPR',
      'data export',
      'Article 15',
      'Article 20',
      'data portability',
      '/api/account/export',
    ],
    order: 1631,
    sidebarLabel: "Exporting a User's Data",
    body: gdprDataExportBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'account-deletion-immediate',
    title: 'Deleting an Account at Once',
    description:
      "Erase an account with no grace period, by the user's mailed confirmation link or an administrator's Delete account.",
    keywords: [
      'sovrium',
      'account deletion',
      'immediateAccountDeletion',
      'delete-user',
      'remove-user',
      'administrator',
    ],
    order: 1632,
    sidebarLabel: 'Deleting an Account at Once',
    body: accountDeletionImmediateBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'erasure-coverage',
    title: 'What Erasure Removes',
    description:
      'Every table that references a user gets one verdict when an account is erased: deleted, shed, scrubbed or kept.',
    keywords: [
      'sovrium',
      'GDPR',
      'erasure',
      'right to be forgotten',
      'Article 17',
      'audit trail',
      'hard delete',
    ],
    order: 1633,
    sidebarLabel: 'What Erasure Removes',
    body: erasureCoverageBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'erasure-residuals',
    title: 'What Erasure Cannot Reach',
    description:
      "The personal data an account's erasure leaves behind, and the storage deletes still owed after the database commits.",
    keywords: [
      'sovrium',
      'erasure',
      'owed deletes',
      'sovrium storage owed',
      'forget-owed',
      'backups',
      'residual data',
    ],
    order: 1634,
    sidebarLabel: 'What Erasure Cannot Reach',
    body: erasureResidualsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'privacy-by-default',
    title: 'Privacy by Default',
    description:
      'Cookie-free analytics, no cookie for opening a page or a form, which cookies a sign-in, a submission or a feature sets, and no timed purge of soft-deleted rows.',
    keywords: [
      'sovrium',
      'privacy',
      'cookies',
      'cookie banner',
      'consent',
      'analytics profile',
      'sovrium-session-mark',
      'sovrium_visitor_key',
    ],
    order: 1634.5,
    sidebarLabel: 'Privacy by Default',
    body: privacyByDefaultBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'metrics-series',
    title: 'Metrics Series',
    description:
      "The server's health on the Prometheus endpoint: memory, CPU, the event loop, the database, and the bounded labels.",
    keywords: [
      'sovrium',
      'Prometheus',
      'process_memory_rss',
      'runtime_heap_size',
      'runtime_eventloop_delay',
      'db_pool_waiting',
      'labels',
    ],
    order: 1637.1,
    sidebarLabel: 'Metrics Series',
    body: metricsSeriesBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'metrics-load-series',
    title: 'Load and Automation Series',
    description:
      'The Prometheus series that show how busy a server is: admission, automation runs, code-step workers and work after an answer.',
    keywords: [
      'sovrium',
      'Prometheus',
      'http_admission_refused_total',
      'automation_runs_active',
      '503',
      'busy',
      'concurrency',
    ],
    order: 1637.2,
    sidebarLabel: 'Load and Automation Series',
    body: metricsLoadSeriesBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'server-timing',
    title: 'Server Timing in the Browser',
    description:
      "Read one page's server phases in the browser's Network panel, and choose who sees the Server-Timing header.",
    keywords: [
      'sovrium',
      'Server-Timing',
      'slow page',
      'SOVRIUM_SERVER_TIMING',
      'SOVRIUM_API_SERVER_TIMING',
      'performance',
    ],
    order: 1637.3,
    sidebarLabel: 'Server Timing',
    body: serverTimingBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'compression-and-images',
    title: 'Compression, Images and Frugal Defaults',
    description:
      'What keeps pages small with no switch: gzip answers, WebP image transforms, server rendering and one binary.',
    keywords: ['sovrium', 'gzip', 'compression', 'WebP', 'AVIF', 'image transform', 'frugal'],
    order: 1641,
    sidebarLabel: 'Compression and Images',
    body: compressionAndImagesBody,
    documents: [],
    stories: [],
  }),
]
