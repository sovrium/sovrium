/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Schema, Result } from 'effect'
import {
  messageAsConfigFinding,
  toConfigFindings,
} from '@/domain/kernel/config-parsing/decode-report-format'
import { AppSchema } from '@/domain/models/app'
import {
  buildDecodeIssueReport,
  collectDecodeFindings,
  collectDecodeProblems,
  collectExcessPropertyFindings,
} from './app-excess-property-report'
import type { SchemaIssue } from 'effect'

const NO_REFS: ReadonlyMap<string, string> = new Map()

/**
 * A miniature stand-in for the shape `AppSchema` presents to the reporter: a
 * refined root, an array of refined items, and a discriminated union of structs.
 *
 * Built locally rather than importing `AppSchema` on purpose. These are unit
 * tests of the WALK, and pinning them to the real 89-branch component union
 * would make them fail every time a component gains a property — turning a
 * schema edit into a spurious test failure. The E2E specs
 * (`specs/cli/config-validation.spec.ts`) cover the real schema end to end.
 */
const TextNode = Schema.Struct({
  type: Schema.Literal('text'),
  content: Schema.optional(Schema.String),
  element: Schema.optional(Schema.String),
  responsive: Schema.optional(Schema.String),
})

const ImageNode = Schema.Struct({
  type: Schema.Literal('image'),
  src: Schema.String,
  alt: Schema.optional(Schema.String),
})

const NodeRef = Schema.Struct({ component: Schema.String })

const Page = Schema.Struct({
  path: Schema.String,
  name: Schema.optional(Schema.String),
  components: Schema.optional(Schema.Array(Schema.Union([TextNode, ImageNode, NodeRef]))),
})

const Root = Schema.Struct({
  name: Schema.String,
  pages: Schema.optional(Schema.Array(Page)),
}).pipe(
  Schema.check(
    Schema.makeFilter(() => undefined),
    Schema.makeFilter(() => undefined)
  )
)

/**
 * A second miniature union, reproducing the shape the real field union has and
 * the component union does not: the branch the author meant is wrapped in a
 * `Schema.filter`, so ITS failure is a refinement rather than an excess
 * property. `IntegerFieldSchema`'s `min <= max` rule is the real instance.
 *
 * `FreeformRange` stands in for the catch-all `unknown-field` branch — a struct
 * with no literal discriminant that overlaps on the common keys and could
 * therefore win the union by accident.
 */
const RangedNode = Schema.Struct({
  type: Schema.Literal('ranged'),
  min: Schema.optional(Schema.Finite),
  max: Schema.optional(Schema.Finite),
}).pipe(
  Schema.check(
    Schema.makeFilter((node) =>
      node.min !== undefined && node.max !== undefined && node.min > node.max
        ? 'min cannot be greater than max'
        : undefined
    )
  )
)

const FreeformRange = Schema.Struct({ type: Schema.String })

const RangeRoot = Schema.Struct({
  name: Schema.String,
  ranges: Schema.optional(Schema.Array(Schema.Union([RangedNode, FreeformRange]))),
})

/**
 * A titled, doubly-discriminated union — the shape `RowClickActionSchema` has.
 *
 * The two members pin DIFFERENT discriminant keys (`type` vs `action`), which is
 * what makes a third `type` value prune every candidate before any branch runs,
 * leaving the parser with nothing to say beyond the union's own identifier.
 *
 * `UntitledAction` mirrors it with the titles removed, so the all-or-nothing
 * gate is tested against a schema that differs in NOTHING else.
 */
const NavigateAction = Schema.Struct({
  type: Schema.Literal('navigate'),
  path: Schema.String,
}).annotate({ title: 'Navigate Action' })

const DrawerAction = Schema.Struct({
  action: Schema.Literal('openSheet'),
  component: Schema.String,
}).annotate({ title: 'Open Drawer Action' })

const ActionRoot = Schema.Struct({
  name: Schema.String,
  onRowClick: Schema.optional(
    Schema.Union([NavigateAction, DrawerAction]).annotate({
      identifier: 'RowClickAction',
      title: 'Row Click Action',
    })
  ),
})

const UntitledActionRoot = Schema.Struct({
  name: Schema.String,
  onRowClick: Schema.optional(
    Schema.Union([
      Schema.Struct({ type: Schema.Literal('navigate'), path: Schema.String }),
      Schema.Struct({ action: Schema.Literal('openSheet'), component: Schema.String }),
    ]).annotate({ identifier: 'RowClickAction' })
  ),
})

/** One member titled, one not — the case the "all" in all-or-nothing decides. */
const PartlyTitledActionRoot = Schema.Struct({
  name: Schema.String,
  onRowClick: Schema.optional(
    Schema.Union([
      NavigateAction,
      Schema.Struct({ action: Schema.Literal('openSheet'), component: Schema.String }),
    ]).annotate({ identifier: 'RowClickAction' })
  ),
})

/**
 * The shape the REAL component union has: many members, no titles at all, every
 * one of them pinning a literal under the SAME key.
 *
 * `UntitledActionRoot` above does not reach the discriminant path because its
 * two members disagree on the key (`type` vs `action`). This one agrees, which
 * is what makes the legal-value list exhaustive and therefore printable.
 */
const uniformWidget = (type: string, extra: Record<string, Schema.Top>) =>
  Schema.Struct({ type: Schema.Literal(type), ...extra })

const WidgetRoot = Schema.Struct({
  name: Schema.String,
  widget: Schema.optional(
    Schema.Union([
      uniformWidget('chart', { series: Schema.String }),
      uniformWidget('gauge', { unit: Schema.String }),
      uniformWidget('sparkline', { points: Schema.String }),
    ])
  ),
})

/**
 * Members that pin their literals under DIFFERENT keys — the reachable half of
 * the all-or-nothing gate, mirroring `PartlyTitledActionRoot` for titles.
 *
 * There is no single "accepted values" list to print here: reporting `chart`
 * under `type` would silently drop the `mode: 'ref'` member, which is legal.
 *
 * WHY THIS SHAPE AND NOT "one member pins no literal". That case cannot reach
 * the gate, and not by accident — v4 prunes union candidates BY discriminant, so
 * a member pinning no literal is never prunable, is therefore always entered,
 * and leaves `AnyOf.issues` non-empty. `walkAnyOf` then returns that branch's
 * own (more specific) complaint and never consults the gate at all. Measured for
 * both spellings of "no literal": a `type: Schema.String` member and a member
 * with no `type` key both yield `issues=1`, while this fixture and `WidgetRoot`
 * both yield `issues=0`. The gate's "is a struct with a literal" clause is kept
 * as a defensive guard, but only this clause is exercisable from the parser.
 */
const MixedKeyWidgetRoot = Schema.Struct({
  name: Schema.String,
  widget: Schema.optional(
    Schema.Union([
      uniformWidget('chart', { series: Schema.String }),
      Schema.Struct({ mode: Schema.Literal('ref'), ref: Schema.String }),
    ])
  ),
})

/**
 * A discriminated union sitting BESIDE a sibling that declares no `type` — the
 * real nesting at `pages[0].components[0]`, which is
 * `PageComponent | Component Reference`.
 *
 * This is the fixture for branch selection. Both siblings fail on a bad `type`,
 * and the sibling wins on accidental key overlap unless recognising the
 * discriminant key outranks it. When it does not, the author is told
 * `Unexpected key 'type'` — advice that is false, since `type` is legal on
 * every real widget.
 */
const NestedWidgetRoot = Schema.Struct({
  name: Schema.String,
  widget: Schema.optional(
    Schema.Union([
      Schema.Union([
        uniformWidget('chart', { series: Schema.String }),
        uniformWidget('gauge', { unit: Schema.String }),
      ]),
      // No `type` — so `type` reads as an excess key here, and `label` gives it
      // the key overlap that lets it outscore an unentered sibling.
      Schema.Struct({ ref: Schema.String, label: Schema.optional(Schema.String) }),
    ])
  ),
})

