/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { htmlPageText, plainPageText, type PageTextResult } from './page-text-service'

/**
 * The bytes of an answered page, read as text for the `http/readPage` step:
 * the type it declares decides whether it is read at all, its charset how
 * its bytes become characters, and `page-text-service.ts` what its text is.
 *
 * Only `text/html`, `application/xhtml+xml` and `text/plain` are read. The
 * type is the server's, so a refusal names it only once it is reduced to the
 * characters a media type is made of and cut at 100; anything else reads as
 * "an unreadable type".
 *
 * The charset is the `Content-Type` header's, else, for a markup page, the
 * one a `<meta charset>` or `<meta http-equiv="Content-Type">` declares in
 * the first 1024 bytes, else UTF-8. A label the decoder does not know falls
 * back to UTF-8, and bytes that are not valid in the charset become U+FFFD:
 * a page is never refused for its encoding. Pure.
 */

/** The types read. */
const READABLE_TYPES: ReadonlySet<string> = new Set([
  'text/html',
  'application/xhtml+xml',
  'text/plain',
])

/** The longest type a refusal names. */
const MAX_NAMED_TYPE = 100

/** How far into a markup page a `<meta>` charset is looked for, as the HTML standard prescans. */
const META_PRESCAN_BYTES = 1024

/** A media type as a refusal may name it, or `undefined` when nothing of it is safe to show. */
const shownType = (type: string): string | undefined => {
  const safe = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(type)
  return safe && type.length <= MAX_NAMED_TYPE ? type : undefined
}

/** The parameters after the type, `name=value` each, lower-case names. */
const parameterOf = (contentType: string, name: string): string | undefined =>
  contentType
    .split(';')
    .slice(1)
    .map((part) => part.trim())
    .filter((part) => part.toLowerCase().startsWith(`${name}=`))
    .map((part) =>
      part
        .slice(name.length + 1)
        .trim()
        .replace(/^"|"$/g, '')
    )
    .at(0)

/** The decoder for `label`, or UTF-8 when the label is unknown. */
const decoderFor = (label: string | undefined): TextDecoder => {
  if (label === undefined || label === '') return new TextDecoder('utf-8')
  try {
    return new TextDecoder(label.trim())
  } catch {
    return new TextDecoder('utf-8')
  }
}

/** The charset a markup page declares in its first bytes, read as Latin-1 so no byte is lost. */
const metaCharset = (bytes: Uint8Array): string | undefined => {
  const head = new TextDecoder('windows-1252').decode(bytes.subarray(0, META_PRESCAN_BYTES))
  const found = /<meta[^>]{0,512}?charset\s{0,8}=\s{0,8}["']?\s{0,8}([A-Za-z0-9_.:-]{1,40})/i.exec(
    head
  )
  const label = found?.[1]?.toLowerCase()
  // A page that says it is UTF-16 in its own ASCII-compatible bytes is not.
  return label?.startsWith('utf-16') === true ? 'utf-8' : label
}

/**
 * Read an answered page into its title and text, or refuse it: a type that
 * is not read, or a markup page of too many elements.
 */
export const readPageBytes = (bytes: Uint8Array, contentType: string | null): PageTextResult => {
  const raw = contentType ?? ''
  const type = (raw.split(';')[0] ?? '').trim().toLowerCase()
  if (!READABLE_TYPES.has(type)) {
    const shown = type === '' ? undefined : shownType(type)
    return {
      ok: false,
      reason:
        type === ''
          ? 'the page declares no content type; only text/html, application/xhtml+xml and text/plain are read'
          : `the page is ${shown ?? 'of an unreadable type'}; only text/html, application/xhtml+xml and text/plain are read`,
    }
  }
  const declared = parameterOf(raw, 'charset')
  const label = declared ?? (type === 'text/plain' ? undefined : metaCharset(bytes))
  const text = decoderFor(label).decode(bytes)
  return type === 'text/plain'
    ? { ok: true, title: '', text: plainPageText(text) }
    : htmlPageText(text)
}
