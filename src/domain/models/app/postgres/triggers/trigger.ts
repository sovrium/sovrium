/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * `postgres.triggers`: row triggers an app declares on its own tables, each
 * running a declared PL/pgSQL function that returns a trigger, before or
 * after a record is inserted or updated.
 *
 * This module holds the SHAPE: the spelling of names, the closed vocabularies
 * and the events a trigger may fire on. What needs the rest of the app (the
 * table, the function and what it returns) and what needs the server are
 * checked elsewhere, by `sovrium validate` and at boot.
 *
 * A record's deletion is an update (it moves the record to the trash), so an
 * update trigger sees it; `delete` and `truncate` are refused with a sentence
 * saying so.
 *
 * @example
 * ```yaml
 * postgres:
 *   functions:
 *     - name: normalise_email
 *       returns: trigger
 *       language: plpgsql
 *       body: BEGIN NEW.email := lower(trim(NEW.email)); RETURN NEW; END
 *   triggers:
 *     - name: contacts_normalise_email
 *       table: contacts
 *       timing: before
 *       events: [insert, update]
 *       function: normalise_email
 * ```
 */

/** The rule a trigger name follows, as validate words it. */
const TRIGGER_NAME_RULE =
  'a trigger name is a lower-case letter, then up to 47 lower-case letters, digits or underscores'

const TRIGGER_NAME_PATTERN = /^[a-z][a-z0-9_]{0,47}$/

/** The rule a function name follows (the function a trigger runs). */
const FUNCTION_NAME_PATTERN = /^[a-z_][a-z0-9_]{0,62}$/

/** The events a declared trigger fires on. */
const TRIGGER_EVENTS = ['insert', 'update'] as const

const TriggerNameSchema = Schema.String.annotate({
  description:
    'The name of the trigger: a lower-case letter, then up to 47 lower-case letters, digits or underscores. Unique in the block.',
}).check(
  Schema.makeFilter((name: string) =>
    TRIGGER_NAME_PATTERN.test(name)
      ? true
      : `"${name}" cannot name a trigger: ${TRIGGER_NAME_RULE}.`
  )
)

/** The sentence for an event a declared trigger cannot fire on, or `undefined` when it can. */
const eventRefusal = (trigger: string, event: string): string | undefined => {
  if ((TRIGGER_EVENTS as readonly string[]).includes(event)) return undefined
  if (event === 'delete')
    return `postgres.triggers: the trigger "${trigger}" fires on delete: deleting a record moves it to the trash, which an update trigger sees with NEW.deleted_at set, and deleting it for good is an erasure, which no trigger may stop. Declare update instead.`
  if (event === 'truncate')
    return `postgres.triggers: the trigger "${trigger}" fires on truncate, which Sovrium never runs on a table of the app. Declare insert or update instead.`
  return `postgres.triggers: the trigger "${trigger}" fires on "${event}": a trigger fires on insert, update or both.`
}

const firstDuplicate = (names: readonly string[]): string | undefined =>
  names.find((name, index) => names.indexOf(name) !== index)

const PostgresTriggerSchema = Schema.Struct({
  name: TriggerNameSchema,
  table: Schema.String.annotate({
    description:
      'The table the trigger fires on, by the name tables declares. A table whose rows live in another database (source) cannot carry a trigger.',
  }).check(Schema.isMinLength(1)),
  timing: Schema.Literals(['before', 'after']).annotate({
    description:
      'before runs the function before the record is stored, so it can change the record or refuse it; after runs it once the record is stored, so it can only refuse it.',
  }),
  events: Schema.Array(
    Schema.String.annotate({
      description:
        'insert or update. A deletion moves the record to the trash, which is an update, so delete is refused.',
    })
  )
    .annotate({
      description:
        'What the trigger fires on: insert, update or both. Deleting a record moves it to the trash, which an update trigger sees with NEW.deleted_at set.',
    })
    .check(Schema.isMinLength(1), Schema.isMaxLength(2)),
  function: Schema.String.annotate({
    description:
      'The function the trigger runs: one postgres.functions declares, written in plpgsql, returning trigger, with no arguments and no call.',
  }).check(Schema.isPattern(FUNCTION_NAME_PATTERN)),
}).pipe(
  Schema.annotate({
    title: 'Database trigger',
    description:
      'A row trigger the engine creates on PostgreSQL: it runs a declared function before or after a record of the table is inserted or updated, and sees that record and nothing else.',
  }),
  Schema.check(
    Schema.makeFilter((trigger: { readonly name: string; readonly events: readonly string[] }) => {
      const refused = trigger.events
        .map((event) => eventRefusal(trigger.name, event))
        .find((sentence) => sentence !== undefined)
      if (refused !== undefined) return refused
      const twice = firstDuplicate(trigger.events)
      return twice === undefined
        ? true
        : `postgres.triggers: the trigger "${trigger.name}" lists "${twice}" twice.`
    })
  )
)

/** `postgres.triggers`, with names unique across the block. */
export const PostgresTriggersSchema = Schema.Array(PostgresTriggerSchema).pipe(
  Schema.annotate({
    description:
      'Row triggers the engine creates on PostgreSQL, each under a name of its own, each running a declared function that returns a trigger.',
  }),
  Schema.check(
    Schema.makeFilter((triggers: ReadonlyArray<{ readonly name: string }>) => {
      const duplicate = firstDuplicate(triggers.map((declared) => declared.name))
      return duplicate === undefined ? true : `postgres.triggers declares "${duplicate}" twice`
    })
  )
)

/**
 * One declared database trigger.
 * @public
 */
export type PostgresTrigger = Schema.Schema.Type<typeof PostgresTriggerSchema>
