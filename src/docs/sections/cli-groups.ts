/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { cliDetailArticles } from './cli-api-detail'
import { importDetailArticles } from './cli-api-import-detail'
import { operateCliDetailArticles } from './cli-api-operate-detail'
import { cliToolsDetailArticles } from './cli-reference-detail'
import { defineSection } from './define'
import type { DocArticle, DocSection } from './define'

/**
 * The CLI's extra rail groups. A rail group holds at most twenty articles,
 * so the pages split out of the CLI and import articles are filed here, each
 * existing article keeping its group and its address.
 */
const pool: readonly DocArticle[] = [
  ...cliDetailArticles,
  ...operateCliDetailArticles,
  ...importDetailArticles,
]

const take = (slugs: readonly string[]): readonly DocArticle[] =>
  slugs.flatMap((slug) => pool.filter((candidate) => candidate.slug === slug))

export const cliProjects: DocSection = defineSection({
  slug: 'cli-projects',
  title: 'Projects, Migrations & Seeds',
  order: 1400.5,
  tab: 'platform',
  articles: take([
    'cli-reload',
    'cli-status-file',
    'cli-dev-account',
    'config-history-diff',
    'cli-init-from-tool',
    'cli-init-git-upgrade',
    'cli-build',
    'cli-schema-types',
    'cli-init-bundle-trust',
    'cli-init-bundle-demo-data',
    'cli-migrate-preview',
    'cli-migrate-destructive',
    'cli-seed-accounts',
    'cli-seed-options',
    'cli-seed-remove',
  ]),
})

export const cliMaintenance: DocSection = defineSection({
  slug: 'cli-maintenance',
  title: 'Maintenance, Restores & Flags',
  order: 1400.7,
  tab: 'platform',
  articles: take([
    'cli-advise-rules',
    'cli-automations-held',
    'cli-organizations',
    'cli-secrets',
    'cli-update',
    'cli-update-check',
    'restore',
    'restore-postgresql',
    'restore-sqlite-to-postgresql',
    'storage-moved',
    'storage-transfer-bytea',
    'cli-flags-static',
    'cli-flags-project',
    'cli-flags-design-system',
    'cli-flags-design-import',
    'cli-flags-import-docs',
  ]),
})

export const cliMigrationTools: DocSection = defineSection({
  slug: 'cli-migration-tools',
  title: 'Importing, Tool by Tool',
  order: 1402.5,
  tab: 'platform',
  articles: importDetailArticles,
})

export const cliToolsMore: DocSection = defineSection({
  slug: 'cli-tools-more',
  title: 'Validation, Library & Reports',
  order: 1403.5,
  tab: 'platform',
  articles: cliToolsDetailArticles,
})
