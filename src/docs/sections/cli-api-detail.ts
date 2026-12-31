/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import adviseRulesBody from '@/cli/commands/advise-rules.docs.md' with { type: 'file' }
import cliBuildBody from '@/cli/commands/cli-build.docs.md' with { type: 'file' }
import cliFlagsDesignImportBody from '@/cli/commands/cli-flags-design-import.docs.md' with { type: 'file' }
import cliFlagsDesignSystemBody from '@/cli/commands/cli-flags-design-system.docs.md' with { type: 'file' }
import cliFlagsImportDocsBody from '@/cli/commands/cli-flags-import-docs.docs.md' with { type: 'file' }
import cliFlagsProjectBody from '@/cli/commands/cli-flags-project.docs.md' with { type: 'file' }
import cliFlagsStaticBody from '@/cli/commands/cli-flags-static.docs.md' with { type: 'file' }
import cliInitFromToolBody from '@/cli/commands/cli-init-from-tool.docs.md' with { type: 'file' }
import cliInitGitUpgradeBody from '@/cli/commands/cli-init-git-upgrade.docs.md' with { type: 'file' }
import cliMigrateDestructiveBody from '@/cli/commands/cli-migrate-destructive.docs.md' with { type: 'file' }
import cliMigratePreviewBody from '@/cli/commands/cli-migrate-preview.docs.md' with { type: 'file' }
import cliReloadBody from '@/cli/commands/cli-reload.docs.md' with { type: 'file' }
import cliSchemaTypesBody from '@/cli/commands/cli-schema-types.docs.md' with { type: 'file' }
import cliSeedAccountsBody from '@/cli/commands/cli-seed-accounts.docs.md' with { type: 'file' }
import cliSeedOptionsBody from '@/cli/commands/cli-seed-options.docs.md' with { type: 'file' }
import cliSeedRemoveBody from '@/cli/commands/cli-seed-remove.docs.md' with { type: 'file' }
import cliStatusFileBody from '@/cli/commands/cli-status-file.docs.md' with { type: 'file' }
import configHistoryDiffBody from '@/cli/commands/config-history-diff.docs.md' with { type: 'file' }
import devAccountBody from '@/cli/commands/dev-account.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/**
 * The CLI articles split out of the larger CLI pages, each answering one
 * request a person makes. They live in their own module so `cli-api.ts` stays
 * under its line ceiling, and the section assembles them by spread.
 */
