/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The dimmer behind a dialog that is the platform's own (`<dialog>`): the
 * overlay of every other dialog without its motion, for want of an opening and
 * a closing state to drive it. A module of its own, so such a dialog does not
 * fetch the recipes of the alert dialog and the sheet.
 */
export const computeNativeDialogOverlayClasses = (): string =>
  'fixed inset-0 isolate z-50 bg-black/10 supports-backdrop-filter:backdrop-blur-xs'
