/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The words every edit operation's arguments are built from.
 *
 * An edit operation is how an AI changes an app: business terms in, engine-written
 * configuration out. The arguments are read by the weakest model Sovrium supports,
 * so every word here is one a business owner would say ("money", "yes-no", "link"),
 * never an option name of the configuration (`currency`, `checkbox`,
 * `relationship`). The engine maps each word to the configuration it writes; a
 * model never sees the mapping and never needs to.
 *
 * Every list is CLOSED: a value outside it is refused before anything is read,
 * so constrained decoding can enumerate the choices and a model that invents a
 * kind is told the allowed ones instead of producing a config that half-works.
 */

import { Schema } from 'effect'

/** The longest name an operation accepts, in characters. */
export const BUSINESS_NAME_MAX_LENGTH = 60

/** The most choices a `choice` or `choices` detail may offer in one call. */
export const FIELD_CHOICES_MAX = 50

/**
 * A name as the person says it: "Invoices", "Due date", "Client".
 *
 * The engine resolves it against the app (any letter case, singular or plural,
 * the stored name or the label) and derives the stored name of anything new from
 * it (`Due date` becomes `due_date`), keeping the wording as the label.
 */
export const businessName = (description: string) =>
  Schema.String.annotate({ description }).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(BUSINESS_NAME_MAX_LENGTH)
  )

export const BusinessNameSchema = businessName(
  'A name as the person says it, for example "Invoices" or "Due date". Letter case and singular or plural do not matter.'
)

/** @public */
export type BusinessName = Schema.Schema.Type<typeof BusinessNameSchema>

/**
 * The kinds of detail an operation can add, in business words.
 *
 * Each maps to one field type; the kinds that need nothing else configured come
 * first. A `file` or `files` detail is kept in the app's private storage, which
 * the engine declares itself. `added-on`, `added-by`, `changed-on` and
 * `number-in-order` are filled by the app, never typed. A kind that needs an AI
 * provider (an AI summary) is not in this list yet: it would produce an app that
 * validates and then fails at its first use.
 */
export const FIELD_KINDS = [
  'text',
  'long-text',
  'rich-text',
  'number',
  'money',
  'percent',
  'rating',
  'date',
  'date-and-time',
  'time',
  'duration',
  'yes-no',
  'choice',
  'choices',
  'status',
  'email',
  'phone',
  'web-address',
  'person',
  'link',
  'file',
  'files',
  'added-on',
  'added-by',
  'changed-on',
  'number-in-order',
] as const

export const FieldKindSchema = Schema.Literals(FIELD_KINDS).annotate({
  description:
    '"choice", "choices" or "status": give choices. "link": give linksTo. "person": someone who signs in to the app.',
})

/**
 * Settings and kinds the app has but no operation sets yet, each with the
 * manual page a developer reads. Recognised so the
 * answer says "not from here yet" instead of refusing a word the app has as
 * unknown; a word in neither list is still refused as invalid.
 */
export const OUT_OF_REACH_WORDS: Readonly<
  Record<string, { readonly what: string; readonly page: string }>
> = {
  'two-factor': { what: 'two-factor sign-in', page: 'auth/auth-two-factor' },
  font: { what: 'the font of the app', page: 'theming/theme-typography' },
  'dark-mode': { what: 'a dark mode', page: 'theming/theme-dark-mode' },
  language: { what: 'the language of the app', page: 'app-schema/languages' },
  languages: { what: 'more languages', page: 'app-schema/languages' },
  calculation: { what: 'a calculated detail', page: 'fields/formula-fields' },
  formula: { what: 'a calculated detail', page: 'fields/formula-fields' },
  'consent-banner': { what: 'a consent banner', page: 'pages/consent' },
  comments: { what: 'comments on records', page: 'records/record-history' },
  'saved-views': { what: 'saved views', page: 'records/records-grouping-views' },
}

/**
 * Places an automation could send a message to that no operation reaches yet,
 * each found as a word inside what the automation does ("post-to-slack"). Kept
 * apart from the settings and kinds so a detail of kind "slack" stays unknown.
 */
export const OUT_OF_REACH_DESTINATIONS: Readonly<
  Record<string, { readonly what: string; readonly page: string }>
> = {
  slack: { what: 'a Slack message', page: 'use-cases-automations/slack-message-when-deal-won' },
  teams: { what: 'a Microsoft Teams message', page: 'library/recipe-record-to-teams-channel' },
  discord: { what: 'a Discord message', page: 'library/connection-discord' },
  whatsapp: { what: 'a WhatsApp message', page: 'library/recipe-record-to-whatsapp-template' },
  sms: { what: 'a text message', page: 'library/connection-twilio' },
  webhook: {
    what: 'a call to a web address',
    page: 'automation-integrations/automation-http-actions',
  },
  http: {
    what: 'a call to a web address',
    page: 'automation-integrations/automation-http-actions',
  },
}

/** @public */
export type FieldKind = Schema.Schema.Type<typeof FieldKindSchema>

/** One detail of a kind of thing: a name, a kind, and only what that kind needs. */
export const FieldSpecSchema = Schema.Struct({
  name: businessName('E.g. "Due date".'),
  kind: FieldKindSchema,
  required: Schema.optionalKey(
    Schema.Boolean.annotate({ description: 'Every record must have it.' })
  ),
  choices: Schema.optionalKey(
    Schema.Array(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80)))
      .annotate({ description: 'The options of a choice.' })
      .check(Schema.isMinLength(1), Schema.isMaxLength(FIELD_CHOICES_MAX))
  ),
  linksTo: Schema.optionalKey(businessName('What a link points at, e.g. "Clients".')),
})

