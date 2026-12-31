/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `import.yaml` file format: how the tables of a tool being left find
 * their place in this app.
 *
 * ─── WHY A FILE BESIDE THE CONFIG, AND NOT A KEY OF IT ────────────────────
 *
 * It says nothing about what the app is or does: only an import reads it, the
 * whole of it for `sovrium import`, and its `words` alone for the Import button
 * of a page, each time a file's columns are matched. So it is a file of its own
 * at the project root, beside `app.yaml`, and an app that has none is imported
 * into exactly as if this file did not exist.
 *
 * ─── ONE FILE, TWO PARTS, ONE WRITER EACH ─────────────────────────────────
 *
 * `words` is written by the author of the app: the ordinary words a person may
 * have used, in the tool being left, for the tables, fields and choices the
 * app already holds. `decisions` is written by the import: where each source
 * table went, and each of its fields and choices. They sit in one file so the
 * person, or an AI, correcting a decision has the words that led to it in
 * front of them. The import rewrites `decisions` only, and leaves every byte
 * above it as it found it, comments included, which is why `decisions` is the
 * last key.
 *
 * ```yaml
 * words:
 *   companies:
 *     names: [company, account, client, entreprise, société]
 *     fields:
 *       city: [town, ville]
 *     choices:
 *       status:
 *         Customer: [client, signed, signé]
 *
 * decisions:
 *   - from: airtable:appSales8RkWq2
 *     source: Companies
 *     into: companies
 *     fields:
 *       Town: city
 *     choices:
 *       Status:
 *         Signed: Customer
 * ```
 *
 * ─── HOW A WORD MATCHES ───────────────────────────────────────────────────
 *
 * Whole, or not at all. Two names are the same when they read the same once
 * case, accents, spaces and punctuation are set aside, never when one contains
 * the other. The app's own names and labels come first, then the listed words.
 * A word listed under two tables is how an author says "this could be either":
 * a source table called by it is kept apart, never placed by a guess.
 * By words alone, a table of the app receives one source table; a second one is
 * kept apart too, since nothing says whether they hold the same records. Only a
 * correction of `into` sends it there.
 *
 * A word of a field may name several source fields, with ` + ` between them:
 * `first name + last name` puts the two together in one field, in that order,
 * with one space between. It counts only when the source has all of them and no
 * other field for that place.
 *
 * ─── NEVER A RECORD ───────────────────────────────────────────────────────
 *
 * The file is committed with the config. It holds names of tables, fields and
 * choices, and no value of any record.
 */

import { Schema } from 'effect'

/** The file's name, at the project root beside the config. */
export const IMPORT_MATCH_FILE = 'import.yaml'

const strict = { strictKeys: true, title: 'sovrium:strict-keys' } as const

const name = (description: string, examples: readonly [string, ...string[]]) =>
  Schema.String.annotate({ description, examples: [...examples] }).check(Schema.isMinLength(1))

const wordList = (description: string) =>
  Schema.Array(Schema.String.check(Schema.isMinLength(1))).annotate({ description })

/** The words for one table of the app. */
export const importTableWordsSchema = Schema.Struct({
  names: Schema.optional(
    wordList(
      'The other names a person may have given this table, in any language. The table’s own name and labels always match and need not be listed'
    )
  ),
  fields: Schema.optional(
    Schema.Record(Schema.String, wordList('The other names for this field')).annotate({
      description:
        'The other names for the table’s fields, keyed by the field’s name. Several names with ` + ` between them, as in `first name + last name`, are the source fields put together in this one, in the order they are read',
    })
  ),
  choices: Schema.optional(
    Schema.Record(
      Schema.String,
      Schema.Record(Schema.String, wordList('The other names for this choice'))
    ).annotate({
      description:
        'The other names for the choices of a field, keyed by the field’s name, then by the choice',
    })
  ),
}).annotate({ ...strict, identifier: 'ImportTableWords' })

/** Where one table of the tool being left went. */
export const importDecisionSchema = Schema.Struct({
  from: name(
    'What the table was read from: the address of a source, or the name of an imported file',
    ['airtable:appSales8RkWq2', 'contacts.csv']
  ),
  source: name('The table’s name in the source', ['Contacts']),
  id: Schema.optional(
    name(
      'The table’s own id in the source, when it has one, so that a table renamed there is still recognised',
      ['tblCustomers01']
    )
  ),
  into: name('The table of this app its records are in. Change it to place them elsewhere', [
    'contacts',
  ]),
  couldBe: Schema.optional(
    Schema.Array(Schema.String).annotate({
      description:
        'The tables of this app it could have been, when the import could not tell and kept it apart. Written by the import; set `into` to one of them to settle it',
      examples: [['companies', 'contacts']],
    })
  ),
  identifiedBy: Schema.optional(
    name(
      'The source field whose value tells one record from another, for a source whose records carry no id of their own',
      ['Email']
    )
  ),
  fields: Schema.Record(Schema.String, Schema.String.check(Schema.isMinLength(1))).annotate({
    description:
      'Where each field went: its name in the source, then the name of the field of `into` that holds it. Two source fields with the same field are put together in it, in the order they are written here',
  }),
  choices: Schema.optional(
    Schema.Record(
      Schema.String,
      Schema.Record(Schema.String, Schema.String.check(Schema.isMinLength(1)))
    ).annotate({
      description:
        'Where each choice went: the field’s name in the source, then each of its choices with the choice of this app it became',
    })
  ),
}).annotate({ ...strict, identifier: 'ImportDecision' })

/** The whole `import.yaml` file. Both parts may be absent. */
export const importMatchFileSchema = Schema.Struct({
  words: Schema.optional(
    Schema.Record(Schema.String, importTableWordsSchema).annotate({
      description:
        'The ordinary words for what this app holds, keyed by table name. Written by the app’s author',
    })
  ),
  decisions: Schema.optional(
    Schema.Array(importDecisionSchema).annotate({
      description:
        'Where each imported table went, one entry per source table. Written by the import and followed by the next one, so a correction made here holds',
    })
  ),
}).annotate({ ...strict, identifier: 'ImportMatchFile' })

/** @public The decoded `import.yaml`. */
export type ImportMatchFile = typeof importMatchFileSchema.Type

/** @public One entry of `decisions`. */
export type ImportDecision = typeof importDecisionSchema.Type