/**
 * `reportInput: true` mirrors what `decodeAppConfigObject` passes in production,
 * and it is not cosmetic: the rejected value is on `Base.input` only under this
 * option. The reporter scores union branches by how much of the written object
 * they recognise, so without it every branch scores zero. The `reportInput` test
 * below pins what that changes.
 */
const decodeIssueWith = (schema: Schema.Top, value: unknown, reportInput = true) => {
  const result = Schema.decodeUnknownResult(schema as never)(value, {
    onExcessProperty: 'error',
    reportInput,
  })
  if (Result.isSuccess(result)) throw new Error('expected the decode to fail')
  return (result.failure as { readonly issue: SchemaIssue.Issue }).issue
}

/** `decodeIssueWith`, but collecting EVERY failure, as the pipeline does. */
const decodeAllIssues = (schema: Schema.Top, value: unknown) => {
  const result = Schema.decodeUnknownResult(schema as never)(value, {
    onExcessProperty: 'error',
    reportInput: true,
    errors: 'all',
  })
  if (Result.isSuccess(result)) throw new Error('expected the decode to fail')
  return (result.failure as { readonly issue: SchemaIssue.Issue }).issue
}

const decodeIssue = (value: unknown) => decodeIssueWith(Root, value)

const pageWith = (component: Record<string, unknown>): unknown => ({
  name: 'app',
  pages: [{ path: '/', name: 'Home', components: [component] }],
})

const rangeWith = (range: Record<string, unknown>) =>
  decodeIssueWith(RangeRoot, { name: 'app', ranges: [range] })

const actionWith = (onRowClick: unknown, schema: Schema.Top = ActionRoot) =>
  decodeIssueWith(schema, { name: 'app', onRowClick })

const widgetWith = (widget: unknown, schema: Schema.Top = WidgetRoot) =>
  decodeIssueWith(schema, { name: 'app', widget })

describe('collectExcessPropertyFindings', () => {
  test('names the property, its path, and the node it appeared on', () => {
    const findings = collectExcessPropertyFindings(
      decodeIssue(pageWith({ type: 'text', content: 'Hello', tag: 'h1' }))
    )

    expect(findings).toHaveLength(1)
    expect(findings[0]?.key).toBe('tag')
    expect(findings[0]?.path).toBe('pages[0].components[0]')
    expect(findings[0]?.nodeLabel).toBe("component type 'text'")
  })

  test('derives the accepted keys from the schema, not from what was written', () => {
    const findings = collectExcessPropertyFindings(
      decodeIssue(pageWith({ type: 'text', content: 'Hello', tag: 'h1' }))
    )

    // `element` and `responsive` appear nowhere in the config, so matching them
    // proves an accepted-key LIST rather than an echo of the author's own keys.
    expect(findings[0]?.accepted).toEqual(['type', 'content', 'element', 'responsive'])
  })

  test('picks the union branch the discriminant names, not a sibling', () => {
    // `NodeRef` also rejects this object (`type` is unexpected on it). Reporting
    // that branch would tell the author to delete the one key they got right.
    const findings = collectExcessPropertyFindings(
      decodeIssue(pageWith({ type: 'image', src: 'a.png', caption: 'x' }))
    )

    expect(findings).toHaveLength(1)
    expect(findings[0]?.key).toBe('caption')
    expect(findings[0]?.nodeLabel).toBe("component type 'image'")
  })

  // The branch the author meant fails a `Schema.filter`, not a property, so its
  // issue tree is `Refinement → Type`: no findings of its own. The discriminant
  // credit extends to refinements, so a sibling that does not even match `type`
  // cannot win the union on incidental key overlap and report a REAL property
  // as unknown.
  //
  // The reporter must stay silent here and let the decoder's own formatter name
  // the rule.
  test('stays silent when the matching branch failed a rule rather than a property', () => {
    const findings = collectExcessPropertyFindings(rangeWith({ type: 'ranged', min: 100, max: 10 }))

    expect(findings).toEqual([])
  })

  test('still names a genuine unknown property on a refinement-wrapped branch', () => {
    // Control for the test above: the silence must come from "this branch has
    // no excess property", not from "refinement-wrapped branches are skipped".
    const findings = collectExcessPropertyFindings(
      rangeWith({ type: 'ranged', min: 1, max: 10, step: 2 })
    )

    expect(findings).toHaveLength(1)
    expect(findings[0]?.key).toBe('step')
    expect(findings[0]?.nodeLabel).toBe("range type 'ranged'")
  })

  test('reports only what the decoder found: one property under errors: first, both under all', () => {
    // The report can only name what the decoder handed it. Under Effect's
    // default `errors: 'first'` a node carrying two typos yields one issue; the
    // pipeline decodes with `errors: 'all'`, and then both are named.
    const value = pageWith({ type: 'text', tag: 'h1', role: 'heading' })
    expect(collectExcessPropertyFindings(decodeIssue(value)).map((f) => f.key)).toEqual(['tag'])
    expect(collectExcessPropertyFindings(decodeAllIssues(Root, value)).map((f) => f.key)).toEqual([
      'tag',
      'role',
    ])
  })

  test('finds nothing when the decode failed for another reason', () => {
    // A missing required field must NOT be swallowed by this module — returning
    // nothing is what makes the caller fall back to the decoder's own formatter.
    expect(collectExcessPropertyFindings(decodeIssue({}))).toEqual([])
    expect(collectExcessPropertyFindings(decodeIssue({ name: 42 }))).toEqual([])
  })

  // Deliberately asserts EQUALITY, not degradation. The rejected value is on
  // `Base.input` only under `reportInput: true`, which branch scoring reads; yet
  // on this schema shape the attribution is the same without it, because the
  // union parser prunes branches whose discriminant literal does not match BEFORE
  // the reporter sees them, so there is usually only one branch left to choose
  // between.
  //
  // Pinned so that if a future Effect release stops pruning, making the score
  // decisive, this fails and the dependency becomes visible.
  test('attributes the same branch with or without reported input, because v4 prunes first', () => {
    const config = pageWith({ type: 'image', src: 'a.png', caption: 'x' })

    const withInput = collectExcessPropertyFindings(decodeIssueWith(Root, config, true))
    const withoutInput = collectExcessPropertyFindings(decodeIssueWith(Root, config, false))

    expect(withInput).toHaveLength(1)
    expect(withInput[0]?.nodeLabel).toBe("component type 'image'")
    expect(withoutInput.map((f) => `${f.key}/${f.nodeLabel}`)).toEqual(
      withInput.map((f) => `${f.key}/${f.nodeLabel}`)
    )
  })

  test('reports an unrecognised property at the config root', () => {
    const findings = collectExcessPropertyFindings(decodeIssue({ name: 'app', nope: true }))

    expect(findings).toHaveLength(1)
    expect(findings[0]?.key).toBe('nope')
    expect(findings[0]?.path).toBe('')
    expect(findings[0]?.nodeLabel).toBeUndefined()
  })
})

