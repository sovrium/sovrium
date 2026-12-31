/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The arguments of the edit operations.
 *
 * These structs are the ONE source of each operation's argument shape: the stdio
 * MCP tool list, `sovrium op --list`, the desktop assistant's loop and any
 * constrained decoder all read the JSON Schema generated from them. No operation
 * has a hand-written JSON Schema.
 *
 * Every object is closed (decoded with `onExcessProperty: 'error'`, published
 * with `additionalProperties: false`), every list is bounded, and every value is
 * a business word from `edit-operation-vocabulary.ts`. Nothing the engine can
 * work out itself is asked for: no id, no stored name, no file, no digest. The
 * engine resolves names, assigns ids, picks the file and guards the write.
 */

import { Schema } from 'effect'
import { DisplayNameSchema } from '@/domain/models/app/display-name'
import {
  AccessActionSchema,
  AutomationDoSchema,
  AutomationWhenSchema,
  ChangeSettingSchema,
  CONDITIONS_MAX,
  FIELD_CHOICES_MAX,
  ConditionSchema,
  FieldSpecSchema,
  PagePatternSchema,
  SummaryShowSchema,
  WhoSchema,
  businessName,
} from './edit-operation-vocabulary'

/** The most kinds of thing one `add_entities` call may add. */
export const ADD_ENTITIES_MAX = 10

/** The most details one new kind of thing may start with. */
export const ENTITY_FIELDS_MAX = 30

/** One new kind of thing, with the details it starts with. */
export const NewEntitySchema = Schema.Struct({
  name: businessName('E.g. "Invoices".'),
  fields: Schema.optionalKey(
    Schema.Array(FieldSpecSchema)
      .annotate({ description: 'Its details.' })
      .check(Schema.isMaxLength(ENTITY_FIELDS_MAX))
  ),
})

/** @public */
export type NewEntity = Schema.Schema.Type<typeof NewEntitySchema>

/** `add_entities`: add the kinds of thing the business keeps track of, linked as said. */
export const AddEntitiesArgumentsSchema = Schema.Struct({
  entities: Schema.Array(NewEntitySchema)
    .annotate({
      description: 'A link may point at another one in this call.',
    })
    .check(Schema.isMinLength(1), Schema.isMaxLength(ADD_ENTITIES_MAX)),
})

/** @public */
export type AddEntitiesArguments = Schema.Schema.Type<typeof AddEntitiesArgumentsSchema>

/** `add_field`: add one detail to a kind of thing that exists. */
export const AddFieldArgumentsSchema = Schema.Struct({
  entity: businessName('E.g. "Invoices".'),
  ...FieldSpecSchema.fields,
})

/** @public */
export type AddFieldArguments = Schema.Schema.Type<typeof AddFieldArgumentsSchema>

/** Text an operation writes for the person, up to `max` characters. */
const prose = (description: string, max: number) =>
  Schema.String.annotate({ description }).check(Schema.isMinLength(1), Schema.isMaxLength(max))

/** The conditions that select records: one to three, all must hold. */
const conditions = Schema.optionalKey(
  Schema.Array(ConditionSchema)
    .annotate({ description: 'All must hold.' })
    .check(Schema.isMinLength(1), Schema.isMaxLength(CONDITIONS_MAX))
)

/** `set_access`: say who may see, add, change or delete a kind of thing, or one detail of it. */
export const SetAccessArgumentsSchema = Schema.Struct({
  entity: businessName('E.g. "Employees".'),
  field: Schema.optionalKey(businessName('Only for one detail, e.g. "Salary".')),
  can: AccessActionSchema,
  who: WhoSchema,
  roles: Schema.optionalKey(
    Schema.Array(businessName('E.g. "admin".'))
      .annotate({ description: 'When who is "roles".' })
      .check(Schema.isMinLength(1), Schema.isMaxLength(10))
  ),
  if: conditions,
})

/** @public */
export type SetAccessArguments = Schema.Schema.Type<typeof SetAccessArgumentsSchema>

/** `add_page`: add a page that shows one kind of thing in a known shape. */
export const AddPageArgumentsSchema = Schema.Struct({
  pattern: Schema.optionalKey(PagePatternSchema),
  entity: businessName('E.g. "Invoices".'),
  title: Schema.optionalKey(businessName('Defaults to the name of the kind of thing.')),
  who: Schema.optionalKey(
    Schema.Literals(['anyone', 'signed-in']).annotate({
      description: 'Default "signed-in". "anyone" for a public form.',
    })
  ),
  by: Schema.optionalKey(businessName('Board: the choice detail. Calendar: the date detail.')),
  if: conditions,
  page: Schema.optionalKey(
    businessName('A page the app has, to place it on. Default: a new page.')
  ),
})

/** @public */
export type AddPageArguments = Schema.Schema.Type<typeof AddPageArgumentsSchema>

/** `rename_label`: change what the app calls something. The data is never touched. */
export const RenameLabelArgumentsSchema = Schema.Struct({
  from: businessName('E.g. "Clients".'),
  to: businessName('E.g. "Customers".'),
  in: Schema.optionalKey(businessName('Only if the name is in several kinds of thing.')),
})

/** @public */
export type RenameLabelArguments = Schema.Schema.Type<typeof RenameLabelArgumentsSchema>

/** `where_is`: find where something is in the app. Changes nothing. */
export const WhereIsArgumentsSchema = Schema.Struct({
  query: Schema.String.annotate({
    description: 'E.g. "due date".',
  }).check(Schema.isMinLength(1), Schema.isMaxLength(80)),
})

/** @public */
export type WhereIsArguments = Schema.Schema.Type<typeof WhereIsArgumentsSchema>

