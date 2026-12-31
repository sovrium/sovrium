/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The scopes a public release note may carry, `- **scope**: …`.
 *
 * An ALLOWLIST, not a blocklist: a list of private names catches only the ones
 * somebody remembered, and it would publish them. An unknown scope stops the
 * release at the analysis, before anything is committed or tagged, and fails
 * `Public Changelog Scope Drift` at the merge that brings it. The repair is one
 * word here, with its reason below, or a commit re-scoped by engine area.
 *
 * Two halves, maintained differently.
 *
 *   * The COMPONENT vocabulary is DERIVED, not curated, from three published
 *     sources, and every name in them already ships in the public JSON Schema or
 *     the public manual, so naming it here leaks nothing:
 *       - every component-type literal ('ComponentTypeSchema'), the scope of a
 *         'feat(<type>):' / 'fix(<type>):' commit;
 *       - every catalogue CATEGORY ('CATALOG_COMPONENT_CATEGORIES': display,
 *         navigation, overlays, form-controls, ...), the scope of a commit that
 *         spans one family;
 *       - every literal the shadcn parity census ('SHADCN_PARITY') promises,
 *         INCLUDING the ones not minted yet (status 'new'), so the commit that
 *         mints a type cannot strand the release that ships it.
 *     `public-changelog-scopes.test.ts` asserts all three
 *     memberships mechanically, which moves the failure from release time to
 *     commit time: the repair is still one word here, never a glob.
 *   * Everything else is CURATED, and the bar is "a public engine area a
 *     stranger reading release notes would recognise". 'unit', 'scripts' and
 *     'apps' are deliberately NOT here: '**unit**: …' means nothing to a
 *     self-hoster, so a releasable commit carrying one SHOULD abort and be
 *     re-scoped by engine area. An omission is only a bug when the name is an
 *     engine area.
 *     'app' (singular) IS here and is not 'apps': it names the root config
 *     object a self-hoster writes — the top-level keys of AppSchema such as
 *     'app.badge' — the same public surface 'config' and 'schema' name.
 *     'languages' is here beside 'i18n': it names the 'app.languages' config
 *     key and the built-in UI string catalogue that key drives — a public
 *     schema surface a self-hoster writes, like 'app'.
 *     'seed' names the 'sovrium seed' CLI verb and the seed files it reads —
 *     a documented command a self-hoster runs, like 'cli' and 'migrations'.
 *     'instance' names the 'type: instance' automation action family (the
 *     shipped "Instance Actions" fragment) — a public config surface a
 *     self-hoster writes, like 'automations' and 'seed'.
 *     'interactions' names a component's 'interactions' key (entrance, scroll,
 *     hover and click animations, and the page-animation runtime that plays
 *     them) — a public schema surface, like 'app' and 'languages'. It is NOT a
 *     catalogue category ('interactive' is), so it is curated, not derived.
 *     'code-block', 'media' and 'presence' are family-level scopes
 *     (code blocks, audio/video media, presence indicators) — public
 *     component families a self-hoster renders, curated like 'interactions'.
 *     'buttons' is the button family as a whole (its recipe rows and the button
 *     parts other surfaces carry, toolbar and copy buttons) — family-level like
 *     'code-block', and not derived because 'button' is the type literal.
 *     'api-keys' names the API-key manager, an engine area (the
 *     'api-key-manager' island and its console surface) rather than a
 *     component type, so neither the type nor the category list carries it.
 *     'console' names the operator console every binary serves at '/_admin' —
 *     the documented, shipped surface a self-hoster opens to read their data,
 *     runs and errors. 'console' is the word its own docs and UI use, beside
 *     'admin-console'.
 *     'actions' names the 'actions'/'onSuccess'/'onError' behaviour a button
 *     or form declares (fetch actions, their toasts and their Retry) — a public
 *     schema surface, the plural of 'action'.
 *     'data-sources' names the 'dataSource' a data component declares (the
 *     table, kpi, graph and form-control reads, and the client runtime that
 *     fetches and refreshes them) — a public schema surface its shipped docs
 *     call "data source", curated like 'actions'.
 *     'import' names the 'sovrium import' CLI verb (ADR-022 A14, the migration
 *     import): it reads a no-code tool's export or API and writes tables,
 *     seed data, automations and forms as config — a documented command a
 *     self-hoster runs, like 'seed' and 'cli'.
 *     'install' names 'install.sh', the curl-pipe installer a self-hoster runs
 *     to put the binary on their PATH — a shipped product path (it is in
 *     PRODUCT_PATH_FILES) whose fixes a stranger reads in the release notes.
 *     'update' names the 'sovrium update' CLI verb, which replaces the
 *     binary a self-hoster runs with the latest release — a documented
 *     command, like 'import'.
 *     'formulas' names the formula field type and its expression engine (the
 *     functions a 'formula' field evaluates, translated per dialect) — a public
 *     schema surface its shipped docs describe function by function.
 *     'brand' names the brand marks the binary embeds and serves at
 *     '/assets/brand/<unit>/<file>', the route the console's sign-in card draws
 *     its mark from: a URL anyone can fetch, so renaming a unit moves a public
 *     address.
 *     'consent-choice' names the page component a visitor uses to give or refuse
 *     analytics consent, a public component type in the JSON Schema
 *     'sovrium schema' prints.
 *     'signatures' names the native e-signature engine area: the 'signatures'
 *     schema property, its signing endpoints and the 'signature/*' automation
 *     actions, all public config surface.
 *     'users' names the engine's user accounts and the account directory an
 *     app's members pick people from, a public API and console surface.
 *     'spreadsheet' names the page component that edits a record's sheet
 *     field, a public component type in the JSON Schema 'sovrium schema'
 *     prints.
 *     'backlinks' names the page component listing the pages that link to a
 *     page, a public component type in the same JSON Schema.
 *     'read-models' names the read models an app declares under the root
 *     'readModels' key and reads at '/api/read-models/<name>', and which a page
 *     component binds to: public config surface and a public route, described
 *     in the shipped manual.
 */
