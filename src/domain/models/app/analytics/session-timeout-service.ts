/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The session window, in minutes, on every app: one visitor's events within it
 * count as one session. A fixed window, not an option.
 *
 * Page views, outbound clicks, short-link clicks and QR scans all count in it,
 * so no road can count a session in another window.
 */
export const SESSION_WINDOW_MINUTES = 30
