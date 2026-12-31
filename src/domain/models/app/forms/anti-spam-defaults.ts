/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The submission limits every hosted form carries, the engine's figures rather
 * than the config's, over a rolling window:
 *
 * - **`perIp: 10`** submissions per visitor address — matches the share-link
 *   limit, so the two form shapes behave alike.
 * - **`perForm: 1000`** submissions per form — high enough that a legitimate
 *   campaign is not throttled, low enough that a flood on one form is bounded.
 * - **`windowSeconds: 60`**.
 *
 * Every form also renders and enforces the hidden `_hp` honeypot; it has no
 * switch, so it has no constant. The anonymous records-API create limiter
 * reuses these limits, a public table being the records-API twin of a form.
 */
export const FORM_RATE_LIMIT = {
  perIp: 10,
  perForm: 1000,
  windowSeconds: 60,
} as const