/**
 * `set_brand`: change what the app is called, the name people read in its
 * window, its sign-in card and its pages. Only the display name changes: the
 * identifier `name` stays, so no address, tool prefix or data moves. The logo
 * joins this struct later as an optional key.
 *
 * The person's own door is the desktop's Rename (the builder channel's
 * `rename` frame). It is not served to the AI yet: its row sits in
 * `BY_HAND_EDIT_OPERATIONS`, outside the operations a model can call.
 *
 * @public
 */
export const SetBrandArgumentsSchema = Schema.Struct({
  name: DisplayNameSchema,
})

/** @public */
export type SetBrandArguments = Schema.Schema.Type<typeof SetBrandArgumentsSchema>

/**
 * `add_automation`: have the app do one thing by itself, on one kind of thing.
 *
 * Flat, like `add_page`: what a `when` or a `do` needs is refused by the engine
 * with a call that fits, never left for the model to guess from a union.
 */
export const AddAutomationArgumentsSchema = Schema.Struct({
  name: businessName('E.g. "Remind late payers".'),
  entity: businessName('What it acts on, e.g. "Invoices".'),
  when: AutomationWhenSchema,
  schedule: Schema.optionalKey(prose('E.g. "every weekday at 9:00".', 80)),
  if: conditions,
  wait: Schema.optionalKey(prose('Before it acts, e.g. "2 days", "1 hour".', 40)),
  do: AutomationDoSchema,
  to: Schema.optionalKey(
    prose('"me", an email or person detail, or an address the person gave.', 120)
  ),
  subject: Schema.optionalKey(prose('"{Reference}" is that detail\'s value.', 200)),
  message: Schema.optionalKey(prose('May quote details like the subject.', 2000)),
  set: Schema.optionalKey(
    Schema.Struct({
      detail: businessName('E.g. "Done on".'),
      value: prose('"today" for a date.', 80),
    })
  ),
})

/** @public */
export type AddAutomationArguments = Schema.Schema.Type<typeof AddAutomationArgumentsSchema>

/** `add_summary`: one figure, or one chart, over the records of one kind of thing. */
export const AddSummaryArgumentsSchema = Schema.Struct({
  entity: businessName('E.g. "Deals".'),
  show: SummaryShowSchema,
  of: Schema.optionalKey(businessName('A number or money detail.')),
  by: Schema.optionalKey(businessName('A chart: per option of a choice, or per month of a date.')),
  if: conditions,
  title: Schema.optionalKey(businessName('E.g. "Open deals".')),
  page: Schema.optionalKey(businessName('A page the app has. Default: a Dashboard.')),
})

/** @public */
export type AddSummaryArguments = Schema.Schema.Type<typeof AddSummaryArgumentsSchema>

/**
 * What `change` sets a setting to: a word or a sentence, a yes-no, a number,
 * or a list in order (the choices of a choice, the details a page shows).
 */
export const ChangeValueSchema = Schema.Union([
  Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2000)),
  Schema.Boolean,
  Schema.Finite,
  Schema.Array(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80))).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(FIELD_CHOICES_MAX)
  ),
]).annotate({ description: 'E.g. true, "To do", ["Reference", "Amount"].' })

/**
 * `change`: set one setting of one part the app has. The engine resolves the
 * part by name, refuses a setting that part does not take with the ones it
 * does and a call that fits, and answers `needs-consent` before any record
 * would lose a value (a choice some records hold, a kind their values do not
 * fit). The setting disambiguates a name two parts share (`details` is a
 * page's), so `in` is only for a detail whose name is in several kinds of thing.
 */
export const ChangeArgumentsSchema = Schema.Struct({
  thing: businessName('A detail, kind of thing, page, automation, or "app".'),
  in: Schema.optionalKey(businessName('The kind of thing, for a detail.')),
  setting: ChangeSettingSchema,
  value: Schema.optionalKey(ChangeValueSchema),
})

/** @public */
export type ChangeArguments = Schema.Schema.Type<typeof ChangeArgumentsSchema>

/**
 * `remove`: take one part out of the app. Never a guess: a name two parts
 * share is refused naming both, a kind of thing another one links to is
 * refused with the call removing that link first, and a removal that loses
 * values answers `needs-consent` with how many records hold them.
 */
export const RemoveArgumentsSchema = Schema.Struct({
  thing: businessName('A detail, kind of thing, page (or its address) or automation.'),
  in: Schema.optionalKey(businessName('The kind of thing, for a detail.')),
})

/** @public */
export type RemoveArguments = Schema.Schema.Type<typeof RemoveArgumentsSchema>

/** The most words a `remember` call may say the business avoids. */
export const REMEMBER_AVOID_MAX = 5

/**
 * `remember`: keep a word of the business or a rule it states, in the app's
 * glossary. Exactly one of `term` or `rule`; the engine refuses a call holding
 * both or neither in words a small model can act on, so neither is required here.
 */
export const RememberArgumentsSchema = Schema.Struct({
  term: Schema.optionalKey(businessName('E.g. "Customer".')),
  rule: Schema.optionalKey(prose('E.g. "No invoice on Sundays".', 280)),
  meaning: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200))),
  for: Schema.optionalKey(businessName('A kind of thing, detail, page or role.')),
  in: Schema.optionalKey(businessName('For a detail.')),
  avoid: Schema.optionalKey(
    Schema.Array(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(60)))
      .annotate({ description: 'Words not to use.' })
      .check(Schema.isMaxLength(REMEMBER_AVOID_MAX))
  ),
  forget: Schema.optionalKey(Schema.Boolean),
})

/** @public */
export type RememberArguments = Schema.Schema.Type<typeof RememberArgumentsSchema>
