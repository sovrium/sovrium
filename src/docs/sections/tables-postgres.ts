/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { PostgresSchema } from '@/domain/models/app/postgres'
import postgresExtensionsBody from '@/domain/models/app/postgres/postgres-extensions.docs.md' with { type: 'file' }
import postgresFunctionsBody from '@/domain/models/app/postgres/postgres-functions.docs.md' with { type: 'file' }
import postgresSecretsBody from '@/domain/models/app/postgres/postgres-secrets.docs.md' with { type: 'file' }
import postgresTriggersBody from '@/domain/models/app/postgres/postgres-triggers.docs.md' with { type: 'file' }
import postgresTypesBody from '@/domain/models/app/postgres/postgres-types.docs.md' with { type: 'file' }
import postgresObjectsBody from '@/domain/models/app/postgres/postgres.docs.md' with { type: 'file' }
import { TableSourceSchema } from '@/domain/models/app/tables'
import tableOutsideLimitsBody from '@/domain/models/app/tables/outside-table-limits.docs.md' with { type: 'file' }
import tableOutsidePersonalDataBody from '@/domain/models/app/tables/outside-table-personal-data.docs.md' with { type: 'file' }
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
    slug: 'table-outside-limits',
    title: 'Outside Table Limits',
    description:
      'What a table served from an outside PostgreSQL database lacks, what stops its start, and its row, size and connection limits.',
    keywords: ['sovrium', 'outside database', 'source unavailable', 'limits', 'postgres'],
    order: 2005.3,
    sidebarLabel: 'Outside Table Limits',
    body: tableOutsideLimitsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'table-outside-personal-data',
    title: 'Personal Data in Outside Tables',
    description:
      "Put a person's rows held in an outside PostgreSQL table into her data export, and delete or blank them when her account is erased.",
    keywords: ['sovrium', 'personalData', 'gdpr', 'erasure', 'data export', 'anonymise'],
    order: 2005.6,
    sidebarLabel: 'Outside Personal Data',
    body: tableOutsidePersonalDataBody,
    documents: [],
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
      'The postgres block declares what only PostgreSQL has: extensions, types, column types, functions, triggers and their secrets; and what needs PostgreSQL.',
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
      'Declare a PostgreSQL function in SQL or PL/pgSQL in the postgres block, and let the roles you name call it over HTTP.',
    keywords: ['sovrium', 'postgresql', 'database functions', 'triggers', 'plpgsql', 'secrets'],
    order: 2033,
    sidebarLabel: 'Functions & triggers',
    body: postgresFunctionsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'postgres-extensions',
    title: 'PostgreSQL Extensions',
    description:
      'Install a PostgreSQL extension such as citext, pg_trgm, postgis or vector from the postgres block, which ones are allowed, and what stops the start.',
    keywords: ['sovrium', 'postgresql', 'extensions', 'pgvector', 'postgis'],
    order: 2032.1,
    sidebarLabel: 'Extensions',
    body: postgresExtensionsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'postgres-types',
    title: 'PostgreSQL Types and Column Types',
    description:
      'Declare an enum or domain type in the postgres block, and store a field in a built-in, extension or declared PostgreSQL type.',
    keywords: ['sovrium', 'postgresql', 'enum', 'domain', 'column types'],
    order: 2032.2,
    sidebarLabel: 'Types and column types',
    body: postgresTypesBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'postgres-triggers',
    title: 'Database Triggers',
    description:
      "A PL/pgSQL function the database runs before or after every insert or update of a table's records, to clean a value or refuse the write.",
    keywords: ['sovrium', 'postgresql', 'triggers', 'plpgsql', 'before insert'],
    order: 2033.1,
    sidebarLabel: 'Triggers',
    body: postgresTriggersBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'postgres-secrets',
    title: 'Database Function Secrets',
    description:
      'Hand a credential to PostgreSQL functions and triggers without writing it into SQL, read with current_setting, only for the roles you name.',
    keywords: ['sovrium', 'postgresql', 'secrets', 'current_setting', 'pgcrypto'],
    order: 2033.2,
    sidebarLabel: 'Function secrets',
    body: postgresSecretsBody,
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
