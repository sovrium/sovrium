/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `continueOnItemError` description parity across every action that declares it.
 *
 * Four actions iterate a collection and let the config say what happens when
 * one element fails: `record/batchCreate`, `record/batchUpdate`,
 * `record/batchUpsert` and `loop/each`. They share one semantic — *keep going,
 * default false* — and one verbatim description string, which is what a config
 * author reads in an editor tooltip and in the published JSON Schema.
 *
 * Four independently-editable copies of one sentence is exactly the shape that
 * lets a drift start as a one-word edit to a single file that no reviewer reads
 * as a behavioural claim.
 *
 * So the assertion is deliberately about the WORDS, not the semantics: it
 * cannot check that four handlers behave alike (that is what the specs do), but
 * it can refuse to let the four PROMISES drift apart silently. Changing the
 * contract stays possible — it just has to be done in all four places at once,
 * which is the point.
 *
 * ── Read from the published JSON Schema, not the source ─────────────────────
 *
 * The descriptions are recovered from `generateAppJsonSchema()` rather than by
 * grepping the four `.ts` files, because the JSON Schema is the artefact a
 * config author actually consumes. An annotation that never reaches the
 * published contract (dropped by a refinement, erased by a duplicate
 * `identifier`) is a defect this guard should notice, and a source grep would
 * report it as green.
 */

import { describe, expect, test } from 'bun:test'
import { generateAppJsonSchema } from '@/domain/models/app/app-json-schema'

type JsonNode = Record<string, unknown>

/**
 * Every `$defs` entry declaring a `props.continueOnItemError`, mapped to that
 * property's published `description`.
 *
 * Discovered by scanning all definitions rather than by looking up four known
 * names, so a FIFTH action gaining the option is caught by the anti-vacuity
 * assertion below instead of silently escaping the parity check.
 */
/**
 * The published `description` of one property node.
 *
 * Effect 4 publishes `Schema.optional(X)` as `anyOf: [X, { type: 'null' }]`
 * rather than as a flat node, so the annotation sits one level down on the
 * non-null branch. Reading only the top level would return `undefined`, and the
 * parity assertion would pass vacuously on four identical `undefined`s.
 *
 * So the descent is deliberate and narrow: the node itself, else the first
 * `anyOf`/`oneOf` branch that carries a description. The anti-vacuity test
 * below is what keeps this reader honest if the shape moves.
 */
const descriptionOf = (node: JsonNode): string | undefined => {
  const direct = node['description']
  if (typeof direct === 'string') return direct

  const branches = (node['anyOf'] ?? node['oneOf']) as readonly JsonNode[] | undefined
  if (!Array.isArray(branches)) return undefined

  const described = branches.find((branch) => typeof branch?.['description'] === 'string')
  return described?.['description'] as string | undefined
}

const publishedDescriptions = (): ReadonlyMap<string, string | undefined> => {
  const defs = generateAppJsonSchema()['$defs'] as Record<string, JsonNode>
  const found = new Map<string, string | undefined>()

  Object.entries(defs).forEach(([name, def]) => {
    const props = (def?.['properties'] as JsonNode | undefined)?.['props'] as JsonNode | undefined
    const flag = (props?.['properties'] as JsonNode | undefined)?.['continueOnItemError'] as
      JsonNode | undefined
    if (flag === undefined) return
    found.set(name, descriptionOf(flag))
  })

  return found
}

describe('continueOnItemError description parity', () => {
  test('every action declaring the option describes it identically', () => {
    const descriptions = publishedDescriptions()

    // Grouped by description so a failure names the ODD ONE OUT rather than
    // just reporting "not all equal" — the offender is the actionable part.
    const byDescription = new Map<string | undefined, string[]>()
    descriptions.forEach((description, action) => {
      byDescription.set(description, [...(byDescription.get(description) ?? []), action])
    })

    const wordings = [...byDescription.entries()]
      .map(([description, actions]) => ({ description, actions: actions.sort() }))
      .sort((a, b) => b.actions.length - a.actions.length)

    // Everything outside the most-common wording, named. Reported as
    // `action: text` rather than as a bare count so the failure says which file
    // to open and what it now claims — a "expected 1, received 2" tells the
    // reader only that something moved.
    const drifted = wordings
      .slice(1)
      .flatMap(({ description, actions }) => actions.map((action) => `${action}: ${description}`))

    expect(drifted).toEqual([])
  })

  test('the shared wording still states the default', () => {
    const [description] = [...new Set(publishedDescriptions().values())]

    // The parity test above is satisfied by four identically WRONG strings.
    // `default: false` is the load-bearing half of the promise, so it is pinned
    // separately.
    expect(description).toContain('default: false')
  })

  test('all four declaring actions were actually found (guards against a silent zero)', () => {
    const actions = [...publishedDescriptions().keys()].sort()

    // Without this, a walker that stops matching — or a `$def` erased by an
    // identifier collision — collapses the map to zero or one entry and makes
    // the parity assertion pass vacuously.
    expect(actions).toEqual([
      'LoopEachAction',
      'RecordBatchCreateAction',
      'RecordBatchUpdateAction',
      'RecordBatchUpsertAction',
    ])
  })
})
