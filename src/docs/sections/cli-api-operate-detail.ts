/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import automationsHeldBody from '@/cli/commands/automations-held.docs.md' with { type: 'file' }
import bundleContentsBody from '@/cli/commands/bundle-contents.docs.md' with { type: 'file' }
import bundleValidateBody from '@/cli/commands/bundle-validate.docs.md' with { type: 'file' }
import deployCiWorkflowBody from '@/cli/commands/deploy-ci-workflow.docs.md' with { type: 'file' }
import deployProgressBody from '@/cli/commands/deploy-progress.docs.md' with { type: 'file' }
import deploySeedBody from '@/cli/commands/deploy-seed.docs.md' with { type: 'file' }
import initBundleDemoDataBody from '@/cli/commands/init/from-bundle-demo-data.docs.md' with { type: 'file' }
import initBundleTrustBody from '@/cli/commands/init/from-bundle-trust.docs.md' with { type: 'file' }
import loginCredentialsBody from '@/cli/commands/login-credentials.docs.md' with { type: 'file' }
import organizationsBody from '@/cli/commands/organizations.docs.md' with { type: 'file' }
import previewBranchBody from '@/cli/commands/preview-branch.docs.md' with { type: 'file' }
import restorePostgresqlBody from '@/cli/commands/restore-postgresql.docs.md' with { type: 'file' }
import restoreSqlitePostgresqlBody from '@/cli/commands/restore-sqlite-postgresql.docs.md' with { type: 'file' }
import restoreBody from '@/cli/commands/restore.docs.md' with { type: 'file' }
import secretBody from '@/cli/commands/secret.docs.md' with { type: 'file' }
import storageMovedBody from '@/cli/commands/storage-moved.docs.md' with { type: 'file' }
import storageTransferBody from '@/cli/commands/storage-transfer.docs.md' with { type: 'file' }
import updateCheckBody from '@/cli/commands/update-check.docs.md' with { type: 'file' }
import updateBody from '@/cli/commands/update.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/**
 * The operating-command articles split out of the longer CLI pages, one
 * request each: held automation runs, secrets, updates and checking for them, restoring a backup
 * (and into PostgreSQL), moving stored files, and checking a bundle before
 * opening it. Spread into `operateCliArticles`.
 */
