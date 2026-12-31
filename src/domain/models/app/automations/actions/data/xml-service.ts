/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { XMLParser, XMLValidator } from 'fast-xml-parser'
import {
  escapeHtmlDoubleQuotedAttribute,
  escapeHtmlText,
} from '@/domain/kernel/sanitize/html-escaping'

/**
 * Reading and writing XML for the `data/parseXml` and `data/buildXml` steps.
 *
 * The document a step reads is untrusted (a webhook body, a partner's file),
 * so reading it fails closed, in this order, before a byte is parsed:
 *
 *  1. a document larger than its byte bound is refused;
 *  2. a document holding a DOCTYPE (or an ENTITY declaration anywhere) is
 *     refused, whatever it declares — no entity is ever defined, so none is
 *     ever expanded or fetched, whatever a parser option says;
 *  3. a document holding a control character XML 1.0 forbids (below U+0020,
 *     tab, line feed and carriage return aside), raw or as a character
 *     reference, is refused naming its code point: never stripped, which
 *     would change a value silently;
 *  4. a document that is not well formed is refused;
 *  5. a document holding more than {@link MAX_XML_NODES} elements and
 *     attributes together is refused, counted by one linear scan before the
 *     parser builds anything;
 *  6. while it is read, nesting deeper than {@link MAX_XML_DEPTH} is refused.
 *
 * The parser runs with `processEntities: false`: the five entities XML
 * predefines and numeric character references are decoded here, in one pass,
 * so `&amp;lt;` reads `&lt;` and never `<`. A CDATA section is read as the
 * literal text it holds, in its place among the element's text. Comments,
 * processing instructions and the declaration are dropped. A namespace prefix
 * stays part of the name (`inv:line`, `@xmlns:inv`).
 *
 * Shape, both ways: an element is a key, a repeated element (or one at a path
 * listed in `arrayPaths`) a list, an attribute a key prefixed `@`, and the
 * text of an element that also has attributes or children `#text`. Text stays
 * text: `01234` is the string `01234`.
 *
 * A name an object inherits (`__proto__`, `constructor`, `toString`…) is
 * refused as an element or attribute name both ways, so a document can never
 * reach an object's prototype nor shadow one of its methods.
 */

/** The deepest nesting a document read may reach. */
export const MAX_XML_DEPTH = 100

/** The most elements and attributes, together, a document read may hold. */
export const MAX_XML_NODES = 100_000

/** The default byte bound of a document read: 1 MiB. */
export const DEFAULT_XML_MAX_BYTES = 1024 * 1024

/** What a read or a write gives: the value, or why it was refused. */
export type XmlResult<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string }

const refused = (reason: string): XmlResult<never> => ({ ok: false, reason })

/** The names an object inherits, refused as element and attribute names. */
const INHERITED_NAMES: ReadonlySet<string> = new Set([
  ...Object.getOwnPropertyNames(Object.prototype),
  'prototype',
])

/** A DOCTYPE, or an ENTITY declaration, anywhere in the text. */
const DECLARES_ENTITIES = /<!\s*(DOCTYPE|ENTITY)/i

