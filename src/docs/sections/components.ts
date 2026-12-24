/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import templateInputsBody from '@/domain/models/app/components/template-inputs.docs.md' with { type: 'file' }
import { AutoSaveConfigSchema } from '@/domain/models/app/pages/components/auto-save'
import componentCatalogueBody from '@/domain/models/app/pages/components/component-types/component-catalogue.docs.md' with { type: 'file' }
import componentDataArrivalBody from '@/domain/models/app/pages/components/component-types/component-data-arrival.docs.md' with { type: 'file' }
import componentsOverviewBody from '@/domain/models/app/pages/components/component-types/component-types.docs.md' with { type: 'file' }
import customHtmlBody from '@/domain/models/app/pages/components/component-types/custom/custom-html.docs.md' with { type: 'file' }
import reusableComponentsBody from '@/domain/models/app/pages/components/component-types/custom/custom.docs.md' with { type: 'file' }
import templateSlotsBody from '@/domain/models/app/pages/components/component-types/custom/template-slots.docs.md' with { type: 'file' }
import cardComponentBody from '@/domain/models/app/pages/components/component-types/layout/card.docs.md' with { type: 'file' }
import layoutComponentsBody from '@/domain/models/app/pages/components/component-types/layout/layout-components.docs.md' with { type: 'file' }
import resizableComponentBody from '@/domain/models/app/pages/components/component-types/layout/resizable.docs.md' with { type: 'file' }
import sidebarClientNavigationBody from '@/domain/models/app/pages/components/component-types/layout/sidebar-client-navigation.docs.md' with { type: 'file' }
import sidebarExpandingEntriesBody from '@/domain/models/app/pages/components/component-types/layout/sidebar-expanding-entries.docs.md' with { type: 'file' }
import sidebarFetchedEntriesBody from '@/domain/models/app/pages/components/component-types/layout/sidebar-fetched-entries.docs.md' with { type: 'file' }
import sidebarNarrowScreensBody from '@/domain/models/app/pages/components/component-types/layout/sidebar-narrow-screens.docs.md' with { type: 'file' }
import sidebarNavigationBody from '@/domain/models/app/pages/components/component-types/layout/sidebar-navigation.docs.md' with { type: 'file' }
import sidebarSectionsBody from '@/domain/models/app/pages/components/component-types/layout/sidebar-sections.docs.md' with { type: 'file' }
import componentClassesBody from '@/domain/models/app/pages/components/component-types/modules/component-classes.docs.md' with { type: 'file' }
import componentI18nBody from '@/domain/models/app/pages/components/component-types/modules/component-i18n.docs.md' with { type: 'file' }
import componentModulesBody from '@/domain/models/app/pages/components/component-types/modules/modules.docs.md' with { type: 'file' }
import recordVisibilityBody from '@/domain/models/app/pages/components/component-types/modules/record-visibility.docs.md' with { type: 'file' }
import structuralComponentsBody from '@/domain/models/app/pages/components/component-types/structural/structural.docs.md' with { type: 'file' }
import { VisibilitySchema } from '@/domain/models/app/pages/components/visibility'
import { componentType } from './component-directives'
import { defineArticle, defineSection } from './define'

/**
 * Components — the section manifest.
 *
 * Every `body` is imported `with { type: 'file' }`, so the value is a PATH and
 * the prose is never loaded until something reads it.
 *
 * `documents` is positional: its Nth entry is what the fragment's Nth
 * `sovrium:options` directive expands. Most sections fill it with imported
 * schemas, so deleting one fails `tsc` here. A component type cannot be
 * imported — it is a field bag rather than an exported schema — so its entry is
 * {@link componentType}, which throws on a name the catalogue does not hold.
 * `docs-structure.test.ts` asserts the round trip over all ninety names.
 */
