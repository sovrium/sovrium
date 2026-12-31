/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import analyticsAndConsentBody from '@/docs/guides/analytics-and-consent.md' with { type: 'file' }
import analyticsCnilFrameworkBody from '@/docs/guides/analytics-cnil-framework.md' with { type: 'file' }
import analyticsEventsOutsideConsentBody from '@/docs/guides/analytics-events-outside-consent.md' with { type: 'file' }
import analyticsPrivacyNoticeBody from '@/docs/guides/analytics-privacy-notice.md' with { type: 'file' }
import backupRestoreSqliteBody from '@/docs/guides/backup-restore-sqlite.md' with { type: 'file' }
import upgrade049Body from '@/docs/guides/upgrade-0-49.md' with { type: 'file' }
import upgrade051AccountsBody from '@/docs/guides/upgrade-0-51-accounts.md' with { type: 'file' }
import upgrade051ComponentsBody from '@/docs/guides/upgrade-0-51-components.md' with { type: 'file' }
import upgrade051FilesBody from '@/docs/guides/upgrade-0-51-files.md' with { type: 'file' }
import upgrade051RefusedBody from '@/docs/guides/upgrade-0-51-refused.md' with { type: 'file' }
import upgrade051ServerBody from '@/docs/guides/upgrade-0-51-server.md' with { type: 'file' }
import upgradeNotesEarlierBody from '@/docs/guides/upgrade-notes-earlier.md' with { type: 'file' }
import upgradeRollbackStorageBody from '@/docs/guides/upgrade-rollback-storage.md' with { type: 'file' }
import upgradeRollbackBody from '@/docs/guides/upgrade-rollback.md' with { type: 'file' }
import { defineArticle, defineSection } from './define'

/**
 * Guides: operations — the section manifest.
 *
 * How this section differs from `operations`:
 * `docs/architecture/patterns/docs-section-manifests.md`, § `the four guides-* sections`.
 * Shape, ordering and the gates that hold a manifest: the same page,
 * "The conventions every manifest follows".
 */
