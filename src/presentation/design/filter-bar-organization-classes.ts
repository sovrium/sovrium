/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The classes of the filter bar's choice of an organisation, apart from the
 * bar's own: the choice is loaded only by a bar that has one, and they with it.
 */

/**
 * The choice of an organisation: the add control's button, a line of its own on
 * a phone, its name cut short before the chevron.
 */
export const FILTER_BAR_ORGANIZATION_ANCHOR_CLASSES = 'relative flex w-full sm:w-auto'
export const FILTER_BAR_ORGANIZATION_CLASSES = 'w-full min-w-0 sm:max-w-64'

/** Its panel: a search over a list, never wider than the screen. */
export const FILTER_BAR_ORGANIZATION_PANEL_CLASSES = 'w-72 max-w-[calc(100vw-1rem)]'

/** The form picker's list, laid in that panel rather than hung under its search box. */
export const FILTER_BAR_ORGANIZATION_LIST_CLASSES =
  '[&>div]:static [&>div]:mt-0 [&>div]:border-0 [&>div]:p-0 [&>div]:shadow-none'
