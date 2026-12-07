/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { escapeHtmlAttribute } from '@/domain/kernel/sanitize/html-escaping'
import { REFUSED_ACTION_URL } from '@/domain/kernel/url/action-address-pin'
import { fillActionUrl, isRequestAddressKey } from '@/domain/kernel/url/action-url'
import { ENDPOINT_KEY, fillEndpoint, REFUSED_ENDPOINT } from '@/domain/kernel/url/endpoint-value'
import {
  asLiteralValue,
  isDataKey,
  keepLiteralDollars,
} from '@/domain/models/app/pages/literal-token-service'
import {
  fillAddress,
  fillTagAddresses,
  isAddressProp,
  isClickAddress,
} from './record-address-attributes'
import { hasPlainTextPin, withPlainTextPin } from './record-substitution'
import type { Component } from '@/domain/models/app/pages/components'

/**
 * How a substituted VALUE is written into its template: `escapeHtmlAttribute` when the
 * template is HTML, `undefined` (verbatim) when it is text React escapes on
 * output.
 */
export type ValueEncoder = (value: string) => string

/**
 * Does a string start with markup — `renderHTMLElement`'s own raw-HTML test?
 *
 * Asked of the AUTHOR's template, before any value is substituted, so a value
 * can never decide which side of the test its template falls on.
 */
export const startsAsMarkup = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().startsWith('<')

/**
 * The encoder for the values substituted into one author template: the full
 * five-character HTML escape for an HTML template (its values may land in a
 * text or an attribute context, and the resolver cannot tell which), nothing
 * for a text template, where escaping would print the entities.
 */
export const encoderForTemplate = (template: string): ValueEncoder | undefined =>
  startsAsMarkup(template) ? escapeHtmlAttribute : undefined

/**
 * Walk a page tree and substitute into every string leaf, with the two
 * decisions a plain string walk cannot take — the one rule shared by the
 * `$app`, `$param` and `$query` passes, so the three cannot drift apart.
 *
 * `renderHTMLElement` renders `content` as raw HTML when it starts with `<`, and
 * each of these passes can carry a value a visitor chose: a decoded address
 * segment, a request header, a query value.
 *
 *  - An HTML template (`<h1>Posts tagged $param.tag</h1>`) keeps its markup and
 *    takes each value HTML-escaped, so the value contributes text, never
 *    elements. A component whose content an earlier pass already pinned to
 *    text is filled verbatim instead: React escapes it, and escaping here too
 *    would print the entities.
 *  - A text template (`$param.tag`) takes each value verbatim, and when the
 *    result would now read as markup the content is pinned to text — the same
 *    pin `$record.*` substitution sets — so a value cannot flip the element
 *    onto the raw-HTML branch.
 *
 * `fill` substitutes one string, applying `encode` to each value it writes.
 * `templateOf` names the template a string is filled INTO when that is not the
 * string itself — the translation of a `$t:` key the pass fills — so the
 * markup-or-text decision, and the pin, are taken on what the reader is
 * actually shown.
 *
 * A string under an `endpoint` key is an address the element reads, not text:
 * each value is filled into it as ONE value (`fillEndpoint`), and an endpoint a
 * value cannot stay one value in is refused, so the element reads nothing.
 * The address a request is sent to — a fetch action's `url`, a toast's
 * `actionUrl` (`isRequestAddressKey`) — is filled by the same rule
 * (`fillActionUrl`), and one a value cannot stay one value in sends nothing.
 * `{ endpoints: 'as-written' }` is for a pass whose values are the server's own
 * facts about where the app is served (`$app`), which an author may write as
 * an address prefix.
 *
 * `{ held }` names the namespace of a pass whose values a visitor chose (`param`,
 * `query`): a value of it that BEGINS an address (an `href`, `src`, `srcset`,
 * `action` or `formaction` of an HTML template's tag, or an address property
 * of a component, `isAddressProp`) chooses its scheme, so it is held to the
 * address check a record value is held to (`record-address-attributes.ts`): an
 * attribute it refuses is left empty, a property left out.
 *
 * Each value is filled ONCE: a reference a value carries (a route segment
 * spelling `$record.code`) is written as text, and no later pass reads it
 * (`asLiteralValue`, released as `$` with the finished document). A data
 * position (a filter, a `dataSource`, a visibility rule: `isDataKey`) is read,
 * not printed, and takes its values as they are.
 */
export const substituteTemplatesDeep = (
  value: unknown,
  fill: (str: string, encode: ValueEncoder | undefined) => string,
  templateOf: (str: string) => string = (str) => str,
  options: TemplateFillOptions = {}
): unknown =>
  walk(
    value,
    { fill, templateOf, endpoints: options.endpoints ?? 'one-value', held: options.held },
    { under: undefined, pinnedToText: false, data: false }
  )

/** How a pass treats addresses: its endpoints, and the namespace whose addresses it holds. */
export interface TemplateFillOptions {
  readonly endpoints?: 'one-value' | 'as-written'
  readonly held?: string
}

