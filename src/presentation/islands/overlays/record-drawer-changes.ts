/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which entries an edit of a record sheet changed — the ones its Save sends.
 *
 * An entry the person did not change is never sent back, whatever its type.
 * The sheet draws some values with a control that cannot give them back as the
 * records API stores them (a list shown as text, a structured point), and an
 * untouched link list sent whole would replace links made meanwhile elsewhere;
 * leaving every unchanged entry out keeps one such field from sinking a save
 * it was not part of.
 *
 * Each entry is compared with what the sheet loaded, as the text its control
 * holds, by the one comparison Save's "nothing changed" reads too
 * (`sameHeldValue`, `record-drawer-values.ts`). A list — a multi-select, a multi-valued
 * link, a field holding several people — is compared by what it holds,
 * whatever the order; a translatable field by every language it is edited in;
 * an emptied entry is a change like any other.
 */

import {
  languageValueKey,
  sameHeldValue,
  type ValueEntry,
  type Values,
} from './record-drawer-values'

/** The keys an entry's value is held under: its name, or one per language. */
const heldKeys = (entry: ValueEntry): readonly string[] =>
  entry.languages === undefined
    ? [entry.name]
    : entry.languages.map(({ code }) => languageValueKey(entry, code))

/** Whether the person changed an entry from what the sheet loaded. */
export const entryChanged = (entry: ValueEntry, values: Values, loaded: Values): boolean =>
  heldKeys(entry).some((key) => !sameHeldValue(entry, values[key] ?? '', loaded[key] ?? ''))

/**
 * The entries an edit sends: every one when nothing was loaded to compare
 * with, else only those whose value changed.
 */
export const changedEntries = <Entry extends ValueEntry>(
  entries: readonly Entry[],
  values: Values,
  loaded: Values | undefined
): readonly Entry[] =>
  loaded === undefined ? entries : entries.filter((entry) => entryChanged(entry, values, loaded))
