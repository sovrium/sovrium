/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A repeat copy's typed keys and props, resolved against the copy's printable
 * scopes (`record-repeat-expansion.ts`).
 *
 * A copy's sentences — `title`, `description`, `label` — resolve as TEXT. Its
 * `href`, `src` and `alt`, on the node or in its props, take the stored value,
 * exactly as `$record.` fills those props on a bound page: an address a value
 * begins is held to a web address or a site path (`fillAddress`), left out of
 * the props or cleared on the node when refused. A `data-*` prop resolves; every
 * other prop keeps its tokens verbatim.
 */

import {
  substituteScopedVars,
  withScopesText,
} from '@/domain/models/app/pages/substitute-record-vars'
import { type RenderProps } from './component-rewrite'
import { fillAddress, isAddressProp, type HeldNamespace } from './record-address-attributes'
import type { Component } from '@/domain/models/app/pages/components'

/** Per namespace, the fields a token may print. */
export type PrintableScopes = Readonly<Record<string, Readonly<Record<string, unknown>>>>

/** The sentences a copy carries on its own node, resolved as text. */
const TEXT_KEYS: ReadonlySet<string> = new Set(['title', 'description', 'label'])

/** The addresses and the alternative text a copy carries, resolved to the stored value. */
const ADDRESS_KEYS: ReadonlySet<string> = new Set(['href', 'src', 'alt'])

/** Every namespace a copy fills (`record`, and the `as` of each enclosing repeat): a value of one chooses the address it begins. */
const heldIn =
  (printable: PrintableScopes): HeldNamespace =>
  (namespace) =>
    Object.hasOwn(printable, namespace)

/**
 * One address-or-alt string of a copy, as the stored value. An address a
 * scoped value BEGINS is held to a web address or a site path, as on a bound
 * page (`fillAddress`); `undefined` when the check refuses it.
 */
export function addressInScope(
  key: string,
  value: string,
  printable: PrintableScopes
): string | undefined {
  const fill = (text: string): string => substituteScopedVars(text, printable)
  return isAddressProp(key) ? fillAddress(key, value, fill, heldIn(printable)) : fill(value)
}

/**
 * A copy's props: `data-*` and address strings resolve, every other prop is
 * left as written. An address the check refuses leaves the props.
 */
export function propsInScope(
  props: RenderProps | undefined,
  printable: PrintableScopes
): RenderProps | undefined {
  if (props === undefined) return props
  return Object.fromEntries(
    Object.entries(props).flatMap(([key, value]) => {
      if (typeof value !== 'string') return [[key, value]]
      if (ADDRESS_KEYS.has(key)) {
        const address = addressInScope(key, value, printable)
        return address === undefined ? [] : [[key, address]]
      }
      return [[key, key.startsWith('data-') ? substituteScopedVars(value, printable) : value]]
    })
  )
}

/**
 * A copy's own typed keys: its sentences as text, its addresses as the stored
 * value. An address the check refuses is CLEARED, never left as its token.
 */
export function typedKeysInScope(node: Component, printable: PrintableScopes): RenderProps {
  const text = withScopesText(printable)
  return Object.fromEntries(
    Object.entries(node).flatMap(([key, value]) => {
      if (typeof value !== 'string') return []
      if (TEXT_KEYS.has(key)) return [[key, substituteScopedVars(value, text)]]
      if (ADDRESS_KEYS.has(key)) return [[key, addressInScope(key, value, printable)]]
      return []
    })
  )
}