export const operateCliDetailArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'cli-init-bundle-trust',
    title: 'Checking a Bundle Before Opening It',
    description:
      'See who published a bundle and which steps run code with sovrium init --from-bundle --inspect, then open exactly those bytes with --expect-sha256.',
    keywords: [
      '--inspect',
      '--expect-sha256',
      'verified publisher',
      'unverified',
      'signature',
      'containsCode',
    ],
    order: 1421.1,
    sidebarLabel: 'Checking a Bundle',
    body: initBundleTrustBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-init-bundle-demo-data',
    title: 'Opening a Bundle With Its Demo Data',
    description:
      'Open a bundle with sovrium init --from-bundle --with-demo-data: the first admin created, its password printed once, and the demo records loaded.',
    keywords: [
      '--with-demo-data',
      'demo data',
      'admin@localhost.sovrium',
      'SOVRIUM_DATA_DIR',
      'seed',
    ],
    order: 1421.2,
    sidebarLabel: 'Bundle Demo Data',
    body: initBundleDemoDataBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-automations-held',
    title: 'Releasing Held Automation Runs',
    description:
      "List the runs an automation's flood protection held with sovrium automations held, then release them in order or discard them.",
    keywords: [
      'sovrium automations held',
      'held runs',
      'flood protection',
      '--release',
      '--discard',
    ],
    order: 1427.5,
    sidebarLabel: 'Held Runs',
    body: automationsHeldBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-organizations',
    title: 'Managing Customer Organizations from the Shell',
    description:
      'List, open, export, close and erase the customer organisations of an app with sovrium organizations, and give one the records that belong to none.',
    keywords: [
      'sovrium organizations',
      'customer organisations',
      'assign records',
      'refuses to start',
      '--organization',
    ],
    order: 1427.6,
    sidebarLabel: 'Organizations',
    body: organizationsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-secrets',
    title: 'Generating and Adopting Secrets',
    description:
      'Print AUTH_SECRET, SOVRIUM_ENCRYPTION_KEY and SIGNATURE_OTP_SECRET with sovrium secret generate; settle an existing encryption key with sovrium secret adopt.',
    keywords: [
      'sovrium secret generate',
      'sovrium secret adopt',
      'AUTH_SECRET',
      'SOVRIUM_ENCRYPTION_KEY',
      'SIGNATURE_OTP_SECRET',
    ],
    order: 1430.1,
    sidebarLabel: 'Secrets',
    body: secretBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-update',
    title: 'Updating Sovrium',
    description:
      'Upgrade the binary with sovrium update, checked against its sha256 and signature, or learn which tool (Homebrew, Scoop, Docker, desktop app) owns the install.',
    keywords: [
      'sovrium update',
      'upgrade',
      'SOVRIUM_INSTALL_METHOD',
      'GH_TOKEN',
      '--insecure-skip-checksum',
    ],
    order: 1430.2,
    sidebarLabel: 'Updating Sovrium',
    body: updateBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-update-check',
    title: 'Checking for Updates',
    description:
      'Know whether a newer release exists or a published security advisory covers your version, with sovrium update --check, its exit codes and its JSON document.',
    keywords: [
      'sovrium update --check',
      '--json',
      '--latest',
      'security advisory',
      'release status',
      'SOVRIUM_UPDATE_CHECK',
    ],
    order: 1430.3,
    sidebarLabel: 'Checking for Updates',
    body: updateCheckBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'restore',
    title: 'Restore a Backup',
    description:
      'Put an archive written by sovrium backup back with sovrium restore: checksums verified first, the key restored with the rows, --force to replace an install.',
    keywords: ['sovrium restore', 'restore', '--data-dir', '--force', 'SOVRIUM_ENCRYPTION_KEY'],
    order: 1435.1,
    sidebarLabel: 'Restore',
    body: restoreBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'restore-postgresql',
    title: 'Restore Into PostgreSQL',
    description:
      'Replay a PostgreSQL backup into the database DATABASE_URL names, in one transaction, or replace the app data there to roll back an upgrade.',
    keywords: ['sovrium restore', 'PostgreSQL', 'psql', 'DATABASE_URL', '--force', 'roll back'],
    order: 1435.2,
    sidebarLabel: 'Restore Into PostgreSQL',
    body: restorePostgresqlBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'restore-sqlite-to-postgresql',
    title: 'Move From SQLite to PostgreSQL',
    description:
      'Restore a SQLite backup into an empty PostgreSQL database: the schema built, every row copied in one transaction, ids and credentials kept.',
    keywords: [
      'SQLite to PostgreSQL',
      'migrate database',
      'sovrium restore',
      'DATABASE_URL',
      'STORAGE_PROVIDER',
    ],
    order: 1435.3,
    sidebarLabel: 'SQLite to PostgreSQL',
    body: restoreSqlitePostgresqlBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'storage-moved',
    title: 'Move Files to a Renamed Store',
    description:
      'Carry the file records of a renamed or copied store to the one the server uses now with sovrium storage moved, or mark a copied local folder.',
    keywords: [
      'sovrium storage moved',
      '.sovrium-store',
      'renamed bucket',
      'storage.store.moved',
      '--yes',
    ],
    order: 1435.6,
    sidebarLabel: 'Move a Store',
    body: storageMovedBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'storage-transfer-bytea',
    title: 'Move Files Out of the Database',
    description:
      'Carry the files an app kept in its database to the S3 or local store it now uses with sovrium storage transfer bytea, checked file by file, resumable.',
    keywords: [
      'sovrium storage transfer',
      'bytea',
      'STORAGE_PROVIDER',
      'S3',
      'storage.store.transferred',
    ],
    order: 1435.7,
    sidebarLabel: 'Files Out of the Database',
    body: storageTransferBody,
    documents: [],
    stories: [],
  }),
]

