/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The keys removed from an action template (`actions[]`), and what replaces
 * each. The decoder refuses the key as excess; this module only supplies the
 * sentence appended to that refusal.
 *
 * `aiAccess` asks for an action template as an MCP tool. A template has no
 * permission of its own and runs with the app's authority, so it is never a tool:
 * an AI client reaches it through an automation with a manual trigger that calls
 * it, started only by the accounts that automation admits.
 */

/** One action template of `actions[]`. */
const ACTION_TEMPLATE_PATH = /^actions\[\d+\]$/

/** Keys removed from an action template, each with its migration sentence. */
const REMOVED_ON_ACTION_TEMPLATE: ReadonlyMap<string, string> = new Map([
  [
    'aiAccess',
    "`aiAccess` has been removed from action templates, and an action template is no longer an MCP tool: it has no permission of its own. Delete the key. To let an AI client run the template, call it from an automation with a manual trigger, and choose who may start that automation with its trigger's `requiredRole`.",
  ],
])

/**
 * The migration message for a key removed from an action template, or
 * `undefined` when this module has nothing to say about it.
 *
 * @param path - Dotted path of the NODE holding the key, e.g. `actions[0]`.
 * @param key - The property name the author wrote.
 */
export const migrationHintForRemovedActionsKey = (path: string, key: string): string | undefined =>
  ACTION_TEMPLATE_PATH.test(path) ? REMOVED_ON_ACTION_TEMPLATE.get(key) : undefined

/** Every removed key with its message, for the test that pins each message. @internal */
export const REMOVED_ACTIONS_HINTS: readonly (readonly [key: string, hint: string])[] = [
  ...REMOVED_ON_ACTION_TEMPLATE.entries(),
]
