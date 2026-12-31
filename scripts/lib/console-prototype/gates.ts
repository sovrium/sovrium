/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One branch per state: the page export draws every gated node whatever its
 * `visibility` says (so an import never reads a hidden node as deleted), and
 * writes each node's rule to `pages/node-map.json`. The prototype joins the two
 * on `data-sovrium-id`, evaluates each rule in every state and role the board
 * can show, and gives the node a `data-proto-show` hole its logic answers.
 *
 * A template's own nodes carry no id. Their `record`/`query` gates (the ones the
 * export cannot decide, since it holds no row) are found by the text they draw.
 *
 * The rule vocabulary mirrors the engine's (`component-session-visibility-service.ts`,
 * `visibility.ts`): `record`, `query`, `capability`, `unlessCapability`,
 * `declares`, `unlessDeclares`, `condition`. `runtime` is held true.
 */

import {
  decode,
  elChildren,
  findAll,
  getAttr,
  ownBox,
  setAttr,
  textOf,
  walk,
  type El,
} from './html'
import {
  PAGE_RECORDS,
  PAGE_VARIANTS,
  emptyRecordOf,
  variantRecordOf,
  type PageVariant,
} from './samples'
import type { Loose } from './board-parts'

/** One node's entry in `pages/node-map.json`, as far as the prototype reads it. */
export interface MappedNode {
  readonly id: string
  readonly visibility?: Loose
  readonly provenance?: { readonly kind: string; readonly name: string; readonly placement: string }
}

/**
 * The node map of an app, derived from its pages as the export writes
 * `pages/node-map.json`: every node by its JSON-pointer id, with its
 * `visibility` and, for a template placement, its provenance. The children of a
 * row box are not walked — the export draws none of them, and their rules are
 * judged per row by the engine (`repeaters.ts`).
 */
export const nodeMapOf = (app: Loose): ReadonlyMap<string, readonly MappedNode[]> =>
  new Map(
    ((app?.pages ?? []) as Loose[]).map((page) => {
      const nodes: MappedNode[] = []
      const visit = (node: Loose, pointer: string): void => {
        if (node === null || typeof node !== 'object') return
        const id = `${page.name}:${pointer}`
        nodes.push({
          id,
          ...(node.visibility === undefined ? {} : { visibility: node.visibility }),
          ...(typeof node.component === 'string'
            ? { provenance: { kind: 'template', name: node.component, placement: id } }
            : {}),
        })
        if (node.dataSource?.system?.endpoint !== undefined && Array.isArray(node.children)) return
        ;((node.children ?? []) as Loose[]).forEach((c, i) => visit(c, `${pointer}/children/${i}`))
        for (const [slot, list] of Object.entries((node.slots ?? {}) as Record<string, Loose[]>))
          list.forEach((c, i) => visit(c, `${pointer}/slots/${slot}/${i}`))
      }
      ;((page.components ?? []) as Loose[]).forEach((c, i) => visit(c, `/components/${i}`))
      return [page.name as string, nodes] as const
    })
  )

/** The prototype's states a rule is judged in, and the roles; `member`/`viewer` see the 404. */
export const GATE_VIEWS = ['loaded', 'empty', 'error', 'undeclared'] as const
export const GATE_ROLES = ['admin', 'readonly'] as const

/** What a rule is judged against. */
export interface GateContext {
  readonly record: Readonly<Record<string, unknown>>
  readonly query: Readonly<Record<string, string>>
  readonly capabilities: ReadonlySet<string>
  readonly declares: boolean
}

const CAPABILITIES: Record<(typeof GATE_ROLES)[number], ReadonlySet<string>> = {
  admin: new Set(['admin-console', 'administer-accounts', 'edit-operations']),
  readonly: new Set(['admin-console', 'administer-accounts']),
}

/**
 * A field's value: a key spelled with its dot first (`status.raw`, the stored
 * status a relabelled record keeps beside its label), else the path.
 */
const valueAt = (record: Readonly<Record<string, unknown>>, path: string): unknown => {
  // `$record.x` reads the record's `x`; any other root (`$invitation.status`) is a field of its own
  const field = path.replace(/^\$record\./, '').replace(/^\$/, '')
  return field in record ? record[field] : pathAt(record, field)
}

const pathAt = (record: Readonly<Record<string, unknown>>, field: string): unknown =>
  field
    .split('.')
    .reduce<unknown>(
      (current, part) =>
        current === null || typeof current !== 'object'
          ? undefined
          : (current as Record<string, unknown>)[part],
      record
    )

