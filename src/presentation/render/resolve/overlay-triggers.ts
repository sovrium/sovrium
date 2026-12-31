/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import {
  placesBesideChildrenOf,
  rewritePlaces,
} from '@/domain/models/app/pages/component-places-service'
import {
  collectOverlayTargets,
  overlayIdOf,
} from '@/domain/models/app/pages/overlay-trigger-service'

type NodeRecord = Readonly<Record<string, unknown>>

/**
 * The render-time field that tells a dialog it HAS an opener: some trigger in
 * the page config names its id. Set by {@link markAddressedDialogs}, read by the
 * dialog renderer, and never authorable — it is added after the config decodes.
 */
const HAS_OPENER_KEY = '_hasOpener'

/** Overlay types (dialogs, drawers, sheets) whose initial open state depends on having an opener. */
const DIALOG_TYPES: ReadonlySet<string> = new Set(['dialog', 'alert-dialog', 'drawer', 'sheet'])

/**
 * `node` with each component it keeps mapped by `visit`. A specimen's component
 * is a subject shown as written, so nothing in it is marked.
 */
const mapComponents = (node: NodeRecord, visit: (child: unknown) => unknown): NodeRecord => {
  if (node['type'] === 'specimen') return node
  const places = [['children'], ...placesBesideChildrenOf(node)]
  return rewritePlaces(node, places, (entries) => entries.map(visit))
}

function markNode(node: unknown, addressed: ReadonlySet<string>): unknown {
  if (!isRecord(node)) return node
  const id = overlayIdOf(node)
  const marked =
    id !== undefined && DIALOG_TYPES.has(String(node['type'])) && addressed.has(id)
      ? { ...node, [HAS_OPENER_KEY]: true }
      : node
  return mapComponents(marked, (child) => markNode(child, addressed))
}

/**
 * Mark every dialog some trigger in `authored` opens — wherever that trigger
 * sits: in a tab panel not opened yet, behind a query gate, inside another
 * overlay. The decision is made from the page CONFIG, on the server, so it does
 * not depend on which triggers happen to be drawn when the dialog mounts: a
 * dialog with an opener waits closed for it, and one nothing names opens on its
 * own.
 */
export function markAddressedDialogs<T extends readonly unknown[] | undefined>(
  authored: readonly unknown[] | undefined,
  components: T
): T {
  if (components === undefined) return components
  const addressed = collectOverlayTargets(authored)
  if (addressed.size === 0) return components
  return components.map((node) => markNode(node, addressed)) as unknown as T
}

/**
 * `hasOpener: true` for a dialog a trigger in the page config opens
 * ({@link markAddressedDialogs}), so the island mounts it closed; nothing
 * otherwise, so a dialog outside that pass keeps its own mount-time judgement.
 */
export function openerProp(component: unknown): { readonly hasOpener?: true } {
  return isRecord(component) && component[HAS_OPENER_KEY] === true ? { hasOpener: true } : {}
}