describe('collectDecodeFindings — rejected unions', () => {
  test('names every variant the author may write, not the union type name', () => {
    // Effect's own formatter says `Expected RowClickAction`, an identifier that
    // appears nowhere in the config format. The member titles are still on the
    // AST; this reads them back.
    const findings = collectDecodeFindings(actionWith({ type: 'fetch', url: '/api/ping' }))

    expect(findings).toHaveLength(1)
    expect(findings[0]).toMatchObject({
      kind: 'union-mismatch',
      path: 'onRowClick',
      expected: 'RowClickAction',
      variants: ['Navigate Action', 'Open Drawer Action'],
      got: '{"type":"fetch","url":"/api/ping"}',
    })
  })

  test('stays silent when the schema does not title all its variants', () => {
    // The all-or-nothing gate. A partial list reads as an exhaustive one, so
    // half a list is worse than none — the caller falls back to the decoder's
    // own formatter, which is merely terse rather than misleading.
    //
    // NEGATIVE CONTROL for the test above: identical input, identical union
    // arity, identical discriminants, titles removed. It is the titles alone
    // that decide, so a gate that silently stopped applying would show up here
    // as a finding rather than as a wrong list in someone's terminal.
    expect(
      collectDecodeFindings(actionWith({ type: 'fetch', url: '/api/ping' }, UntitledActionRoot))
    ).toEqual([])

    // And the case the word "all" actually decides: one member titled, one not.
    // Listing only `Navigate Action` here would read as the complete set and
    // send the author away from `openSheet`, which is a legal value.
    expect(
      collectDecodeFindings(actionWith({ type: 'fetch', url: '/api/ping' }, PartlyTitledActionRoot))
    ).toEqual([])
  })

  test('stays silent when the parser did enter a branch, which has a better complaint', () => {
    // `type: 'navigate'` selects the Navigate branch, which then fails on its
    // own missing `path`. "You wrote none of these two shapes" would be a WORSE
    // message than the decoder's own "missing path", so this reports nothing
    // and lets that through. The narrow scope is the point: this speaks only
    // where the decoder provably has nothing more specific to say.
    expect(collectDecodeFindings(actionWith({ type: 'navigate' }))).toEqual([])
  })

  test('reports the rejected value alongside the variants', () => {
    // The value is what the author has to change, so dropping it — which is what
    // v4 does without `reportInput` — makes the message unactionable twice over.
    const findings = collectDecodeFindings(actionWith({ type: 'toast', message: 'hi' }))

    expect(findings[0]).toMatchObject({ got: '{"type":"toast","message":"hi"}' })
  })

  test('renders as the same three-line block shape the property report uses', () => {
    expect(
      buildDecodeIssueReport(actionWith({ type: 'fetch', url: '/api/ping' }), NO_REFS)
    ).toEqual([
      '  Expected RowClickAction, got {"type":"fetch","url":"/api/ping"}',
      '    at onRowClick',
      '    Accepted variants: Navigate Action, Open Drawer Action',
    ])
  })
})

describe('collectDecodeFindings — untitled but discriminated unions', () => {
  test('names the legal discriminant values when no member carries a title', () => {
    // The real component union: 89 members, zero titles. The titles gate
    // correctly stays silent, and v4's formatter then prints every member
    // structurally expanded onto one 3.5 kB line — which names neither the legal
    // `type` values nor `type` as the thing at fault. The literals ARE the
    // strings the author has to type, so they are reported instead.
    const findings = collectDecodeFindings(widgetWith({ type: 'blob', x: 'y' }))

    expect(findings).toHaveLength(1)
    expect(findings[0]).toMatchObject({
      kind: 'unknown-discriminant',
      path: 'widget',
      discriminant: 'type',
      value: 'blob',
      accepted: ['chart', 'gauge', 'sparkline'],
    })
  })

  test('offers a near-miss value, and invents nothing when there is none', () => {
    // Same "invent nothing" discipline as `suggestKey` for property names: a
    // one-character slip is a real near-miss and is offered; `blob` is not
    // derivable from any legal value and must NOT be corrected to one, because
    // a confident wrong suggestion is worse than the exhaustive list alone.
    expect(collectDecodeFindings(widgetWith({ type: 'guage', unit: 'x' }))[0]).toMatchObject({
      suggestion: 'gauge',
    })
    expect(collectDecodeFindings(widgetWith({ type: 'blob', x: 'y' }))[0]).toMatchObject({
      suggestion: undefined,
    })
  })

  test('stays silent when the members disagree on which key discriminates', () => {
    // The all-or-nothing gate, and the whole safety property of this finding.
    //
    // NEGATIVE CONTROL for the test above: same input, same untitled members,
    // same all-pruned `AnyOf` — only the discriminant KEY differs between the
    // two members. Reporting `chart` here would read as the exhaustive list and
    // silently drop the `mode: 'ref'` member, which is a legal config. So the
    // caller falls back to the terse formatter instead.
    expect(collectDecodeFindings(widgetWith({ type: 'blob', x: 'y' }, MixedKeyWidgetRoot))).toEqual(
      []
    )

    // The same gate on a real-world shape: two members discriminating on `type`
    // and `action` respectively.
    expect(
      collectDecodeFindings(actionWith({ type: 'fetch', url: '/api/ping' }, UntitledActionRoot))
    ).toEqual([])
  })

  test('prefers member titles over discriminant literals when both are available', () => {
    // Ordering matters and is pinned rather than incidental: `RowClickAction`
    // titles its members, so it keeps reporting "Navigate Action, Open Drawer
    // Action" rather than switching to raw literals. This
    // finding is a FALLBACK for the untitled majority, never a replacement.
    expect(collectDecodeFindings(actionWith({ type: 'fetch', url: '/api/ping' }))[0]).toMatchObject(
      {
        kind: 'union-mismatch',
      }
    )
  })

  test('blames the branch that knows the discriminant, not the sibling that does not', () => {
    // Both siblings fail. The reference branch declares no `type`, so it reports
    // `type` as an excess key and scores real overlap on `label`; the
    // discriminated branch had every member pruned before running and so earns
    // no overlap at all. Ranked on overlap alone the sibling wins and the author
    // is told to delete a key that is legal on every widget.
    //
    // Choosing the branch that recognises the discriminant deletes that line as
    // a CONSEQUENCE of choosing — there is no filter on the text anywhere.
    const findings = collectDecodeFindings(
      widgetWith({ type: 'blob', label: 'hi' }, NestedWidgetRoot)
    )

    expect(findings).toEqual([
      expect.objectContaining({ kind: 'unknown-discriminant', accepted: ['chart', 'gauge'] }),
    ])
    expect(findings.some((f) => f.kind === 'excess-property')).toBe(false)
  })

  test('renders the legal values in full, never elided', () => {
    // A `...` would read as "and some others", which is exactly the impression
    // that sends an author away from a legal value. The list is exhaustive by
    // construction, so it is printed whole.
    expect(buildDecodeIssueReport(widgetWith({ type: 'guage', unit: 'x' }), NO_REFS)).toEqual([
      "  Unknown widget type 'guage'",
      '    at widget',
      "    Did you mean 'gauge'?",
      '    Accepted type values: chart, gauge, sparkline',
    ])
  })
})

/**
 * Two members with no literal to tell them apart and one key each, so a value
 * carrying that key scores the same on both: the tie that must stay silent.
 */
const ShortLabel = Schema.Struct({
  label: Schema.String.pipe(
    Schema.check(
      Schema.makeFilter((label: string) =>
        label.length > 3 ? 'a label is at most 3 characters' : undefined
      )
    )
  ),
})
const NumericLabel = Schema.Struct({ label: Schema.Finite })
const TiedRoot = Schema.Struct({
  name: Schema.String,
  labels: Schema.Array(Schema.Union([ShortLabel, NumericLabel])),
})
const ShortOnlyRoot = Schema.Struct({ name: Schema.String, label: ShortLabel })
/**
 * The tie nested one level below a union that IS decisive: the outer `type`
 * literal picks `WrappedLabel`, the inner label union still ties. The sibling
 * member is tried (not pruned) because its `type` is a plain string.
 */
const WrappedLabel = Schema.Struct({
  type: Schema.Literal('wrap'),
  inner: Schema.Union([ShortLabel, NumericLabel]),
})
const LooseSibling = Schema.Struct({ type: Schema.String, other: Schema.String })
const NestedTieRoot = Schema.Struct({
  name: Schema.String,
  items: Schema.Array(Schema.Union([WrappedLabel, LooseSibling])),
})

const digestReleaseSortedBy = (field: string): unknown => ({
  name: 'support-desk',
  automations: [
    {
      name: 'release-tickets',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'release',
          type: 'digest',
          operator: 'release',
          props: { digestKey: 'tickets', sort: { field, direction: 'asc' } },
        },
      ],
    },
  ],
})

