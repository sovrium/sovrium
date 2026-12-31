/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether a word another verb was given names a library entry, so that verb
 * can answer with `sovrium library add` instead of a bare "unknown name".
 *
 * The catalogue is imported lazily, here, because only the library commands
 * may reach it: `sovrium add` asks this module, on its refusal path only.
 */

/** The catalogue id (`connection/brevo`) of the entry `name` names, by id or bare slug. */
export const libraryEntryIdNamed = async (name: string): Promise<string | undefined> => {
  const { libraryEntryId, loadCatalogue } = await import('@/library/manifest/catalogue')
  const entries = await loadCatalogue()
  const entry =
    entries.find((candidate) => libraryEntryId(candidate) === name) ??
    entries.find((candidate) => candidate.slug === name)
  return entry === undefined ? undefined : libraryEntryId(entry)
}
