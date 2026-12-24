/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The interpreter strings of the busy page: what a page load is answered when
 * the instance cannot serve it now, at the door (the admission line) or past
 * the idle guard's deadline. One page for every address, so these words name
 * nothing of what the address holds. Part of {@link INTERPRETER_UI_STRINGS}
 * through the components table; kept apart only so no file outgrows its
 * ceiling. An author renames any key under `sovrium.<key>`.
 */
export const BUSY_PAGE_UI_STRINGS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  /** The browser tab's title. */
  'busyPage.title': { en: 'Busy', fr: 'Application occupée' },
  /** The page's heading. */
  'busyPage.heading': {
    en: 'This app is busy right now.',
    fr: 'Cette application est occupée pour le moment.',
  },
  /** Said while the page loads itself again after `{seconds}` (more than one). */
  'busyPage.retryIn': {
    en: 'It will try again in {seconds} seconds.',
    fr: 'Nouvel essai dans {seconds} secondes.',
  },
  /** Said while the page loads itself again after one second. */
  'busyPage.retryInOne': {
    en: 'It will try again in 1 second.',
    fr: 'Nouvel essai dans 1 seconde.',
  },
  /** Said over the button offered after two refusals in a row. */
  'busyPage.stillBusy': {
    en: 'It is still busy. Try again in a moment.',
    fr: 'Elle est toujours occupée. Réessayez dans un instant.',
  },
  /** The button that asks for the same address again. */
  'busyPage.tryAgain': { en: 'Try again', fr: 'Réessayer' },
}