export const section = defineSection({
  slug: 'guides-ops',
  title: 'Guides: Operations',
  order: 10_600,
  tab: 'guides',
  articles: [
    defineArticle({
      slug: 'backup-restore-sqlite',
      title: 'Back up and restore a Sovrium SQLite database',
      description:
        'Back up an app on the SQLite default with sovrium backup (database, key, config and uploads in one archive) and restore it with sovrium restore.',
      keywords: [
        'sovrium',
        'backup',
        'restore',
        'sqlite',
        'database',
        'data directory',
        'disaster recovery',
        'sovrium backup',
        'sovrium restore',
      ],
      order: 10_600,
      sidebarLabel: 'Back up & restore SQLite',
      body: backupRestoreSqliteBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'upgrade-rollback',
      title: 'Upgrade and roll back a Sovrium app',
      description:
        'Move a Sovrium app to a new version safely, and roll back by restoring the backup with the prior binary.',
      keywords: [
        'sovrium',
        'upgrade',
        'rollback',
        'version',
        'migration',
        'sovrium update',
        'safe deploy',
        'downgrade',
      ],
      order: 10_610,
      sidebarLabel: 'Upgrade & rollback',
      body: upgradeRollbackBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'upgrade-rollback-storage',
      title: 'Roll back on PostgreSQL, S3 or a shared host',
      description:
        'Roll an app back to its previous version when its data is on PostgreSQL or S3, upgrade with no downtime, and move one app off a host that runs several engines.',
      keywords: ['sovrium', 'rollback', 'postgresql', 's3', 'zero downtime', 'instance'],
      order: 10_611,
      sidebarLabel: 'Roll back: Postgres, S3, hosts',
      body: upgradeRollbackStorageBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'upgrade-0-51-refused',
      title: 'Upgrade to 0.51: refused configs',
      description:
        'The thirteen config shapes Sovrium 0.51 refuses, each with the fix, and where to read what it warns about.',
      keywords: ['sovrium', 'upgrade', '0.51', 'breaking changes', 'sovrium validate'],
      order: 10_613,
      sidebarLabel: '0.51: refused configs',
      body: upgrade051RefusedBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'upgrade-0-51-server',
      title: 'Upgrade to 0.51: server, sign-in and templates',
      description:
        'What Sovrium 0.51 changes in how the server listens, behind a proxy, in sign-in links and codes, in `sovrium init` and `sovrium dev`, with no config refused.',
      keywords: ['sovrium', 'upgrade', '0.51', 'SOVRIUM_BIND_HOST', 'HOSTNAME', 'sovrium dev'],
      order: 10_614,
      sidebarLabel: '0.51: server & sign-in',
      body: upgrade051ServerBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'upgrade-0-51-components',
      title: 'Upgrade to 0.51: components and browser agents',
      description:
        'What Sovrium 0.51 draws or runs differently with the same config: selected states, date pickers, graphs, sliders, row actions, paging, search, browser agents.',
      keywords: ['sovrium', 'upgrade', '0.51', 'weekStartsOn', 'browser agent', 'credentials'],
      order: 10_615,
      sidebarLabel: '0.51: components & agents',
      body: upgrade051ComponentsBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'upgrade-0-51-files',
      title: 'Upgrade to 0.51: page files, AI edits, filters and deletion',
      description:
        'What Sovrium 0.51 does differently with the same config: page files, assets in hidden folders, filters on fields holding several values, permanent deletes.',
      keywords: ['sovrium', 'upgrade', '0.51', 'htmlSrc', 'hidden folder', 'multi-select'],
      order: 10_615.3,
      sidebarLabel: '0.51: files & filters',
      body: upgrade051FilesBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'upgrade-0-51-accounts',
      title: 'Upgrade to 0.51: accounts, agents and API answers',
      description:
        'What Sovrium 0.51 answers differently with the same config: organisation reads, the admin passkey, account erasure, agent runs, webhooks and retried forms.',
      keywords: ['sovrium', 'upgrade', '0.51', 'requireForAdmin', 'erasure', 'Idempotency-Key'],
      order: 10_615.6,
      sidebarLabel: '0.51: accounts & API',
      body: upgrade051AccountsBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'upgrade-0-49',
      title: 'Upgrade to 0.49: aiAccess removed',
      description:
        "Sovrium 0.49 removes `aiAccess`: an AI client connected over MCP does exactly what its signed-in account can do, under the records API's `permissions`.",
      keywords: ['sovrium', 'upgrade', '0.49', 'aiAccess', 'mcp', 'permissions'],
      order: 10_616,
      sidebarLabel: '0.49: aiAccess removed',
      body: upgrade049Body,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'upgrade-notes-earlier',
      title: 'Upgrade notes for earlier releases',
      description:
        'What changed between older Sovrium releases, for an app that moves across several versions at once.',
      keywords: [
        'sovrium',
        'upgrade',
        'release notes',
        'breaking changes',
        'version',
        'migration',
        'sovrium validate',
      ],
      order: 10_620,
      sidebarLabel: 'Earlier upgrade notes',
      body: upgradeNotesEarlierBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'analytics-and-consent',
      title: 'Set up analytics and visitor consent',
      description:
        'Choose what the built-in analytics stores, whether it waits for acceptance and how visitors object, and see what each choice leaves for you to decide.',
      keywords: [
        'sovrium',
        'analytics',
        'consent',
        'consent banner',
        'opt-out',
        'global privacy control',
        'do not track',
        'privacy notice',
        'cnil',
      ],
      order: 10_630,
      sidebarLabel: 'Analytics & consent',
      body: analyticsAndConsentBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'analytics-events-outside-consent',
      title: 'Analytics events the banner does not hold',
      description:
        'The events Sovrium records before any acceptance and after a refusal, what a consent banner cannot hold back, and what the browser keeps of the choice.',
      keywords: ['sovrium', 'analytics', 'consent', 'short links', 'qr', 'localStorage'],
      order: 10_631,
      sidebarLabel: 'Events outside consent',
      body: analyticsEventsOutsideConsentBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'analytics-privacy-notice',
      title: 'Write your analytics privacy notice',
      description:
        'What stays yours once the built-in analytics is set up (legal basis, notice, retention, paths that name people) and a notice to start from for each profile.',
      keywords: ['sovrium', 'analytics', 'privacy notice', 'retention', 'excludedPaths'],
      order: 10_632,
      sidebarLabel: 'Analytics privacy notice',
      body: analyticsPrivacyNoticeBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'analytics-cnil-framework',
      title: "Analytics and the CNIL's audience measurement framework",
      description:
        "How the built-in analytics under `audience-only` meets the conditions France's CNIL sets for audience measurement without consent, and what is left to you.",
      keywords: ['sovrium', 'analytics', 'cnil', 'consent exemption', 'audience-only'],
      order: 10_633,
      sidebarLabel: 'Analytics & the CNIL',
      body: analyticsCnilFrameworkBody,
      documents: [],
      stories: [],
    }),
  ],
})
