/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { coreFields } from '../modules/core'
import { visibilityFields } from '../modules/visibility'

export const BacklinksTypeLiteral = Schema.Literal('backlinks')

/**
 * The pages that link to the page this component is placed on, under the
 * heading « Linked from »: each linking page once, by its title, as a link to
 * it, in the order the pages are declared.
 *
 * ─── WHAT COUNTS AS A LINK ────────────────────────────────────────────────
 *
 * The list is read off the config, never off the database. A page links to
 * another when a component it draws (inside its own components, inside a
 * component template it places, at any depth) carries an internal `href`
 * that resolves, the way the router resolves a request, to the other page.
 * Navigation chrome (sidebar entries, menus, breadcrumbs, the page layout)
 * is shared by many pages and does not count. The index is built once per
 * loaded config, so drawing the list costs no query.
 *
 * ─── WHO SEES WHICH PAGE ──────────────────────────────────────────────────
 *
 * Each linking page is listed only to a reader who may open it, judged by the
 * same page-access rule that answers the linking page's own address. A page
 * she may not open leaves no trace: no entry, no count, no placeholder. When
 * nothing is left the component draws nothing at all.
 *
 * It takes no options: where it is placed is the only choice it offers.
 */
export const backlinksFields = {
  ...coreFields,
  ...visibilityFields,
} as const
