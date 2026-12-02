/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Values that BEGIN an address attribute of an author's tag: a record's, and a
 * value the visitor chose (a route segment, a query value).
 *
 * HTML-escaping a value keeps it inside the author's attribute, but it does
 * not make it a safe ADDRESS: `href="$record.website"` filled with a stored
 * `javascript:…` is a well-formed attribute that runs script when it is
 * followed, and `src="$param.step"` filled with `data:…` loads content the
 * author never chose. When a token is the START of an `href`, `src`, `action`
 * or `formaction` value, or of a `srcset` candidate, the value decides the
 * scheme — so the substituted value is written only when {@link toSafeAssetUrl}
 * admits it (a web address, or a path on this site), and the address is left
 * EMPTY otherwise. Empty rather than `#`: an empty `src` fetches nothing, where
 * `#` would request the page again.
 *
 * A token placed after the author's own text (`href="/m/$record.slug"`) does
 * not choose the scheme — the author did — and is filled exactly as before.
 *
 * Which namespaces are held is the caller's: the record pass holds the
 * namespaces it fills, the `$param` and `$query` passes their own. The check
 * itself is this one, for every pass.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { heldCandidates } from '@/domain/kernel/url/address-candidates'
import { toSafeAssetUrl } from '@/domain/kernel/url/asset-url-safety'
import { substituteScopedVars } from '@/domain/models/app/pages/substitute-record-vars'
import {
  fillAuthorMarkup,
  opensOnHeld,
  type HeldNamespace,
  type MarkupFill,
} from './author-markup-fill'

export type { HeldNamespace } from './author-markup-fill'

type Scopes = Readonly<Record<string, Readonly<Record<string, unknown>>>>

/** The record pass's held namespace, the default of every helper below. */
const RECORD_NAMESPACE: HeldNamespace = (namespace) => namespace === 'record'

/**
 * Fill the tokens of an author's markup by `pass` (`fillAuthorMarkup`): each
 * value escaped by `escape`, an address a held value would open held to a web
 * address or a site path, a value in an unquoted attribute, an event handler
 * or an `srcdoc` written for that place.
 */
export const fillTagAddresses = (
  tag: string,
  pass: MarkupFill,
  escape: (value: string) => string
): string => fillAuthorMarkup(tag, pass, escape)

/**
 * The component properties that hold an address an element opens or loads:
 * the HTML attributes that take a URL (`href`, `src`, `srcset`, `poster`,
 * `action`, `formAction`, `cite`, `xlinkHref`), in the spellings a config
 * writes them, plus `srcDark`, an image's dark-scheme `src`.
 */
const ADDRESS_PROPS: ReadonlySet<string> = new Set([
  'href',
  'src',
  'srcDark',
  'srcset',
  'srcSet',
  'poster',
  'action',
  'formAction',
  'formaction',
  'cite',
  'xlinkHref',
])

/** Whether a component property holds an address (see {@link ADDRESS_PROPS}). */
export const isAddressProp = (key: string): boolean => ADDRESS_PROPS.has(key)

/**
 * Whether `key`, under `under`, is a click interaction's destination
 * (`interactions.click.navigate`, `.openUrl`): an address the click follows,
 * held as an address property is.
 */
export const isClickAddress = (key: string, under: string | undefined): boolean =>
  under === 'click' && (key === 'navigate' || key === 'openUrl')

/**
 * One address PROPERTY of a component, filled by `fill`: the same rule as an
 * address attribute in the author's HTML. A value a `held` namespace BEGINS
 * (the record's, by default) is written only when {@link toSafeAssetUrl}
 * admits it, and is `undefined` otherwise, so the property is left out (an
 * empty `src` would request the page again); a value after the author's own
 * text (`/members/$record.slug`) is filled by `fill` as before.
 */
export const fillAddressProp = (
  value: string,
  fill: (text: string) => string,
  held: HeldNamespace = RECORD_NAMESPACE
): string | undefined => (opensOnHeld(value, held) ? toSafeAssetUrl(fill(value)) : fill(value))

/** The address properties holding a list of image candidates rather than one address. */
const CANDIDATE_LISTS: ReadonlySet<string> = new Set(['srcset', 'srcSet'])

/**
 * The address property `key`, `value` filled by `fill` and held to the address
 * check ({@link fillAddressProp}); a candidate list a held value begins is held
 * candidate by candidate, its descriptors kept, a refused candidate left out.
 * `undefined` when the check refuses it.
 */
export const fillAddress = (
  key: string,
  value: string,
  fill: (text: string) => string,
  held: HeldNamespace = RECORD_NAMESPACE
): string | undefined =>
  CANDIDATE_LISTS.has(key) && value.split(',').some((address) => opensOnHeld(address, held))
    ? heldCandidates(value, (address) => fillAddressProp(address, fill, held), fill)
    : fillAddressProp(value, fill, held)

/**
 * Fill the tokens of an author's markup (`<a href="$record.website">`) from
 * `scopes`: {@link fillTagAddresses}, every namespace the scopes fill held.
 * The text between tags is filled from `prose` when given (a record's values
 * as it formats them), a tag always from `scopes` (the stored values).
 */