describe('collectDecodeFindings — a rule failed inside the chosen union member', () => {
  test('reports the rule alone when the member it lives in clearly wins the union', () => {
    // The ranged member matches the written `type` and so outscores the
    // freeform one, whose own complaint (`min` and `max` are unexpected there)
    // would blame the author for a shape they never reached for.
    const findings = collectDecodeFindings(rangeWith({ type: 'ranged', min: 100, max: 10 }))

    expect(findings).toEqual([
      { kind: 'check-failure', path: 'ranges[0]', message: 'min cannot be greater than max' },
    ])
    expect(
      buildDecodeIssueReport(rangeWith({ type: 'ranged', min: 100, max: 10 }), NO_REFS)
    ).toEqual(['  min cannot be greater than max', '    at ranges[0]'])
  })

  test('stays silent on a tie, handing every member back to the decoder', () => {
    // Both members recognise `label` and neither pins a literal, so nothing
    // shows which one the author meant. Naming only the first member's rule
    // would hide the second member's complaint.
    expect(
      collectDecodeFindings(decodeIssueWith(TiedRoot, { name: 'app', labels: [{ label: 'long' }] }))
    ).toEqual([])
  })

  test('a decisive union above does not revive a rule an inner tie withdrew', () => {
    // The outer choice says the author meant the wrapper, not which label
    // member they meant; publishing the first member's rule would hide the
    // second member's `Expected number` behind a guess.
    expect(
      collectDecodeFindings(
        decodeIssueWith(NestedTieRoot, {
          name: 'app',
          items: [{ type: 'wrap', inner: { label: 'long' } }],
        })
      )
    ).toEqual([])
  })

  test('stays silent on a rule failed outside any contested union', () => {
    // The decoder's own message already stands alone there.
    expect(
      collectDecodeFindings(
        decodeIssueWith(ShortOnlyRoot, { name: 'app', label: { label: 'long' } })
      )
    ).toEqual([])
  })

  test('a refused digest sort key is reported on sort.field alone, never on the operator', () => {
    const issue = decodeIssueWith(AppSchema, digestReleaseSortedBy('$.priority'))
    const findings = collectDecodeFindings(issue)

    expect(findings).toHaveLength(1)
    expect(findings[0]).toMatchObject({
      kind: 'check-failure',
      path: 'automations[0].actions[0].props.sort.field',
    })
    expect(buildDecodeIssueReport(issue, NO_REFS).join('\n')).not.toContain('operator')
  })

  test('publishes the rule as a located finding with no accepted list', () => {
    const findings = toConfigFindings(
      collectDecodeFindings(decodeIssueWith(AppSchema, digestReleaseSortedBy(''))),
      NO_REFS
    )

    expect(findings).toEqual([
      {
        path: 'automations[0].actions[0].props.sort.field',
        message: 'A digest sort key must name a key of the collected items',
        severity: 'error',
      },
    ])
  })
})

describe('buildDecodeIssueReport', () => {
  test('renders the four things the author needs, and nothing else', () => {
    const lines = buildDecodeIssueReport(
      decodeIssue(pageWith({ type: 'text', content: 'Hello', elemnt: 'h1' })),
      NO_REFS
    )

    expect(lines).toEqual([
      "  Unknown property 'elemnt' on component type 'text'",
      '    at pages[0].components[0]',
      "    Did you mean 'element'?",
      '    Accepted here: type, content, element, responsive',
    ])
  })

  test('omits the suggestion line when nothing accepted is a near-miss', () => {
    const lines = buildDecodeIssueReport(
      decodeIssue(pageWith({ type: 'text', content: 'Hello', tag: 'h1' })),
      NO_REFS
    )

    expect(lines).toHaveLength(3)
    expect(lines.join('\n')).not.toContain('Did you mean')
    // The accepted list still carries `element`, which is what fixes the config.
    expect(lines.join('\n')).toContain('element')
  })

  test('appends the $ref partial the node came from', () => {
    const refs: ReadonlyMap<string, string> = new Map([['pages[0]', '/tmp/app/home.json']])
    const lines = buildDecodeIssueReport(
      decodeIssue(pageWith({ type: 'text', content: 'Hello', tag: 'h1' })),
      refs
    )

    expect(lines[1]).toBe('    at pages[0].components[0]  (home.json)')
  })

  test('is empty when there is no unrecognised property to report', () => {
    expect(buildDecodeIssueReport(decodeIssue({}), NO_REFS)).toEqual([])
  })
})

const reportFor = (config: Record<string, unknown>): string =>
  buildDecodeIssueReport(decodeIssue(config), NO_REFS).join('\n')

// The nested cases need the REAL `design` key, so they decode against the real
// `AppSchema`: the local fixture schema above knows `name` and `pages` and
// would report `design` itself as the unknown property.
const reportForApp = (config: Record<string, unknown>): string =>
  buildDecodeIssueReport(decodeIssueWith(AppSchema, config), NO_REFS).join('\n')

/** An app whose one page carries `meta` with the given extra keys. */
const pageMeta = (extra: Record<string, unknown>): Record<string, unknown> => ({
  name: 'a',
  pages: [{ name: 'home', path: '/', meta: { lang: 'en-US', title: 'Home', ...extra } }],
})

/**
 * A REMOVED key is not a typo, and the two need different help. `Did you mean`
 * and a list of twenty accepted keys are the right answer to a slip of the
 * fingers. An author whose key moved needs one thing: where the value goes now.
 * So the destination replaces both lines rather than being added beside them.
 */
/** An app whose one step calls `enrich-lead` with `props` merged in. */
const callerApp = (props: Readonly<Record<string, unknown>>) => ({
  name: 'a',
  automations: [
    {
      name: 'caller',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'enrich',
          type: 'automation',
          operator: 'call',
          props: { name: 'enrich-lead', ...props },
        },
      ],
    },
    { name: 'enrich-lead', trigger: { type: 'automation-call' }, actions: [] },
  ],
})

const aiStepApp = (props: Record<string, unknown>) => ({
  name: 'a',
  automations: [
    {
      name: 'draft-reply',
      trigger: { type: 'manual' },
      actions: [{ name: 'write', type: 'ai', operator: 'generate', props }],
    },
  ],
})

const agentApp = (agent: Record<string, unknown>) => ({
  name: 'a',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  agents: [
    { name: 'helper', role: 'member', systemPrompt: 'Answer from the help centre.', ...agent },
  ],
})

/** A task grid auto-saving with `autoSave` tuning, a removed key. */
const autoSavedTasksApp = (autoSave: Record<string, unknown>) => ({
  name: 'a',
  tables: [{ id: 1, name: 'tasks', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] }],
  pages: [
    {
      name: 'tasks',
      path: '/tasks',
      components: [
        {
          type: 'table',
          dataSource: { table: 'tasks' },
          columns: [{ field: 'title', editable: true }],
          autoSave: { saveMode: 'auto', ...autoSave },
        },
      ],
    },
  ],
})

/** A blog taking guest comments with `spamProtection` tuning, a removed key. */
const guestCommentBlogApp = (spamProtection: Record<string, unknown>) => ({
  name: 'a',
  tables: [
    {
      id: 1,
      name: 'posts',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      permissions: { read: 'all', comment: 'all' },
      comments: { guestComments: true, spamProtection },
    },
  ],
})

