/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import actionAccountFormsBody from '@/domain/models/app/pages/action-account-forms.docs.md' with { type: 'file' }
import actionFetchBody from '@/domain/models/app/pages/action-fetch.docs.md' with { type: 'file' }
import actionFillBody from '@/domain/models/app/pages/action-fill.docs.md' with { type: 'file' }
import actionRefreshBody from '@/domain/models/app/pages/action-refresh.docs.md' with { type: 'file' }
import componentSetupGatesBody from '@/domain/models/app/pages/component-setup-gates.docs.md' with { type: 'file' }
import componentVisibilityBody from '@/domain/models/app/pages/component-visibility.docs.md' with { type: 'file' }
import pageCurrentUserBody from '@/domain/models/app/pages/page-current-user.docs.md' with { type: 'file' }
import pageFilterChannelsBody from '@/domain/models/app/pages/page-filter-channels.docs.md' with { type: 'file' }
import pageInvitationBody from '@/domain/models/app/pages/page-invitation.docs.md' with { type: 'file' }
import pageLanguagesBody from '@/domain/models/app/pages/page-languages.docs.md' with { type: 'file' }
import pageQueryInputsBody from '@/domain/models/app/pages/page-query-inputs.docs.md' with { type: 'file' }
import pageRecordRoutesBody from '@/domain/models/app/pages/page-record-routes.docs.md' with { type: 'file' }
import pageRecordValuesBody from '@/domain/models/app/pages/page-record-values.docs.md' with { type: 'file' }
import pageRedirectToFirstBody from '@/domain/models/app/pages/page-redirect-to-first.docs.md' with { type: 'file' }
import pageRequiresBody from '@/domain/models/app/pages/page-requires.docs.md' with { type: 'file' }
import pageRouteBindingBody from '@/domain/models/app/pages/page-route-binding.docs.md' with { type: 'file' }
import pageSearchModeBody from '@/domain/models/app/pages/page-search-mode.docs.md' with { type: 'file' }
import pageViewBindingBody from '@/domain/models/app/pages/page-view-binding.docs.md' with { type: 'file' }
import pageVisitorRowsBody from '@/domain/models/app/pages/page-visitor-rows.docs.md' with { type: 'file' }
import { PageParamPropSchema } from '@/domain/models/app/pages/params'
import { PageQueryPropSchema } from '@/domain/models/app/pages/query'
import { PageWindowSchema } from '@/domain/models/app/pages/window'
import { defineArticle } from './define'
import type { DocArticle } from './define'

/** The Pages articles split from the overview, each answering one request about a page. */
export const detailArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'page-languages',
    title: 'Page Languages and Drafts',
    description:
      "Publish a page in only some of the app's languages, keep the others as drafts, and review drafts before they go live.",
    keywords: ['sovrium', 'languages', 'draft', 'translation', 'publish', 'hreflang'],
    order: 3000.5,
    sidebarLabel: 'Languages & Drafts',
    body: pageLanguagesBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'page-requires',
    title: 'Pages Behind a Capability',
    description:
      'Register a page only when the app declares a capability, such as sign-in or API keys, with `requires`.',
    keywords: ['sovrium', 'requires', 'capability', 'auth.apiKeys', 'conditional page'],
    order: 3000.6,
    sidebarLabel: 'Capability Gates',
    body: pageRequiresBody,
    documents: [],
    stories: ['US-ADMIN-DASHBOARD-PAGE-REQUIRES'],
  }),
]

/** The Pages articles split from Routing & Paths: one record per address, its values, and the first-row redirect. */
export const routeArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'page-record-routes',
    title: 'Record Detail Routes',
    description:
      'Serve one record at its own address, such as `/tasks/:id`, and what the page answers when it cannot show it.',
    keywords: ['sovrium', 'record page', 'detail page', ':id', 'single', '404', '503'],
    order: 3004.5,
    sidebarLabel: 'Record Detail Routes',
    body: pageRecordRoutesBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'page-record-values',
    title: 'Record Values on a Page',
    description:
      "Print a record's nested values, repeat a block per element of a list, and show a component only to the record's owner or for matching items.",
    keywords: ['sovrium', '$record', 'repeat', 'visibility', 'owner', 'nested value'],
    order: 3004.6,
    sidebarLabel: 'Record Values',
    body: pageRecordValuesBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'page-redirect-to-first',
    title: 'Redirect to the First Record',
    description:
      'Open a collection path, such as `/products`, straight on its first row with `redirectToFirst`.',
    keywords: ['sovrium', 'redirectToFirst', 'hrefTemplate', 'first record', '302'],
    order: 3004.7,
    sidebarLabel: 'Redirect to First',
    body: pageRedirectToFirstBody,
    documents: [],
    stories: ['US-PAGES-NAVIGATION-REDIRECT-TO-FIRST'],
  }),
]