export const fillAuthorTag = (
  markup: string,
  scopes: Scopes,
  escape: (value: string) => string,
  prose?: Scopes
): string =>
  fillTagAddresses(
    markup,
    {
      fill: (text, encode) => substituteScopedVars(text, scopes, encode),
      ...(prose !== undefined && {
        prose: (text, encode) => substituteScopedVars(text, prose, encode),
      }),
      held: (namespace) => Object.hasOwn(scopes, namespace),
    },
    escape
  )

/**
 * `filled`, a component field another pass has filled from `template` (each
 * request address and endpoint already taken as one value), with each address
 * `template` holds, at any depth (a badge's or a marker's `href`, an
 * attachment's `src`, a message avatar's `src`), filled from its template and
 * held to {@link fillAddressProp}: a value the record begins and the check
 * refuses leaves its object. A top-level address field is answered by the
 * caller, which must clear it rather than drop it.
 */
export const holdAddresses = (
  template: unknown,
  filled: unknown,
  fill: (text: string) => string,
  held: HeldNamespace = RECORD_NAMESPACE
): unknown => holdAddressesUnder(template, filled, { fill, held, under: undefined })

/** {@link holdAddresses} at one place of the tree: `under` is the key the value sits under. */
const holdAddressesUnder = (
  template: unknown,
  filled: unknown,
  place: {
    readonly fill: (text: string) => string
    readonly held: HeldNamespace
    readonly under: string | undefined
  }
): unknown => {
  if (Array.isArray(template) && Array.isArray(filled)) {
    return filled.map((entry: unknown, index) => holdAddressesUnder(template[index], entry, place))
  }
  if (!isRecord(template) || !isRecord(filled)) return filled
  return Object.fromEntries(
    Object.entries(filled).flatMap(([key, entry]) => {
      const written = template[key]
      const isAddress = isAddressProp(key) || isClickAddress(key, place.under)
      if (!isAddress || typeof written !== 'string') {
        return [[key, holdAddressesUnder(written, entry, { ...place, under: key })] as const]
      }
      const address = fillAddress(key, written, place.fill, place.held)
      return address === undefined ? [] : [[key, address] as const]
    })
  )
}

/**
 * The name of the value a placeholder an address opens on reads (`$link` →
 * `link`, `$site.url` → `site`), if any: the same grammar the substitution
 * fills, a path into a passed object included.
 */
export const leadingPlaceholderOf = (value: string): string | undefined =>
  /^\$([a-zA-Z][a-zA-Z0-9]*)(?:\.[a-zA-Z][a-zA-Z0-9]*)*(?![a-zA-Z0-9_.])/.exec(
    value.trimStart()
  )?.[1]

/** A filled candidate list, each candidate's address held to the check, its descriptor kept. */
const checkedCandidates = (value: string): string | undefined =>
  heldCandidates(value, toSafeAssetUrl, (descriptor) => descriptor)

/** One filled address the template opens on a placeholder `passed`, held to the address check. */
const holdPassedAddress = (
  key: string,
  written: string,
  filled: unknown,
  passed: ReadonlySet<string>
): unknown => {
  if (typeof filled !== 'string') return filled
  if (CANDIDATE_LISTS.has(key)) {
    const opensOnPassed = written
      .split(',')
      .some((candidate) => passed.has(leadingPlaceholderOf(candidate) ?? ''))
    return opensOnPassed ? checkedCandidates(filled) : filled
  }
  const name = leadingPlaceholderOf(written)
  return name !== undefined && passed.has(name) ? toSafeAssetUrl(filled) : filled
}

/**
 * `filled`, a template a placement's values have filled, with each address the
 * template OPENS on one of those values (`href: $link`, `props.src: $photo`), at
 * any depth, held to {@link toSafeAssetUrl}; a refused one is cleared. For
 * a reference resolved at draw time, after the page passes: a value may then
 * have been filled from a record, and the template is the only thing that still
 * tells where the value sits. A value after the author's own text
 * (`/members/$slug`) is kept as filled.
 *
 * @param template - the template as the author wrote it
 * @param filled - the same template, the placement's values substituted
 * @param passed - the names of the values the placement passed
 * @returns `filled` with those addresses held to the check
 */
export const holdPassedAddresses = (
  template: unknown,
  filled: unknown,
  passed: ReadonlySet<string>
): unknown => {
  if (Array.isArray(template) && Array.isArray(filled)) {
    const held = filled.map((entry: unknown, index) =>
      holdPassedAddresses(template[index], entry, passed)
    )
    return held.every((entry, index) => entry === filled[index]) ? filled : held
  }
  if (!isRecord(template) || !isRecord(filled)) return filled
  const changed = Object.entries(filled).flatMap(([key, entry]) => {
    const written = template[key]
    const held =
      isAddressProp(key) && typeof written === 'string'
        ? holdPassedAddress(key, written, entry, passed)
        : holdPassedAddresses(written, entry, passed)
    return held === entry ? [] : [[key, held] as const]
  })
  // Spread, so the node keeps every stamp it carries (symbol keys included); a
  // refused address is cleared, which every renderer reads as absent.
  return changed.length === 0 ? filled : { ...filled, ...Object.fromEntries(changed) }
}
