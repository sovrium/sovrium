/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The formulas whose own read grant promises more than their inputs allow,
 * found from the schema alone.
 *
 * A formula is left out for a reader who may not read every field it reads:
 * a plain field of its table her field rules keep from her
 * ({@link formulaInputsOf}), or the value a `lookup`, `rollup` or `count` is
 * built from ({@link relatedValuesRefusedTo}) — whatever the formula's own
 * field grant says. An author who writes `{ field: availability, read: all }` has declared
 * a column everyone is meant to see, and that some of them never receive.
 * This service names those formulas, the input that narrows them and who is
 * left without them, so `sovrium validate` can say so before users do.
 *
 * Readers asked: the visitor who is not signed in, and the built-in and custom
 * roles less the admin-equivalent ones (never refused). A reader the formula's
 * own grant already refuses is not named: the formula is hidden from them
 * anyway.
 */

import { declaresFieldRuleFor, isFieldReadableByOwnRule } from './field-read-filter-service'
import { formulaInputsOf } from './formula-read-set-service'
import { judgedRoles } from './lookup-empty-read-service'
import { relatedValueLinksOf, relatedValuesRefusedTo, type LookupLink } from './lookup-link-service'
import { mayReadRelatedTable, type RelatedReader } from './related-field-read-service'
import type { App, Table } from '@/domain/models/app'

/** The visitor who is not signed in, as the records API asks for her. */
const VISITOR: RelatedReader = { role: '', signedOut: true }

/** The formula fields of `table` that carry an entry of their own in `permissions.fields`. */
const grantedFormulas = (
  app: App,
  table: Table
): readonly { readonly name: string; readonly formula: string }[] =>
  table.fields.flatMap((field) => {
    const { formula } = field as { readonly formula?: unknown }
    return field.type === 'formula' &&
      typeof formula === 'string' &&
      declaresFieldRuleFor(app, table.name, field.name)
      ? [{ name: field.name, formula }]
      : []
  })

/**
 * The related values the formula field `name` is built from: the lookups,
 * rollups and counts in its read set, directly or through another formula of
 * the table ({@link formulaInputsOf}).
 */
const inputsOf = (
  table: Table,
  links: ReadonlyMap<string, LookupLink>,
  name: string
): readonly LookupLink[] =>
  [...formulaInputsOf(table, name)].flatMap((input) => {
    const link = links.get(input)
    return link === undefined ? [] : [link]
  })

const quoted = (names: readonly string[]): string => names.map((name) => `"${name}"`).join(', ')

/** `visitors`, `role "x"` or `roles "x", "y"`, joined by `and`. */
const whoOf = (readers: readonly RelatedReader[]): string => {
  const roles = readers.filter((reader) => !reader.signedOut).map((reader) => reader.role)
  const parts = [
    ...(readers.some((reader) => reader.signedOut) ? ['visitors'] : []),
    ...(roles.length === 0 ? [] : [`${roles.length === 1 ? 'role' : 'roles'} ${quoted(roles)}`]),
  ]
  return parts.join(' and ')
}

/** The inputs a notice names: a related value with its table, or a plain field. */
type NarrowingInput =
  | { readonly kind: 'related'; readonly link: LookupLink }
  | { readonly kind: 'plain'; readonly name: string }

const inputPhrase = (input: NarrowingInput): string =>
  input.kind === 'related'
    ? `"${input.link.lookup}", built from table "${input.link.relatedTable.name}",`
    : `"${input.name}"`

const noticeFor = (
  table: Table,
  formula: string,
  inputs: readonly NarrowingInput[],
  withheld: readonly RelatedReader[]
): string =>
  `Formula "${formula}" on table "${table.name}" has a read grant of its own, but it reads ${inputs.map(inputPhrase).join(' and ')} which ${whoOf(withheld)} may not read: it is left out for them.`

/** Does the formula's OWN grant admit `reader` (the table, then its own field rule)? */
const ownGrantAdmits = (app: App, reader: RelatedReader, table: Table, name: string): boolean =>
  mayReadRelatedTable(app, reader, table.name) &&
  isFieldReadableByOwnRule(
    app,
    table.name,
    { role: reader.role, groups: reader.groups ?? [] },
    name
  )

/** The plain fields `formula` reads that `reader`'s field rules keep from her. */
const plainInputsRefused = (
  app: App,
  table: Table,
  reader: RelatedReader,
  formula: string
): readonly string[] =>
  [...formulaInputsOf(table, formula)].filter(
    (input) =>
      !isFieldReadableByOwnRule(
        app,
        table.name,
        { role: reader.role, groups: reader.groups ?? [] },
        input
      )
  )

/**
 * The readers a schema notice asks about: the visitor first, then the judged
 * roles by name. None for an app without `auth`, whose one reader holds what
 * each table opens with `all` and has no role to be narrowed for.
 */
