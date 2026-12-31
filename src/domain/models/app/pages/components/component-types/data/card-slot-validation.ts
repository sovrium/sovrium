/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Decode rule for a card SLOT — a board card's `card.children`, a gallery
 * card's `galleryCard.children` and hover overlay, a carousel's card. A data
 * component a template brings in is refused like one written there.
 *
 * A card slot draws RECORD components bound to its card: text, a badge, an
 * avatar, a QR code, an image — each reading `$record.<field>` of the record
 * the card stands for. A DATA component (a list, a grid, a chart) placed there
 * would be one query per card, and it reaches the browser with any
 * `$currentUser` token it carries unresolved, because the page's request-time
 * passes never walk a card slot. So it is refused at boot, naming the slot and
 * the component, rather than rendered as something that looks deliberate.
 *
 * A card slot's children decode as open records, so a `qr-code` there is not
 * checked by the page `qr-code` schema. Its `size` and `ecc` are checked here
 * against that schema's own fields: the browser writes `size` into the symbol's
 * SVG markup, and an `ecc` outside L/M/Q/H makes the encoder throw.
 *
 * Runs over the RAW config at the shared decode boundary
 * (`decodeAppConfigObject` → `runSemanticChecks`), so boot, `sovrium validate`
 * and a watch reload reach the same verdict. Pure: no I/O.
 */

import { Schema } from 'effect'
import { locatedObjectNodes } from '@/domain/kernel/config-parsing/config-node-walk'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { cardListsOf, type PlacePath } from '../../../component-places-service'
import { qrCodeFields } from '../content/qr-code'

type RawRecord = Readonly<Record<string, unknown>>

/** Component types that read their own records — never allowed in a card slot. */
const DATA_COMPONENT_TYPES: ReadonlySet<string> = new Set([
  'table',
  'list',
  'kanban',
  'gallery',
  'carousel',
  'event-calendar',
  'chart',
  'kpi',
  'timeline',
  'graph',
  'matrix',
  'form',
])

/** Where each card-bearing component keeps its slot. */
const CARD_SLOTS: readonly { readonly type: string; readonly slot: string }[] = [
  { type: 'kanban', slot: 'card' },
  { type: 'gallery', slot: 'galleryCard' },
]

/** True when the node reads records of its own, which a card never draws. */
export const isDataComponent = (node: unknown): boolean =>
  isRecord(node) &&
  ((typeof node['type'] === 'string' && DATA_COMPONENT_TYPES.has(node['type'])) ||
    node['dataSource'] !== undefined)

/** The templates a config declares, by name. */
const templatesOf = (config: RawRecord): ReadonlyMap<string, RawRecord> =>
  new Map(
    (Array.isArray(config['components']) ? config['components'] : [])
      .filter(isRecord)
      .flatMap((template): readonly [string, RawRecord][] =>
        typeof template['name'] === 'string' ? [[template['name'], template]] : []
      )
  )

/** The template an entry places by `$ref` or `component`, when it names one. */
const referencedName = (entry: RawRecord): string | undefined => {
  const name = entry['$ref'] ?? entry['component']
  return typeof name === 'string' ? name : undefined
}

/**
 * Every data component written in a slot's children, at any depth, by type. A
 * template placed by reference is not judged here: what it brings in is refused
 * by {@link placedDataComponentRefusals}, which names the template.
 */
function dataComponentsIn(children: unknown): readonly string[] {
  if (!Array.isArray(children)) return []
  return children.flatMap((child: unknown) => {
    if (!isRecord(child) || referencedName(child) !== undefined) return []
    const self = isDataComponent(child) ? [String(child['type'] ?? 'component')] : []
    return [...self, ...dataComponentsIn(child['children'])]
  })
}

/** The data components a template's tree holds, through the templates it places in turn. */
function templateDataComponents(
  template: RawRecord,
  templates: ReadonlyMap<string, RawRecord>,
  seen: ReadonlySet<string>
): readonly string[] {
  const name = referencedName(template)
  const placed = name === undefined ? undefined : templates.get(name)
  if (name !== undefined) {
    return placed === undefined || seen.has(name)
      ? []
      : templateDataComponents(placed, templates, new Set([...seen, name]))
  }
  const self = isDataComponent(template) ? [String(template['type'] ?? 'component')] : []
  const children = Array.isArray(template['children']) ? template['children'] : []
  return [
    ...self,
    ...children.filter(isRecord).flatMap((child) => templateDataComponents(child, templates, seen)),
  ]
}

/** Every object at any depth. */
function collectNodes(node: unknown): readonly RawRecord[] {
  if (Array.isArray(node)) return node.flatMap(collectNodes)
  if (!isRecord(node)) return []
  return [node, ...Object.values(node).flatMap(collectNodes)]
}

/** A card `qr-code`'s options, held to the page `qr-code`'s own field schemas. */
const isCardQrOption = {
  size: Schema.is(qrCodeFields.size.schema),
  ecc: Schema.is(qrCodeFields.ecc.schema),
} as const

