/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { appPrintsPages } from '@/domain/models/app/pages/page-print-action-service'
import type { App } from '@/domain/models/app'

/**
 * The page on paper.
 *
 * A line only the printed page carries (`[data-print-only]`), such as the
 * export courtesy's « Printing is turned off for this table. », is hidden on
 * every medium but print, in every app.
 *
 * The page print sheet is carried only by an app that lays a page out for
 * paper (`appPrintsPages`: a `print` action, or a `visibility.media`), so an
 * app declaring neither is served the stylesheet it was before. It is the one
 * paper stylesheet of a page; the print document of a view keeps its own. It
 * only hides and keeps whole: what the page holds was decided, for this
 * reader, when the server drew it.
 *
 * Plain CSS keyed by element, role and data attribute rather than `print:`
 * utilities, so no class enters the utilities every app compiles; zero
 * specificity (`:where`), and outside every layer, so it wins over the
 * component recipes on paper.
 */
const PRINT_ONLY_RULES = `@media not print {
      :where([data-print-only]) {
        display: none;
      }
    }`

/**
 * Left off paper: the page's navigation (its sidebars wherever they sit), the
 * skip link, every button, toolbars, the toast region, open dialogs, drawers
 * and popovers with their backdrops, the development notice, the badge, and a
 * part shown on screen only.
 */
const OFF_PAPER = [
  'nav',
  "[role='navigation']",
  "[data-slot='sidebar']",
  "a[href='#main-content']",
  'button',
  "[role='toolbar']",
  '[data-sonner-toaster]',
  'dialog',
  "[role='dialog']",
  "[role='alertdialog']",
  '[popover]',
  "[data-slot$='-overlay']",
  "[data-slot$='-backdrop']",
  '[data-sovrium-badge]',
  "[data-testid='dev-notice']",
  '[data-screen-only]',
].join(', ')

/**
 * Kept whole on paper: a heading stays with what follows it, a chart, a
 * figure card, an image and a table row are not split, a long table repeats
 * its header row, and a chart is never wider than the page.
 */
const PAGE_PRINT_RULES = `@media print {
      :where(${OFF_PAPER}) {
        display: none;
      }
      :where(html) {
        print-color-adjust: economy;
        -webkit-print-color-adjust: economy;
      }
      :where(h1, h2, h3, h4, h5, h6) {
        break-after: avoid;
      }
      :where([data-island='chart'], [data-island='kpi'], img, figure, tr) {
        break-inside: avoid;
      }
      :where([data-island='chart'] svg) {
        max-width: 100%;
      }
      :where(thead) {
        display: table-header-group;
      }
    }`

/**
 * `css` shown on screen only. The page print sheet wraps the theme's dark
 * blocks in it, so paper is the light palette whatever the reader's theme
 * (its tokens are re-pointed by the cascade, never restated). Empty stays
 * empty.
 */
export const offPaper = (css: string): string =>
  css === '' ? '' : `@media not print {\n  ${css}\n  }`

/** Generate the print-only lines' rules, and the page print sheet for an app that prints. */
export function generatePrintOnlyStyles(app?: App): string {
  return [
    '/* ── Print-only lines ── */',
    PRINT_ONLY_RULES,
    ...(appPrintsPages(app) ? ['/* ── The page on paper ── */', PAGE_PRINT_RULES] : []),
  ].join('\n\n    ')
}
