/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { ConsentSchema } from '@/domain/models/app/consent'
import consentBody from '@/domain/models/app/consent/consent.docs.md' with { type: 'file' }
import { PageAccessExtendedSchema } from '@/domain/models/app/pages/access'
import { AutoSaveConfigSchema } from '@/domain/models/app/pages/components/auto-save'
import { ClickInteractionSchema } from '@/domain/models/app/pages/components/interactions/click'
import { EntranceAnimationSchema } from '@/domain/models/app/pages/components/interactions/entrance'
import { HoverInteractionSchema } from '@/domain/models/app/pages/components/interactions/hover'
import { InteractionsSchema } from '@/domain/models/app/pages/components/interactions/interactions'
import { ScrollInteractionSchema } from '@/domain/models/app/pages/components/interactions/scroll'
import { DataSourceSchema } from '@/domain/models/app/pages/data-source'
import interactionsBody from '@/domain/models/app/pages/interactions.docs.md' with { type: 'file' }
import interactivityScriptsBody from '@/domain/models/app/pages/interactivity-scripts.docs.md' with { type: 'file' }
import { PageLayoutSchema } from '@/domain/models/app/pages/layout'
import { PageSchema } from '@/domain/models/app/pages/page'
import pageActionsBody from '@/domain/models/app/pages/page-actions.docs.md' with { type: 'file' }
import pagesDataBindingBody from '@/domain/models/app/pages/pages-data-binding.docs.md' with { type: 'file' }
import pagesLayoutsAccessBody from '@/domain/models/app/pages/pages-layouts-access.docs.md' with { type: 'file' }
import pagesOverviewBody from '@/domain/models/app/pages/pages-overview.docs.md' with { type: 'file' }
import pagesReferencesBody from '@/domain/models/app/pages/pages-references.docs.md' with { type: 'file' }
import pagesRelativeDatesBody from '@/domain/models/app/pages/pages-relative-dates.docs.md' with { type: 'file' }
import pagesRoutingBody from '@/domain/models/app/pages/pages-routing.docs.md' with { type: 'file' }
import pagesSingleRecordBody from '@/domain/models/app/pages/pages-single-record.docs.md' with { type: 'file' }
import {
  ExternalScriptSchema,
  FeatureConfigSchema,
  InlineScriptSchema,
  ScriptsSchema,
} from '@/domain/models/app/pages/scripts'
import approvalInboxBody from '@/domain/models/app/system-sources/approval-inbox.docs.md' with { type: 'file' }
import systemRowTemplatesBody from '@/domain/models/app/system-sources/system-row-templates.docs.md' with { type: 'file' }
import { SystemSourceSchema } from '@/domain/models/app/system-sources/system-source'
import systemSourcesBody from '@/domain/models/app/system-sources/system-sources.docs.md' with { type: 'file' }
import { defineArticle, defineSection } from './define'
import { contentArticles } from './pages-content'
import {
  accessArticles,
  actionArticles,
  bindingArticles,
  detailArticles,
  recordArticles,
  referenceArticles,
  routeArticles,
} from './pages-details'
import { consentArticles } from './site-details'

/**
 * Pages — the section manifest.
 *
 * Why the section spans `pages/` and `system-sources/`, and where the
 * theming and SEO articles went:
 * `docs/architecture/patterns/docs-section-manifests.md`, § `pages`.
 * Shape, ordering and the gates that hold a manifest: the same page,
 * "The conventions every manifest follows".
 */
