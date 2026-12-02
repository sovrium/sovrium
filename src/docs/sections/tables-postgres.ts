/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { PostgresSchema } from '@/domain/models/app/postgres'
import postgresFunctionsBody from '@/domain/models/app/postgres/postgres-functions.docs.md' with { type: 'file' }
import postgresObjectsBody from '@/domain/models/app/postgres/postgres.docs.md' with { type: 'file' }
import { TableSourceSchema } from '@/domain/models/app/tables'
import tableOutsideSourcesBody from '@/domain/models/app/tables/outside-tables.docs.md' with { type: 'file' }
import tableMaterializedViewsBody from '@/domain/models/app/tables/views/materialized-views.docs.md' with { type: 'file' }
import { ViewRefreshSchema } from '@/domain/models/app/tables/views/refresh'
import { defineArticle, defineSection } from './define'
import type { DocArticle } from './define'

/**
 * The articles on what only PostgreSQL holds: outside tables, materialized
 * views and the postgres block. They form their own section, `tables-postgres`
 * (declared at the end of this file), on the Tables tab, so the Tables group
 * stays short enough to scan.
 */
export const postgresArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'table-outside-sources',
    title: 'Outside Tables',
    description:
      "Serve a table whose rows live in an outside PostgreSQL table or view, read and written there at request time, under the app's own permissions.",
    keywords: [
      'sovrium',
      'tables',
      'source',
      'outside database',
      'postgres',
      'external table',
      'personalData',
    ],
    order: 2005,
    sidebarLabel: 'Outside Tables',
    body: tableOutsideSourcesBody,
    documents: [TableSourceSchema],
    stories: [],
  }),
  defineArticle({
    slug: 'table-materialized-views',
    title: 'Materialized Views',
    description:
      'Sovrium views that store their rows on PostgreSQL, recomputed on migration, on a cron schedule, concurrently on a key, or with sovrium refresh.',
    keywords: [
      'sovrium',
      'materialized views',
      'refresh',
      'schedule',
      'concurrently',
      'postgresql',
    ],
    order: 2031,
    sidebarLabel: 'Materialized views',
    body: tableMaterializedViewsBody,
    documents: [ViewRefreshSchema],
    stories: [],
  }),
  defineArticle({
    slug: 'postgres-objects',
    title: 'PostgreSQL Objects',
    description:
      'Declare PostgreSQL extensions, enum and domain types, column types, table access methods and database functions in the postgres block of a Sovrium app.',
    keywords: [
      'sovrium',
      'postgresql',
      'extensions',
      'enum',
      'domain',
      'column types',
      'access methods',
      'database functions',
      'plpgsql',
      'citext',
      'pgvector',
    ],
    order: 2032,
    sidebarLabel: 'PostgreSQL objects',
    body: postgresObjectsBody,
    documents: [PostgresSchema],
    stories: [],
  }),
  defineArticle({
    slug: 'postgres-functions',
    title: 'Database Functions & Triggers',
    description:
      'Declare PostgreSQL functions your app calls over HTTP, triggers that run on every write, and the secrets they read, in the postgres block.',
    keywords: ['sovrium', 'postgresql', 'database functions', 'triggers', 'plpgsql', 'secrets'],
    order: 2033,
    sidebarLabel: 'Functions & triggers',
    body: postgresFunctionsBody,
    documents: [],
    stories: [],
  }),
]

/** The PostgreSQL articles as their own rail group, after the Tables group. */
export const tablesPostgres = defineSection({
  slug: 'tables-postgres',
  title: 'PostgreSQL',
  order: 2100,
  tab: 'tables',
  articles: postgresArticles,
})