export const PUBLIC_SCOPES: readonly string[] = [
  'accordion',
  'account',
  'action',
  'actions',
  'activity',
  'admin',
  'admin-api',
  'admin-automations',
  'admin-buckets',
  'admin-console',
  'admin-dashboard',
  'admin-forms',
  'admin-login',
  'admin-preset',
  'admin-search',
  'agents',
  'ai',
  'ai-agents',
  'ai-chat',
  'alert',
  'alert-dialog',
  'analytics',
  'api',
  'api-keys',
  'app',
  'application',
  'aspect-ratio',
  'assets',
  'attachment',
  'audio',
  'audit-log',
  'auth',
  'automations',
  'autosave',
  'avatar',
  'backlinks',
  'badge',
  'bootstrap',
  'brand',
  'breadcrumb',
  'bubble',
  'buckets',
  'build',
  'button',
  'button-group',
  'buttons',
  'calendar',
  'card',
  'carousel',
  'chart',
  'chart-recipe',
  'charts',
  'checkbox',
  'cli',
  'code',
  'code-block',
  'code-editor',
  'collapsible',
  'combobox',
  'command',
  'command-palette',
  'comments',
  'components',
  'config',
  'connections',
  'consent-choice',
  'console',
  'container',
  'content',
  'context-menu',
  'crypto',
  'css',
  'data',
  'data-components',
  'data-sources',
  'data-table',
  'database',
  'date-picker',
  'date-range-picker',
  'db',
  'description-list',
  'design',
  'design-system',
  'design-tokens',
  'desktop',
  'dev',
  'dialog',
  'display',
  'divider',
  'docker',
  'docs',
  'domain',
  'drawer',
  'dropdown-menu',
  'eco',
  'ecoconception',
  'email',
  'empty',
  'empty-state',
  'env',
  'eslint',
  'event-calendar',
  'examples',
  'feedback',
  'field',
  'field-specimen',
  'figma-plugin',
  'file-preview',
  'file-upload',
  'filter-bar',
  'flex',
  'footprint',
  'form',
  'form-controls',
  'forms',
  'formulas',
  'gallery',
  'gdpr',
  'graph',
  'grid',
  'hover-card',
  'i18n',
  'icon',
  'iframe',
  'image',
  'import',
  'infra',
  'infrastructure',
  'input',
  'input-group',
  'input-otp',
  'install',
  'instance',
  'interactions',
  'interactive',
  'islands',
  'item',
  'kanban',
  'kbd',
  'kpi',
  'label',
  'language-switcher',
  'languages',
  'layout',
  'library',
  'link',
  'links',
  'list',
  'list-item',
  'lookup',
  'map',
  'markdown',
  'markdown-pages',
  'marker',
  'marquee',
  'matrix',
  'mcp',
  'media',
  'menubar',
  'menus',
  'merge',
  'message',
  'message-scroller',
  'migrations',
  'native-select',
  'navigation',
  'navigation-menu',
  'notification-bell',
  'notifications',
  'number-input',
  'observability',
  'openapi',
  'organization-api-keys',
  'organization-people',
  'organization-settings',
  'organization-switcher',
  'overlays',
  'pages',
  'pages-layout',
  'pages-navigation',
  'pages-overlays',
  'pages-social',
  'pagination',
  'palette',
  'permissions',
  'popover',
  'presence',
  'presentation',
  'preview',
  'progress',
  'qr-code',
  'quality',
  'questionnaire',
  'radio-group',
  'rating',
  'read-models',
  'realtime',
  'record-drawer',
  'record-field',
  'record-picker',
  'records',
  'records-api',
  'redirects',
  'rendering',
  'reorderable-list',
  'resizable',
  'rich-text',
  'rich-text-editor',
  'runtime-views',
  's1',
  'schema',
  'scroll-area',
  'search',
  'search-input',
  'security',
  'seed',
  'select',
  'seo',
  'separator',
  'server',
  'sheet',
  'sidebar',
  'signature-pad',
  'signatures',
  'sitemap',
  'skeleton',
  'skills',
  'slider',
  'sovrium',
  'spacer',
  'specialty',
  'specimen',
  'specs',
  'spinner',
  'split-pane',
  'spreadsheet',
  'stepper',
  'storage',
  'structural',
  'styling',
  'swatch',
  'switch',
  'table',
  'tables',
  'tabs',
  'telemetry',
  'templates',
  'text',
  'textarea',
  'theme',
  'theme-toggle',
  'theming',
  'time-picker',
  'timeline',
  'toast',
  'toc',
  'toggle',
  'toggle-group',
  'tooltip',
  'tree',
  'types',
  'ui',
  'update',
  'users',
  'video',
  'views',
  'webhooks',
  'website',
]
