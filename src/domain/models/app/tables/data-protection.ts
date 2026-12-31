/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * Rules on the values a table holds (`tables[].dataProtection`).
 *
 * Each rule recognises one kind of sensitive value with a built-in detector
 * that checks the value's own structure (a card number's Luhn digit, an IBAN's
 * mod-97), and either refuses a write holding one (`block`) or keeps it and
 * shows it masked to every reader whose role `revealTo` does not list (`mask`).
 *
 * Checked here: the detector, the action, that `revealTo` sits on a `mask`
 * rule only, and that no list is empty. Checked against the rest of the app:
 * that every covered field exists and is a text field, and every role is
 * declared.
 */

/** The kinds of value a rule recognises. */
export const DATA_PROTECTION_DETECTORS = [
  'card-number',
  'iban',
  'email',
  'phone',
  'fr-nir',
  'us-ssn',
] as const

const DetectorSchema = Schema.Literals(DATA_PROTECTION_DETECTORS).annotate({
  description:
    'What the rule recognises: `card-number` (13 to 19 digits passing the Luhn check), `iban` (passing mod-97), `email`, `phone`, `fr-nir` (a French social-security number with its key) or `us-ssn` (a US social-security number).',
})

const coveredFields = Schema.optional(
  Schema.Array(
    Schema.String.pipe(
      Schema.annotate({ description: 'A text field of the table the rule reads.' }),
      Schema.check(Schema.isMinLength(1))
    )
  ).pipe(
    Schema.annotate({
      description: 'The text fields the rule reads. Omitted: every text field of the table.',
    }),
    Schema.check(
      Schema.makeFilter((fields: readonly string[]) =>
        fields.length > 0
          ? true
          : 'dataProtection: `fields` lists no field. Name the fields the rule reads, or remove the key to cover every text field.'
      )
    )
  )
)

const BlockRuleSchema = Schema.Struct({
  detect: DetectorSchema,
  fields: coveredFields,
  action: Schema.Literal('block').annotate({
    description:
      'What happens to a match: `block` refuses the write that carries it, on every road, without echoing the value; `mask` keeps it and shows it masked to every role `revealTo` does not list.',
  }),
  revealTo: Schema.optional(
    Schema.Unknown.pipe(
      Schema.annotate({ description: 'Not accepted on a `block` rule, which keeps no value.' }),
      Schema.check(
        Schema.makeFilter(
          () =>
            'dataProtection: `revealTo` belongs to a `mask` rule. A `block` rule keeps no value to reveal; remove `revealTo` or make the rule `mask`.'
        )
      )
    )
  ),
})

const MaskRuleSchema = Schema.Struct({
  detect: DetectorSchema,
  fields: coveredFields,
  action: Schema.Literal('mask').annotate({
    description:
      'What happens to a match: `block` refuses the write that carries it, on every road, without echoing the value; `mask` keeps it and shows it masked to every role `revealTo` does not list.',
  }),
  revealTo: Schema.optional(
    Schema.Array(
      Schema.String.pipe(
        Schema.annotate({ description: 'A role that reads the value whole.' }),
        Schema.check(Schema.isMinLength(1))
      )
    ).pipe(
      Schema.annotate({
        description:
          'The roles that read a masked value whole, beside the administrators. Omitted: the administrators only.',
        examples: [['billing']],
      }),
      Schema.check(
        Schema.makeFilter((roles: readonly string[]) =>
          roles.length > 0
            ? true
            : 'dataProtection: `revealTo` lists no role. Name the roles that read the value whole, or remove the key.'
        )
      )
    )
  ),
})

export const DataProtectionRuleSchema = Schema.Union([BlockRuleSchema, MaskRuleSchema]).pipe(
  Schema.annotate({
    title: 'Data Protection Rule',
    description:
      'One kind of sensitive value the table refuses (`block`) or keeps masked (`mask`), recognised by a built-in detector.',
  })
)

/** @public */
export type DataProtectionRule = Schema.Schema.Type<typeof DataProtectionRuleSchema>

export const TableDataProtectionSchema = Schema.Array(DataProtectionRuleSchema).pipe(
  Schema.annotate({
    title: 'Data Protection',
    description:
      'Rules on sensitive values typed into the table: a `block` rule refuses a write holding a card number, an IBAN or a national id on every road, and a `mask` rule shows it with its last four characters only to every reader its `revealTo` does not list.',
    examples: [
      [
        { detect: 'card-number', fields: ['notes'], action: 'block' },
        { detect: 'iban', fields: ['bank_account'], action: 'mask', revealTo: ['billing'] },
      ],
    ],
  })
)

/** @public */
export type TableDataProtection = Schema.Schema.Type<typeof TableDataProtectionSchema>