export const section = defineSection({
  slug: 'pages',
  title: 'Pages',
  order: 3000,
  tab: 'build',
  articles: [
    defineArticle({
      slug: 'pages-overview',
      title: 'Pages Overview',
      description:
        'What a page is: a path plus a tree of components drawn on the server, its properties, and the `$app.*` tokens it can print.',
      keywords: [
        'sovrium',
        'pages',
        'page properties',
        'SSR',
        'server-rendered',
        'component tree',
        'path',
        'requires',
        '$app',
        'sitemap',
      ],
      order: 3000,
      sidebarLabel: 'Pages Overview',
      body: pagesOverviewBody,
      documents: [PageSchema],
      stories: ['US-PAGES-SITEMAP-001', 'US-PAGES-SITEMAP-002', 'US-PAGES-SITEMAP-003'],
    }),
    ...detailArticles,
    defineArticle({
      slug: 'pages-routing',
      title: 'Routing & Paths',
      description:
        'How a page path resolves: static routes, dynamic `:param` segments, wildcards, trailing slashes and the language segment.',
      keywords: [
        'sovrium',
        'routing',
        'path',
        'dynamic route',
        'param',
        'slug',
        'wildcard',
        'catch-all',
        'trailing slash',
        'language prefix',
      ],
      order: 3004,
      sidebarLabel: 'Routing & Paths',
      body: pagesRoutingBody,
      documents: [],
      stories: [],
    }),
    ...routeArticles,
    defineArticle({
      slug: 'pages-data-binding',
      title: 'Data Binding',
      description:
        'Bind a page or component to a table with `dataSource`: filters, sorts and pagination, and how many rows a list shows.',
      keywords: [
        'sovrium',
        'dataSource',
        'data binding',
        'filter',
        'sort',
        'pagination',
        'mode',
        'single',
        'search',
      ],
      order: 3008,
      sidebarLabel: 'Data Binding',
      body: pagesDataBindingBody,
      documents: [DataSourceSchema],
      stories: [
        'US-PAGES-DATA-COMPONENTS-DATA-BINDING-001',
        'US-PAGES-DATA-COMPONENTS-DATA-BINDING-002',
        'US-PAGES-DATA-COMPONENTS-DATA-BINDING-003',
        'US-PAGES-DATA-COMPONENTS-DATA-BINDING-TABLE-BOUND-LIST',
      ],
    }),
    ...bindingArticles,
    defineArticle({
      slug: 'pages-single-record',
      title: 'Single Records, Search & Permissions',
      description:
        'Bind one record to a page with `mode: single`, edit it in place, list its linked records and show its attachment files.',
      keywords: ['sovrium', 'single', 'record page', 'search', 'attachments', 'permissions'],
      order: 3008.5,
      sidebarLabel: 'Single Records & Search',
      body: pagesSingleRecordBody,
      documents: [],
      stories: ['US-PAGES-DATA-COMPONENTS-DATA-BINDING-004'],
    }),
    ...recordArticles,
    defineArticle({
      slug: 'pages-references',
      title: 'Page References',
      description:
        "The values a page's text can name (`$record`, `$vars`, `$currentUser`, `$t:`, `$session`, `$frontmatter`, `$design.colors`) and how each record value prints.",
      keywords: [
        'sovrium',
        '$record',
        '$vars',
        '$currentUser',
        '$session',
        '$query',
        '$window',
        '$t',
        'page inputs',
        'optional segment',
      ],
      order: 3009,
      sidebarLabel: 'Page References',
      body: pagesReferencesBody,
      documents: [],
      stories: [
        'US-PAGES-DATA-COMPONENTS-RECORD-NULL-SUBSTITUTION',
        'US-PAGES-DATA-COMPONENTS-RECORD-VALUE-FORMATTING',
      ],
    }),
    ...referenceArticles,
    defineArticle({
      slug: 'system-sources',
      title: 'System Sources',
      description:
        'Declare reusable read endpoints once and bind data components to them by name, instead of repeating raw REST paths across your config.',
      keywords: [
        'sovrium',
        'systemSources',
        'system source',
        'dataSource',
        'read endpoint',
        'cursor feed',
        'rowsKey',
        'pollIntervalMs',
      ],
      order: 3010,
      sidebarLabel: 'System Sources',
      body: systemSourcesBody,
      documents: [SystemSourceSchema],
      stories: [
        'US-PAGES-DATA-COMPONENTS-DATA-BINDING-007',
        'US-PAGES-DATA-COMPONENTS-DATA-BINDING-SYSTEM-DETAIL',
        'US-PAGES-DATA-COMPONENTS-DATA-BINDING-SYSTEM-LOAD-MORE',
        'US-PAGES-DATA-COMPONENTS-DATA-BINDING-SYSTEM-ROUTE-PARAM',
        'US-PAGES-DATA-COMPONENTS-DATA-BINDING-SYSTEM-SOURCE',
        'US-PAGES-DATA-COMPONENTS-DATA-CHART-SYSTEM-SOURCE',
        'US-PAGES-DATA-COMPONENTS-DATA-KPI-SYSTEM-SOURCE',
        'US-PAGES-DATA-COMPONENTS-DATA-TABLE-SYSTEM-SOURCE',
      ],
    }),
    defineArticle({
      slug: 'system-row-templates',
      title: 'System Rows in a Template',
      description:
        'Draw any layout once per row of a platform endpoint, such as a card per role, filled in on the server as the reader.',
      keywords: ['sovrium', 'row template', '$record', 'container', 'session webhook'],
      order: 3010.1,
      sidebarLabel: 'System Row Templates',
      body: systemRowTemplatesBody,
      documents: [],
      stories: [
        'US-PAGES-DATA-COMPONENTS-PAGE-SYSTEM-RECORD-SSR',
        'US-PAGES-DATA-COMPONENTS-SYSTEM-ROWS-TEMPLATE',
      ],
    }),
    defineArticle({
      slug: 'approval-inbox',
      title: 'An Approval Inbox',
      description:
        'A page where each approver sees the automation requests waiting for her, with Approve and Reject on each row.',
      keywords: ['sovrium', 'approvals', 'approval inbox', 'approve', 'reject'],
      order: 3010.2,
      sidebarLabel: 'Approval Inbox',
      body: approvalInboxBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'pages-relative-dates',
      title: 'Relative Dates',
      description:
        'Filter on a day or an instant relative to the request (`$today`, `$startOfMonth`, `$now-1h`), resolved on the server for every request.',
      keywords: [
        'sovrium',
        'relative date',
        '$today',
        '$startOfMonth',
        '$now',
        'filter',
        'last hour',
      ],
      order: 3011,
      sidebarLabel: 'Relative Dates',
      body: pagesRelativeDatesBody,
      documents: [],
      stories: ['US-PAGES-DATA-COMPONENTS-DATA-BINDING-RELATIVE-DATE-FILTER'],
    }),
    ...contentArticles,
    defineArticle({
      slug: 'pages-layouts-access',
      title: 'Layouts, Sidebars & Access',
      description:
        'Decide who may load a page with `access`, protect it with a shared password, and wrap its body in a sidebar listing records with `layout`.',
      keywords: [
        'sovrium',
        'layout',
        'sidebar',
        'activeIndicator',
        'access control',
        'authenticated',
        'roles',
        'groups',
        'redirectTo',
      ],
      order: 3016,
      sidebarLabel: 'Layouts & Access',
      body: pagesLayoutsAccessBody,
      documents: [PageAccessExtendedSchema, PageLayoutSchema],
      stories: [
        'US-PAGES-ACCESS-PAGE-ACCESS-CONTROL',
        'US-PAGES-ACCESS-PAGE-RECORD-VISIBILITY',
        'US-PAGES-ACCESS-PUBLISHING',
        'US-PAGES-ACCESS-SCOPED-SIDEBAR',
      ],
    }),
    ...accessArticles,
    defineArticle({
      slug: 'interactivity-scripts',
      title: 'Scripts',
      description:
        'A page’s `scripts` block (external dependencies, inline snippets, client-side feature flags and config data) plus the sandboxed `customHTML` component.',
      keywords: [
        'sovrium',
        'scripts',
        'inlineScripts',
        'externalScripts',
        'feature flags',
        'integrity',
        'crossorigin',
        'customHTML',
      ],
      order: 3630,
      sidebarLabel: 'Scripts',
      body: interactivityScriptsBody,
      documents: [ScriptsSchema, ExternalScriptSchema, InlineScriptSchema, FeatureConfigSchema],
      stories: [
        'US-PAGES-INTERACTIVITY-CLIPBOARD-OPERATIONS-003',
        'US-PAGES-INTERACTIVITY-CUSTOM-HTML',
        'US-PAGES-INTERACTIVITY-SCRIPTS-INLINE-FEATURES',
        'US-PAGES-INTERACTIVITY-SCRIPTS-LOADING',
      ],
    }),
    defineArticle({
      slug: 'consent',
      title: 'Visitor Consent',
      description:
        'Ask visitors before page scripts and the analytics tracker run: declare the purposes, and a banner holds back what they gate until the visitor accepts.',
      keywords: [
        'sovrium',
        'consent',
        'consent banner',
        'cookie banner',
        'purposes',
        'privacy',
        'Global Privacy Control',
        'expiresAfterDays',
      ],
      order: 3632,
      sidebarLabel: 'Visitor Consent',
      body: consentBody,
      documents: [ConsentSchema],
      stories: ['US-PAGES-INTERACTIVITY-CONSENT-BANNER'],
    }),
    ...consentArticles,
    defineArticle({
      slug: 'interactions',
      title: 'Interactions & Auto-Save',
      description:
        'Declarative client-side behaviour: click, hover, scroll and entrance triggers, inline-edit auto-save, and reorderable lists.',
      keywords: [
        'sovrium',
        'interactions',
        'click',
        'hover',
        'scroll',
        'entrance',
        'action',
        'onSuccess',
        'onError',
        'toast',
        'auto-save',
      ],
      order: 3634,
      sidebarLabel: 'Interactions & Auto-Save',
      body: interactionsBody,
      documents: [
        InteractionsSchema,
        ClickInteractionSchema,
        HoverInteractionSchema,
        ScrollInteractionSchema,
        EntranceAnimationSchema,
        AutoSaveConfigSchema,
      ],
      stories: [
        'US-PAGES-INTERACTIVITY-AUTO-SAVE-001',
        'US-PAGES-INTERACTIVITY-AUTO-SAVE-002',
        'US-PAGES-INTERACTIVITY-AUTO-SAVE-003',
        'US-PAGES-INTERACTIVITY-AUTO-SAVE-005',
        'US-PAGES-INTERACTIVITY-AUTO-SAVE-007',
        'US-PAGES-INTERACTIVITY-INTERACTIONS-001',
        'US-PAGES-INTERACTIVITY-INTERACTIONS-002',
        'US-PAGES-INTERACTIVITY-INTERACTIONS-004',
      ],
    }),
    defineArticle({
      slug: 'page-actions',
      title: 'Actions & Responses',
      description:
        'What a button or form does with `action`, what follows with `onSuccess` and `onError`, and what the button shows while it runs.',
      keywords: ['sovrium', 'action', 'onSuccess', 'onError', 'toast', 'refetch', 'reload', 'fill'],
      order: 3635,
      sidebarLabel: 'Actions & Responses',
      body: pageActionsBody,
      documents: [],
      stories: ['US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-ACTION-EFFECTS'],
    }),
    ...actionArticles,
  ],
})
