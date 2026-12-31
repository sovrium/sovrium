/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What an import records in `import.yaml`: where each source table went, and
 * each of its fields and choices. Names only, never a value of a record. A
 * decision a person settled is followed and written back without its doubt; one
 * of another source, or of a field this source no longer has, stays as it is.
 */

import { decisionFor } from './match-tables-service'
import type { CanonicalField } from './canonical-base'
import type { ImportDecision } from './import-match-file'
import type { MatchDraft } from './match-draft-service'
import type { FilledTable } from './match-linked-names-service'
import type { TablePlace } from './match-tables-service'

type Pairs = readonly (readonly [string, string])[]

/** Where each source field of one table went, joined ones together in reading order. */
const fieldsOf = (draft: MatchDraft, place: TablePlace): Pairs => {
  const placed = draft.placed.find((one) => one.place.source === place.source)
  if (placed === undefined) {
    const mapped = draft.plan.tables.find((one) => one.source.sourceId === place.source.sourceId)
    return (mapped?.fields ?? []).map((field) => [field.source.name, field.name] as const)
  }
  const { fillings, gained, fields } = placed
  return fields.flatMap((one): Pairs => {
    const { source } = one
    // Taken out of the app: the decision stays, so that the next import knows it was.
    if (one.kind === 'left' && one.removed !== undefined) return [[source.name, one.removed]]
    const added = gained.get(source.sourceId)
    if (added !== undefined) return [[source.name, added]]
    const filling = fillings.find((one) => one.sources.includes(source))
    // The parts of one field are written together, where its first one stands.
    const first = fields.find((one) => filling?.sources.includes(one.source) === true)
    return filling === undefined || first?.source !== source
      ? []
      : filling.sources.map((one) => [one.name, filling.target.name] as const)
  })
}

const choicesOf = (table: FilledTable | undefined, fields: readonly CanonicalField[]) =>
  fields.flatMap((field) => {
    const plan = table?.fitted.choices.get(field.sourceId)
    return plan === undefined || plan.placed.size === 0
      ? []
      : [[field.name, Object.fromEntries(plan.placed)] as const]
  })

/** The entries of an earlier decision about fields this source no longer has. */
const gone = <A>(
  earlier: Readonly<Record<string, A>> | undefined,
  fields: readonly CanonicalField[]
): Readonly<Record<string, A>> => {
  const here = new Set(fields.map((field) => field.name))
  return Object.fromEntries(Object.entries(earlier ?? {}).filter(([name]) => !here.has(name)))
}

/** The column the records of a list are told apart by, when there is one. */
const identifiedByOf = (
  { input }: MatchDraft,
  { source, decision }: TablePlace
): Pick<ImportDecision, 'identifiedBy'> => {
  const column = input.identifiedBy?.get(source.sourceId) ?? decision?.identifiedBy
  return column === undefined ? {} : { identifiedBy: column }
}

const decisionOf = (
  draft: MatchDraft,
  place: TablePlace,
  table: FilledTable | undefined
): ImportDecision => {
  const { source, decision, couldBe } = place
  const choices = {
    ...gone(decision?.choices, source.fields),
    ...Object.fromEntries(choicesOf(table, source.fields)),
  }
  return {
    from: draft.input.from,
    source: source.name,
    ...(source.sourceId === source.name ? {} : { id: source.sourceId }),
    into: place.name,
    ...(couldBe.length === 0 ? {} : { couldBe }),
    ...identifiedByOf(draft, place),
    fields: {
      ...gone(decision?.fields, source.fields),
      ...Object.fromEntries(fieldsOf(draft, place)),
    },
    ...(Object.keys(choices).length === 0 ? {} : { choices }),
  }
}

/** Every decision after this import: the ones of other sources as they were, then this one's. */
export const decisionsOf = (
  draft: MatchDraft,
  tables: readonly FilledTable[]
): readonly ImportDecision[] => {
  const earlier = draft.input.file.decisions ?? []
  const mine = draft.places.map((place) => ({
    place,
    decision: decisionOf(
      draft,
      place,
      tables.find((one) => one.fitted.placed.place.source === place.source)
    ),
  }))
  const replaced = new Map(
    mine.flatMap(({ place, decision }) => {
      const before = decisionFor(earlier, draft.input.from, place.source)
      return before === undefined ? [] : [[before, decision] as const]
    })
  )
  const kept = new Set(replaced.values())
  return [
    ...earlier.map((one) => replaced.get(one) ?? one),
    ...mine.filter(({ decision }) => !kept.has(decision)).map(({ decision }) => decision),
  ]
}
