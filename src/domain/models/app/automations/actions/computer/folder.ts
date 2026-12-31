/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { TemplateStringSchema } from '../../template'

/**
 * The props the `computer` operators that reach a folder share: the folder's
 * name, a path inside it, and the `replace` switch of the writing operators.
 *
 * The config names a folder; it never holds a path to one. Where `receipts`
 * is on a machine is decided outside the config: the person grants it in the
 * desktop app, or the operator sets `SOVRIUM_COMPUTER_FOLDER_RECEIPTS` on a
 * server. Every path is relative to its folder and is confined to it when the
 * step runs.
 */

/** The folder-name grammar: lower-case letters, digits and `-`, starting with a letter, 1 to 63 characters. */
export const COMPUTER_FOLDER_NAME_PATTERN = /^[a-z][a-z0-9-]{0,62}$/

/** The longest path inside a folder a step may name. */
export const MAX_COMPUTER_PATH_LENGTH = 1024

/** The sentence a refused folder name is told, the rule in words. */
const FOLDER_NAME_RULE =
  'a folder name is lower-case letters, digits and -, starts with a letter, and holds at most 63 characters (receipts, quotes-2026); it names a folder, never a path to one'

/**
 * A folder name, written literally: the names an app uses are collected from
 * its steps so the desktop app can list them for the person to grant, so a
 * name is never built from run data.
 */
export const computerFolderProp = (description: string) =>
  Schema.String.pipe(
    Schema.annotate({
      description: `${description} A name, never a path: the person grants where it is in the desktop app, or the operator sets SOVRIUM_COMPUTER_FOLDER_<NAME> on a server (the name upper-cased, - written _). Lower-case letters, digits and -, starting with a letter, at most 63 characters; written literally, never a template.`,
      examples: ['quotes', 'bank-statements'],
    }),
    Schema.check(
      Schema.makeFilter((name: string) =>
        COMPUTER_FOLDER_NAME_PATTERN.test(name) ? true : `'${name}' is refused: ${FOLDER_NAME_RULE}`
      )
    )
  )

/** A path inside a folder: relative, confined to the folder when the step runs. */
export const computerPathProp = (description: string) =>
  TemplateStringSchema.pipe(
    Schema.annotate({
      description: `${description} Relative to the folder, / between subfolders. A path with .., a leading / or \\, a drive letter, an empty segment or a control character fails the step path_refused, and so does one that leaves the folder through a link. In an automation anyone may start, a template is refused at validation.`,
    }),
    Schema.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_COMPUTER_PATH_LENGTH))
  )

/** `replace` of the operators that write a file: off unless the author says so. */
export const ComputerReplacePropSchema = Schema.optional(
  Schema.Boolean.pipe(
    Schema.annotate({
      defaultNote: 'false',
      description:
        'When a file is already there: false (the default) leaves it unchanged and fails the step file_exists; true replaces it.',
    })
  )
)

/** A file extension as `fileTypes` takes it: letters and digits, without the dot. */
export const COMPUTER_FILE_TYPE_PATTERN = /^[A-Za-z0-9]{1,16}$/

/** The sentence a refused extension is told, the rule in words. */
const FILE_TYPE_RULE =
  'a file type is an extension without the dot, letters and digits only, at most 16 characters (pdf, jpg, csv)'

/** One entry of a `fileTypes` list: the `folder` trigger's and `computer/search`'s. */
export const ComputerFileTypeSchema = Schema.String.pipe(
  Schema.annotate({
    description:
      'A file extension without the dot, compared without letter case: pdf matches scan.PDF.',
    examples: ['pdf', 'jpg'],
  }),
  Schema.check(
    Schema.makeFilter((type: string) =>
      COMPUTER_FILE_TYPE_PATTERN.test(type) ? true : `'${type}' is refused: ${FILE_TYPE_RULE}`
    )
  )
)