/** The `size` / `ecc` of every `qr-code` in a slot's children that its schema refuses. */
function qrOptionViolations(type: string, slot: string, children: unknown): readonly string[] {
  return collectNodes(children)
    .filter((node) => node['type'] === 'qr-code')
    .flatMap((node) =>
      (['size', 'ecc'] as const)
        .filter((key) => node[key] !== undefined && !isCardQrOption[key](node[key]))
        .map(
          (key) =>
            `${type}: a \`qr-code\` in \`${slot}.children\` has an invalid \`${key}\` (${JSON.stringify(node[key])}) — \`size\` is a whole number of pixels above 0 and \`ecc\` one of L, M, Q, H, as on a page \`qr-code\`.`
        )
    )
}

/** The violations of one card-bearing component. */
function slotViolations(node: RawRecord): readonly string[] {
  return CARD_SLOTS.flatMap(({ type, slot }) => {
    if (node['type'] !== type) return []
    const card = node[slot]
    if (!isRecord(card)) return []
    return [
      ...dataComponentsIn(card['children']).map(
        (found) =>
          `${type}: \`${slot}.children\` holds a data component (\`${found}\`). A card slot draws components bound to its card's record — text, badge, avatar, qr-code, image; place the \`${found}\` on the page instead.`
      ),
      ...qrOptionViolations(type, slot, card['children']),
    ]
  })
}

/**
 * Whether {@link slotViolations} already refuses a data component written
 * straight in a card's list ({@link CARD_SLOTS}), so that one placement gives
 * one sentence.
 */
const isJudgedAt = (type: string, path: PlacePath): boolean =>
  CARD_SLOTS.some((card) => card.type === type && path.join('.') === `${card.slot}.children`)

/** A data component placed in a card: where it is, what it is, and the template bringing it. */
interface PlacedDataComponent {
  readonly at: string
  readonly found: readonly string[]
  readonly template?: string
}

/**
 * Every placement of a data component in a card list, at any depth: a template
 * whose tree holds one, and a data component written in a list
 * {@link slotViolations} does not judge. A data component is refused whole, so
 * nothing inside it is looked at.
 */
function placedDataComponentsIn(
  entries: unknown,
  at: string,
  context: { readonly judged: boolean; readonly templates: ReadonlyMap<string, RawRecord> }
): readonly PlacedDataComponent[] {
  if (!Array.isArray(entries)) return []
  return entries.flatMap((entry: unknown, index): readonly PlacedDataComponent[] => {
    if (!isRecord(entry)) return []
    const here = `${at}[${index}]`
    const template = referencedName(entry)
    if (template !== undefined) {
      const found = templateDataComponents(entry, context.templates, new Set())
      return found.length === 0 ? [] : [{ at: here, found, template }]
    }
    if (isDataComponent(entry)) {
      return context.judged ? [] : [{ at: here, found: [String(entry['type'] ?? 'component')] }]
    }
    return placedDataComponentsIn(entry['children'], `${here}.children`, context)
  })
}

/** The value at `path` under `node`, when every step is an object. */
const valueAt = (node: unknown, path: readonly string[]): unknown =>
  path.reduce<unknown>((value, key) => (isRecord(value) ? value[key] : undefined), node)

/** The sentence refusing one placement. */
const placementRefusal = ({ at, found, template }: PlacedDataComponent): string =>
  `${at} ${template === undefined ? 'is' : `places template "${template}", which holds`} a ` +
  `data component (\`${found.join('`, `')}\`): a card draws only components bound to its ` +
  `record. Place the \`${found[0]}\` on the page instead.`

/**
 * One refusal per placement that puts a data component in a board's, a
 * gallery's or a carousel's card without writing it straight in a judged slot:
 * a template whose tree holds one, placed in the card, its hover overlay or
 * inside a container there, and one written in a gallery's hover overlay or a
 * carousel's card.
 */
function placedDataComponentRefusals(config: RawRecord): readonly string[] {
  const templates = templatesOf(config)
  return locatedObjectNodes(config['pages'], 'pages').flatMap(({ node, path }) => {
    const type = String(node['type'])
    return cardListsOf(type).flatMap((list) =>
      placedDataComponentsIn(valueAt(node, list), `${path}.${list.join('.')}`, {
        judged: isJudgedAt(type, list),
        templates,
      }).map(placementRefusal)
    )
  })
}

/**
 * Refuse a data component in any card of any page, written there or brought in
 * by a template.
 *
 * @returns one message per offending component or placement, empty when every
 *   card holds record components only
 */
export function validateCardSlotComponents(config: unknown): readonly string[] {
  if (!isRecord(config) || !Array.isArray(config['pages'])) return []
  return [
    ...collectNodes(config['pages']).flatMap(slotViolations),
    ...placedDataComponentRefusals(config),
  ]
}
