/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `sidebar` keys that no longer exist, and what replaces each.
 *
 * Both asked for what the engine now does on every page of an app: moving to
 * another page without reloading the document (`clientSideNavigation`), and
 * keeping the current entry marked on every move, back and forward included
 * (`trackNavigation`). Every value is refused, the default written out
 * included, and each sentence ends with the line to delete.
 */

/** Keys removed from a `type: sidebar` component. */
const REMOVED_ON_SIDEBAR: ReadonlyMap<string, string> = new Map([
  [
    'clientSideNavigation',
    '`clientSideNavigation` has been removed from `sidebar`: every page of the app now moves to another without reloading the document, and the engine loads a page in full when it must (a page declaring `scripts` or `presence`, another site, a download). Delete the `clientSideNavigation` line. To have one link load its page in full, give it `data-no-spa` in its `props`.',
  ],
  [
    'trackNavigation',
    '`trackNavigation` has been removed from `sidebar`: the engine keeps the current entry marked on every move inside the app, back and forward included. Delete the `trackNavigation` line. A script of your own that changes the address dispatches `sovrium:navigated` on `document`.',
  ],
])

/**
 * The migration message for a removed sidebar key, or `undefined` when this
 * module has nothing to say about it.
 *
 * @param discriminant - The node's `type` literal when it has one (`sidebar`).
 * @param key - The property name the author wrote.
 */
export const migrationHintForRemovedSidebarKey = (
  discriminant: string | undefined,
  key: string
): string | undefined => (discriminant === 'sidebar' ? REMOVED_ON_SIDEBAR.get(key) : undefined)

/** Every removed key, for the test that pins each message. @internal */
export const REMOVED_SIDEBAR_KEYS: readonly string[] = [...REMOVED_ON_SIDEBAR.keys()]
