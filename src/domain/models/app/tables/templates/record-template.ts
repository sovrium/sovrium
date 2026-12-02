/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/** The most child records one template creates. */
export const MAX_TEMPLATE_CHILD_RECORDS = 100

/** Field values keyed by field name, checked against the table's fields when the config is read. */
const TemplateValuesSchema = Schema.Record(Schema.String, Schema.Unknown)

/** The child records a template creates, linked to the new record. */
export const RecordTemplateChildrenSchema = Schema.Struct({
  table: Schema.String.pipe(
    Schema.annotate({ description: 'The table the child records are created in.' }),
    Schema.check(Schema.isMinLength(1))
  ),
  field: Schema.String.pipe(
    Schema.annotate({
      description:
        'The many-to-one relationship of that table pointing at this one, set to the new record.',
    }),
    Schema.check(Schema.isMinLength(1))
  ),
  records: Schema.Array(
    TemplateValuesSchema.annotate({
      description: "One child record's values, keyed by field name.",
    })
  ).pipe(
    Schema.annotate({ description: 'The child records, created in this order.' }),
    Schema.check(Schema.isMinLength(1))
  ),
}).pipe(
  Schema.annotate({
    identifier: 'RecordTemplateChildren',
    title: 'Template Child Records',
    description: 'Records of another table created with the new record and linked to it.',
  })
)

/** A five-field cron whose minute is a single number: at most once an hour. */
const HOURLY_AT_MOST_CRON = /^\d{1,2}\s+\S+\s+\S+\s+\S+\s+\S+$/

/** The IANA zones the runtime knows. */
const KNOWN_TIME_ZONES: ReadonlySet<string> = new Set(Intl.supportedValuesOf('timeZone'))

/** When a repeating template creates its record. */
export const RecordTemplateRepeatSchema = Schema.Struct({
  cron: Schema.String.pipe(
    Schema.annotate({
      description:
        'A five-field cron (minute hour day month weekday). Its minute is a single number: a template repeats at most once an hour.',
      examples: ['0 9 * * 1', '30 8 1 * *'],
    }),
    Schema.check(
      Schema.isPattern(HOURLY_AT_MOST_CRON, {
        message:
          'a repeating template runs at most once an hour, so the minute of its cron must be a single number',
      })
    )
  ),
  timezone: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description: "The IANA time zone the cron is read in. The app's time zone when absent.",
        examples: ['Europe/Paris'],
      }),
      Schema.check(
        Schema.makeFilter((zone) =>
          zone === 'UTC' || KNOWN_TIME_ZONES.has(zone) ? true : `"${zone}" is not a time zone`
        )
      )
    )
  ),
}).pipe(
  Schema.annotate({
    identifier: 'RecordTemplateRepeat',
    title: 'Template Repeat',
    description:
      'Creates a record from the template on a schedule, as the app. A run missed while the server was stopped is not made up.',
  })
)

export const RecordTemplateSchema = Schema.Struct({
  name: Schema.String.pipe(
    Schema.annotate({
      description: 'The identifier a create names: { template: name, fields }.',
      examples: ['bug_report'],
    }),
    Schema.check(
      Schema.isPattern(/^[a-z][a-z0-9_]*$/, {
        message: 'a template name is snake_case, such as bug_report',
      })
    )
  ),
  label: Schema.optional(
    Schema.String.annotate({ description: 'The name people read. A $t: key is translated.' })
  ),
  default: Schema.optional(
    Schema.Boolean.annotate({
      description:
        'Creates every record made through the records API or a page form from this template when the create names none. One template per table at most. template: null creates without it.',
      defaultNote: 'false',
    })
  ),
  values: Schema.optional(
    TemplateValuesSchema.annotate({
      description:
        "The new record's starting values, keyed by field name, overridden by the create's own fields. $currentUser, $today and $now are replaced when the record is created.",
    })
  ),
  children: Schema.optional(
    Schema.Array(RecordTemplateChildrenSchema).pipe(
      Schema.annotate({ description: 'Records of other tables created with the new record.' }),
      Schema.check(
        Schema.makeFilter((groups) =>
          groups.reduce((sum, group) => sum + group.records.length, 0) <= MAX_TEMPLATE_CHILD_RECORDS
            ? true
            : `a template creates at most ${MAX_TEMPLATE_CHILD_RECORDS} child records`
        )
      )
    )
  ),
  repeat: Schema.optional(RecordTemplateRepeatSchema),
}).pipe(
  Schema.annotate({
    identifier: 'RecordTemplate',
    title: 'Record Template',
    description:
      'A named starting point for a new record: its values and its child records. A create names it; a default template applies when the create names none; a repeating template creates a record on a schedule.',
    examples: [
      {
        name: 'bug_report',
        label: 'Bug report',
        values: { status: 'triage', priority: 'high', reporter: '$currentUser' },
        children: [
          {
            table: 'checklist_items',
            field: 'task',
            records: [{ label: 'Reproduce' }, { label: 'Write a failing test' }],
          },
        ],
      },
    ],
  })
)

/** @public */
export type RecordTemplate = Schema.Schema.Type<typeof RecordTemplateSchema>

export const RecordTemplatesSchema = Schema.Array(RecordTemplateSchema).pipe(
  Schema.annotate({
    title: 'Record Templates',
    description:
      "Named starting points for new records of this table. Template values are the app author's and are written whatever the creator may write; the create's own fields are judged by her permissions.",
  })
)

/** @public */
export type RecordTemplates = Schema.Schema.Type<typeof RecordTemplatesSchema>
