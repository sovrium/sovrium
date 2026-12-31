/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * Whether `path` has the shape of a shared folder entry: relative, written
 * with `/`, and without an empty segment. A `..` segment is the point of the
 * entry (the folder sits beside the app), so it is allowed here.
 *
 * Only the SHAPE is checked when the config is decoded. Whether the folder
 * exists, is a directory, contains the app, is a system directory, or overlaps
 * another entry needs the filesystem, so it is a load-time rule of the config
 * loader, which runs before any file outside the app is opened.
 */
export const isSharedFolderPath = (path: string): boolean =>
  path.length > 0 &&
  !path.startsWith('/') &&
  !path.startsWith('~') &&
  !path.includes('\\') &&
  !/^[A-Za-z]:/.test(path) &&
  path.split('/').every((segment) => segment !== '')

/** One folder outside the app that the app may read config and public files from. */
export const SharedFolderPathSchema = Schema.String.pipe(
  Schema.annotate({
    description:
      "Path of a folder outside the app, relative to the folder that holds this config and written with '/' (e.g. '../../brand-kit'). Never absolute.",
  }),
  Schema.check(
    Schema.makeFilter((path: string) => isSharedFolderPath(path), {
      message:
        "a shared folder must be a path relative to the config's folder, written with '/', with no empty segment (e.g. '../../brand-kit')",
    })
  )
)

/**
 * `sharedFolders`: the folders outside the app's own that it may read.
 *
 * Written in the root config file itself, never through a `$ref`, so the list
 * is known before any outside file is opened. A `$ref` (or an `app.ts` import)
 * into a listed folder is accepted by every command; any other file outside
 * the app is refused. A listed folder's `public/` subfolder is served after
 * the app's own public folder. A bundle inlines what the folders contribute
 * and does not carry the key, so a host never needs the folders.
 */
export const SharedFoldersSchema = Schema.Array(SharedFolderPathSchema).pipe(
  Schema.annotate({
    title: 'Shared Folders',
    description:
      "Folders outside this app that it may read, such as a brand kit or shared config used by several apps of one repository. A '$ref' may point into a listed folder, and a listed folder's 'public/' files are served after the app's own. Any other file outside the app is refused.",
    examples: [['../../brand-kit', '../../shared']],
  }),
  Schema.check(Schema.isMinLength(1))
)
