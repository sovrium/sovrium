#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Make the label set of the GitHub repository equal the declared taxonomy.
 *
 * Usage:
 *   bun run issues:sync-labels                 # dry run: prints the plan, writes nothing
 *   bun run issues:sync-labels -- --apply      # creates, renames and edits labels
 *   bun run issues:sync-labels -- --apply --prune
 *                                              # ...and deletes every undeclared label
 *
 * The declared set is `.github/labels.yml`.
 *
 * A legacy label whose `legacyMap` entry names exactly one target label is
 * RENAMED to it rather than created afresh, so every issue already carrying
 * it keeps it. Deletion only ever happens with `--prune`, which belongs after
 * the issue cleanup: a deleted label is gone from every issue at once.
 *
 * An ARCHIVED label (the `archived:` section) is history: the
 * sync never creates, edits or deletes it, `--prune` included, and never lists
 * it as undeclared. It is kept exactly as the tracker holds it.
 *
 * ADR: `docs/architecture/decisions/048-github-issue-taxonomy.md`.
 */

import * as Effect from 'effect/Effect'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { ghJson, ghOk, liveGh, type GhError, type GhRunner } from '../lib/github-cli'
import {
  declaredLabels,
  oneTargetLegacyEntries,
  loadTaxonomy,
  trackerProblem,
  type DeclaredLabel,
  type Taxonomy,
} from '../lib/issue-taxonomy'

export interface ExistingLabel {
  readonly name: string
  readonly color: string
  readonly description: string
}

export type LabelOp =
  | { readonly kind: 'create'; readonly label: DeclaredLabel }
  | { readonly kind: 'rename'; readonly from: string; readonly label: DeclaredLabel }
  | { readonly kind: 'edit'; readonly label: DeclaredLabel }
  | { readonly kind: 'delete'; readonly name: string }

const key = (name: string): string => name.toLowerCase()

/** Legacy label → the one label it becomes, for entries that name exactly one. */
export const renameTargets = (taxonomy: Taxonomy): ReadonlyMap<string, string> =>
  new Map(oneTargetLegacyEntries(taxonomy).map(({ legacy, target }) => [key(legacy), target]))

/**
 * The operations that turn `existing` into the declared set. Pure.
 * GitHub compares label names case-insensitively, and so does this.
 */
export const planLabelSync = (
  taxonomy: Taxonomy,
  existing: readonly ExistingLabel[],
  options: { readonly prune: boolean }
): readonly LabelOp[] => {
  const archived = new Set(taxonomy.archived.map((l) => key(l.name)))
  const declared = declaredLabels(taxonomy).filter((l) => !archived.has(key(l.name)))
  const present = new Map(existing.map((label) => [key(label.name), label]))
  const renames = renameTargets(taxonomy)
  const renamedFrom = new Map<string, string>()
  for (const [legacy, target] of renames) {
    const old = present.get(legacy)
    if (old !== undefined && !present.has(key(target))) renamedFrom.set(key(target), old.name)
  }

  const upserts = declared.flatMap((label): readonly LabelOp[] => {
    const from = renamedFrom.get(key(label.name))
    if (from !== undefined) return [{ kind: 'rename', from, label }]
    const current = present.get(key(label.name))
    if (current === undefined) return [{ kind: 'create', label }]
    const same =
      current.color.toLowerCase() === label.color.toLowerCase() &&
      current.description === label.description &&
      current.name === label.name
    return same ? [] : [{ kind: 'edit', label }]
  })

  if (!options.prune) return upserts
  const keep = new Set([
    ...declared.map((l) => key(l.name)),
    ...[...renamedFrom.values()].map(key),
    ...archived,
  ])
  const deletes = existing
    .filter((label) => !keep.has(key(label.name)))
    .map((label): LabelOp => ({ kind: 'delete', name: label.name }))
  return [...upserts, ...deletes]
}

/** The undeclared labels a sync WITHOUT `--prune` leaves in place; archived ones are declared. Pure. */
export const undeclaredLabels = (
  taxonomy: Taxonomy,
  existing: readonly ExistingLabel[]
): readonly string[] => {
  const declared = new Set(
    [...declaredLabels(taxonomy), ...taxonomy.archived].map((l) => key(l.name))
  )
  const renames = renameTargets(taxonomy)
  return existing
    .filter((l) => !declared.has(key(l.name)) && !renames.has(key(l.name)))
    .map((l) => l.name)
}