/** The Pages articles split from Data Binding: filter channels, route values and views. */
export const bindingArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'page-filter-channels',
    title: 'Filter Controls on a Page',
    description:
      'Let a select, a search box or a selected row narrow another component, through a channel one `publishes` to and the other listens on with `bindTo`.',
    keywords: [
      'sovrium',
      'publishes',
      'bindTo',
      'sharedFilter',
      'filter bar',
      'search box',
      'channel',
    ],
    order: 3008.1,
    sidebarLabel: 'Filter Controls',
    body: pageFilterChannelsBody,
    documents: [],
    stories: ['US-PAGES-DATA-COMPONENTS-DATA-BINDING-008'],
  }),
  defineArticle({
    slug: 'page-route-binding',
    title: 'Route Values in Data',
    description:
      "Use a `:segment` of the page's path in a filter, an endpoint or any text, and make one page browse every table with `$param.table`.",
    keywords: [
      'sovrium',
      '$param',
      'route param',
      'columnsFrom',
      'records explorer',
      '$currentUser',
    ],
    order: 3008.2,
    sidebarLabel: 'Route Values',
    body: pageRouteBindingBody,
    documents: [],
    stories: [
      'US-PAGES-DATA-COMPONENTS-DATA-BINDING-ROUTE-PARAM-BEYOND-ROWS',
      'US-PAGES-DATA-COMPONENTS-DATA-BINDING-TABLE-ROUTE-PARAM',
    ],
  }),
  defineArticle({
    slug: 'page-view-binding',
    title: 'Reading Through a View',
    description:
      "Draw a component from one of the table's saved views with `dataSource.view`, so its filters, sorts, grouping and fields apply.",
    keywords: ['sovrium', 'dataSource.view', 'view', 'public view', 'saved view'],
    order: 3008.3,
    sidebarLabel: 'Reading Through a View',
    body: pageViewBindingBody,
    documents: [],
    stories: [
      'US-PAGES-DATA-COMPONENTS-DATA-BINDING-VIEW-OR-TABLE',
      'US-PAGES-DATA-COMPONENTS-DATA-BINDING-FIELDS-A-VIEW-NAMES',
    ],
  }),
]

/** The Pages articles split from Single Records: what each visitor sees, and search as she types. */
export const recordArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'page-visitor-rows',
    title: 'What Each Visitor Sees on a Page',
    description:
      'A page shows each visitor only the rows and fields she may read, and leaves out or empties the components bound to a table she may not read.',
    keywords: ['sovrium', 'permissions', 'visitor', 'hidden field', 'row-level', 'left out'],
    order: 3008.6,
    sidebarLabel: 'What Each Visitor Sees',
    body: pageVisitorRowsBody,
    documents: [],
    stories: ['US-PAGES-DATA-COMPONENTS-DATA-BINDING-006'],
  }),
  defineArticle({
    slug: 'page-search-mode',
    title: 'Search as You Type',
    description:
      'A list that filters across chosen fields while the visitor types, with `dataSource.mode: search`.',
    keywords: ['sovrium', 'mode: search', 'searchFields', 'search', 'type-ahead'],
    order: 3008.7,
    sidebarLabel: 'Search as You Type',
    body: pageSearchModeBody,
    documents: [],
    stories: ['US-PAGES-DATA-COMPONENTS-DATA-BINDING-005'],
  }),
]

