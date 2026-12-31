/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import adminAccountsApiBody from '@/admin/config/pages/admin-accounts-api.docs.md' with { type: 'file' }
import adminAuditLogApiBody from '@/admin/config/pages/admin-audit-log-api.docs.md' with { type: 'file' }
import adminConsolePagesContentBody from '@/admin/config/pages/admin-console-pages-content.docs.md' with { type: 'file' }
import adminConsolePagesDevelopersBody from '@/admin/config/pages/admin-console-pages-developers.docs.md' with { type: 'file' }
import adminConsolePagesPeopleBody from '@/admin/config/pages/admin-console-pages-people.docs.md' with { type: 'file' }
import adminConsoleRolesBody from '@/admin/config/pages/admin-console-roles.docs.md' with { type: 'file' }
import adminDeveloperReadsBody from '@/admin/config/pages/admin-developer-reads.docs.md' with { type: 'file' }
import adminOrganisationGraphApiBody from '@/admin/config/pages/admin-organisation-graph-api.docs.md' with { type: 'file' }
import adminOverviewBody from '@/admin/config/pages/admin-overview.docs.md' with { type: 'file' }
import adminProfileBody from '@/admin/config/pages/admin-profile.docs.md' with { type: 'file' }
import adminRecordAccessApiBody from '@/admin/config/pages/admin-record-access-api.docs.md' with { type: 'file' }
import designSystemFacetsBody from '@/admin/config/pages/design-system/design-system-facets.docs.md' with { type: 'file' }
import designSystemShareBody from '@/admin/config/pages/design-system/design-system-share.docs.md' with { type: 'file' }
import designSystemToolsBody from '@/admin/config/pages/design-system/design-system-tools.docs.md' with { type: 'file' }
import analyticsEventsBody from '@/domain/models/app/analytics/analytics-events.docs.md' with { type: 'file' }
import analyticsPrivacyBody from '@/domain/models/app/analytics/analytics-privacy.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/** The console and its read API, split from the Admin Dashboard, Console Pages and Admin Read API articles. */
export const consoleDetailArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'admin-console-roles',
    title: 'Who Opens the Console',
    description:
      'Which roles the console admits, which features need an admin-equivalent role, and what the read-only tier cannot do.',
    keywords: [
      'sovrium',
      'admin console',
      'dashboardTier',
      'admin-viewer',
      'read-only',
      '404',
      'roles',
    ],
    order: 9400.2,
    sidebarLabel: 'Who Opens It',
    body: adminConsoleRolesBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'admin-overview',
    title: 'Console Overview and Search',
    description:
      'The console home page (what needs you, the tiles, the trend), the ⌘K search across records, runs and files, and what a failed read offers.',
    keywords: [
      'sovrium',
      'admin overview',
      'needs you',
      'search',
      'command palette',
      'degraded',
      'security alert',
      'request id',
    ],
    order: 9400.4,
    sidebarLabel: 'Overview and Search',
    body: adminOverviewBody,
    documents: [],
    stories: [
      'US-ADMIN-CONSOLE-DASHBOARD-ASYNC-STATE',
      'US-ADMIN-CONSOLE-DASHBOARD-GLOBAL-SEARCH',
      'US-ADMIN-DASHBOARD-OVERVIEW',
      'US-ADMIN-DASHBOARD-OVERVIEW-RELEASE-STATUS',
    ],
  }),
  defineArticle({
    slug: 'admin-profile',
    title: 'Your Console Profile',
    description:
      "An operator's own console settings: the console's language, two-step verification, and the automation alerts and weekly summary emails.",
    keywords: [
      'sovrium',
      'admin profile',
      'language',
      'two-factor',
      'notifications',
      'weekly summary',
    ],
    order: 9400.6,
    sidebarLabel: 'Your Profile',
    body: adminProfileBody,
    documents: [],
    stories: ['US-ADMIN-CONSOLE-DASHBOARD-PROFILE'],
  }),
  defineArticle({
    slug: 'admin-console-pages-content',
    title: 'Console Pages for Content',
    description:
      'The console pages for files, agent conversations, signing requests, short links, template assets and analytics, and what makes each appear.',
    keywords: [
      'sovrium',
      'console pages',
      'files',
      'buckets',
      'conversations',
      'signatures',
      'links',
      'analytics',
    ],
    order: 9401.2,
    sidebarLabel: 'Content Pages',
    body: adminConsolePagesContentBody,
    documents: [],
    stories: [
      'US-ADMIN-AGENTS-CONVERSATIONS',
      'US-ADMIN-AGENTS-LIST',
      'US-ADMIN-BUCKETS-FILES',
      'US-ADMIN-BUCKETS-LIST',
      'US-ADMIN-BUCKETS-OVERVIEW',
      'US-ADMIN-CONSOLE-DASHBOARD-BUCKETS-DATA',
      'US-ADMIN-CONSOLE-DASHBOARD-LINKS-DATA',
      'US-ADMIN-CONSOLE-DASHBOARD-PAGES-ANALYTICS',
      'US-ADMIN-CONSOLE-DASHBOARD-TEMPLATES-PREVIEW',
      'US-ADMIN-LINKS-CATALOG',
      'US-ADMIN-LINKS-MUTATIONS',
      'US-ADMIN-LINKS-VARIANTS',
    ],
  }),
  defineArticle({
    slug: 'admin-console-pages-people',
    title: 'Console Pages for People and Access',
    description:
      'The console pages for accounts, invitations, who can reach what, and the sign-in, password recovery and error pages.',
    keywords: [
      'sovrium',
      'console pages',
      'users',
      'invitations',
      'access',
      'organisation',
      'password reset',
    ],
    order: 9401.4,
    sidebarLabel: 'People Pages',
    body: adminConsolePagesPeopleBody,
    documents: [],
    stories: [
      'US-ADMIN-CONSOLE-DASHBOARD-CUSTOMER-ORGANIZATIONS',
      'US-ADMIN-CONSOLE-DASHBOARD-NOT-FOUND-IN-SHELL',
      'US-ADMIN-CONSOLE-DASHBOARD-ORGANISATION',
      'US-ADMIN-DASHBOARD-AUTH-ENDUSERS',
      'US-ADMIN-DASHBOARD-DATA-USERS-PAGING',
      'US-ADMIN-DASHBOARD-GDPR',
      'US-ADMIN-DASHBOARD-PASSWORD-RESET',
    ],
  }),
  defineArticle({
    slug: 'admin-console-pages-developers',
    title: 'Console Pages for Developers',
    description:
      'The console pages for API keys, connections, environment variables, the audit log, the changelog, decisions, the footprint and bug reports.',
    keywords: [
      'sovrium',
      'console pages',
      'api keys',
      'connections',
      'env',
      'audit log',
      'changelog',
      'footprint',
    ],
    order: 9401.6,
    sidebarLabel: 'Developer Pages',
    body: adminConsolePagesDevelopersBody,
    documents: [],
    stories: [
      'US-ADMIN-CONFIG-ENV',
      'US-ADMIN-CONNECTIONS-CONNECTIONS',
      'US-ADMIN-CONNECTIONS-CONNECTIONS-ACTIONS',
      'US-ADMIN-CONSOLE-DASHBOARD-API-KEYS',
      'US-ADMIN-CONSOLE-DASHBOARD-AUDIT-LOG',
      'US-ADMIN-CONSOLE-DASHBOARD-CHANGELOG',
      'US-ADMIN-CONSOLE-DASHBOARD-CONNECTIONS',
      'US-ADMIN-CONSOLE-DASHBOARD-DECISIONS-REGISTER',
      'US-ADMIN-CONSOLE-DASHBOARD-DEVELOPER-DOCS',
      'US-ADMIN-CONSOLE-DASHBOARD-FOOTPRINT',
      'US-ADMIN-RELEASES-LEDGER',
    ],
  }),
  defineArticle({
    slug: 'admin-audit-log-api',
    title: 'Audit Log Read API',
    description:
      'Read the audit trail over HTTP a page at a time: its filters, the CSV download of every matching entry, its facets and one entry.',
    keywords: ['sovrium', 'audit log', '/api/admin/audit-log', 'csv', 'cursor', 'facets'],
    order: 9402.2,
    sidebarLabel: 'Audit Log API',
    body: adminAuditLogApiBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'admin-accounts-api',
    title: 'Accounts Read API',
    description:
      "Read accounts over HTTP: the users list and its filters, one person's data export, and the users overview counting accounts per role.",
    keywords: [
      'sovrium',
      'users',
      '/api/admin/users',
      'users overview',
      'roles',
      'data export',
      'gdpr',
    ],
    order: 9402.4,
    sidebarLabel: 'Accounts API',
    body: adminAccountsApiBody,
    documents: [],
    stories: ['US-ADMIN-USERS-OVERVIEW'],
  }),
  defineArticle({
    slug: 'admin-record-access-api',
    title: 'Record Access, Submissions and Signatures API',
    description:
      "Admin reads that say who can do what with one record, list a form's submissions with their runs, and list signing requests.",
    keywords: [
      'sovrium',
      'record access',
      'submissions',
      'signatures',
      'permissions',
      '/api/admin',
    ],
    order: 9402.6,
    sidebarLabel: 'Record Access API',
    body: adminRecordAccessApiBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'admin-developer-reads',
    title: 'Developer Reads API',
    description:
      'Admin reads of the running instance: its facts, the MCP tool catalogue, the redacted configuration, its declarations and the design export.',
    keywords: [
      'sovrium',
      'instance',
      'mcp tools',
      'config reflection',
      'declarations',
      'config schema',
      'design tokens',
    ],
    order: 9402.8,
    sidebarLabel: 'Developer Reads',
    body: adminDeveloperReadsBody,
    documents: [],
    stories: [
      'US-ADMIN-CONFIG-INSTANCE',
      'US-ADMIN-CONFIG-MCP-TOOLS',
      'US-ADMIN-CONFIG-REFLECTION',
      'US-ADMIN-CONFIG-SCHEMA',
    ],
  }),
  defineArticle({
    slug: 'admin-organisation-graph-api',
    title: 'Organisation Graph API',
    description:
      'The read behind the Access page: who can reach what in the app, the access findings that look wrong, and the ones a decision accepts.',
    keywords: ['sovrium', 'organisation graph', 'access', 'findings', 'permissions', 'audit'],
    order: 9403,
    sidebarLabel: 'Organisation Graph',
    body: adminOrganisationGraphApiBody,
    documents: [],
    stories: ['US-ADMIN-DASHBOARD-ORGANISATION-GRAPH'],
  }),
]

