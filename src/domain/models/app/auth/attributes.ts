/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * Values declared on each account (`auth.attributes`).
 *
 * An administrator sets them per account; a row rule and a page data source's
 * filter read them as `$currentUser.attributes.<name>`. The person herself
 * cannot set them, and a rule comparing a field with a value the account does
 * not hold admits no row.
 *
 * Checked here: each attribute's name and type, the options of a
 * `single-select`, and that no name is declared twice. Checked against the rest
 * of the app: that every attribute a rule or a filter names is declared.
 */

/** A lowercase identifier, so `$currentUser.attributes.<name>` reads it unambiguously. */
const ATTRIBUTE_NAME_PATTERN = /^[a-z][a-z0-9_]{0,62}$/

const attributeName = Schema.String.pipe(
  Schema.annotate({
    description:
      'The name the value is read by, as `$currentUser.attributes.<name>`: a lowercase letter, then lowercase letters, digits and underscores.',
    examples: ['region', 'cost_centre'],
  }),
  Schema.check(
    Schema.makeFilter((value: string) =>
      ATTRIBUTE_NAME_PATTERN.test(value)
        ? true
        : `auth.attributes: ${JSON.stringify(value)} is not an attribute name. Start with a lowercase letter, then use lowercase letters, digits and underscores.`
    )
  )
)

const attributeLabel = Schema.optional(
  Schema.String.pipe(
    Schema.annotate({
      description: 'What the value is called where an administrator reads it.',
      examples: ['Region'],
    }),
    Schema.check(Schema.isMinLength(1))
  )
)

const typeDescription =
  'What the value holds: a line of text, a number, true or false, or one of a list of options.'

const ScalarAttributeSchema = Schema.Struct({
  name: attributeName,
  type: Schema.Literals(['single-line-text', 'number', 'boolean']).annotate({
    description: typeDescription,
  }),
  label: attributeLabel,
})

const SelectAttributeSchema = Schema.Struct({
  name: attributeName,
  type: Schema.Literal('single-select').annotate({ description: typeDescription }),
  options: Schema.Array(
    Schema.String.pipe(
      Schema.annotate({ description: 'One value the attribute may hold.' }),
      Schema.check(Schema.isMinLength(1))
    )
  ).pipe(
    Schema.annotate({ description: 'The values the attribute may hold.' }),
    Schema.check(
      Schema.makeFilter((options: readonly string[]) =>
        options.length > 0
          ? true
          : 'auth.attributes: a single-select attribute lists no option. List the values it may hold.'
      )
    )
  ),
  label: attributeLabel,
})

export const AuthAttributeSchema = Schema.Union([
  ScalarAttributeSchema,
  SelectAttributeSchema,
]).pipe(
  Schema.annotate({
    title: 'Account Attribute',
    description:
      'One value every account may hold, set by an administrator and read by row rules and page filters.',
  })
)

/** @public */
export type AuthAttribute = Schema.Schema.Type<typeof AuthAttributeSchema>

export const AuthAttributesSchema = Schema.Array(AuthAttributeSchema).pipe(
  Schema.annotate({
    title: 'Account Attributes',
    description:
      'Values declared on each account, such as a region or a cost centre. Only an administrator sets them; a row rule or a page filter reads them as `$currentUser.attributes.<name>`, and a rule comparing with a value the account does not hold admits no row.',
    examples: [[{ name: 'region', type: 'single-select', options: ['north', 'south'] }]],
  }),
  Schema.check(
    Schema.makeFilter((attributes) => {
      const names = attributes.map((attribute) => attribute.name)
      const repeated = names.find((name, index) => names.indexOf(name) !== index)
      return repeated === undefined
        ? true
        : `auth.attributes declares ${JSON.stringify(repeated)} twice. Declare each attribute once.`
    })
  )
)

/** @public */
export type AuthAttributes = Schema.Schema.Type<typeof AuthAttributesSchema>