describe('buildDecodeIssueReport — a REMOVED key', () => {
  test('names every destination for the removed top-level token block', () => {
    const report = reportFor({ theme: { colors: { primary: '#3b5bdb' } } })

    expect(report).toContain('`theme` has been removed')
    expect(report).toContain('colors        → `design.colors`')
    expect(report).toContain('borderRadius  → `design.radius`')
    expect(report).toContain('shadows       → `design.elevation`')
    expect(report).toContain('fonts         → `design.typeScale.families`')
  })

  test('replaces the near-miss and the accepted list rather than joining them', () => {
    const report = reportFor({ theme: {} })

    expect(report).not.toContain('Did you mean')
    expect(report).not.toContain('Accepted here')
  })

  test('names the destination for `design.scales`, including what has none', () => {
    const report = reportForApp({ name: 'a', design: { scales: { spacing: { '4': '1rem' } } } })

    expect(report).toContain('`design.scales` has been removed and split')
    expect(report).toContain('spacing   → `design.spacing`')
    expect(report).toContain('have no replacement')
  })

  test("refuses `_test` on a connection's props, saying nothing replaces it", () => {
    const report = reportForApp({
      name: 'a',
      connections: [
        {
          name: 'google',
          type: 'oauth2',
          props: {
            clientId: '$env.GOOGLE_CLIENT_ID',
            clientSecret: '$env.GOOGLE_CLIENT_SECRET',
            _test: { seedExpired: true },
          },
        },
      ],
    })

    expect(report).toContain('`_test` has been removed from connection `props`')
    expect(report).toContain('nothing replaces it in the config')
  })

  test('refuses `allowForceDelete` on a table, saying nothing read it', () => {
    const report = reportForApp({
      name: 'a',
      tables: [
        {
          id: 1,
          name: 'employees',
          fields: [{ id: 1, name: 'email', type: 'email' }],
          allowForceDelete: true,
        },
      ],
    })

    expect(report).toContain('`allowForceDelete` has been removed from a table')
    expect(report).toContain('`?permanent=true`')
  })

  test("refuses `pool` on a postgres connection's props, naming the engine's limits", () => {
    const report = reportForApp({
      name: 'a',
      connections: [
        {
          name: 'ops-db',
          type: 'postgres',
          props: {
            host: '$env.OPS_DB_HOST',
            database: 'operations',
            username: '$env.OPS_DB_USER',
            password: '$env.OPS_DB_PASSWORD',
            pool: { max: 5, idleTimeoutSeconds: 30 },
          },
        },
      ],
    })

    expect(report).toContain('`pool` (`max`, `idleTimeoutSeconds`) has been removed')
    expect(report).toContain('at most 5 connections')
  })

  test("refuses `refresh` on an appointment question's busyTimes, naming the five-minute period", () => {
    const report = reportForApp({
      name: 'a',
      tables: [
        {
          id: 1,
          name: 'bookings',
          fields: [
            { id: 1, name: 'email', type: 'email' },
            { id: 2, name: 'starts_at', type: 'datetime' },
            { id: 3, name: 'ends_at', type: 'datetime' },
            { id: 4, name: 'seat', type: 'integer' },
            { id: 5, name: 'status', type: 'single-select', options: ['confirmed', 'cancelled'] },
          ],
        },
      ],
      forms: [
        {
          id: 1,
          name: 'consultation',
          title: 'Book a consultation',
          submitTo: { table: 'bookings' },
          fields: [
            { kind: 'table-field', column: 'email', required: true },
            {
              kind: 'appointment',
              name: 'slot',
              bind: { start: 'starts_at', end: 'ends_at', seat: 'seat', status: 'status' },
              email: 'email',
              timezone: 'Europe/Paris',
              duration: '30m',
              weeklyHours: { monday: [{ from: '09:00', to: '12:00' }] },
              busyTimes: {
                sources: [{ name: 'work', url: '$env.HOST_WORK_CALENDAR' }],
                refresh: '15m',
              },
            },
          ],
        },
      ],
    })

    expect(report).toContain(
      "`refresh` has been removed from an appointment question's `busyTimes`"
    )
    expect(report).toContain('every five minutes')
  })

  test('refuses `viewTransition` on a page, saying nothing replaces it', () => {
    const report = reportForApp({
      name: 'a',
      pages: [
        {
          name: 'about',
          path: '/about',
          viewTransition: { type: 'fade', duration: 200 },
          components: [],
        },
      ],
    })

    expect(report).toContain('`viewTransition` has been removed from a page')
  })

  test('refuses `maxQueueSize` on a `delay/queue` step, naming `interval`', () => {
    const report = reportForApp({
      name: 'a',
      automations: [
        {
          name: 'paced',
          trigger: { type: 'webhook', method: 'POST' },
          actions: [
            {
              name: 'pace',
              type: 'delay',
              operator: 'queue',
              props: { interval: '1s', maxQueueSize: 100 },
            },
          ],
        },
      ],
    })
    expect(report).toContain('`maxQueueSize` has been removed from a `delay/queue` step')
  })

  test('refuses `waitForCompletion` on an `automation/call` step, naming `mode`', () => {
    const report = reportForApp(callerApp({ waitForCompletion: true }))

    expect(report).toContain('`waitForCompletion` has been removed from an `automation/call` step')
    expect(report).toContain('`mode`')
  })

  test('refuses `props.timeout` on an `automation/call` step, naming the step-level `timeout`', () => {
    const report = reportForApp(callerApp({ timeout: 30_000 }))

    expect(report).toContain('`props.timeout` has been removed')
    expect(report).toContain('step-level `timeout`')
  })

  test('refuses `refreshMode` on a sidebar group source, saying the sidebar never polled', () => {
    const report = reportForApp({
      name: 'a',
      pages: [
        {
          name: 'home',
          path: '/',
          components: [
            {
              type: 'sidebar',
              groups: [
                {
                  label: 'Projects',
                  source: {
                    endpoint: '/api/tables/projects/records',
                    rowsKey: 'records',
                    labelKey: 'name',
                    hrefTemplate: '/projects/{name}',
                    refreshMode: 'poll',
                  },
                },
              ],
            },
          ],
        },
      ],
    })

    expect(report).toContain('`refreshMode` has been removed from a sidebar source')
  })

  test("refuses `provider` on a composer's `gif`, naming the `connection`", () => {
    const report = reportForApp({
      name: 'a',
      pages: [
        {
          name: 'channel',
          path: '/channel',
          components: [
            {
              type: 'form',
              formRef: 'new-message',
              presentation: 'composer',
              gif: { connection: 'giphy', field: 'gif', provider: 'giphy' },
            },
          ],
        },
      ],
    })

    expect(report).toContain("`provider` has been removed from a composer's `gif`")
  })

  test('refuses the removed sign-in bounds on each strategy, naming the fixed figure', () => {
    const password = reportForApp({
      name: 'a',
      auth: { strategies: [{ type: 'emailAndPassword', maxPasswordLength: 64 }] },
    })
    expect(password).toContain('`maxPasswordLength` has been removed')
    expect(password).toContain('at most 128 characters')

    const link = reportForApp({
      name: 'a',
      auth: {
        strategies: [{ type: 'emailAndPassword' }, { type: 'magicLink', expirationMinutes: 30 }],
      },
    })
    expect(link).toContain('`expirationMinutes` has been removed')
    expect(link).toContain('15 minutes')

    const phone = reportForApp({
      name: 'a',
      auth: { strategies: [{ type: 'phone', allowSignUp: true, codeMinutes: 3 }] },
    })
    expect(phone).toContain('`codeMinutes` has been removed')
    expect(phone).toContain('5 minutes')
  })

  test('refuses the removed analytics switches, naming the fixed behaviour', () => {
    const dnt = reportForApp({ name: 'a', analytics: { respectDoNotTrack: false } })
    expect(dnt).toContain('`respectDoNotTrack` has been removed')
    expect(dnt).toContain('never recorded')

    const gpc = reportForApp({ name: 'a', analytics: { respectGlobalPrivacyControl: false } })
    expect(gpc).toContain('`respectGlobalPrivacyControl` has been removed')

    const session = reportForApp({ name: 'a', analytics: { sessionTimeout: 15 } })
    expect(session).toContain('`sessionTimeout` has been removed')
    expect(session).toContain('30 minutes')
  })

  test('refuses `model` on an AI step, naming AI_MODEL', () => {
    const report = reportForApp(aiStepApp({ model: 'gpt-4o', prompt: 'Draft a reply' }))

    expect(report).toContain('`model` has been removed from AI step `props`')
    expect(report).toContain('`AI_MODEL`')
  })

  test('refuses `provider` on an AI step, naming AI_PROVIDER', () => {
    const report = reportForApp(aiStepApp({ provider: 'openai', prompt: 'Draft a reply' }))

    expect(report).toContain('`provider` has been removed from AI step `props`')
    expect(report).toContain('`AI_PROVIDER`')
  })

  test("refuses an AI field's `model`, naming AI_MODEL", () => {
    const report = reportForApp({
      name: 'a',
      tables: [
        {
          id: 1,
          name: 'reviews',
          fields: [
            { id: 1, name: 'body', type: 'long-text' },
            { id: 2, name: 'mood', type: 'ai-sentiment', sourceFields: ['body'], model: 'gpt-4o' },
          ],
        },
      ],
    })
    expect(report).toContain('`model` has been removed from AI fields')
    expect(report).toContain('`AI_MODEL`')
  })

  test("refuses an agent's `model`, naming AI_MODEL", () => {
    const report = reportForApp(agentApp({ model: 'gpt-4o' }))

    expect(report).toContain('`model` has been removed from agents')
    expect(report).toContain('`AI_MODEL`')
  })

  test("refuses an agent's knowledge `retrievalLimit`, naming AI_RAG_MAX_RESULTS", () => {
    const report = reportForApp(
      agentApp({ memory: { knowledge: { enabled: true, retrievalLimit: 3 } } })
    )

    expect(report).toContain('`retrievalLimit` has been removed')
    expect(report).toContain('`AI_RAG_MAX_RESULTS`')
  })

  test("refuses an agent's knowledge `similarityThreshold`, naming AI_RAG_SIMILARITY", () => {
    const report = reportForApp(
      agentApp({ memory: { knowledge: { enabled: true, similarityThreshold: 0.8 } } })
    )

    expect(report).toContain('`similarityThreshold` has been removed')
    expect(report).toContain('`AI_RAG_SIMILARITY`')
  })

  test('refuses `persistSelection` on `languages`, saying the choice is always remembered', () => {
    const report = reportForApp({
      name: 'a',
      languages: {
        default: 'en',
        supported: [
          { code: 'en', locale: 'en-US', label: 'English' },
          { code: 'fr', locale: 'fr-FR', label: 'Français' },
        ],
        persistSelection: false,
      },
    })

    expect(report).toContain('`persistSelection` has been removed from `languages`')
    expect(report).toContain('always remembered')
  })

  test("refuses the tuning keys of a table's autoSave, naming the fixed delay and the status always shown", () => {
    expect(reportForApp(autoSavedTasksApp({ autoSaveDebounceMs: 1000 }))).toContain(
      '`autoSaveDebounceMs` has been removed from `autoSave`'
    )
    expect(reportForApp(autoSavedTasksApp({ showSaveIndicator: false }))).toContain(
      '`showSaveIndicator` has been removed from `autoSave`'
    )
  })

  test("refuses the spam keys of a table's guest comments, naming the protection always on", () => {
    expect(reportForApp(guestCommentBlogApp({ honeypot: false }))).toContain(
      '`honeypot` has been removed from `comments.spamProtection`'
    )
    expect(reportForApp(guestCommentBlogApp({ rateLimitPerIp: 50 }))).toContain(
      '`rateLimitPerIp` has been removed from `comments.spamProtection`'
    )
  })

  test('refuses antiSpam on a hosted form, naming the protection every form carries', () => {
    const report = reportForApp({
      name: 'a',
      tables: [{ id: 1, name: 'leads', fields: [{ id: 1, name: 'email', type: 'email' }] }],
      forms: [
        {
          id: 1,
          name: 'contact',
          title: 'Contact',
          submitTo: { table: 'leads' },
          antiSpam: { honeypot: false },
          fields: [{ kind: 'table-field', column: 'email', required: true }],
        },
      ],
    })

    expect(report).toContain('`antiSpam` has been removed from forms')
    expect(report).toContain('10 answers per visitor address')
  })

  test("refuses delaySeconds on a form's redirect, naming the redirect that leaves at once", () => {
    const report = reportForApp({
      name: 'a',
      tables: [{ id: 1, name: 'leads', fields: [{ id: 1, name: 'email', type: 'email' }] }],
      forms: [
        {
          id: 1,
          name: 'contact',
          title: 'Contact',
          submitTo: { table: 'leads' },
          onSuccess: { type: 'redirect', url: '/thanks', delaySeconds: 3 },
          fields: [{ kind: 'table-field', column: 'email', required: true }],
        },
      ],
    })

    expect(report).toContain('`delaySeconds` has been removed from a redirect')
  })

  test("refuses a page meta's preload and dnsPrefetch, naming the hints the engine writes", () => {
    const preload = reportForApp(
      pageMeta({ preload: [{ href: '/fonts/inter.woff2', as: 'font', type: 'font/woff2' }] })
    )
    expect(preload).toContain("`preload` has been removed from a page's `meta`")
    expect(preload).toContain('`meta.customElements`')

    const dnsPrefetch = reportForApp(pageMeta({ dnsPrefetch: ['https://cdn.example.com'] }))
    expect(dnsPrefetch).toContain("`dnsPrefetch` has been removed from a page's `meta`")
    expect(dnsPrefetch).toContain('connects early')
  })

  test('names `steps` for a rung declared flat on `typeScale`', () => {
    const report = reportForApp({ name: 'a', design: { typeScale: { h1: { size: '3rem' } } } })

    expect(report).toContain('`design.typeScale.h1` is now `design.typeScale.steps.h1`')
  })

  test('names the purpose key for a CSS-property name moved onto `design`', () => {
    expect(reportForApp({ name: 'a', design: { shadows: {} } })).toContain('now `design.elevation`')
    expect(reportForApp({ name: 'a', design: { borderRadius: {} } })).toContain(
      'now `design.radius`'
    )
  })

  test('an ordinary unknown property still gets the typo help', () => {
    const report = buildDecodeIssueReport(
      decodeIssue(pageWith({ type: 'text', content: 'Hello', elemnt: 'h1' })),
      NO_REFS
    ).join('\n')

    expect(report).toContain("Did you mean 'element'?")
    expect(report).toContain('Accepted here')
  })

  test.each(['delayMs', 'strategy'])(
    "refuses a retry's `%s` on an automation and on a step, naming the jittered backoff",
    (key) => {
      const value = key === 'strategy' ? 'fixed' : 2000
      const onAutomation = reportForApp({
        name: 'a',
        automations: [
          {
            name: 'sync',
            trigger: { type: 'manual' },
            retry: { maxAttempts: 3, [key]: value },
            actions: [
              { name: 'fetch', type: 'http', operator: 'get', props: { url: 'https://x.test' } },
            ],
          },
        ],
      })
      expect(onAutomation).toContain(`\`${key}\` has been removed from \`retry\``)
      expect(onAutomation).toContain('exponential backoff with full jitter')

      const onStep = reportForApp({
        name: 'a',
        automations: [
          {
            name: 'sync',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'fetch',
                type: 'http',
                operator: 'get',
                props: { url: 'https://x.test' },
                retry: { maxAttempts: 3, [key]: value },
              },
            ],
          },
        ],
      })
      expect(onStep).toContain(`\`${key}\` has been removed from \`retry\``)
    }
  )

  test.each(['retry', 'timeout'])(
    'refuses `%s` on a step that runs in memory, saying it cannot fail transiently',
    (key) => {
      const report = reportForApp({
        name: 'a',
        automations: [
          {
            name: 'stamp',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'today',
                type: 'date',
                operator: 'format',
                props: { input: '2026-11-25T09:00:00Z', pattern: 'yyyy-MM-dd' },
                [key]: key === 'retry' ? { maxAttempts: 2 } : 5000,
              },
            ],
          },
        ],
      })
      expect(report).toContain(`\`${key}\` has been removed from the steps that run in memory`)
      expect(report).toContain('`path/branch`')
    }
  )

  test.each(['backoff', 'initialDelay', 'maxDelay'])(
    "refuses a webhook retry's `%s`, naming the jittered backoff and Retry-After",
    (key) => {
      const report = reportForApp({
        name: 'a',
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [{ id: 1, name: 'total', type: 'decimal' }],
            webhooks: [
              {
                name: 'partner',
                url: 'https://partner.example.com/hooks',
                events: ['create'],
                retry: { maxAttempts: 3, [key]: key === 'backoff' ? 'fixed' : 1000 },
              },
            ],
          },
        ],
      })
      expect(report).toContain(`\`${key}\` has been removed from a webhook's \`retry\``)
      expect(report).toContain('`Retry-After`')
    }
  )

  test.each(['temperature', 'maxTokens'])(
    'refuses `%s` on a classify step and on an ai-tag field, naming the deterministic answer',
    (key) => {
      const onStep = reportForApp({
        name: 'a',
        automations: [
          {
            name: 'route',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'routeTicket',
                type: 'ai',
                operator: 'classify',
                props: { input: 'Refund please', categories: ['billing', 'bug'], [key]: 1 },
              },
            ],
          },
        ],
      })
      expect(onStep).toContain(`\`${key}\` has been removed from classify and extract steps`)

      const onField = reportForApp({
        name: 'a',
        tables: [
          {
            id: 1,
            name: 'articles',
            fields: [
              { id: 1, name: 'body', type: 'long-text' },
              {
                id: 2,
                name: 'topics',
                type: 'ai-tag',
                sourceFields: ['body'],
                tags: ['tech', 'business'],
                computeOn: 'create',
                [key]: 1,
              },
            ],
          },
        ],
      })
      expect(onField).toContain(
        `\`${key}\` has been removed from the categorize, extract, sentiment, tag and translate fields`
      )
    }
  )

  test.each([
    ['messageBytes', 'SOVRIUM_EMAIL_INBOUND_MAX_BYTES'],
    ['attachmentBytes', 'SOVRIUM_EMAIL_INBOUND_ATTACHMENT_MAX_BYTES'],
    ['perSenderPerHour', '20 runs an hour'],
    ['perDay', '500 runs a day'],
  ])("refuses an email trigger's `limits.%s`, naming %s", (key, replacement) => {
    const report = reportForApp({
      name: 'a',
      automations: [
        {
          name: 'inbox',
          trigger: {
            type: 'email',
            source: { type: 'relay', token: '$env.INBOUND_MAIL_TOKEN' },
            limits: { attachments: 3, [key]: 2048 },
          },
          actions: [
            { name: 'fetch', type: 'http', operator: 'get', props: { url: 'https://x.test' } },
          ],
        },
      ],
    })
    expect(report).toContain(`\`${key}\` has been removed from an email trigger's \`limits\``)
    expect(report).toContain(replacement)
  })

  test('refuses `timeoutMs` on an instance/health step, naming the operator variable', () => {
    const report = reportForApp({
      name: 'a',
      automations: [
        {
          name: 'probe',
          trigger: { type: 'manual' },
          actions: [
            {
              name: 'health',
              type: 'instance',
              operator: 'health',
              props: { slug: 'crm', timeoutMs: 2000 },
            },
          ],
        },
      ],
    })
    expect(report).toContain('`timeoutMs` has been removed from an `instance/health` step')
    expect(report).toContain('SOVRIUM_INSTANCE_HEALTH_TIMEOUT_MS')
  })

  test('refuses `activityLog` on a table, saying every table is logged with what changed', () => {
    const report = reportForApp({
      name: 'a',
      tables: [
        {
          id: 1,
          name: 'sensor_readings',
          fields: [{ id: 1, name: 'sensor', type: 'single-line-text' }],
          activityLog: false,
        },
      ],
    })

    expect(report).toContain('`activityLog` has been removed from a table')
    expect(report).toContain('every table is now logged')
  })
})

