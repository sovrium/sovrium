/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import adminConsolePagesRecordsBody from '@/admin/config/pages/admin-console-pages-records.docs.md' with { type: 'file' }
import adminConsolePagesBody from '@/admin/config/pages/admin-console-pages.docs.md' with { type: 'file' }
import adminDashboardBody from '@/admin/config/pages/admin-dashboard.docs.md' with { type: 'file' }
import adminReadApiBody from '@/admin/config/pages/admin-read-api.docs.md' with { type: 'file' }
import designSystemBundleBody from '@/admin/config/pages/design-system/design-system-bundle.docs.md' with { type: 'file' }
import designSystemConsoleBody from '@/admin/config/pages/design-system/design-system-console.docs.md' with { type: 'file' }
import adminConsoleDesignBody from '@/domain/models/app/admin/admin-console-design.docs.md' with { type: 'file' }
import adminCustomizationBody from '@/domain/models/app/admin/admin-customization.docs.md' with { type: 'file' }
import { BuiltInAnalyticsSchema } from '@/domain/models/app/analytics'
import analyticsBody from '@/domain/models/app/analytics/analytics.docs.md' with { type: 'file' }
import activityAgentEntriesBody from '@/presentation/api/tables/activity-agent-entries.docs.md' with { type: 'file' }
import activityMonitoringBody from '@/presentation/api/tables/activity-monitoring.docs.md' with { type: 'file' }
import activityRetentionBody from '@/presentation/api/tables/activity-retention.docs.md' with { type: 'file' }
import {
  analyticsDetailArticles,
  consoleDetailArticles,
  designSystemShareArticle,
  designSystemToolArticles,
} from './admin-details'
import { defineArticle, defineSection } from './define'

/**
 * Admin & Observability — the section manifest.
 *
 * Why six articles sit in four trees and only one carries a directive:
 * `docs/architecture/patterns/docs-section-manifests.md`, § `admin`.
 * Shape, ordering and the gates that hold a manifest: the same page,
 * "The conventions every manifest follows".
 */
