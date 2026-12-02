/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How long `saveMode: 'auto'` waits after the last keystroke before it saves:
 * the engine's pause, not the config's. A keystroke inside the wait restarts
 * it. Its own module so that the form and the grid ship the number alone.
 */
export const AUTO_SAVE_DEBOUNCE_MS = 500