/**
 * The flattened projection every machine-readable channel publishes.
 *
 * What these pin is that the projection stays DERIVED. Each assertion compares a
 * `ConfigFinding` field against the prose report built from the same issue, so a
 * message that was reworded in one channel and not the other fails here rather
 * than shipping as two descriptions of one mistake — which is the entire reason
 * the two are built from a single walk.
 */
const findingsFor = (value: unknown, refs: ReadonlyMap<string, string> = NO_REFS) =>
  toConfigFindings(collectDecodeFindings(decodeIssue(value)), refs)

// The unknown-DISCRIMINANT case needs the real `AppSchema`. The local fixture
// union above includes `NodeRef`, which pins no literal, so it is not
// discriminated all the way through and the reporter correctly declines to list
// values for it — see `unionDiscriminantValues`.
const appFindingsFor = (config: Record<string, unknown>) =>
  toConfigFindings(collectDecodeFindings(decodeIssueWith(AppSchema, config)), NO_REFS)

const APP_WITH_UNKNOWN_TYPE = {
  name: 'app',
  pages: [{ path: '/', name: 'Home', components: [{ type: 'headline', content: 'Hello' }] }],
}

describe('toConfigFindings', () => {
  test('locates an unknown property and lists the keys accepted at that node', () => {
    const [finding] = findingsFor(pageWith({ type: 'text', content: 'Hello', tag: 'h1' }))

    expect(finding?.path).toBe('pages[0].components[0]')
    expect(finding?.message).toBe("Unknown property 'tag' on component type 'text'")
    expect(finding?.accepted).toContain('element')
    expect(finding?.severity).toBe('error')
  })

  test('names the rejected VALUE and every legal one for an unknown discriminant', () => {
    const [finding] = appFindingsFor(APP_WITH_UNKNOWN_TYPE)

    // The rejected value has to be IN the message: it is what the reader
    // searches their own file for, and an overlay or an editor showing only a
    // path leaves them comparing two documents by hand.
    expect(finding?.message).toContain("'headline'")
    expect(finding?.accepted).toEqual(expect.arrayContaining(['text', 'customHTML']))
  })

  /**
   * The projection stays DERIVED — with exactly one deliberate divergence.
   *
   * THE ECHO RULE drops a rejected value the prose report keeps, so equality
   * holds for the kinds whose value the rule permits and not for the ones it
   * strips. This fixture is an unknown DISCRIMINANT, which is the permitted case,
   * so it is the one where the two channels must still agree word for word. The
   * stripped case is pinned by its own tests below, against the prose it diverges
   * from, so neither half can be reworded alone.
   */
  test('a kept-value message matches the headline of the prose report for the same issue', () => {
    const report = buildDecodeIssueReport(
      decodeIssueWith(AppSchema, APP_WITH_UNKNOWN_TYPE),
      NO_REFS
    )

    for (const finding of appFindingsFor(APP_WITH_UNKNOWN_TYPE)) {
      expect(report.map((line) => line.trim())).toContain(finding.message)
    }
  })

  test('attributes a finding to the $ref partial its path falls inside', () => {
    const refs = new Map([['pages[0]', '/tmp/project/config/home.json']])
    const [finding] = findingsFor(pageWith({ type: 'text', content: 'Hello', tag: 'h1' }), refs)

    expect(finding?.sourceFile).toBe('home.json')
  })

  test('a finding with no position is still published, under an empty path', () => {
    expect(messageAsConfigFinding('Two tables are named `leads`')).toEqual({
      path: '',
      message: 'Two tables are named `leads`',
      severity: 'error',
    })
  })
})