export const cliDetailArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'cli-reload',
    title: 'Applying an Edited Config',
    description:
      'Apply an edited config to a running server with sovrium reload, in place or with a restart on the same port, and what a refused save shows in the browser.',
    keywords: ['sovrium reload', 'reload', 'hot reload', '--message', 'refused save', 'overlay'],
    order: 1410.3,
    sidebarLabel: 'Applying an Edit',
    body: cliReloadBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-status-file',
    title: 'The Status File',
    description:
      'The status.json a running server writes beside its lock file: whether the last edit was taken, the port, the config hash and what the last save changed.',
    keywords: ['status.json', 'status file', 'seq', 'lastReload', 'SOVRIUM_LOCK_DIR', 'configHash'],
    order: 1410.6,
    sidebarLabel: 'Status File',
    body: cliStatusFileBody,
    documents: [],
    stories: ['US-CLI-STARTING-SERVER-STATUS-FILE'],
  }),
  defineArticle({
    slug: 'cli-dev-account',
    title: 'The Dev Account and Dev Mode',
    description:
      'The account sovrium dev creates and its password, when the session refuses because others can reach it, the dev panel, and the session on PostgreSQL.',
    keywords: [
      'sovrium dev',
      'SOVRIUM_DEV_PASSWORD',
      'SOVRIUM_DEV_MODE',
      'SOVRIUM_DEV_PUBLIC',
      'dev panel',
      '--external-database',
    ],
    order: 1412.5,
    sidebarLabel: 'Dev Account',
    body: devAccountBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'config-history-diff',
    title: 'Comparing Config Versions',
    description:
      'See what changed between two versions of an app config with sovrium history diff, and what the config history keeps on disk.',
    keywords: [
      'sovrium history diff',
      'config history',
      'compare versions',
      'SOVRIUM_CONFIG_HISTORY_LIMIT',
      'sharedFolders',
    ],
    order: 1415.5,
    sidebarLabel: 'Comparing Versions',
    body: configHistoryDiffBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-init-from-tool',
    title: 'Starting From a Tool You Use',
    description:
      'Create a project from a tool the person uses today with sovrium init --from: its template, or the one named with --template, with the data imported read-only.',
    keywords: [
      'sovrium init --from',
      '--template',
      'import',
      'Airtable',
      'Typeform',
      '--token-env',
    ],
    order: 1420.2,
    sidebarLabel: 'Starting From a Tool',
    body: cliInitFromToolBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-init-git-upgrade',
    title: 'Versioning and Upgrading a Project',
    description:
      'Start a new project under git with sovrium init --git, and move an older project to the current layout of AGENTS.md, skills and .mcp.json by hand.',
    keywords: ['sovrium init --git', 'git', 'AGENTS.md', '.mcp.json', 'upgrade a project'],
    order: 1420.4,
    sidebarLabel: 'Versioning a Project',
    body: cliInitGitUpgradeBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-build',
    title: 'Building a Static Site',
    description:
      'Write the pages of an app as a static site for any static host with sovrium build, with its sitemap, one directory per language, and a reusable stylesheet.',
    keywords: [
      'sovrium build',
      'static site',
      'GitHub Pages',
      'sitemap',
      'SOVRIUM_OUTPUT_DIR',
      'SOVRIUM_BASE_URL',
    ],
    order: 1420.7,
    sidebarLabel: 'Building a Static Site',
    body: cliBuildBody,
    documents: [],
    stories: ['US-CLI-BUILDING-STATIC', 'US-CLI-COMMANDS-BUILD'],
  }),
  defineArticle({
    slug: 'cli-schema-types',
    title: 'Schema, Validate and Types',
    description:
      'Check a config with sovrium validate, print its JSON Schema for an editor with sovrium schema, and write the TypeScript types with sovrium types.',
    keywords: ['sovrium validate', 'sovrium schema', 'sovrium types', 'JSON Schema', 'app.ts'],
    order: 1420.8,
    sidebarLabel: 'Schema & Types',
    body: cliSchemaTypesBody,
    documents: [],
    stories: ['US-CLI-COMMANDS-VALIDATE'],
  }),
  defineArticle({
    slug: 'cli-migrate-preview',
    title: 'Previewing a Migration',
    description:
      'See what sovrium migrate would change with --dry-run, and whether a database is safe to upgrade with --check, writing nothing.',
    keywords: [
      'sovrium migrate --dry-run',
      'sovrium migrate --check',
      'migration plan',
      'pre-flight',
    ],
    order: 1422.3,
    sidebarLabel: 'Previewing a Migration',
    body: cliMigratePreviewBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-migrate-destructive',
    title: 'Dropping and Renaming Tables',
    description:
      'What a migration does when the config stops declaring a table that holds rows, how to consent to the drop once, and how to rename a table with its rows.',
    keywords: ['--allow-destructive', 'drop table', 'rename table', 'allowDestructive', 'table id'],
    order: 1422.6,
    sidebarLabel: 'Dropping & Renaming',
    body: cliMigrateDestructiveBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-seed-accounts',
    title: 'Seeding Accounts, Comments and Files',
    description:
      'Seed the sign-in accounts, pending invitations, authors, creation dates, comment threads and attached files of a demo app with sovrium seed.',
    keywords: ['seed/users.yaml', 'seed/comments.yaml', 'invited', '@asset:', 'created_at'],
    order: 1425.3,
    sidebarLabel: 'Seeding Accounts',
    body: cliSeedAccountsBody,
    documents: [],
    stories: ['US-CLI-SEEDING-INVITATIONS'],
  }),
  defineArticle({
    slug: 'cli-seed-options',
    title: 'Seed Options and Refusals',
    description:
      'Every flag of sovrium seed and the refusals a seed run reports, with the file, record and field to fix.',
    keywords: ['sovrium seed', '--table', '--dry-run', '--baseline', '--report', 'seed refused'],
    order: 1425.6,
    sidebarLabel: 'Seed Options',
    body: cliSeedOptionsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-seed-remove',
    title: 'Removing the Sample Data',
    description:
      'Take the sample records and sample accounts out of an app with sovrium seed --remove, and keep every record the person added.',
    keywords: ['sovrium seed --remove', 'remove sample data', 'demo data', 'sample: false'],
    order: 1425.7,
    sidebarLabel: 'Removing Sample Data',
    body: cliSeedRemoveBody,
    documents: [],
    stories: ['US-CLI-SEEDING-DATA-REMOVE-SAMPLE-RECORDS'],
  }),
  defineArticle({
    slug: 'cli-advise-rules',
    title: 'The Advise Rules',
    description:
      'Every rule sovrium advise runs, with its category, its severity and what it reports, and how --database reads the indexes.',
    keywords: [
      'sovrium advise',
      'literal-secret',
      'public-table-write',
      'superseded-index',
      '--database',
    ],
    order: 1426.55,
    sidebarLabel: 'Advise Rules',
    body: adviseRulesBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-flags-static',
    title: 'Static Assets',
    description:
      'Which folder of static files sovrium start and sovrium build serve, how --publicDir and SOVRIUM_PUBLIC_DIR change it, and the files of shared folders.',
    keywords: ['--publicDir', '--no-publicDir', 'SOVRIUM_PUBLIC_DIR', 'public/', 'static files'],
    order: 1440.2,
    sidebarLabel: 'Static Assets',
    body: cliFlagsStaticBody,
    documents: [],
    stories: ['US-CLI-SERVING-STATIC-ASSETS-CONFIG'],
  }),
  defineArticle({
    slug: 'cli-flags-project',
    title: 'Flags: Projects, Data and Migrations',
    description:
      'The flags of sovrium init, restore, seed, backup and migrate, each with what it does.',
    keywords: [
      '--template',
      '--from-bundle',
      '--with-demo-data',
      '--data-dir',
      '--allow-destructive',
    ],
    order: 1440.4,
    sidebarLabel: 'Flags: Projects',
    body: cliFlagsProjectBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-flags-design-system',
    title: 'Flags: Design System',
    description:
      'The flags of sovrium design-system: formats, page boards drawn from seed data, one account view, states and prototypes.',
    keywords: ['sovrium design-system', '--pages', '--seed', '--state', '--prototype', '--as'],
    order: 1440.6,
    sidebarLabel: 'Flags: Design System',
    body: cliFlagsDesignSystemBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-flags-design-import',
    title: 'Flags: Design System Import',
    description:
      'The flags of sovrium design-system import, which reads design tokens or a page drawing from Claude Design, Figma or Penpot back into the config.',
    keywords: [
      'sovrium design-system import',
      '--new-pages',
      '--tokens',
      '--sidecar',
      'Figma',
      'Penpot',
    ],
    order: 1440.7,
    sidebarLabel: 'Flags: Design Import',
    body: cliFlagsDesignImportBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-flags-import-docs',
    title: 'Flags: Import, Docs and Changelog',
    description:
      'The flags of sovrium import, import fetch, render, docs and changelog, each with what it does.',
    keywords: ['--only', '--prefix', '--apply', '--token-env', '--section', '--since'],
    order: 1440.8,
    sidebarLabel: 'Flags: Import & Docs',
    body: cliFlagsImportDocsBody,
    documents: [],
    stories: [],
  }),
]
