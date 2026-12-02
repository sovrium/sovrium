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
import { PageParamPropSchema } from '@/domain/models/app/pages/params'
import { PageQueryPropSchema } from '@/domain/models/app/pages/query'
import {
  ExternalScriptSchema,
  FeatureConfigSchema,
  InlineScriptSchema,
  ScriptsSchema,
} from '@/domain/models/app/pages/scripts'
import { PageWindowSchema } from '@/domain/models/app/pages/window'
import { SystemSourceSchema } from '@/domain/models/app/system-sources/system-source'
import systemSourcesBody from '@/domain/models/app/system-sources/system-sources.docs.md' with { type: 'file' }
import { defineArticle, defineSection } from './define'
import { contentArticles } from './pages-content'

/**
 * Pages — the section manifest.
 *
 * Why the section spans `pages/` and `system-sources/`, and where the
 * theming and SEO articles went:
 * `[internal ref]`, § `pages`.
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
        'What a page is — the server-rendered component tree, every page property, the `$app.*` tokens and the `requires` capability gate.',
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
      stories: [
        'US-ADMIN-DASHBOARD-PAGE-REQUIRES',
        'US-PAGES-SITEMAP-001',
        'US-PAGES-SITEMAP-002',
        'US-PAGES-SITEMAP-003',
      ],
    }),
    defineArticle({
      slug: 'pages-routing',
      title: 'Routing & Paths',
      description:
        'How a page path resolves — static routes, dynamic `:param` segments, record detail routes, wildcards, trailing slashes and the language segment.',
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
        'redirectToFirst',
      ],
      order: 3004,
      sidebarLabel: 'Routing & Paths',
      body: pagesRoutingBody,
      documents: [],
      stories: ['US-PAGES-NAVIGATION-REDIRECT-TO-FIRST'],
    }),
    defineArticle({
      slug: 'pages-data-binding',
      title: 'Data Binding',
      description:
        'Bind a page or component to a table with `dataSource`: filters, sorts, modes, pagination, route binding, and the channel a publisher and a subscriber share.',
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
        'bindTo',
        'publishes',
        '$param',
      ],
      order: 3008,
      sidebarLabel: 'Data Binding',
      body: pagesDataBindingBody,
      documents: [DataSourceSchema],
      stories: [
        'US-PAGES-DATA-COMPONENTS-DATA-BINDING-001',
        'US-PAGES-DATA-COMPONENTS-DATA-BINDING-002',
        'US-PAGES-DATA-COMPONENTS-DATA-BINDING-003',
        'US-PAGES-DATA-COMPONENTS-DATA-BINDING-008',
        'US-PAGES-DATA-COMPONENTS-DATA-BINDING-ROUTE-PARAM-BEYOND-ROWS',
        'US-PAGES-DATA-COMPONENTS-DATA-BINDING-TABLE-BOUND-LIST',
        'US-PAGES-DATA-COMPONENTS-DATA-BINDING-TABLE-ROUTE-PARAM',
        'US-PAGES-DATA-COMPONENTS-DATA-BINDING-VIEW-OR-TABLE',
      ],
    }),
    defineArticle({
      slug: 'pages-single-record',
      title: 'Single Records, Search & Permissions',
      description:
        'Bind one record with `mode: single`, search as the visitor types with `mode: search`, show attachment files, and what each visitor sees.',
      keywords: ['sovrium', 'single', 'record page', 'search', 'attachments', 'permissions'],
      order: 3008.5,
      sidebarLabel: 'Single Records & Search',
      body: pagesSingleRecordBody,
      documents: [],
      stories: [
        'US-PAGES-DATA-COMPONENTS-DATA-BINDING-004',
        'US-PAGES-DATA-COMPONENTS-DATA-BINDING-005',
        'US-PAGES-DATA-COMPONENTS-DATA-BINDING-006',
      ],
    }),
    defineArticle({
      slug: 'pages-references',
      title: 'Page References',
      description:
        'The references a page resolves, `$record`, `$vars`, `$currentUser`, `$t:` and the browser-side `$session`, plus the `query`, `params` and `window` inputs.',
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
      documents: [PageQueryPropSchema, PageParamPropSchema, PageWindowSchema],
      stories: [
        'US-PAGES-DATA-COMPONENTS-DATA-BINDING-CURRENT-USER-REFERENCES',
        'US-PAGES-DATA-COMPONENTS-DATA-BINDING-RELATIVE-WINDOW',
        'US-PAGES-DATA-COMPONENTS-RECORD-NULL-SUBSTITUTION',
        'US-PAGES-DATA-COMPONENTS-RECORD-VALUE-FORMATTING',
      ],
    }),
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
        'row template',
        'rowsKey',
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
        'US-PAGES-DATA-COMPONENTS-PAGE-SYSTEM-RECORD-SSR',
        'US-PAGES-DATA-COMPONENTS-SYSTEM-ROWS-TEMPLATE',
      ],
    }),
    defineArticle({
      slug: 'pages-relative-dates',
      title: 'Relative Dates',
      description:
        'Filter on a day or an instant relative to the request — `$today`, `$startOfMonth`, `$now-1h` — resolved on the server for every request.',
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
        'Wrap a page body in a data-bound sidebar with `layout`, gate who may load the page with `access`, and alternate one component on what the caller may do.',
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
        'capability',
        'declares',
        'runtime',
      ],
      order: 3016,
      sidebarLabel: 'Layouts & Access',
      body: pagesLayoutsAccessBody,
      documents: [PageAccessExtendedSchema, PageLayoutSchema],
      stories: [
        'US-PAGES-ACCESS-COMPONENT-CAPABILITY-GATE',
        'US-PAGES-ACCESS-COMPONENT-DATA-GATE',
        'US-PAGES-ACCESS-COMPONENT-DECLARES-GATE',
        'US-PAGES-ACCESS-COMPONENT-QUERY-GATE',
        'US-PAGES-ACCESS-COMPONENT-RUNTIME-GATE',
        'US-PAGES-ACCESS-PAGE-ACCESS-CONTROL',
        'US-PAGES-ACCESS-PAGE-RECORD-VISIBILITY',
        'US-PAGES-ACCESS-PUBLISHING',
        'US-PAGES-ACCESS-SCOPED-SIDEBAR',
      ],
    }),
    defineArticle({
      slug: 'interactivity-scripts',
      title: 'Scripts',
      description:
        'A page’s `scripts` block — external dependencies, inline snippets, client-side feature flags and config data — plus the sandboxed `customHTML` component.',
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
        'What a button or form does with `action`, what follows with `onSuccess` and `onError`, and how the page shows and refreshes the result.',
      keywords: ['sovrium', 'action', 'onSuccess', 'onError', 'toast', 'refetch', 'reload', 'fill'],
      order: 3635,
      sidebarLabel: 'Actions & Responses',
      body: pageActionsBody,
      documents: [],
      stories: [
        'US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-ACTION-EFFECTS',
        'US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-FILL',
      ],
    }),
  ],
})