/**
 * THE ECHO RULE — a finding carries the shape, not the value.
 *
 * Four channels publish `ConfigFinding` to a reader who is not the operator
 * holding the keyboard, so the value is dropped everywhere it was not checked
 * against a closed set of writable literals the finding itself publishes. The
 * E2E criteria pin it per channel; these pin it
 * at the producer, where it is decided once.
 *
 * Each test asserts the prose report STILL carries what the finding dropped.
 * Without that, every one of them would pass against a decoder that had simply
 * stopped reporting input at all — the same reason the E2E criteria all open with
 * a terminal control.
 */
/** The titled-union findings the echo rule strips, projected for a machine channel. */
const unionFindings = () =>
  toConfigFindings(collectDecodeFindings(actionWith({ type: 'fetch', url: '/api/ping' })), NO_REFS)

describe('toConfigFindings — the echo rule', () => {
  test('drops the rejected value of a TITLED union, whose accepted list is unwritable', () => {
    const [finding] = unionFindings()

    // `variants` are human titles — `Navigate Action`, not `navigate` — so the
    // input was compared against SHAPES and what fits neither is arbitrary data.
    expect(finding?.message).toBe('Expected RowClickAction')
    expect(finding?.message).not.toContain('/api/ping')
    expect(finding?.accepted).toEqual(['Navigate Action', 'Open Drawer Action'])
  })

  test('the prose report for that same issue still echoes it', () => {
    // The positive control. This is the channel whose reader wrote the file, and
    // it is what proves the value reached a message at all.
    expect(
      buildDecodeIssueReport(actionWith({ type: 'fetch', url: '/api/ping' }), NO_REFS).join('\n')
    ).toContain('got {"type":"fetch","url":"/api/ping"}')
  })

  test('keeps the rejected value of an untitled DISCRIMINATED union', () => {
    // The over-stripping control, and the line itself: `accepted` here is every
    // legal `type`, read off the AST all-or-nothing, so the value is a failed
    // member NAME and naming it is what makes the browser overlay useful.
    const [finding] = appFindingsFor(APP_WITH_UNKNOWN_TYPE)

    expect(finding?.message).toContain("'headline'")
  })

  test('keeps an unknown property KEY, which is structural rather than a value', () => {
    const [finding] = findingsFor(pageWith({ type: 'text', content: 'Hello', tag: 'h1' }))

    expect(finding?.message).toBe("Unknown property 'tag' on component type 'text'")
  })

  test('strips the decoder`s own reported input from an unlocatable message', () => {
    // The `env:`-as-a-mapping path, which reaches no structured finding at all:
    // the reporter cannot locate it, so the decoder's raw message becomes the
    // finding. `accepted` is absent, so by the rule the value goes.
    expect(
      messageAsConfigFinding('Expected array | undefined, got {"STRIPE_SECRET_KEY":"sk_live_x"}')
        .message
    ).toBe('Expected array | undefined')
  })

  test('strips one clause per LINE, and leaves a message that never reported input', () => {
    // Multi-line, because `formatRuntimeError` produces one and a strip anchored
    // to the end of the whole string would leave every earlier line echoing.
    expect(messageAsConfigFinding('Expected string, got "a"\nExpected number, got 2').message).toBe(
      'Expected string\nExpected number'
    )

    // And the negative control: nothing to strip, nothing touched.
    expect(messageAsConfigFinding('Two tables are named `leads`').message).toBe(
      'Two tables are named `leads`'
    )
  })

  test('strips from the FIRST occurrence, so a value containing the clause cannot survive', () => {
    expect(messageAsConfigFinding('Expected array, got {"note":"x, got y"}').message).toBe(
      'Expected array'
    )
  })
})