const isEmpty = (value: unknown): boolean =>
  value === undefined ||
  value === null ||
  value === '' ||
  (Array.isArray(value) && value.length === 0)

/** The shared condition vocabulary over one value. */
export const holds = (value: unknown, rule: Loose): boolean => {
  const n = Number(value)
  const checks: boolean[] = []
  if ('eq' in rule) checks.push(String(value) === String(rule.eq))
  if ('neq' in rule) checks.push(String(value) !== String(rule.neq))
  if ('gt' in rule) checks.push(n > Number(rule.gt))
  if ('gte' in rule) checks.push(n >= Number(rule.gte))
  if ('lt' in rule) checks.push(n < Number(rule.lt))
  if ('lte' in rule) checks.push(n <= Number(rule.lte))
  if ('in' in rule) checks.push((rule.in as unknown[]).map(String).includes(String(value)))
  if ('notIn' in rule) checks.push(!(rule.notIn as unknown[]).map(String).includes(String(value)))
  if ('contains' in rule) checks.push(String(value ?? '').includes(String(rule.contains)))
  if (rule.isEmpty === true) checks.push(isEmpty(value))
  if (rule.isNotEmpty === true) checks.push(!isEmpty(value))
  return checks.every(Boolean)
}

/** Whether a `visibility` rule shows its node in `context`. */
export const visible = (rule: Loose, context: GateContext): boolean => {
  if (rule === null || typeof rule !== 'object') return true
  const checks: boolean[] = []
  if (rule.record) checks.push(holds(valueAt(context.record, rule.record.field), rule.record))
  if (rule.query) checks.push(holds(context.query[rule.query.name], rule.query))
  if (rule.capability) checks.push(context.capabilities.has(rule.capability))
  if (rule.unlessCapability) checks.push(!context.capabilities.has(rule.unlessCapability))
  if (rule.declares) checks.push(context.declares)
  if (rule.unlessDeclares) checks.push(!context.declares)
  if (rule.condition) {
    const { field, operator, value } = rule.condition
    checks.push(holds(valueAt(context.record, field), { [operator]: value }))
  }
  return checks.every(Boolean)
}

/** Every `view|role` context of a page, from its sample record and its query defaults. */
export const contextsOf = (
  page: string,
  query: Readonly<Record<string, string>>
): ReadonlyMap<string, GateContext> => {
  const variants = PAGE_VARIANTS[page]?.options
  const recordsOf = (
    variant: PageVariant | undefined
  ): Record<(typeof GATE_VIEWS)[number], Readonly<Record<string, unknown>>> => {
    const loaded = variantRecordOf(PAGE_RECORDS[page] ?? {}, variant)
    return {
      loaded,
      empty: emptyRecordOf(loaded),
      // a page whose read failed: an invitation link that no longer works
      error: {
        ...loaded,
        ...(loaded['invitation'] === undefined
          ? {}
          : { invitation: { ...(loaded['invitation'] as object), status: 'expired' } }),
      },
      undeclared: loaded,
    }
  }
  // `view|role`, and `view|role|variant` on a page drawn on several samples
  const samples: readonly (PageVariant | undefined)[] = variants ?? [undefined]
  return new Map(
    samples.flatMap((variant) => {
      const records = recordsOf(variant)
      return GATE_VIEWS.flatMap((view) =>
        GATE_ROLES.map(
          (role) =>
            [
              variant === undefined ? `${view}|${role}` : `${view}|${role}|${variant.key}`,
              {
                record: records[view],
                query,
                capabilities: CAPABILITIES[role],
                declares: view !== 'undeclared',
              },
            ] as const
        )
      )
    })
  )
}

/** Whether a rule needs the `undeclared` state to be reachable. */
export const readsDeclares = (rule: Loose): boolean =>
  rule !== null && typeof rule === 'object' && (rule.declares || rule.unlessDeclares)

/** The texts a template node draws, as the export prints them (`$record.x` → `[x]`). */
const drawnTexts = (node: Loose, strings: Readonly<Record<string, string>>): string[] => {
  const own = ['content', 'label', 'title']
    .map((k) => node?.[k])
    .filter((v): v is string => typeof v === 'string')
    .map((text) => (text.startsWith('$t:') ? (strings[text.slice(3).trim()] ?? '') : text))
    .map((text) => text.replace(/\$record\.([\w.]+)/g, '[$1]'))
    .filter((text) => text.trim() !== '' && !text.includes('$') && !text.includes('{'))
  const kids = Array.isArray(node?.children) ? node.children : []
  return [...own, ...kids.flatMap((child: Loose) => drawnTexts(child, strings))]
}