/** The analytics articles split from Analytics. */
export const analyticsDetailArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'analytics-events',
    title: 'Analytics Events and Reports',
    description:
      'The analytics event types and the admin reports over them: overview, top pages, referrers, devices, campaigns, link targets and raw events.',
    keywords: [
      'sovrium',
      'analytics',
      'events',
      'page views',
      'referrers',
      'UTM',
      'link clicks',
      'reports',
    ],
    order: 9410.2,
    sidebarLabel: 'Events and Reports',
    body: analyticsEventsBody,
    documents: [],
    stories: [
      'US-ANALYTICS-EVENT-POPULATION-FILTER',
      'US-ANALYTICS-INSPECT-EVENTS',
      'US-ANALYTICS-PAGE-ANALYTICS-003',
      'US-ANALYTICS-PAGE-ANALYTICS-004',
      'US-ANALYTICS-PAGE-ANALYTICS-005',
      'US-ANALYTICS-PAGE-ANALYTICS-006',
      'US-ANALYTICS-UNIFIED-EVENTS-MODEL',
      'US-LINKS-ON-PAGE-CLICK-TRACKING',
    ],
  }),
  defineArticle({
    slug: 'analytics-privacy',
    title: 'Analytics Privacy and Opt-Out',
    description:
      'What the built-in analytics stores under each profile, the privacy signals it honours, and the control that lets a visitor opt out.',
    keywords: [
      'sovrium',
      'analytics',
      'privacy',
      'GDPR',
      'consent',
      'opt-out',
      'Do Not Track',
      'no cookies',
    ],
    order: 9410.4,
    sidebarLabel: 'Privacy and Opt-Out',
    body: analyticsPrivacyBody,
    documents: [],
    stories: ['US-PAGES-INTERACTIVITY-ANALYTICS-OPT-OUT'],
  }),
]