/** One predefined entity or numeric character reference. */
const REFERENCE = /&(?:#x([0-9a-fA-F]{1,6})|#([0-9]{1,7})|(lt|gt|amp|quot|apos));/g

const PREDEFINED: Readonly<Record<string, string>> = {
  lt: '<',
  gt: '>',
  amp: '&',
  quot: '"',
  apos: "'",
}

/** Whether `code` is a character XML 1.0 allows. */
const isXmlChar = (code: number): boolean =>
  code === 0x9 ||
  code === 0xa ||
  code === 0xd ||
  (code >= 0x20 && code <= 0xd7_ff) ||
  (code >= 0xe0_00 && code <= 0xff_fd) ||
  (code >= 0x1_00_00 && code <= 0x10_ff_ff)

/** Decode predefined entities and character references in one pass; anything else stays. */
export const decodeXmlText = (text: string): string =>
  text.replace(REFERENCE, (whole, hex: string | undefined, dec: string | undefined, name) => {
    if (typeof name === 'string') return PREDEFINED[name] ?? whole
    const code = hex !== undefined ? parseInt(hex, 16) : parseInt(dec ?? '', 10)
    return isXmlChar(code) ? String.fromCodePoint(code) : whole
  })

/** A control character XML 1.0 forbids, written raw. */
// eslint-disable-next-line no-control-regex -- the control characters are exactly what this refuses
const RAW_CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/

/** A numeric character reference, decimal or hexadecimal. */
const NUMERIC_REFERENCE = /&#(?:x([0-9a-fA-F]{1,6})|([0-9]{1,7}));/g

/** Whether `code` is a control character XML 1.0 forbids: below U+0020, tab, LF and CR aside. */
const isForbiddenControl = (code: number): boolean =>
  code < 0x20 && code !== 0x9 && code !== 0xa && code !== 0xd

/** A code point as the refusal names it: `U+0008`. */
const codePointName = (code: number): string =>
  `U+${code.toString(16).toUpperCase().padStart(4, '0')}`

/** The first forbidden control character in `text`, written raw, or `undefined`. */
const rawControlOf = (text: string): number | undefined => {
  const found = RAW_CONTROL.exec(text)
  return found === null ? undefined : found[0].codePointAt(0)
}

/** Escape text for an element's content: `&`, `<` and `>`. */
const escapeText = escapeHtmlText

/** Escape text for an attribute value, which is always quoted with `"`. */
const escapeAttribute = escapeHtmlDoubleQuotedAttribute

/**
 * The markup a CDATA rewrite must step over, leftmost first: a comment, a
 * processing instruction, a CDATA section (captured), or a tag with its quoted
 * attribute values. Matching them in one scan means a `<![CDATA[` written
 * inside a comment, an instruction or an attribute value is never read as one,
 * so the rewrite cannot turn live markup into a comment, or the reverse.
 */
const MARKUP =
  /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<[^>"']*(?:"[^"]*"[^>"']*|'[^']*'[^>"']*)*>/g

/** The attributes of one start tag: its `=` signs once its quoted values are set aside. */
const attributesOf = (tag: string): number =>
  tag.replace(/"[^"]*"|'[^']*'/g, '').split('=').length - 1

/** The elements and attributes one {@link MARKUP} match opens: a start tag only. */
const nodesOf = (whole: string, cdata: string | undefined): number =>
  cdata !== undefined || /^<[!?/]/.test(whole) ? 0 : 1 + attributesOf(whole)

/**
 * The elements and attributes of a well-formed document, together, counted by
 * the one leftmost scan {@link MARKUP} makes: a tag written inside a comment, an
 * instruction, a CDATA section or an attribute value is not counted, and the
 * scan stays linear in the document's length.
 */
const nodeCountOf = (xml: string): number =>
  xml.matchAll(MARKUP).reduce((count, [whole, cdata]) => count + nodesOf(whole, cdata), 0)

/**
 * The document rebuilt from the one leftmost {@link MARKUP} scan: the text
 * between two pieces of markup is kept byte for byte, and each piece of markup
 * becomes what `rewrite` returns for it. This is a tokeniser, not a cleaner: a
 * piece is never matched again inside what was rebuilt, and nothing here is
 * output a browser renders (the result is either parsed as XML or searched for
 * character references).
 */
const rewriteMarkup = (
  xml: string,
  rewrite: (whole: string, cdata: string | undefined) => string
): string => {
  const { rebuilt, end } = xml.matchAll(MARKUP).reduce(
    (acc, match) => ({
      rebuilt: acc.rebuilt + xml.slice(acc.end, match.index) + rewrite(match[0], match[1]),
      end: match.index + match[0].length,
    }),
    { rebuilt: '', end: 0 }
  )
  return rebuilt + xml.slice(end)
}

/**
 * The first forbidden control character a well-formed document writes as a
 * character reference, or `undefined`. A reference inside a comment, an
 * instruction or a CDATA section is literal text there, so those are set aside
 * first, by the one leftmost {@link MARKUP} scan.
 */
const referencedControlOf = (xml: string): number | undefined =>
  !xml.includes('&#')
    ? undefined
    : rewriteMarkup(xml, (whole, cdata) =>
        cdata !== undefined || /^<[!?]/.test(whole) ? '' : whole
      )
        .matchAll(NUMERIC_REFERENCE)
        .map(([, hex, dec]) => (hex !== undefined ? parseInt(hex, 16) : parseInt(dec ?? '', 10)))
        .find(isForbiddenControl)

/** Each CDATA section as the escaped text it holds, so it reads literally and in place. */
const inlineCdata = (xml: string): string =>
  rewriteMarkup(xml, (whole, cdata) => (cdata === undefined ? whole : escapeText(cdata)))

/** The first inherited name among an object's keys, at any depth, or `undefined`. */
const firstInheritedName = (value: unknown): string | undefined => {
  if (Array.isArray(value)) {
    return value.map(firstInheritedName).find((name) => name !== undefined)
  }
  if (typeof value !== 'object' || value === null) return undefined
  return Object.entries(value)
    .map(([key, child]) => {
      const name = key.startsWith('@') ? key.slice(1) : key
      return INHERITED_NAMES.has(name) ? name : firstInheritedName(child)
    })
    .find((name) => name !== undefined)
}

/** The parser's own refusal of an inherited name: `[SECURITY] Invalid name: "x" …`. */
const parserRefusedName = (message: string): string | undefined =>
  /Invalid name: "([^"]+)"/.exec(message)?.[1]

/** How a parse failure reads in the step's error. */
const parseFailure = (message: string): string => {
  const name = parserRefusedName(message)
  if (name !== undefined) return `the element name '${name}' is refused`
  if (/Maximum nested tags exceeded/.test(message)) {
    return `the document is nested deeper than ${String(MAX_XML_DEPTH)} levels`
  }
  return 'the document could not be read as XML'
}

const parserFor = (
  arrayPaths: ReadonlySet<string>,
  stopPaths: readonly string[] = [],
  arrayDepth?: number
) =>
  new XMLParser({
    stopNodes: [...stopPaths],
    ignoreAttributes: false,
    attributeNamePrefix: '@',
    textNodeName: '#text',
    parseTagValue: false,
    parseAttributeValue: false,
    processEntities: false,
    htmlEntities: false,
    ignoreDeclaration: true,
    ignorePiTags: true,
    maxNestedTags: MAX_XML_DEPTH,
    isArray: (_name: string, jpath: unknown) =>
      typeof jpath === 'string' &&
      (arrayPaths.has(jpath) || jpath.split('.').length === arrayDepth),
    tagValueProcessor: (_name: string, value: string) => decodeXmlText(value),
    attributeValueProcessor: (_name: string, value: string) => decodeXmlText(value),
    // Kept as written, then refused by `firstInheritedName`: never silently renamed.
    onDangerousProperty: (name: string) => name,
  })

/** Why a document holding a forbidden control character is refused. */
const controlInDocument = (code: number): string =>
  `the document holds the control character ${codePointName(code)}`

/** Why a document holding more than `maxNodes` elements and attributes is refused. */
const nodeCountRefusal = (xml: string, maxNodes = MAX_XML_NODES): string | undefined =>
  nodeCountOf(xml) > maxNodes
    ? `the document holds more than ${String(maxNodes)} elements and attributes together`
    : undefined

/** Read an XML document into data, or say why it is refused (see the module header). */
export const parseXmlDocument = (
  xml: string,
  options: {
    readonly maxBytes: number
    readonly arrayPaths: readonly string[]
    /**
     * Elements whose content is kept as written, its markup and references
     * undecoded, under `#text`: for a caller that reads it as markup itself.
     */
    readonly stopPaths?: readonly string[]
    /** Every element this many levels deep is an array, whatever its name (rows under a root). */
    readonly arrayDepth?: number
    /** The most elements and attributes together; {@link MAX_XML_NODES} when absent. */
    readonly maxNodes?: number
  }
): XmlResult<Readonly<Record<string, unknown>>> => {
  const bytes = new TextEncoder().encode(xml).length
  if (bytes > options.maxBytes) {
    return refused(
      `the document is ${String(bytes)} bytes, over its maxBytes of ${String(options.maxBytes)}`
    )
  }
  if (DECLARES_ENTITIES.test(xml)) {
    return refused('a document holding a DOCTYPE or an ENTITY declaration is refused')
  }
  const raw = rawControlOf(xml)
  if (raw !== undefined) return refused(controlInDocument(raw))
  const valid = XMLValidator.validate(xml)
  if (valid !== true) {
    return refused(
      `the document is not well-formed XML: ${valid.err.msg} (line ${String(valid.err.line)})`
    )
  }
  // The node count first: it is a scan, where the reference check copies the document.
  const tooMany = nodeCountRefusal(xml, options.maxNodes)
  if (tooMany !== undefined) return refused(tooMany)
  const referenced = referencedControlOf(xml)
  if (referenced !== undefined) return refused(controlInDocument(referenced))
  try {
    const parser = parserFor(new Set(options.arrayPaths), options.stopPaths, options.arrayDepth)
    const result = parser.parse(inlineCdata(xml)) as Record<string, unknown>
    const inherited = firstInheritedName(result)
    return inherited === undefined
      ? { ok: true, value: result }
      : refused(`the name '${inherited}' is refused`)
  } catch (error) {
    return refused(parseFailure(error instanceof Error ? error.message : String(error)))
  }
}

/** An XML name: a letter or `_`, then letters, digits, `.`, `-`, `_`, with one optional prefix. */
const XML_NAME = /^[A-Za-z_][\w.-]*(?::[A-Za-z_][\w.-]*)?$/

/** Why `name` cannot be an element or attribute name, or `undefined` when it can. */
const nameRefusal = (name: string): string | undefined => {
  if (INHERITED_NAMES.has(name)) return `the key '${name}' is refused`
  return XML_NAME.test(name) ? undefined : `the key '${name}' is not an XML name`
}

/** Why the value written under `key` cannot be written, when it holds a forbidden control character. */
const controlRefusal = (key: string, text: string): string | undefined => {
  const control = rawControlOf(text)
  return control === undefined
    ? undefined
    : `the value of the key '${key}' holds the control character ${codePointName(control)}`
}

/** A scalar as element or attribute text. */
const scalarText = (value: unknown): string | undefined =>
  typeof value === 'string'
    ? value
    : typeof value === 'number' || typeof value === 'boolean'
      ? String(value)
      : value === null || value === undefined
        ? ''
        : undefined

/** One element `name` holding `value`, or why it cannot be written. */
const elementOf = (name: string, value: unknown): XmlResult<string> => {
  const refusal = nameRefusal(name)
  if (refusal !== undefined) return refused(refusal)
  if (Array.isArray(value)) {
    const parts = value.map((item) => elementOf(name, item))
    const failed = parts.find((part) => !part.ok)
    if (failed !== undefined) return failed
    return { ok: true, value: parts.map((part) => (part.ok ? part.value : '')).join('') }
  }
  const text = scalarText(value)
  if (text !== undefined) {
    const control = controlRefusal(name, text)
    if (control !== undefined) return refused(control)
    return { ok: true, value: `<${name}>${escapeText(text)}</${name}>` }
  }
  return objectElement(name, value as Readonly<Record<string, unknown>>)
}

/** One element `name` from an object: `@` keys as attributes, `#text` as text, the rest as children. */
const objectElement = (
  name: string,
  value: Readonly<Record<string, unknown>>
): XmlResult<string> => {
  const entries = Object.entries(value)
  const attributes = entries.filter(([key]) => key.startsWith('@'))
  const children = entries.filter(([key]) => !key.startsWith('@') && key !== '#text')
  const attributeParts = attributes.map(([key, raw]): XmlResult<string> => {
    const attribute = key.slice(1)
    const refusal = nameRefusal(attribute)
    const text = scalarText(raw)
    if (refusal !== undefined) return refused(refusal)
    if (text === undefined) return refused(`the attribute '${attribute}' holds a list or an object`)
    const control = controlRefusal(key, text)
    if (control !== undefined) return refused(control)
    return { ok: true, value: ` ${attribute}="${escapeAttribute(text)}"` }
  })
  const childParts = children.map(([key, child]) => elementOf(key, child))
  const failed = [...attributeParts, ...childParts].find((part) => !part.ok)
  if (failed !== undefined) return failed
  const join = (parts: readonly XmlResult<string>[]) =>
    parts.map((part) => (part.ok ? part.value : '')).join('')
  const text = scalarText(value['#text']) ?? ''
  const control = controlRefusal(name, text)
  if (control !== undefined) return refused(control)
  return {
    ok: true,
    value: `<${name}${join(attributeParts)}>${escapeText(text)}${join(childParts)}</${name}>`,
  }
}

/** The declaration a written document starts with. */
const DECLARATION = '<?xml version="1.0" encoding="UTF-8"?>'

/** Write data as a compact XML document under `root`, or say why it cannot be written. */
export const buildXmlDocument = (
  value: unknown,
  options: { readonly root: string; readonly declaration: boolean }
): XmlResult<string> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return refused('the value to write is not an object')
  }
  const written = objectElement(options.root, value as Readonly<Record<string, unknown>>)
  const rootRefusal = nameRefusal(options.root)
  if (rootRefusal !== undefined) return refused(rootRefusal)
  return written.ok && options.declaration
    ? { ok: true, value: `${DECLARATION}${written.value}` }
    : written
}
