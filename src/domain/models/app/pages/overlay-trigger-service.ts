/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which overlays a component tree ADDRESSES — the ids its triggers open — and
 * which of them a reader is left with.
 *
 * Two trigger shapes name an overlay by id: a click interaction
 * (`interactions.click.modal: <id>`, at the root or under `props`) and an
 * `openSheet` or `openDialog` action (`{ action: 'openSheet', component: <id> }`,
 * on a row click, a button or a menu item). Both are read wherever they sit on
 * a node's own fields; the components a node keeps
 * (`component-places-service.ts`) are walked as nodes of their own.
 *
 * A trigger INSIDE the overlay it addresses (a "back" button that re-opens
 * its own dialog) does not count: an overlay cannot keep itself on the page.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { ownFieldsOf, renderedChildLists } from './component-places-service'
import { pruneNodes } from './component-prune-service'

/** Component types an author opens by id — the ones a trigger can address. */
const OVERLAY_TYPES: ReadonlySet<string> = new Set([
  'dialog',
  'alert-dialog',
  'sheet',
  'drawer',
  'record-drawer',
  'popover',
  'hover-card',
])

/** The id an overlay is addressed by, when the node is one. */
export function overlayIdOf(node: unknown): string | undefined {
  if (!isRecord(node) || typeof node['type'] !== 'string') return undefined
  if (!OVERLAY_TYPES.has(node['type'])) return undefined
  const props = isRecord(node['props']) ? node['props'] : {}
  const id = props['id'] ?? node['id']
  return typeof id === 'string' && id !== '' ? id : undefined
}

/** Overlay ids named by one value of a node's own fields, at any depth. */
function targetsInValue(value: unknown, depth: number): readonly string[] {
  if (depth > 6) return []
  if (Array.isArray(value)) return value.flatMap((item) => targetsInValue(item, depth + 1))
  if (!isRecord(value)) return []
  const own = [
    ...(isRecord(value['click']) && typeof value['click']['modal'] === 'string'
      ? [value['click']['modal']]
      : []),
    ...((value['action'] === 'openSheet' || value['action'] === 'openDialog') &&
    typeof value['component'] === 'string'
      ? [value['component']]
      : []),
  ]
  const nested = Object.values(value).flatMap((inner) => targetsInValue(inner, depth + 1))
  return [...own, ...nested]
}

/** One trigger: the overlay it opens, and the overlays it sits inside. */
interface Opener {
  readonly target: string
  readonly within: ReadonlySet<string>
}

const NOWHERE: ReadonlySet<string> = new Set()

function openersFromNode(node: unknown, enclosing: ReadonlySet<string>): readonly Opener[] {
  if (!isRecord(node)) return []
  const own = targetsInValue(ownFieldsOf(node), 0)
    .filter((id) => !enclosing.has(id))
    .map((target) => ({ target, within: enclosing }))
  const selfId = overlayIdOf(node)
  const inside = selfId === undefined ? enclosing : new Set([...enclosing, selfId])
  return [
    ...own,
    ...renderedChildLists(node)
      .flat()
      .flatMap((child) => openersFromNode(child, inside)),
  ]
}

/** Every trigger of `components`, less those inside the overlay they open. */
const openersOf = (components: readonly unknown[] | undefined): readonly Opener[] =>
  (components ?? []).flatMap((node) => openersFromNode(node, NOWHERE))

const targetsOf = (openers: readonly Opener[]): ReadonlySet<string> =>
  new Set(openers.map(({ target }) => target))

/** Every overlay id the triggers of `components` open. */
export function collectOverlayTargets(
  components: readonly unknown[] | undefined
): ReadonlySet<string> {
  return targetsOf(openersOf(components))
}

/**
 * The overlays a reader can get to: those a trigger outside every overlay
 * opens, then those a trigger inside an overlay she can get to opens, and so
 * on. `stands` names the overlays that wait on no trigger, whose own triggers
 * are within reach from the start.
 */
function reachedOverlays(
  openers: readonly Opener[],
  stands: (id: string) => boolean,
  reached: ReadonlySet<string> = NOWHERE
): ReadonlySet<string> {
  const next = targetsOf(
    openers.filter(({ within }) => [...within].every((id) => stands(id) || reached.has(id)))
  )
  return next.size === reached.size ? reached : reachedOverlays(openers, stands, next)
}

/**
 * `gated` without every overlay the gates left no way to open.
 *
 * An overlay (dialog, drawer, popover) that an author opens by id is part of
 * the affordance its trigger offers: a create form behind an admin-only
 * button is as much the admin's as the button is. So when the gates leave a
 * viewer no way to an overlay the authored page opened, the overlay goes with
 * its triggers — absent from the HTML, exactly as a gated
 * component is, never rendered and hidden, and nothing in it answers a press.
 * An overlay's own `visibility` still applies on top (the gates already ran
 * over it), so the two compose as AND.
 *
 * A trigger inside an overlay counts only once that overlay can be opened
 * itself, so a dialog opened from a dialog that left goes too, and so do two
 * that only open each other.
 *
 * An overlay no trigger addresses (opened by a record binding, or always
 * open) is not touched: it was never an affordance of a trigger. Neither are
 * overlays that open one another and that nothing else opened as authored.
 *
 * @param authored - the tree BEFORE the gates, which names every trigger
 * @param gated - the tree AFTER them, which names the triggers this viewer keeps
 */
export function withoutUnopenedOverlays<T extends readonly unknown[] | undefined>(
  authored: T,
  gated: T
): T {
  if (gated === undefined) return gated
  const written = openersOf(authored)
  if (written.length === 0) return gated
  const addressed = targetsOf(written)
  const opened = reachedOverlays(written, (id) => !addressed.has(id))
  const kept = reachedOverlays(openersOf(gated), (id) => !opened.has(id))
  const orphaned = new Set([...addressed].filter((id) => !kept.has(id)))
  if (orphaned.size === 0) return gated
  return pruneNodes(gated, {
    keep: (node) => {
      const id = overlayIdOf(node)
      return id === undefined || !orphaned.has(id)
    },
  }) as T
}