export const section = defineSection({
  slug: 'components',
  title: 'Components',
  order: 3200,
  tab: 'pages',
  articles: [
    defineArticle({
      slug: 'components-overview',
      title: 'The Component Model',
      description:
        'How Sovrium’s component types are built: the tree, the property bag, and the category map that points at each reference page.',
      keywords: ['sovrium', 'components', 'component model', 'props', 'children', 'content'],
      order: 3200,
      sidebarLabel: 'Component Model',
      body: componentsOverviewBody,
      documents: [],
      stories: [
        'US-ADMIN-DESIGN-SYSTEM-SCHEMA-ENDPOINTS',
        'US-PAGES-COMMON-SCHEMAS-COMPONENT-CONFIGURATION',
        'US-PAGES-COMMON-SCHEMAS-STATIC-TYPES',
        'US-PAGES-CREATING-PAGES-004',
        'US-PAGES-CREATING-PAGES-005',
        'US-PAGES-CREATING-PAGES-APP-VARS',
        'US-PAGES-CREATING-PAGES-DEFINE-IDENT',
        'US-PAGES-CREATING-PAGES-NAME-SCRIPT-TOAST',
        'US-PAGES-CREATING-PAGES-QUERY-PROPS',
        'US-PAGES-CREATING-PAGES-REQUIRES',
        'US-PAGES-CREATING-PAGES-ROUTE-PARAM-ALLOW-LIST',
        'US-PAGES-CREATING-PAGES-TRAILING-SLASH',
        'US-PAGES-INTERACTIVITY-INTERACTIONS-003',
        'US-PAGES-PAGE-COMPONENTS-001',
      ],
    }),
    defineArticle({
      slug: 'component-catalogue',
      title: 'Component Types by Category',
      description:
        'Every component type a page can use, grouped by category, with the old type names that are refused and the name that replaced each.',
      keywords: [
        'sovrium',
        'components',
        'catalogue',
        'categories',
        'renamed types',
        'component types',
      ],
      order: 3201,
      sidebarLabel: 'Types by Category',
      body: componentCatalogueBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'component-data-arrival',
      title: "How a Component's Data Arrives",
      description:
        'What a reader sees first on a page of tables, counts and charts, and the limits past which a component reads its data on its own.',
      keywords: ['sovrium', 'components', 'data', 'first rows', 'loading', 'reads'],
      order: 3201.5,
      sidebarLabel: 'Data Arrival',
      body: componentDataArrivalBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'component-modules',
      title: 'Shared Component Modules',
      description:
        'The nine cross-cutting property modules every component type composes from: what each one means, which types carry it, and where its options are listed.',
      keywords: ['sovrium', 'component modules', 'props', 'children', 'content', 'dataSource'],
      order: 3202,
      sidebarLabel: 'Shared Modules',
      body: componentModulesBody,
      documents: [AutoSaveConfigSchema],
      stories: [],
    }),
    defineArticle({
      slug: 'component-classes',
      title: "Styling a Component's Parts",
      description:
        "Style the named parts of one component, such as a sidebar's links or a list row's title, with `classes` instead of descendant selectors.",
      keywords: ['sovrium', 'classes', 'parts', 'states', 'styling', 'className'],
      order: 3202.3,
      sidebarLabel: 'Component Parts',
      body: componentClassesBody,
      documents: [],
      stories: ['US-DESIGN-COMPONENT-CLASSES', 'US-DESIGN-COMPONENT-CLASSES-CONTENT-PARTS'],
    }),
    defineArticle({
      slug: 'record-visibility',
      title: 'Showing a Component by Record Value',
      description:
        "Render a component only when a field of the bound record, a page query value, another table's data or the app's setup says so.",
      keywords: ['sovrium', 'visibility', 'record', 'data gate', 'declares', 'runtime'],
      order: 3202.5,
      sidebarLabel: 'Record Visibility',
      body: recordVisibilityBody,
      documents: [VisibilitySchema],
      stories: ['US-PAGES-DATA-COMPONENTS-ROW-VISIBILITY'],
    }),
    defineArticle({
      slug: 'component-i18n',
      title: 'Per-language Component Variants',
      description:
        'Give one component another text, other props, or no place at all in a given language with `i18n`.',
      keywords: ['sovrium', 'i18n', 'languages', 'translation', 'hidden', 'variants'],
      order: 3202.7,
      sidebarLabel: 'Language Variants',
      body: componentI18nBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'reusable-components',
      title: 'Reusable Components',
      description:
        'Define a component template once in app.components and use it across pages with $ref and vars, so a shared pattern has one source of truth.',
      keywords: [
        'sovrium',
        'reusable components',
        'component templates',
        '$ref',
        'vars',
        'variable substitution',
        'slot',
        'app shell',
      ],
      order: 3204,
      sidebarLabel: 'Reusable Components',
      body: reusableComponentsBody,
      documents: [],
      stories: ['US-PAGES-PAGE-COMPONENTS-004'],
    }),
    defineArticle({
      slug: 'template-slots',
      title: 'Template Slots and App Shells',
      description:
        'Declare an app shell once as a template with a `$children` slot, fill named slots such as a breadcrumb, and draw a template transparently.',
      keywords: ['sovrium', 'component templates', 'slot', '$children', 'app shell', 'transparent'],
      order: 3204.5,
      sidebarLabel: 'Slots & App Shells',
      body: templateSlotsBody,
      documents: [],
      stories: ['US-PAGES-PAGE-COMPONENTS-006'],
    }),
    defineArticle({
      slug: 'template-inputs',
      title: 'Structured Template Inputs',
      description:
        "Let a template take lists and objects as inputs and use one as a field's whole value (columns, data source, actions), each placement checked at startup.",
      keywords: ['sovrium', 'component templates', 'inputs', 'json', 'vars', 'columns'],
      order: 3205,
      sidebarLabel: 'Structured Template Inputs',
      body: templateInputsBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'custom-html',
      title: 'Custom HTML',
      description:
        '`customHTML` draws HTML you wrote, inline or from a file, for markup the component kit does not cover; scripts and form controls are stripped.',
      keywords: ['sovrium', 'customHTML', 'html', 'htmlSrc', 'markup', 'sanitize'],
      order: 3206,
      sidebarLabel: 'Custom HTML',
      body: customHtmlBody,
      documents: [],
      stories: ['US-DESIGN-SYSTEM-COMPONENT-TYPES-CUSTOM'],
    }),
    defineArticle({
      slug: 'layout-components',
      title: 'Layout Components',
      description:
        'Structural page components: container, flex and grid. The card, the resizable panes and the sidebar have their own pages.',
      keywords: ['sovrium', 'layout', 'container', 'flex', 'grid', 'responsive grid'],
      order: 3210,
      sidebarLabel: 'Layout Components',
      body: layoutComponentsBody,
      documents: [componentType('container')],
      stories: [
        'US-DESIGN-SYSTEM-COMPONENT-TYPES-LAYOUT',
        'US-PAGES-LAYOUT-TABS-CONTAINER-001',
        'US-PAGES-LAYOUT-TABS-CONTAINER-002',
      ],
    }),
    defineArticle({
      slug: 'card-component',
      title: 'The Card Component',
      description:
        'card: related content on a raised surface, with a title, a description, an action, a body and a footer band, clickable as a whole.',
      keywords: ['sovrium', 'card', 'surface', 'clickable card', 'footer', 'layout'],
      order: 3210.3,
      sidebarLabel: 'Card',
      body: cardComponentBody,
      documents: [componentType('card')],
      stories: [],
    }),
    defineArticle({
      slug: 'resizable-component',
      title: 'The Resizable Component',
      description:
        'resizable: two panes with a handle the reader drags, side by side or stacked, to share the space between them.',
      keywords: ['sovrium', 'resizable', 'split pane', 'panels', 'drag handle', 'layout'],
      order: 3210.6,
      sidebarLabel: 'Resizable',
      body: resizableComponentBody,
      documents: [componentType('resizable')],
      stories: ['US-PAGES-LAYOUT-RESIZABLE'],
    }),
    defineArticle({
      slug: 'sidebar-navigation',
      title: 'Sidebar Navigation',
      description:
        'The sidebar layout component: navigation groups of links, the current-entry mark, badges, part styling and entries shown only where they belong.',
      keywords: ['sovrium', 'sidebar', 'navigation', 'app shell', 'groups', 'landmark'],
      order: 3212,
      sidebarLabel: 'Sidebar',
      body: sidebarNavigationBody,
      documents: [componentType('sidebar')],
      stories: [
        'US-PAGES-LAYOUT-APP-SHELL-PATTERN-001',
        'US-PAGES-LAYOUT-APP-SHELL-PATTERN-002',
        'US-PAGES-LAYOUT-APP-SHELL-SIDEBAR',
      ],
    }),
    defineArticle({
      slug: 'sidebar-sections',
      title: 'Sidebar Sections and Landmarks',
      description:
        "Group a sidebar's entries into labelled sections, fold several into one landmark with headings, and let a section fold behind its label.",
      keywords: ['sovrium', 'sidebar', 'groups', 'landmark', 'headingLevel', 'collapsible'],
      order: 3212.3,
      sidebarLabel: 'Sidebar Sections',
      body: sidebarSectionsBody,
      documents: [],
      stories: ['US-PAGES-NAVIGATION-SIDEBAR-GROUPS', 'US-PAGES-NAVIGATION-SIDEBAR-SECTIONS'],
    }),
    defineArticle({
      slug: 'sidebar-expanding-entries',
      title: 'Expanding Sidebar Entries',
      description:
        'Give a sidebar entry sub-entries behind a toggle, written by hand or fetched on first open, down to a third level.',
      keywords: ['sovrium', 'sidebar', 'disclosure', 'children', 'expand', 'nested entries'],
      order: 3212.5,
      sidebarLabel: 'Expanding Entries',
      body: sidebarExpandingEntriesBody,
      documents: [],
      stories: [
        'US-PAGES-NAVIGATION-SIDEBAR-DISCLOSURE',
        'US-PAGES-NAVIGATION-SIDEBAR-ENTRY-PROPS',
      ],
    }),
    defineArticle({
      slug: 'sidebar-narrow-screens',
      title: 'Sidebar Folding and Narrow Screens',
      description:
        'Fold a sidebar to its icons or away, place and frame it, shrink it to an icon rail on a laptop and a menu button on a phone.',
      keywords: ['sovrium', 'sidebar', 'collapsible', 'rail', 'drawer', 'mobile'],
      order: 3212.7,
      sidebarLabel: 'Folding & Narrow Screens',
      body: sidebarNarrowScreensBody,
      documents: [],
      stories: ['US-PAGES-NAVIGATION-SIDEBAR-DRAWER'],
    }),
    defineArticle({
      slug: 'sidebar-fetched-entries',
      title: 'Fetched Sidebar Entries',
      description:
        "How a sidebar group's fetched entries mark the current page (activeMatch, longest href wins) and how childrenSource gives each a second fetched list.",
      keywords: ['sovrium', 'sidebar', 'navigation', 'fetched entries', 'activeMatch', 'nested'],
      order: 3213,
      sidebarLabel: 'Fetched Sidebar Entries',
      body: sidebarFetchedEntriesBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'sidebar-client-navigation',
      title: 'Client-side Navigation',
      description:
        'Move between pages without a reload: a sidebar swaps the content region on in-app links, keeps loaded data and keeps the current entry marked.',
      keywords: ['sovrium', 'sidebar', 'navigation', 'client-side navigation', 'spa', 'no reload'],
      order: 3214,
      sidebarLabel: 'Client-side Navigation',
      body: sidebarClientNavigationBody,
      documents: [],
      stories: ['US-PAGES-NAVIGATION-SIDEBAR-CLIENT-CURRENT', 'US-PAGES-NAVIGATION-SPA-NAVIGATION'],
    }),
    defineArticle({
      slug: 'structural-components',
      title: 'Dividers & Spacers',
      description:
        'The two structural components that carry no content: divider draws a rule, optionally labelled, and spacer reserves vertical whitespace.',
      keywords: ['sovrium', 'divider', 'spacer', 'separator', 'horizontal rule', 'whitespace'],
      order: 3216,
      sidebarLabel: 'Dividers & Spacers',
      body: structuralComponentsBody,
      documents: [],
      stories: ['US-DESIGN-SYSTEM-COMPONENT-TYPES-STRUCTURAL'],
    }),
  ],
})