/** The Pages articles split from Page References: address inputs, the signed-in person, invitations. */
export const referenceArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'page-query-inputs',
    title: 'Page Inputs from the Address',
    description:
      "Read a value from the page's address with `query`, restrict a `:segment` with `params`, and pick a look-back period with `window`.",
    keywords: ['sovrium', 'query', '$query', 'params', 'window', '$window', 'period'],
    order: 3009.1,
    sidebarLabel: 'Address Inputs',
    body: pageQueryInputsBody,
    documents: [PageQueryPropSchema, PageParamPropSchema, PageWindowSchema],
    stories: ['US-PAGES-DATA-COMPONENTS-DATA-BINDING-RELATIVE-WINDOW'],
  }),
  defineArticle({
    slug: 'page-current-user',
    title: 'The Signed-In Person on a Page',
    description:
      "Show only the signed-in person's records with `$currentUser`, and greet her by name with `$session` without caching one reader's identity for the next.",
    keywords: ['sovrium', '$currentUser', '$session', 'assignments', 'my records', 'greeting'],
    order: 3009.2,
    sidebarLabel: 'Signed-In Person',
    body: pageCurrentUserBody,
    documents: [],
    stories: ['US-PAGES-DATA-COMPONENTS-DATA-BINDING-CURRENT-USER-REFERENCES'],
  }),
  defineArticle({
    slug: 'page-invitation',
    title: 'Invitation Pages',
    description:
      'A page that reads the invitation in its address with `invitation: {}` and shows the pending, expired and invalid screens.',
    keywords: ['sovrium', 'invitation', '$invitation', 'accept invitation', 'token'],
    order: 3009.3,
    sidebarLabel: 'Invitation Pages',
    body: pageInvitationBody,
    documents: [],
    stories: [],
  }),
]

/** The Pages articles split from Layouts, Sidebars & Access: per-component gates. */
export const accessArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'component-visibility',
    title: 'Showing a Component to Some Readers',
    description:
      'Keep a component for some readers with `visibility`: by role, group, sign-in state, account field, data, address, or a power such as inviting members.',
    keywords: [
      'sovrium',
      'visibility',
      'roles',
      'capability',
      'unlessCapability',
      'exists',
      'gate',
    ],
    order: 3016.1,
    sidebarLabel: 'Component Visibility',
    body: componentVisibilityBody,
    documents: [],
    stories: [
      'US-PAGES-ACCESS-COMPONENT-CAPABILITY-GATE',
      'US-PAGES-ACCESS-COMPONENT-DATA-GATE',
      'US-PAGES-ACCESS-COMPONENT-QUERY-GATE',
    ],
  }),
  defineArticle({
    slug: 'component-setup-gates',
    title: "Components That Depend on the App's Setup",
    description:
      'Show a component only when the app declares something (`declares`) or when this deployment can run AI or send email (`runtime`), and an alternative otherwise.',
    keywords: ['sovrium', 'declares', 'unlessDeclares', 'runtime', 'unlessRuntime', 'ai', 'email'],
    order: 3016.2,
    sidebarLabel: 'Setup Gates',
    body: componentSetupGatesBody,
    documents: [],
    stories: ['US-PAGES-ACCESS-COMPONENT-DECLARES-GATE', 'US-PAGES-ACCESS-COMPONENT-RUNTIME-GATE'],
  }),
]

/** The Pages articles split from Actions & Responses: fetch, refresh, fill and account forms. */
export const actionArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'action-fetch',
    title: 'Calling an Address from a Button',
    description:
      "A `fetch` action calls an address, shows what came back with `$response`, downloads a file with the reader's filters, or opens a link in a new tab.",
    keywords: ['sovrium', 'fetch', '$response', 'status', 'download', 'openInNewTab'],
    order: 3635.1,
    sidebarLabel: 'Calling an Address',
    body: actionFetchBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'action-refresh',
    title: 'Refreshing After a Write',
    description:
      'What a page redraws after a button or form changes data, and when to ask for a full redraw with `onSuccess.reload`.',
    keywords: ['sovrium', 'refresh', 'reload', 'refetch', 'after save', 'stale list'],
    order: 3635.2,
    sidebarLabel: 'Refreshing After a Write',
    body: actionRefreshBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'action-fill',
    title: 'Filling a Form Field from a Button',
    description:
      'A `fill` action writes a value into a form control as if typed, such as a saved reply into a message composer.',
    keywords: ['sovrium', 'fill', 'saved reply', 'template', 'composer', 'onRowClick'],
    order: 3635.3,
    sidebarLabel: 'Filling a Field',
    body: actionFillBody,
    documents: [],
    stories: ['US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-FILL'],
  }),
  defineArticle({
    slug: 'action-account-forms',
    title: 'Account Forms',
    description:
      "A form with an `auth` action signs the reader in or out, or manages her two-step codes, invitations, API keys, sessions, passkeys and members' roles.",
    keywords: ['sovrium', 'auth action', 'logout', 'two-factor', 'api key', 'setRole', 'passkey'],
    order: 3635.4,
    sidebarLabel: 'Account Forms',
    body: actionAccountFormsBody,
    documents: [],
    stories: [],
  }),
]
