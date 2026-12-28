/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The mark of an element whose buttons are answers to one question: while one
 * is on its way, the others take no press. `islands/runtime/fetch-button-runtime.ts`,
 * which every page loads, reads it by this very name, and
 * `islands/runtime/press-group.ts`, which it then fetches, holds the others.
 */
export const PRESS_GROUP = 'data-press-group'