export const section = defineSection({
  slug: 'admin',
  title: 'Admin & Observability',
  order: 9400,
  tab: 'platform',
  articles: [
    defineArticle({
      slug: 'admin-dashboard',
      title: 'Admin Dashboard',
      description:
        'The operator console at `/_admin`: an admin-only data console over records, runs, submissions, files and analytics, with only the writes your config grants.',
      keywords: [
        'sovrium',
        'admin dashboard',
        '_admin',
        'operational console',
        'read-only',
        'records',
        'automation runs',
        'form submissions',
        'RBAC',
        '404',
        'gdpr',
        'admin API',
      ],
      order: 9400,
      sidebarLabel: 'Overview',
      body: adminDashboardBody,
      documents: [],
      stories: [
        'US-ADMIN-CONSOLE-DASHBOARD-A11Y-KEYBOARD',
        'US-ADMIN-CONSOLE-DASHBOARD-IDENTITY-MARK',
        'US-ADMIN-CONSOLE-DASHBOARD-RESPONSIVE',
        'US-ADMIN-CONSOLE-DASHBOARD-SHELL-SPA',
        'US-ADMIN-DASHBOARD-LOGIN',
      ],
    }),
    defineArticle({
      slug: 'admin-console-pages',
      title: 'Console Pages',
      description:
        'Every console page under `/_admin`, one line each, and which declaration makes a page appear.',
      keywords: [
        'sovrium',
        'admin dashboard',
        '_admin',
        'console pages',
        'sidebar',
        'routes',
        'page list',
      ],
      order: 9401,
      sidebarLabel: 'Console Pages',
      body: adminConsolePagesBody,
      documents: [],
      stories: ['US-ADMIN-CONSOLE-DASHBOARD-DATA-NAV'],
    }),
    defineArticle({
      slug: 'admin-console-pages-records',
      title: 'Console Pages for Records, Runs and Submissions',
      description:
        'The console pages for records, automation runs and form submissions, and where their old addresses redirect.',
      keywords: ['sovrium', 'console pages', 'records', 'runs', 'submissions', 'redirects'],
      order: 9401.1,
      sidebarLabel: 'Records and Runs Pages',
      body: adminConsolePagesRecordsBody,
      documents: [],
      stories: [
        'US-ADMIN-AUTOMATIONS-OVERVIEW',
        'US-ADMIN-AUTOMATIONS-PAUSE-RESUME',
        'US-ADMIN-AUTOMATIONS-RUNS-LIST',
        'US-ADMIN-CONSOLE-DASHBOARD-AUTOMATIONS-RUNS',
        'US-ADMIN-CONSOLE-DASHBOARD-AUTOMATIONS-RUNS-READING',
        'US-ADMIN-CONSOLE-DASHBOARD-COMPONENT-RECORD-DRAWER',
        'US-ADMIN-CONSOLE-DASHBOARD-FORMS',
        'US-ADMIN-CONSOLE-DASHBOARD-RECORDS-ORGANIZATION',
        'US-ADMIN-CONSOLE-DASHBOARD-TABLES-DATA',
        'US-ADMIN-FORMS-ANALYTICS',
        'US-ADMIN-FORMS-LIST',
        'US-ADMIN-FORMS-SUBMISSION-DETAIL',
        'US-ADMIN-FORMS-SUBMISSIONS-BULK',
        'US-ADMIN-FORMS-SUBMISSIONS-LIST',
      ],
    }),
    defineArticle({
      slug: 'admin-read-api',
      title: 'Admin Read API',
      description:
        'The admin-only `/api/admin/*` endpoints behind the console: the overview and list shapes, their limits, the catalogues and instance health.',
      keywords: [
        'sovrium',
        'admin API',
        '/api/admin',
        'read API',
        'overview',
        'cursor pagination',
        'degraded',
        'users overview',
        'instance',
        'MCP tools',
        'config reflection',
        'design tokens',
        '404',
      ],
      order: 9402,
      sidebarLabel: 'Admin Read API',
      body: adminReadApiBody,
      documents: [],
      stories: ['US-ADMIN-CONFIG-VERSION', 'US-ADMIN-TABLES-OVERVIEW'],
    }),
    ...consoleDetailArticles,
    defineArticle({
      slug: 'admin-customization',
      title: 'Console Customization',
      description:
        'Whether the built-in console is served at all, the /_admin path it owns, and what about it no config can change.',
      keywords: [
        'sovrium',
        'admin console',
        'customization',
        'design cascade',
        'prebuilt console',
        'accessibility floor',
        'read-only console',
        'fork',
      ],
      order: 9405,
      sidebarLabel: 'Console Customization',
      body: adminCustomizationBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'admin-console-design',
      title: 'Console Design Cascade',
      description:
        'Which keys of your design repaint the built-in console, which never reach it, and the size and focus floor it keeps.',
      keywords: [
        'sovrium',
        'admin console',
        'design cascade',
        'brand colours',
        'accessibility floor',
      ],
      order: 9405.5,
      sidebarLabel: 'Console Design Cascade',
      body: adminConsoleDesignBody,
      documents: [],
      stories: ['US-ADMIN-DASHBOARD-CONSOLE-DESIGN-CASCADE'],
    }),
    defineArticle({
      slug: 'analytics',
      title: 'Analytics',
      description:
        'Built-in, self-hosted analytics: page views, sessions, referrers, UTM campaigns and devices on one event model, no cookies, no outside services.',
      keywords: [
        'sovrium',
        'analytics',
        'page views',
        'privacy',
        'GDPR',
        'unified events',
        'event model',
        'retention',
        'referrers',
        'UTM',
        'inspect events',
        'no cookies',
      ],
      order: 9410,
      sidebarLabel: 'Analytics',
      body: analyticsBody,
      documents: [BuiltInAnalyticsSchema],
      stories: [
        'US-ANALYTICS-PAGE-ANALYTICS-001',
        'US-ANALYTICS-PAGE-ANALYTICS-002',
        'US-ANALYTICS-PAGE-ANALYTICS-007',
      ],
    }),
    ...analyticsDetailArticles,
    defineArticle({
      slug: 'activity-monitoring',
      title: 'Activity Monitoring',
      description:
        'The app-wide activity log: who created, changed, deleted or shared which record, and when, filtered and paged for each reader.',
      keywords: [
        'sovrium',
        'activity log',
        'audit trail',
        'monitoring',
        'record tracking',
        'auth events',
        'admin actions',
        'compliance',
        'SOC2',
        'GDPR',
      ],
      order: 9420,
      sidebarLabel: 'Activity Monitoring',
      body: activityMonitoringBody,
      documents: [],
      stories: [
        'US-ACTIVITY-ACTIVITY-LOGGING-001',
        'US-ACTIVITY-ACTIVITY-LOGGING-002',
        'US-ACTIVITY-ACTIVITY-LOGGING-003',
        'US-ADMIN-AUDIT-LOG-BOOT-RETENTION',
        'US-ADMIN-AUDIT-LOG-FILTERS',
      ],
    }),
    defineArticle({
      slug: 'activity-agent-entries',
      title: 'Agent Activity Entries',
      description:
        'What the app AI agents did, and the human decisions on the actions they queued for approval, as they appear in the activity log.',
      keywords: ['sovrium', 'activity log', 'AI agents', 'approvals', 'audit'],
      order: 9421,
      sidebarLabel: 'Agent Activity',
      body: activityAgentEntriesBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'activity-retention',
      title: 'Activity Retention',
      description:
        'How long activity entries, the audit log and soft-deleted rows are kept, what erasing an account leaves, and how to confirm the daily sweep ran.',
      keywords: ['sovrium', 'retention', 'activity log', 'audit log', 'erasure', 'GDPR'],
      order: 9422,
      sidebarLabel: 'Activity Retention',
      body: activityRetentionBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'design-system-console',
      title: 'Design System Console',
      description:
        'The console section that draws your design system at its rendered values (foundations, components, brand, voice) and the revocable link that shares it.',
      keywords: [
        'sovrium',
        'design system console',
        'admin',
        'component catalog',
        'share link',
        'revocable link',
        'design tokens preview',
        'brand charter',
        'read-only',
      ],
      order: 9430,
      sidebarLabel: 'Design System Console',
      body: designSystemConsoleBody,
      documents: [],
      stories: [
        'US-ADMIN-CONSOLE-DESIGN-SYSTEM-BRAND',
        'US-ADMIN-CONSOLE-DESIGN-SYSTEM-CHROME',
        'US-ADMIN-CONSOLE-DESIGN-SYSTEM-CONSOLE',
        'US-ADMIN-CONSOLE-DESIGN-SYSTEM-FOUNDATIONS',
        'US-ADMIN-CONSOLE-DESIGN-SYSTEM-OVERVIEW',
        'US-ADMIN-CONSOLE-DESIGN-SYSTEM-VOICE',
      ],
    }),
    designSystemShareArticle,
    defineArticle({
      slug: 'design-system-bundle',
      title: 'The Portable Bundle',
      description:
        'The design-system bundle a designer or an assistant takes away: the command and endpoints that make it, its files, and what it leaves out.',
      keywords: [
        'sovrium',
        'design system bundle',
        'DTCG',
        'design tokens',
        'Figma',
        'Tokens Studio',
        'Style Dictionary',
        'Claude Design',
      ],
      order: 9431,
      sidebarLabel: 'The Portable Bundle',
      body: designSystemBundleBody,
      documents: [],
      stories: [],
    }),
    ...designSystemToolArticles,
  ],
})