describe('collectDecodeProblems — every mistake in one run', () => {
  test('names a refused i18n key and lists the languages the app declares', () => {
    const value = {
      name: 'app',
      languages: {
        default: 'en',
        supported: [
          { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
          { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
        ],
      },
      pages: [
        {
          name: 'home',
          path: '/',
          components: [
            {
              type: 'text',
              content: 'Hi',
              props: { '2xl': 'large' },
              i18n: { FR: { content: 'Salut' } },
            },
          ],
        },
      ],
    }
    const problems = collectDecodeProblems(decodeAllIssues(AppSchema, value), value)
    const messages = problems.map((problem) =>
      problem.kind === 'check-failure' ? problem.message : ''
    )
    expect(
      messages.some((m) => m.startsWith("Key 'FR' is not accepted") && m.endsWith('en, fr'))
    ).toBe(true)
    expect(messages.some((m) => m.startsWith("Key '2xl' is not accepted"))).toBe(true)
    expect(messages.find((m) => m.includes("'2xl'"))).not.toContain('declares the languages')
  })

  test('reports independent mistakes in two components as two problems', () => {
    const value = {
      name: 'app',
      pages: [
        {
          path: '/',
          components: [
            { type: 'text', elemnt: 'h1' },
            { type: 'image', src: 'a.png', alte: 'A' },
          ],
        },
      ],
    }
    const problems = collectDecodeProblems(decodeAllIssues(Root, value), value)
    expect(problems.map((problem) => problem.path)).toEqual([
      'pages[0].components[0]',
      'pages[0].components[1]',
    ])
    expect(problems.every((problem) => problem.kind === 'excess-property')).toBe(true)
  })

  test('keeps one problem per mistake, dropping the residue of the members ruled out', () => {
    // The `NodeRef` member reports `type` and `content` as unexpected and
    // `component` as missing; none of that is the author's mistake.
    const value = pageWith({ type: 'text', elemnt: 'h1', content: 'hi' })
    const problems = collectDecodeProblems(decodeAllIssues(Root, value), value)
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatchObject({ kind: 'excess-property', key: 'elemnt' })
  })

  test('reports a missing key in the decoder`s own words, located', () => {
    const value = pageWith({ type: 'image' })
    const problems = collectDecodeProblems(decodeAllIssues(Root, value), value)
    expect(problems).toEqual([
      {
        kind: 'decoder-message',
        path: 'pages[0].components[0].src',
        lines: ['Missing key', '  at ["pages"][0]["components"][0]["src"]'],
      },
    ])
  })

  test('reports a rule broken in the member the discriminant names once, not again for the catch-all', () => {
    // `FreeformRange` is the catch-all: it accepts any `type`, so the rule the
    // author broke lives only in `RangedNode`, which the discriminant names.
    const value = { name: 'app', ranges: [{ type: 'ranged', min: 3, max: 1 }] }
    const problems = collectDecodeProblems(decodeAllIssues(RangeRoot, value), value)
    expect(problems).toHaveLength(1)
    expect(problems[0]?.path).toBe('ranges[0]')
  })

  test('a bare value no union member accepts is one problem naming every member', () => {
    // Two string members score alike, so neither can be shown to be meant:
    // `neutral-250` is a malformed colour AND a reference to a step that does
    // not exist, and the second complaint is the one that names the value.
    const Literal = Schema.String.pipe(
      Schema.check(Schema.makeFilter((v: string) => v.startsWith('#') || 'Must be a hex colour'))
    )
    const Reference = Schema.String.pipe(
      Schema.check(Schema.makeFilter((v: string) => v === 'neutral-200' || `'${v}' is no step`))
    )
    const Tokens = Schema.Struct({ value: Schema.Union([Literal, Reference]) })
    const value = { value: 'neutral-250' }
    const problems = collectDecodeProblems(decodeAllIssues(Tokens, value), value)
    expect(problems).toHaveLength(1)
    const lines = problems.flatMap((problem) =>
      problem.kind === 'decoder-message' ? problem.lines : []
    )
    expect(lines.join('\n')).toContain('Must be a hex colour')
    expect(lines.join('\n')).toContain("'neutral-250' is no step")
  })

  test('orders problems by where their keys appear in the document, not the schema', () => {
    // `pages` is declared after `name` in the schema; the document writes it first.
    const value = { pages: [{ path: '/', components: [{ type: 'text', elemnt: 'x' }] }], name: 7 }
    const problems = collectDecodeProblems(decodeAllIssues(Root, value), value)
    expect(problems.map((problem) => problem.path)).toEqual(['pages[0].components[0]', 'name'])
  })

  test('leaves the explained-only contract of collectDecodeFindings unchanged', () => {
    const value = pageWith({ type: 'image' })
    expect(collectDecodeFindings(decodeAllIssues(Root, value))).toEqual([])
  })
})