/** The archived labels the tracker actually carries, by name. Pure. */
export const keptArchivedLabels = (
  existing: readonly ExistingLabel[],
  archivedSet: readonly DeclaredLabel[]
): readonly string[] => {
  const archived = new Set(archivedSet.map((l) => key(l.name)))
  return existing.filter((l) => archived.has(key(l.name))).map((l) => l.name)
}

export const describeOp = (op: LabelOp): string => {
  switch (op.kind) {
    case 'create':
      return `create  ${op.label.name}  #${op.label.color}  ${op.label.description}`
    case 'rename':
      return `rename  ${op.from} -> ${op.label.name}  (issues keep it)`
    case 'edit':
      return `edit    ${op.label.name}  #${op.label.color}  ${op.label.description}`
    case 'delete':
      return `delete  ${op.name}`
  }
}

/** The `gh` argv that performs one operation. Pure. */
export const opArgs = (repo: string, op: LabelOp): readonly string[] => {
  switch (op.kind) {
    case 'create':
      return [
        'label',
        'create',
        op.label.name,
        '--repo',
        repo,
        '--color',
        op.label.color,
        '--description',
        op.label.description,
      ]
    case 'rename':
      return [
        'label',
        'edit',
        op.from,
        '--repo',
        repo,
        '--name',
        op.label.name,
        '--color',
        op.label.color,
        '--description',
        op.label.description,
      ]
    case 'edit':
      return [
        'label',
        'edit',
        op.label.name,
        '--repo',
        repo,
        '--color',
        op.label.color,
        '--description',
        op.label.description,
      ]
    case 'delete':
      return ['label', 'delete', op.name, '--repo', repo, '--yes']
  }
}

export const fetchLabels = (
  gh: GhRunner,
  repo: string
): Effect.Effect<readonly ExistingLabel[], GhError> =>
  ghJson<readonly ExistingLabel[]>(gh, [
    'label',
    'list',
    '--repo',
    repo,
    '--limit',
    '1000',
    '--json',
    'name,color,description',
  ])

export interface SyncOptions {
  readonly apply: boolean
  readonly prune: boolean
}

/** Read, plan, and (only with `apply`) execute. Returns the plan. */
export const syncLabels = (
  gh: GhRunner,
  taxonomy: Taxonomy,
  options: SyncOptions
): Effect.Effect<readonly LabelOp[], GhError> =>
  Effect.gen(function* () {
    const existing = yield* fetchLabels(gh, taxonomy.repository)
    const plan = planLabelSync(taxonomy, existing, { prune: options.prune })
    if (options.apply) {
      for (const op of plan) yield* ghOk(gh, opArgs(taxonomy.repository, op))
    }
    return plan
  })

const fail = (message: string): never => {
  printStderr(`Error: ${message}`)
  process.exit(1)
}

const report = (repo: string, apply: boolean, plan: readonly LabelOp[]): void => {
  const mode = apply ? 'applied' : 'dry run, nothing written'
  console.log(`Label sync for ${repo} (${mode}): ${plan.length} operation(s)`)
  for (const op of plan) console.log(`  ${describeOp(op)}`)
}

const leftInPlace = (left: readonly string[]): void => {
  if (left.length > 0)
    console.log(
      `  ${left.length} undeclared label(s) left in place (use --prune): ${left.join(', ')}`
    )
}

const archivedKept = (kept: readonly string[]): void => {
  if (kept.length > 0)
    console.log(`  ${kept.length} archived label(s) kept untouched: ${kept.join(', ')}`)
}

if (import.meta.main) {
  const argv = process.argv.slice(2)
  const args = new Set(argv)
  const options: SyncOptions = { apply: args.has('--apply'), prune: args.has('--prune') }
  const trackerIndex = argv.indexOf('--tracker')
  const problem = trackerProblem(trackerIndex === -1 ? undefined : (argv[trackerIndex + 1] ?? ''))
  if (problem !== null) fail(problem)
  const taxonomy = loadTaxonomy()
  const result = await Effect.runPromise(Effect.result(syncLabels(liveGh, taxonomy, options)))
  if (result._tag === 'Failure') fail(result.failure.message)
  const plan = result._tag === 'Success' ? result.success : []
  report(taxonomy.repository, options.apply, plan)
  const existing = await Effect.runPromise(fetchLabels(liveGh, taxonomy.repository))
  if (!options.prune) leftInPlace(undeclaredLabels(taxonomy, existing))
  archivedKept(keptArchivedLabels(existing, taxonomy.archived))
  if (!options.apply && plan.length > 0) console.log('Re-run with --apply to perform it.')
}
