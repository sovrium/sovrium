/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { section as componentsSection } from './components'
import { componentsPresentation as presentationSection } from './components-presentation'
import { section as dataComponentsSection } from './data-components'
import { section as pagesSection } from './pages'
import { regroup } from './regroup'
import { section as themingSection } from './theming'

/**
 * The page-building rail groups. A rail group holds at most twenty articles,
 * so the Pages, Components, Data Components and Theming sections file part of
 * their articles in groups of their own; every article keeps its slug and tab.
 */
const pagesSplit = regroup(pagesSection, {
  pagesSourcesBehaviour: {
    slug: 'pages-sources-behaviour',
    title: 'Sources, Layouts & Page Behaviour',
    order: 3010,
    slugs: [
      'system-sources',
      'system-row-templates',
      'approval-inbox',
      'pages-relative-dates',
      'pages-collections',
      'pages-markdown',
      'pages-content-dir',
      'pages-layouts-access',
      'component-visibility',
      'component-setup-gates',
      'interactivity-scripts',
      'consent',
      'consent-banner',
      'interactions',
      'page-actions',
      'action-fetch',
      'action-refresh',
      'action-fill',
      'action-account-forms',
    ],
  },
})

const componentsSplit = regroup(componentsSection, {
  componentsSidebar: {
    slug: 'components-sidebar',
    title: 'Sidebar Navigation',
    order: 3200.5,
    slugs: [
      'sidebar-navigation',
      'sidebar-sections',
      'sidebar-expanding-entries',
      'sidebar-narrow-screens',
      'sidebar-fetched-entries',
      'sidebar-client-navigation',
    ],
  },
})

const presentationSplit = regroup(presentationSection, {
  componentsNavigationOverlays: {
    slug: 'components-navigation-overlays',
    title: 'Navigation, Overlays & Record Sheets',
    order: 3201.3,
    slugs: [
      'navigation-components',
      'dropdown-menus',
      'command-box-quick-actions',
      'notification-bell-component',
      'organization-switcher-component',
      'organization-people-component',
      'organization-settings-component',
      'organization-api-keys-component',
      'breadcrumb-component',
      'backlinks-component',
      'overlay-components',
      'alert-dialog-component',
      'popovers-and-tooltips',
      'toast-component',
      'record-sheet',
      'record-sheet-actions',
      'record-sheet-related',
      'record-sheet-repeat',
    ],
  },
  componentsFeedbackButtons: {
    slug: 'components-feedback-buttons',
    title: 'Feedback, Buttons & Comments',
    order: 3201.6,
    slugs: [
      'feedback-components',
      'interactive-components',
      'links-component',
      'alerts-and-badges',
      'consent-choice-component',
      'button-outcomes',
      'button-after-action',
      'action-allow-origins',
      'social-components',
      'comment-formatting',
      'guest-comments',
      'comment-counts',
    ],
  },
})

const dataComponentsSplit = regroup(dataComponentsSection, {
  dataComponentsVisual: {
    slug: 'data-components-visual',
    title: 'Boards, Calendars, Charts & Maps',
    order: 3404,
    slugs: [
      'data-components-boards',
      'data-components-board-columns',
      'data-components-record-colors',
      'data-components-row-expand-inline',
      'data-components-galleries',
      'data-components-carousels',
      'data-components-calendars',
      'data-components-calendar-events',
      'data-components-charts',
      'data-components-charts-time',
      'data-components-kpis',
      'data-components-kpi-rates',
      'data-components-matrix',
      'data-components-spreadsheets',
      'data-components-spreadsheet-formulas',
      'data-components-graph',
      'data-components-maps',
    ],
  },
  dataComponentsForms: {
    slug: 'data-components-forms-trees',
    title: 'Form Components, Trees & Endpoint Forms',
    order: 3416,
    slugs: [
      'data-components-forms',
      'data-components-form-embed',
      'data-components-form-actions',
      'data-components-form-layout',
      'data-components-form-parts',
      'data-components-form-composer',
      'data-components-trees',
      'data-components-endpoint-forms',
      'data-components-endpoint-form-fields',
      'data-components-endpoint-form-prefill',
    ],
  },
})

const themingSplit = regroup(themingSection, {
  designTools: {
    slug: 'design-tools',
    title: 'Design Tokens & Design Tools',
    order: 3602.5,
    slugs: [
      'design-system-export',
      'design-tokens-import',
      'design-tokens-mapping',
      'design-pages-export',
      'design-pages-screens',
      'design-pages-tools',
      'design-pages-import',
      'design-pages-import-edits',
      'design-pages-import-writing',
      'design-pages-canvas-rules',
      'design-md',
    ],
  },
})

export const pages = pagesSplit.parent
export const { pagesSourcesBehaviour } = pagesSplit.groups
export const components = componentsSplit.parent
export const { componentsSidebar } = componentsSplit.groups
export const componentsPresentation = presentationSplit.parent
export const { componentsNavigationOverlays, componentsFeedbackButtons } = presentationSplit.groups
export const dataComponents = dataComponentsSplit.parent
export const { dataComponentsVisual, dataComponentsForms } = dataComponentsSplit.groups
export const theming = themingSplit.parent
export const { designTools } = themingSplit.groups