/** @public */
export type FieldSpec = Schema.Schema.Type<typeof FieldSpecSchema>

/** Who an access rule or a page is for. `roles` is completed by a `roles` list. */
export const WHO = ['anyone', 'signed-in', 'roles'] as const

export const WhoSchema = Schema.Literals(WHO).annotate({
  description: '"anyone" includes visitors. "roles": only those listed in roles.',
})

/** @public */
export type Who = Schema.Schema.Type<typeof WhoSchema>

/** What an access rule allows. A detail (a field) can only be seen or changed. */
export const ACCESS_ACTIONS = ['see', 'add', 'change', 'delete'] as const

export const AccessActionSchema = Schema.Literals(ACCESS_ACTIONS).annotate({
  description: 'For one detail: see or change only.',
})

/** @public */
export type AccessAction = Schema.Schema.Type<typeof AccessActionSchema>

/** The page shapes `add_page` builds. Each is one way of looking at one kind of thing. */
export const PAGE_PATTERNS = ['list', 'board', 'calendar', 'form'] as const

export const PagePatternSchema = Schema.Literals(PAGE_PATTERNS).annotate({
  description:
    '"board": a column per option of a choice. "calendar": on a date. "form": add a record.',
})

/** @public */
export type PagePattern = Schema.Schema.Type<typeof PagePatternSchema>

/**
 * How a condition compares a detail, in business words. `before` and `after`
 * read a date or a number; `empty` and `filled` take no value.
 */
export const CONDITION_TESTS = [
  'equal-to',
  'not-equal-to',
  'before',
  'after',
  'empty',
  'filled',
] as const

export const ConditionTestSchema = Schema.Literals(CONDITION_TESTS)

/** @public */
export type ConditionTest = Schema.Schema.Type<typeof ConditionTestSchema>

/** The most conditions one `if` holds; all of them must hold. */
export const CONDITIONS_MAX = 3

/**
 * The words a condition's value may be besides a value of the detail: a day
 * or a span of days relative to when the records are read, and `me`, the
 * person reading (a person detail).
 */
export const CONDITION_VALUE_WORDS = [
  'today',
  'this week',
  'this month',
  'this year',
  'me',
] as const

/** One condition on a detail of the records an operation acts on. */
export const ConditionSchema = Schema.Struct({
  detail: businessName('E.g. "Status".'),
  is: ConditionTestSchema,
  value: Schema.optionalKey(
    Schema.String.annotate({
      description: 'E.g. "Sent". A date: "today", "this month". A person: "me".',
    }).check(Schema.isMinLength(1), Schema.isMaxLength(80))
  ),
})

/** @public */
export type Condition = Schema.Schema.Type<typeof ConditionSchema>

/**
 * When an automation runs: a record is added, a record changes, on a schedule,
 * or by hand, from the console or the desktop app.
 */
export const AUTOMATION_WHENS = ['added', 'changed', 'schedule', 'by-hand'] as const

export const AutomationWhenSchema = Schema.Literals(AUTOMATION_WHENS).annotate({
  description:
    '"changed": with if, when it changes to that. "schedule": give schedule and if. "by-hand": run from the console.',
})

/** @public */
export type AutomationWhen = Schema.Schema.Type<typeof AutomationWhenSchema>

/** What an automation does: send an email, or set a detail of the same record. */
export const AUTOMATION_DOES = ['email', 'set'] as const

export const AutomationDoSchema = Schema.Literals(AUTOMATION_DOES).annotate({
  description: '"email": give to, subject, message. "set": give set.',
})

/** @public */
export type AutomationDo = Schema.Schema.Type<typeof AutomationDoSchema>

/**
 * The settings `change` sets, in business words. One closed list for every
 * kind of part, so a constrained decoder can enumerate it; the engine says
 * which ones the named part takes when a call pairs a part with a setting it
 * does not have.
 *
 * - a detail: `required`, `unique`, `default`, `choices`, `kind`
 * - a page: `title`, `details` (the details it shows, in order), `sort`, `who`
 * - an automation: `on`, `schedule`, `subject`, `message`
 * - the app: `colour` (its main colour), `add-role`
 */
export const CHANGE_SETTINGS = [
  'required',
  'unique',
  'default',
  'choices',
  'kind',
  'title',
  'details',
  'sort',
  'who',
  'on',
  'schedule',
  'subject',
  'message',
  'colour',
  'add-role',
] as const

export const ChangeSettingSchema = Schema.Literals(CHANGE_SETTINGS).annotate({
  description:
    'A detail: required, unique, default, choices, kind. A page: title, details, sort, who. An automation: on, schedule, subject, message. The app: colour, add-role.',
})

/** @public */
export type ChangeSetting = Schema.Schema.Type<typeof ChangeSettingSchema>

/** What a summary shows. `total` and `average` read a number or money detail. */
export const SUMMARY_SHOWS = ['count', 'total', 'average'] as const

export const SummaryShowSchema = Schema.Literals(SUMMARY_SHOWS).annotate({
  description: '"total", "average": give of.',
})

/** @public */
export type SummaryShow = Schema.Schema.Type<typeof SummaryShowSchema>
