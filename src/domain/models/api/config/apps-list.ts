/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The list of the person's apps that `sovrium mcp --apps <file>` serves: the
 * desktop app keeps it ("Your apps", exactly), the engine only reads it.
 *
 * `{ "version": 1, "apps": [ { "id": "k3d9", "folder": "/abs/folder", "name": "Invoices" } ] }`
 *
 * The file is decoded whole, then entry by entry: one entry that breaks the
 * rules is skipped and named, and the others are still served. A file that is
 * not this shape at all serves no app.
 */

import { Schema } from 'effect'

/** The one version of the list this engine reads. */
export const APPS_LIST_VERSION = 1

/** Whether `folder` is absolute, on POSIX or Windows, without asking the host. */
const isAbsoluteFolder = (folder: string): boolean =>
  folder.startsWith('/') || folder.startsWith('\\\\') || /^[A-Za-z]:[\\/]/.test(folder)

/** One app of the list. */
export const AppsListEntrySchema = Schema.Struct({
  id: Schema.String.annotate({
    description:
      'Assigned once by the desktop app when the app joins the list, and never changed: letters, digits, "-" and "_", at most 64.',
  }).check(Schema.isPattern(/^[A-Za-z0-9_-]{1,64}$/)),
  folder: Schema.String.annotate({ description: "The app's folder, as an absolute path." }).check(
    Schema.makeFilter((folder: string) =>
      isAbsoluteFolder(folder) ? undefined : 'An app folder is an absolute path'
    )
  ),
  name: Schema.String.annotate({
    description: 'The name the desktop app last saw, used only when the folder cannot be read.',
  }).check(Schema.isMinLength(1)),
})

export type AppsListEntry = Schema.Schema.Type<typeof AppsListEntrySchema>

/** The file, with its entries still undecoded so one bad entry skips alone. */
export const AppsListFileSchema = Schema.Struct({
  version: Schema.Literal(APPS_LIST_VERSION),
  apps: Schema.Array(Schema.Unknown),
})

/** The list as served: its valid entries, and the position of each one skipped. */
export interface DecodedAppsList {
  readonly apps: ReadonlyArray<AppsListEntry>
  /** Zero-based positions of the entries skipped: malformed, or an `id` already taken. */
  readonly skipped: ReadonlyArray<number>
}

const decodeFile = Schema.decodeUnknownOption(AppsListFileSchema)
const decodeEntry = Schema.decodeUnknownOption(AppsListEntrySchema)

/**
 * Decode a parsed list file, or `undefined` when it is not a list of version 1.
 *
 * An entry is skipped when it breaks the entry rules, or when its `id` was
 * already taken by an earlier entry: an id names one app, and the first entry
 * holding it keeps it.
 */
export const decodeAppsList = (raw: unknown): DecodedAppsList | undefined => {
  const file = decodeFile(raw)
  if (file._tag === 'None') return undefined
  return file.value.apps.reduce<DecodedAppsList>(
    (list, candidate, index) => {
      const entry = decodeEntry(candidate)
      if (entry._tag === 'None' || list.apps.some((app) => app.id === entry.value.id))
        return { apps: list.apps, skipped: [...list.skipped, index] }
      return { apps: [...list.apps, entry.value], skipped: list.skipped }
    },
    { apps: [], skipped: [] }
  )
}

/** The last part of a folder path, the only part of it an AI is ever told. */
export const folderNameOf = (folder: string): string =>
  folder
    .split(/[\\/]/)
    .filter((part) => part !== '')
    .at(-1) ?? folder
