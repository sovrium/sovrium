/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a name sent to `rename_label` means: a kind of thing, a detail or a
 * page; and the refusals of a name the app has nowhere, or in several places.
 */

import { nearestBusinessNames } from '@/domain/kernel/matching/business-name-match'
import {
  entitiesNamed,
  resolveEntity,
  resolveField,
  screensNamed,
  type AppParts,
  type EntityPart,
  type FieldPart,
} from './edit-operation-app-parts-service'
import { listWords, refuse, type EditPlan } from './edit-operation-plan-service'
import { holdsName } from './edit-operation-said-name-service'
import type { ScreenPart } from './edit-operation-screen-parts-service'
import type { RenameLabelArguments } from '@/domain/models/api/config'

/** One thing a rename may mean. */
export type RenameTarget =
  | { readonly kind: 'entity'; readonly entity: EntityPart }
  | { readonly kind: 'field'; readonly entity: EntityPart; readonly field: FieldPart }
  | { readonly kind: 'page'; readonly page: ScreenPart }

const targetName = (target: RenameTarget): string =>
  target.kind === 'entity'
    ? target.entity.display
    : target.kind === 'page'
      ? target.page.display
      : `${target.field.display} in ${target.entity.display}`

/** What a name means within the kind of thing said in `in`: a detail of it, else the kind itself. */
export const targetsWithin = (
  parts: AppParts,
  scope: EntityPart,
  from: string
): readonly RenameTarget[] => {
  const field = resolveField(scope, from)
  if (field !== undefined) return [{ kind: 'field', entity: scope, field }]
  return entitiesNamed({ ...parts, entities: [scope] }, from).map((entity) => ({
    kind: 'entity',
    entity,
  }))
}

/**
 * What a name means: the kind of thing called so, whose details named after it
 * follow; else each detail; else a page, by a word only a menu or a title shows.
 */
export const renameTargets = (parts: AppParts, from: string): readonly RenameTarget[] => {
  const entities = entitiesNamed(parts, from)
  if (entities.length > 0) return entities.map((entity) => ({ kind: 'entity', entity }))
  const fields = parts.entities.flatMap((entity) => {
    const field = resolveField(entity, from)
    return field === undefined ? [] : [{ kind: 'field' as const, entity, field }]
  })
  if (fields.length > 0) return fields
  return screensNamed(parts.pages, from)
    .slice(0, 1)
    .map((page) => ({ kind: 'page', page }))
}

/** Every name a rename may have meant. */
const namesOffered = (parts: AppParts): readonly string[] => [
  ...parts.entities.map((entity) => entity.display),
  ...parts.entities.flatMap((entity) => entity.fields.map((field) => field.display)),
  ...parts.pages.map((page) => page.display),
]

/**
 * The one name the app has (a kind of thing or a detail, within `in` when it
 * is sent) whose words `from` holds whole, as Room in "column room"; none
 * when no name or several do. It is offered, never renamed unasked.
 */
const heldName = (parts: AppParts, args: RenameLabelArguments): string | undefined => {
  const scope = args.in === undefined ? undefined : resolveEntity(parts, args.in)
  const entities = scope === undefined ? parts.entities : 'entity' in scope ? [scope.entity] : []
  const names = new Set(
    entities.flatMap((entity) => [entity.display, ...entity.fields.map((field) => field.display)])
  )
  const held = [...names].filter((name) => holdsName(args.from, name))
  return held.length === 1 ? held[0] : undefined
}

/** The refusal of a name the app has nowhere: the nearest ones, or the call with the one it holds. */
export const unknownName = (parts: AppParts, args: RenameLabelArguments): EditPlan => {
  const near = nearestBusinessNames(args.from, namesOffered(parts))
  const held = near.length > 0 ? undefined : heldName(parts, args)
  if (held !== undefined) {
    const call = JSON.stringify({
      from: held,
      to: args.to,
      ...(args.in === undefined ? {} : { in: args.in }),
    })
    return refuse(
      'unknown-name',
      `Nothing in this app is called "${args.from}". Did you mean ${held}? Call rename_label as in ${call}. Nothing was changed.`,
      [held]
    )
  }
  const hint = near.length > 0 ? ` Did you mean ${near[0] ?? ''}?` : ''
  return refuse('unknown-name', `Nothing in this app is called "${args.from}".${hint}`, near)
}

/** The refusal of a word that names several things: each, and the call that says which. */
export const severalNamed = (from: string, targets: readonly RenameTarget[]): EditPlan => {
  const named = targets.map(targetName)
  const [first] = targets
  const scope = first === undefined || first.kind === 'page' ? '' : first.entity.display
  return refuse(
    'ambiguous-name',
    `"${from}" names ${listWords(named)}. Say which with "in", for example in: "${scope}". Nothing was changed.`,
    named
  )
}
