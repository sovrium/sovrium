/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The addresses of a record drawer's composed-content slot, filled from the
 * record the drawer opened on.
 *
 * The slot is drawn on the server before anyone knows which record it opens
 * on, so a link's `href="$record.meet_url"` reaches the browser as written.
 * This pass fills it with the rule the server's own pass follows for an
 * author's address (`render/resolve/record-address-attributes.ts`):
 *
 *  - a value the record BEGINS (`$record.meet_url`) chooses the scheme, so it
 *    is written only when {@link toSafeAssetUrl} admits it (a web address or a
 *    path on this site), and the attribute is removed otherwise: an empty or a
 *    script value leaves the link with no address, never the token;
 *  - a token after the author's own text (`/rooms/$record.room`) does not
 *    choose the scheme, the author did, and is filled as written.
 *
 * The value goes in through `setAttribute`, a value by construction, never
 * markup (standing rule S4). `pristine` keeps each attribute as the author
 * wrote it, so a drawer re-opened on another record fills it again rather than
 * finding the first record's values in place. A repeating container is not
 * entered: its copies answer to their own element (`record-drawer-repeat.ts`).
 */

import { heldCandidates, withoutParserLead } from '@/domain/kernel/url/address-candidates'
import { toSafeAssetUrl } from '@/domain/kernel/url/asset-url-safety'
import { substituteRecordVars } from '@/domain/models/app/pages/substitute-record-vars'
import { isRepeatHost } from './record-drawer-repeat'

type RawRecord = Readonly<Record<string, unknown>>

/**
 * The attributes holding an address an element opens or loads: the server
 * pass's (`href`, `src`, `srcset`, `action`, `formaction`, an `<object>`'s
 * `data`, `xlink:href`) and the two its address properties add (`poster`,
 * `cite`).
 */
const ADDRESS_ATTRIBUTES = [
  'href',
  'src',
  'srcset',
  'action',
  'formaction',
  'data',
  'poster',
  'cite',
  'xlink:href',
] as const

/** Per element, its address attributes as the author wrote them. */
export type PristineAddresses = WeakMap<Element, ReadonlyMap<string, string>>

/** One address, filled from `record` and held to the address check when the record begins it. */
const filledAddress = (source: string, record: RawRecord): string | undefined =>
  withoutParserLead(source).startsWith('$record.')
    ? toSafeAssetUrl(substituteRecordVars(source, record))
    : substituteRecordVars(source, record)

/** A candidate list (`srcset`), each candidate held on its own, its descriptor kept. */
const filledCandidates = (source: string, record: RawRecord): string | undefined =>
  heldCandidates(
    source,
    (address) => filledAddress(address, record) || undefined,
    (descriptor) => descriptor
  )

/** Every element under `node` in the drawer's scope: a repeating container, not what is under it. */
const scopeElements = (node: Element): readonly Element[] =>
  Array.from(node.children).flatMap((child) =>
    isRepeatHost(child) ? [child] : [child, ...scopeElements(child)]
  )

/** The address attributes of `element` that carry a record token, as written. */
const tokenAddresses = (element: Element): ReadonlyMap<string, string> =>
  new Map(
    ADDRESS_ATTRIBUTES.flatMap((name) => {
      const value = element.getAttribute(name)
      return value !== null && value.includes('$record.') ? [[name, value] as const] : []
    })
  )

/** Fill the slot's address attributes from `record` (see the module note). */
export function resolveSlotAddresses(
  root: HTMLElement,
  record: RawRecord,
  pristine: PristineAddresses
): void {
  scopeElements(root).forEach((element) => {
    const written = pristine.get(element) ?? tokenAddresses(element)
    if (written.size === 0) return
    pristine.set(element, written)
    written.forEach((source, name) => {
      const value =
        name === 'srcset' ? filledCandidates(source, record) : filledAddress(source, record)
      if (value === undefined || value === '') element.removeAttribute(name)
      else if (element.getAttribute(name) !== value) element.setAttribute(name, value)
    })
  })
}