export const noticeReadersOf = (app: App): readonly RelatedReader[] =>
  app.auth === undefined
    ? []
    : [VISITOR, ...judgedRoles(app).map((role) => ({ role, signedOut: false }))]

/** Who a formula is withheld from, among the readers its own grant admits, and why. */
interface Withholding {
  readonly withheld: readonly RelatedReader[]
  /** The plain fields and related values that withhold it, each in the table's order. */
  readonly plain: readonly string[]
  readonly related: readonly LookupLink[]
}

/**
 * The readers `name`'s own grant admits that its inputs leave it out for,
 * with the inputs that do: a plain field her field rules keep from her, or a
 * related value she may not see. `undefined` when it is left out for none.
 */
const withholdingOf = (
  app: App,
  table: Table,
  name: string,
  context: {
    readonly refusedTo: readonly (readonly [RelatedReader, ReadonlySet<string>])[]
    readonly links: ReadonlyMap<string, LookupLink>
  }
): Withholding | undefined => {
  const admitted = context.refusedTo.filter(([reader]) => ownGrantAdmits(app, reader, table, name))
  const plain = admitted.map(
    ([reader]) => [reader, plainInputsRefused(app, table, reader, name)] as const
  )
  const withheld = admitted.filter(
    ([, refused], index) => refused.has(name) || (plain[index]?.[1].length ?? 0) > 0
  )
  if (withheld.length === 0) return undefined
  const plainNames = table.fields
    .map((field) => field.name)
    .filter((field) => plain.some(([, names]) => names.includes(field)))
  const related = inputsOf(table, context.links, name).filter((link) =>
    withheld.some(([, refused]) => refused.has(link.lookup))
  )
  return plainNames.length === 0 && related.length === 0
    ? undefined
    : { withheld: withheld.map(([reader]) => reader), plain: plainNames, related }
}

/** Each table's readers with the related values refused to each, and its related-value links. */
const tableContext = (app: App, table: Table) => ({
  refusedTo: noticeReadersOf(app).map(
    (reader) => [reader, relatedValuesRefusedTo(app, table.name, reader)] as const
  ),
  links: new Map(relatedValueLinksOf(app, table.name).map((link) => [link.lookup, link])),
})

/**
 * One notice per formula with an explicit `permissions.fields` entry that a
 * field it reads — a plain field of its table, or a related value — leaves out
 * for at least one reader that entry admits (notice N2). Tables and formulas in
 * declaration order; the visitor first, then roles by name; plain fields
 * before related values, each in table order. Empty for an app without `auth`.
 */
export const narrowedFormulaGrantNotices = (app: App): readonly string[] =>
  (app.tables ?? []).flatMap((table) => {
    const formulas = grantedFormulas(app, table)
    if (formulas.length === 0) return []
    const context = tableContext(app, table)
    return formulas.flatMap(({ name }) => {
      const found = withholdingOf(app, table, name, context)
      if (found === undefined) return []
      const inputs: readonly NarrowingInput[] = [
        ...found.plain.map((plainName) => ({ kind: 'plain' as const, name: plainName })),
        ...found.related.map((link) => ({ kind: 'related' as const, link })),
      ]
      return [noticeFor(table, name, inputs, found.withheld)]
    })
  })

/**
 * One notice per formula WITHOUT a `permissions.fields` entry of its own that
 * a field it reads leaves out for a reader of its table (notice N2b): a plain
 * field, or a `lookup`, `rollup` or `count` of the table. It names who, and
 * the first such field in the table's order. A formula with an entry
 * of its own gets {@link narrowedFormulaGrantNotices} instead. Tables and
 * formulas in declaration order. Empty for an app without `auth`.
 */
export const withheldFormulaNotices = (app: App): readonly string[] =>
  (app.tables ?? []).flatMap((table) => {
    const granted = new Set(grantedFormulas(app, table).map((formula) => formula.name))
    const formulas = table.fields.filter(
      (field) => field.type === 'formula' && !granted.has(field.name)
    )
    if (formulas.length === 0) return []
    const context = tableContext(app, table)
    return formulas.flatMap((field) => {
      const found = withholdingOf(app, table, field.name, context)
      if (found === undefined) return []
      // The first field of the table, in its order, that withholds it: a
      // plain field, or a lookup, rollup or count it is built from.
      const withholding = new Set([...found.plain, ...found.related.map((link) => link.lookup)])
      const input = table.fields.map((each) => each.name).find((name) => withholding.has(name))
      return input === undefined
        ? []
        : [
            `Formula field '${field.name}' of table '${table.name}' is left out for ${whoOf(found.withheld)}, who may not read '${input}', which it reads.`,
          ]
    })
  })