/** A template's gated nodes whose gate the export could not decide: `record` and `query`. */
const templateGates = (node: Loose, out: Loose[] = []): Loose[] => {
  if (Array.isArray(node)) node.forEach((child) => templateGates(child, out))
  else if (node !== null && typeof node === 'object') {
    const rule = node.visibility
    if (rule && (rule.record || rule.query)) out.push(node)
    for (const [k, v] of Object.entries(node)) if (k !== 'visibility') templateGates(v, out)
  }
  return out
}

/**
 * The element of a template placement that draws `node`: the smallest one whose
 * text holds every text the node draws (no child of it does), not already
 * claimed, and the FIRST such in document order. Gated nodes are judged in
 * config order, which is the order the template draws them in, so where
 * several nodes draw the same words (four "Degraded" badges, one per row and
 * one for the whole instance) each gate finds its own; a larger element that
 * merely holds those words, such as the row around a badge, is never taken.
 */
const drawnElementOf = (
  placement: El,
  texts: readonly string[],
  claimed: ReadonlySet<El>
): El | undefined => {
  if (texts.length === 0) return undefined
  const holds = (el: El): boolean => {
    const text = decode(textOf(el))
    return texts.every((t) => text.includes(t))
  }
  return [placement, ...walk(placement)].find(
    (el) => !claimed.has(el) && holds(el) && !elChildren(el).some(holds)
  )
}

/** One gate the board's logic answers: the `view|role` contexts that show its node. */
export interface Gate {
  readonly id: string
  readonly show: readonly string[]
}

/**
 * Give every gated node of the page a `data-proto-show` hole, and return the
 * gates (for the logic), whether any reads `declares`, and the nodes it could
 * not find (for the build report).
 */
export const applyGates = (input: {
  readonly pageRoot: El
  readonly page: string
  readonly nodes: readonly MappedNode[]
  readonly templates: readonly Loose[]
  readonly strings: Readonly<Record<string, string>>
  readonly query: Readonly<Record<string, string>>
}): { gates: Gate[]; declares: boolean; notes: string[] } => {
  const contexts = contextsOf(input.page, input.query)
  const gates: Gate[] = []
  const notes: string[] = []
  let declares = false
  const gate = (el: El, rule: Loose) => {
    const show = [...contexts].filter(([, c]) => visible(rule, c)).map(([k]) => k)
    if (readsDeclares(rule)) declares = true
    if (show.length === contexts.size) return
    const id = `g${gates.length}`
    gates.push({ id, show })
    setAttr(ownBox(el), 'data-proto-show', `{{vis.${id}}}`)
  }
  const byId = new Map(
    findAll(input.pageRoot, (e) => getAttr(e, 'data-sovrium-id') !== undefined).map((e) => [
      getAttr(e, 'data-sovrium-id') as string,
      e,
    ])
  )
  for (const node of input.nodes) {
    if (node.visibility !== undefined) {
      const el = byId.get(node.id)
      if (el) gate(el, node.visibility)
      else notes.push(`gated node ${node.id} is not drawn`)
    }
    if (node.provenance?.kind !== 'template') continue
    const template = input.templates.find((t) => t?.name === node.provenance?.name)
    const placement = byId.get(node.provenance.placement) ?? byId.get(node.id)
    if (!template || !placement) continue
    const claimed = new Set<El>()
    for (const gated of templateGates(template)) {
      const el = drawnElementOf(placement, drawnTexts(gated, input.strings), claimed)
      if (!el) continue
      claimed.add(el)
      gate(el, gated.visibility)
    }
  }
  return { gates, declares, notes }
}

/**
 * Mark what a page sample does not draw (`PageVariant.hides`): each element
 * hides while that sample is chosen. `#id` names an element and the field it
 * sits in (`data-slot="field"`); `[data-slot=x]` names every such slot.
 */
export const markSampleHides = (
  pageRoot: El,
  options: readonly { readonly key: string; readonly hides?: readonly string[] }[]
): void => {
  for (const option of options)
    for (const selector of option.hides ?? []) {
      const slot = /^\[data-slot=([\w-]+)\]$/.exec(selector)?.[1]
      const targets = slot
        ? findAll(pageRoot, (e) => getAttr(e, 'data-slot') === slot)
        : findAll(pageRoot, (e) => getAttr(e, 'id') === selector.slice(1)).map((e) => {
            for (let up = e.parent; up; up = up.parent)
              if (getAttr(up, 'data-slot') === 'field') return up
            return e
          })
      for (const el of targets)
        setAttr(ownBox(el), 'data-proto-sample-hidden', `{{vis.x_${option.key}}}`)
    }
}