/** The share link, split from Design System Console. */
export const designSystemShareArticle: DocArticle = defineArticle({
  slug: 'design-system-share',
  title: 'Design System Share Link',
  description:
    'Mint an unlisted, revocable address that lets someone without an account read the design system, and what that link publishes.',
  keywords: ['sovrium', 'design system', 'share link', 'revocable link', 'brand charter'],
  order: 9430.5,
  sidebarLabel: 'Share Link',
  body: designSystemShareBody,
  documents: [],
  stories: ['US-ADMIN-DESIGN-SYSTEM-SHARE'],
})

/** The bundle's design tools and the facet reads, split from The Portable Bundle. */
export const designSystemToolArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'design-system-tools',
    title: 'Loading the Bundle in a Design Tool',
    description:
      'Which folder of the design-system bundle Claude Design, design agents, Figma, Tokens Studio, Penpot and Style Dictionary read, and how.',
    keywords: [
      'sovrium',
      'design system bundle',
      'Figma',
      'Tokens Studio',
      'Penpot',
      'Style Dictionary',
      'Claude Design',
    ],
    order: 9431.2,
    sidebarLabel: 'Design Tools',
    body: designSystemToolsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'design-system-facets',
    title: 'Design System Facet Reads',
    description:
      "The narrow admin reads behind the design-system console's pages: tokens, guidance, coverage, usage, brand, zones and sample data.",
    keywords: ['sovrium', 'design system', 'facets', 'tokens', 'guidance', 'coverage', 'usage'],
    order: 9431.4,
    sidebarLabel: 'Facet Reads',
    body: designSystemFacetsBody,
    documents: [],
    stories: ['US-ADMIN-DESIGN-SYSTEM-DESIGN-FACETS'],
  }),
]