/**
 * The shipping articles split out of the longer Cloud Deployment pages, one
 * request each: inside a bundle, checking an upload, checking and signing out,
 * following and seeding a deployment, the CI workflow and branch previews.
 * Spread into `cliShip`.
 */
export const cliShipDetailArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'bundle-contents',
    title: 'Inside a Bundle',
    description:
      "Read a bundle's manifest, compare two bundles by their config hash, and run an unpacked bundle as it is with sovrium start and sovrium seed.",
    keywords: ['manifest.json', 'configHash', 'containsDemoData', 'engine.minVersion', 'tar -xzf'],
    order: 1437.1,
    sidebarLabel: 'Inside a Bundle',
    body: bundleContentsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'bundle-validate',
    title: 'Checking an Uploaded Bundle',
    description:
      'Check a bundle stored in a bucket before applying it with the validateBundle step: every file against the manifest, then the config.',
    keywords: ['validateBundle', 'objectKey', 'sha256', 'bundle check', 'deployment upload'],
    order: 1437.2,
    sidebarLabel: 'Checking an Upload',
    body: bundleValidateBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'login-credentials',
    title: 'Check and Sign Out of a Sovrium Cloud',
    description:
      'See which cloud this machine is signed in to with sovrium login --status, sign out with --logout, or pass a key with SOVRIUM_API_KEY so nothing is written.',
    keywords: [
      'sovrium login --status',
      '--logout',
      'credentials.json',
      'SOVRIUM_API_KEY',
      'SOVRIUM_HOST',
    ],
    order: 1438.5,
    sidebarLabel: 'Sign-in Status',
    body: loginCredentialsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'deploy-progress',
    title: 'Following a Deployment',
    description:
      'What sovrium deploy prints between the upload and Live at: each state, a busy cloud, a failed deployment, and deploying the same content twice.',
    keywords: [
      'deployment states',
      'waking up',
      'Idempotency-Key',
      'failed deployment',
      'Retry-After',
      '--no-wait',
    ],
    order: 1439.1,
    sidebarLabel: 'Following a Deploy',
    body: deployProgressBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'deploy-seed',
    title: 'Seeding a Hosted App',
    description:
      'Fill a hosted app from the seed/ folder its deployment carries, with sovrium deploy --seed or sovrium seed --app, nothing read from your machine.',
    keywords: ['sovrium deploy --seed', 'sovrium seed --app', '--remote', '--confirm', 'if-empty'],
    order: 1439.2,
    sidebarLabel: 'Seeding a Hosted App',
    body: deploySeedBody,
    documents: [],
    stories: ['US-CLI-COMMANDS-SEED-REMOTE'],
  }),
  defineArticle({
    slug: 'deploy-ci-workflow',
    title: 'A CI Workflow for Sovrium',
    description:
      'Write a GitHub, Forgejo or GitLab workflow with sovrium init --ci-workflow: validate every push, preview every branch, deploy the default one.',
    keywords: [
      'sovrium init --ci-workflow',
      'GitHub Actions',
      'Forgejo Actions',
      'GitLab CI',
      'SOVRIUM_PREVIEW_API_KEY',
    ],
    order: 1439.6,
    sidebarLabel: 'CI Workflow',
    body: deployCiWorkflowBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'preview-branch',
    title: 'Branch Previews',
    description:
      'Give each git branch its own preview and database with sovrium preview --branch, reseed it with --seed and remove it with --delete.',
    keywords: ['sovrium preview --branch', 'branch preview', '--seed', '--delete', '--ci'],
    order: 1442.5,
    sidebarLabel: 'Branch Previews',
    body: previewBranchBody,
    documents: [],
    stories: [],
  }),
]