interface TemplateFill {
  readonly fill: (str: string, encode: ValueEncoder | undefined) => string
  readonly templateOf: (str: string) => string
  readonly endpoints: 'one-value' | 'as-written'
  readonly held: string | undefined
}

/** The held namespace of `pass`, when `text` names it; `undefined` otherwise. */
const heldIn = (pass: TemplateFill, text: string): string | undefined =>
  pass.held !== undefined && text.includes(`$${pass.held}.`) ? pass.held : undefined

/** `encode` after the value's references are held as text: the value is filled once. */
const literally =
  (encode: ValueEncoder | undefined): ValueEncoder =>
  (value) =>
    encode === undefined ? asLiteralValue(value) : encode(asLiteralValue(value))

/**
 * An HTML template string, each value written for the place it lands in
 * (`fillTagAddresses`): an address a held value begins checked, a value in an
 * unquoted attribute written for it, and a value where it is not text (a
 * script, a style, a handler, a name) written empty.
 */
const fillMarkup = (
  markup: string,
  pass: TemplateFill,
  written: { readonly encode: ValueEncoder; readonly data: boolean }
): string => {
  const { encode, data } = written
  const held = heldIn(pass, markup)
  const fill = (text: string, encodeValue?: ValueEncoder): string =>
    pass.fill(text, data ? encodeValue : literally(encodeValue))
  return fillTagAddresses(markup, { fill, held: (namespace) => namespace === held }, encode)
}

/** An endpoint string, each value filled as one value; refused when one cannot stay so. */
const fillEndpointLeaf = (endpoint: string, pass: TemplateFill): string =>
  fillEndpoint(endpoint, (part, encode) => pass.fill(part, encode)) ?? REFUSED_ENDPOINT

/** An address a request is sent to, filled the same way; refused, nothing is requested. */
const fillRequestLeaf = (address: string, pass: TemplateFill): string =>
  fillActionUrl(address, (part, encode) => pass.fill(part, encode)) ?? REFUSED_ACTION_URL

/**
 * Where the walk is: the key the value sits under, whether its content is
 * pinned to text, and whether it is inside a data position (`isDataKey`).
 */
interface WalkPlace {
  readonly under: string | undefined
  readonly pinnedToText: boolean
  readonly data: boolean
}

/**
 * The fill of a string that is an address, or `undefined` for any other entry;
 * `{ address: undefined }` when the address check refuses it, the entry then
 * left out.
 */
const addressLeaf = (
  node: Readonly<Record<string, unknown>>,
  key: string,
  walked: {
    readonly pass: TemplateFill
    readonly under: string | undefined
    readonly data: boolean
  }
): { readonly address: string | undefined } | undefined => {
  const entry = node[key]
  const { pass, under } = walked
  if (typeof entry !== 'string' || pass.endpoints !== 'one-value') return undefined
  if (key === ENDPOINT_KEY) return { address: fillEndpointLeaf(entry, pass) }
  if (isRequestAddressKey(node, key, under)) return { address: fillRequestLeaf(entry, pass) }
  const held = heldIn(pass, entry)
  if (!(isAddressProp(key) || isClickAddress(key, under)) || held === undefined) return undefined
  const fillText = (text: string): string =>
    pass.fill(text, walked.data ? undefined : asLiteralValue)
  const address = fillAddress(key, entry, fillText, (namespace) => namespace === held)
  return { address: address === undefined ? undefined : keepLiteralDollars(address) }
}

/** One string leaf: an HTML template filled for its places, a text template filled verbatim. */
const walkString = (value: string, pass: TemplateFill, place: WalkPlace): string => {
  const encode = place.pinnedToText ? undefined : encoderForTemplate(pass.templateOf(value))
  if (encode !== undefined) return fillMarkup(value, pass, { encode, data: place.data })
  return pass.fill(value, place.data ? undefined : asLiteralValue)
}

const walk = (value: unknown, pass: TemplateFill, place: WalkPlace): unknown => {
  const { under, data } = place
  if (typeof value === 'string') return walkString(value, pass, place)
  if (Array.isArray(value))
    return value.map((item) => walk(item, pass, { under, pinnedToText: false, data }))
  if (!isRecord(value)) return value
  const node = value
  const pinned = hasPlainTextPin(node['props'])
  const mapped = Object.fromEntries(
    Object.entries(node).flatMap(([key, entry]) => {
      const leaf = addressLeaf(node, key, { pass, under, data })
      if (leaf === undefined) {
        const inner = { under: key, pinnedToText: pinned && key === 'content' }
        return [[key, walk(entry, pass, { ...inner, data: data || isDataKey(key) })]]
      }
      return leaf.address === undefined ? [] : [[key, leaf.address]]
    })
  )
  const authored = node['content']
  const template = typeof authored === 'string' ? pass.templateOf(authored) : authored
  const flipped = !startsAsMarkup(template) && startsAsMarkup(mapped['content'])
  return flipped
    ? { ...mapped, props: withPlainTextPin(mapped['props'] as Component['props'], true) }
    : mapped
}
