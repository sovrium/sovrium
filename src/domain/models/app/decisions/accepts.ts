/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `decisions[].accepts` — the permission findings a decision answers.
 *
 * ─── WHY A DECISION, AND NOT A KEY ON THE RESOURCE ─────────────────────────
 *
 * The operator console reports two permission shapes as findings: a resource
 * that accepts writes from callers who are not signed in (`public-write`), and
 * a resource that carries data and is readable by everyone or by every
 * signed-in account (`open-rung-read`). Both are sometimes exactly what the
 * business wants: a quote form open to the public, a price list every customer
 * may read. Saying so is a statement about the app's access model, written by
 * its author, so it lives in the config (the console stays read-only).
 *
 * It lives on a decision rather than on the resource because accepting an
 * exposure is a decision: it has a reason, people who took it, and a day, and
 * the register already holds all three. A key on the table would need a second
 * `reason` field, and could not reach the forms, pages and buckets a
 * `public-write` finding also names.
 *
 * ─── RESOLVED, UNLIKE `touches` ────────────────────────────────────────────
 *
 * `touches` is display text and is never dereferenced. An acceptance IS: the
 * console matches it against the findings it raises. A mismatch is a warning
 * (`sovrium validate`), never a refusal, for the reason `touches` is never
 * cross-checked: a register is honest about history, and an exposure that was
 * closed after it was accepted must not stop the app from starting. Only an
 * `accepted` decision accepts anything; a proposed or superseded one is read
 * and shown, never applied.
 */

import { Schema } from 'effect'

/** The finding kinds a decision can accept: the two that describe a permission choice. */
export const ACCEPTABLE_FINDING_KINDS = ['public-write', 'open-rung-read'] as const

/** One acceptable finding kind. */
export const AcceptableFindingKindSchema = Schema.Literals([...ACCEPTABLE_FINDING_KINDS]).annotate({
  identifier: 'AcceptableFindingKind',
  title: 'Acceptable Finding Kind',
  description:
    'The permission finding accepted: public-write (a resource that accepts writes from callers who are not signed in) or open-rung-read (a resource carrying data that everyone, or every signed-in account, may read)',
})

/** @public */
export type AcceptableFindingKind = Schema.Schema.Type<typeof AcceptableFindingKindSchema>

/** The resource kinds an acceptance can name, in the order the console lists them. */
export const ACCEPTANCE_RESOURCES = ['table', 'form', 'page', 'bucket'] as const

/** @public */
export type AcceptanceResource = (typeof ACCEPTANCE_RESOURCES)[number]

/** A resource name, as declared under its own top-level array. */
const resourceName = (resource: AcceptanceResource, example: string) =>
  Schema.String.pipe(
    Schema.annotate({
      description: `The name of the ${resource} the finding is about, as declared in ${resource}s[].name`,
      examples: [example],
    }),
    Schema.check(Schema.isMinLength(1))
  )

/**
 * One finding accepted by a decision: its kind, and exactly one resource it is
 * about, named under the key of that resource's kind.
 */
export const DecisionAcceptanceSchema = Schema.Union([
  Schema.Struct({
    finding: AcceptableFindingKindSchema,
    table: resourceName('table', 'price-list'),
  }),
  Schema.Struct({
    finding: AcceptableFindingKindSchema,
    form: resourceName('form', 'quote-request'),
  }),
  Schema.Struct({ finding: AcceptableFindingKindSchema, page: resourceName('page', 'pricing') }),
  Schema.Struct({
    finding: AcceptableFindingKindSchema,
    bucket: resourceName('bucket', 'brochures'),
  }),
]).annotate({
  identifier: 'DecisionAcceptance',
  title: 'Decision Acceptance',
  description:
    'One permission finding this decision accepts: the finding kind and the resource it is about, named under table, form, page or bucket',
  examples: [{ finding: 'public-write', form: 'quote-request' }],
})

/** @public */
export type DecisionAcceptance = Schema.Schema.Type<typeof DecisionAcceptanceSchema>

/** The field `decisions[]` carries: the findings the decision accepts. */
export const DecisionAcceptsSchema = Schema.Array(DecisionAcceptanceSchema).annotate({
  description:
    'The permission findings this decision accepts. While the decision is accepted, the operator console lists each matching finding as accepted, with a link to this record, and leaves it out of the count of findings to review. A proposed or superseded decision accepts nothing',
  examples: [[{ finding: 'public-write', form: 'quote-request' }]],
})
