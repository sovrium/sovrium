/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The built-in detectors of `tables[].dataProtection`, and what a rule does
 * with what they find: refuse the write (`block`) or show the value masked to
 * a reader `revealTo` does not list (`mask`).
 *
 * The detectors read untrusted text, so none of them is a regular expression:
 * each is a hand-written scan that visits every character a bounded number of
 * times, over at most {@link MAX_SCANNED_LENGTH} characters. A value longer
 * than that is treated as holding a match (a `block` rule refuses it, a `mask`
 * rule masks it whole), so a match can never hide past the bound.
 *
 * Each detector checks the value's own structure, so a date or an order
 * number does not match: a card number passes the Luhn check, an IBAN mod-97,
 * a French social-security number its two-digit key.
 *
 * The detectors read the value NORMALISED (`sensitive-text-service.ts`), so a
 * number reads the same however it is written (fullwidth or another script's
 * digits, no-break or zero-width spaces, doubled spaces, rich-text tags), and
 * every span they find maps back to the characters as written.
 */

import { isAiComputeFieldType } from './fields/field-types/ai/ai-field-types'
import {
  hiddenOriginals,
  isLetterOrDigit,
  originalSpan,
  replaceCharactersAt,
  replaceSpansWith,
  scannedText,
  type ScannedText,
} from './sensitive-text-service'
import type { DataProtectionRule } from './data-protection'

/** The longest text a detector scans; anything longer counts as a match. */
export const MAX_SCANNED_LENGTH = 100_000

/** The field types a rule may cover: those that store free text. */
export const DATA_PROTECTION_TEXT_TYPES: ReadonlySet<string> = new Set([
  'single-line-text',
  'long-text',
  'rich-text',
  'email',
  'phone-number',
  'url',
])

/** The character every masked letter and digit becomes. */
export const MASK_CHARACTER = '•'

type Detector = DataProtectionRule['detect']

/** A detector's name, as a refusal carries it. */
export type BlockedDetector = Detector

/** A span `[start, end)` of the scanned text a detector recognised. */
export interface SensitiveSpan {
  readonly start: number
  readonly end: number
}

const isDigit = (char: string | undefined): boolean =>
  char !== undefined && char >= '0' && char <= '9'
const isAlnum = isLetterOrDigit

/** One run of digits joined by single separators, and the digits it holds. */
interface DigitRun extends SensitiveSpan {
  readonly digits: string
  /** The separators the run uses, in order. */
  readonly separators: string
}

/**
 * The run patterns, one per separator set. Each is unambiguous — a separator
 * is never a digit, and an optional separator is always followed by a digit —
 * so the engine matches every character once and never backtracks.
 */
const RUN_PATTERNS: Readonly<Record<string, RegExp>> = {
  ' -/': /\d(?:[ /-]?\d)*/g,
  ' .-/': /\d(?:[ ./-]?\d)*/g,
}

/** Every maximal run of digits joined by single separators, in one linear pass. */
const digitRuns = (text: string, separators: ' -/' | ' .-/'): readonly DigitRun[] =>
  [...text.matchAll(RUN_PATTERNS[separators] as RegExp)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
    digits: match[0].replace(/\D/g, ''),
    separators: match[0].replace(/\d/g, ''),
  }))

/** A run that is not glued to a letter or a digit on either side. */
const standsAlone = (text: string, span: SensitiveSpan): boolean =>
  !isAlnum(text[span.start - 1]) && !isAlnum(text[span.end])

/** The Luhn check of a card number. */
export const passesLuhn = (digits: string): boolean => {
  const sum = [...digits].reduceRight((total, char, index) => {
    const position = digits.length - 1 - index
    const digit = Number(char)
    if (position % 2 === 0) return total + digit
    const doubled = digit * 2
    return total + (doubled > 9 ? doubled - 9 : doubled)
  }, 0)
  return digits.length > 0 && sum % 10 === 0
}

/** `numeric mod 97` of a long decimal string, chunk by chunk. */
const mod97 = (numeric: string): number =>
  [...numeric].reduce((remainder, char) => (remainder * 10 + Number(char)) % 97, 0)

/** The mod-97 check of an IBAN written without spaces. */
export const passesIbanCheck = (written: string): boolean => {
  const compact = written.toUpperCase()
  if (compact.length < 15 || compact.length > 34) return false
  const rearranged = compact.slice(4) + compact.slice(0, 4)
  const numeric = [...rearranged]
    .map((char) => (isDigit(char) ? char : String(char.charCodeAt(0) - 55)))
    .join('')
  return mod97(numeric) === 1
}

/** The key of a French social-security number: 97 minus the first 13 digits mod 97. */
export const passesNirKey = (digits: string): boolean => {
  if (digits.length !== 15 || !'12378'.includes(digits[0] as string)) return false
  return 97 - mod97(digits.slice(0, 13)) === Number(digits.slice(13))
}

/** A US social-security number: area, group and serial that are ever issued. */
const isIssuedSsn = (digits: string): boolean => {
  const area = digits.slice(0, 3)
  return (
    area !== '000' &&
    area !== '666' &&
    !area.startsWith('9') &&
    digits.slice(3, 5) !== '00' &&
    digits.slice(5) !== '0000'
  )
}

const cardSpans = (text: string): readonly SensitiveSpan[] =>
  digitRuns(text, ' .-/').filter(
    (run) =>
      run.digits.length >= 13 &&
      run.digits.length <= 19 &&
      standsAlone(text, run) &&
      passesLuhn(run.digits)
  )

const nirSpans = (text: string): readonly SensitiveSpan[] =>
  digitRuns(text, ' .-/').filter((run) => standsAlone(text, run) && passesNirKey(run.digits))

const ssnSpans = (text: string): readonly SensitiveSpan[] =>
  digitRuns(text, ' .-/').filter(
    (run) =>
      run.digits.length === 9 &&
      run.separators.length === 2 &&
      run.separators[0] === run.separators[1] &&
      text[run.start + 3] === run.separators[0] &&
      standsAlone(text, run) &&
      isIssuedSsn(run.digits)
  )

/**
 * A phone number: `+` and 8 to 15 digits (E.164), or 10 digits starting with
 * `0` and a non-zero digit (a national number, as France and many others write it).
 */
const phoneSpans = (text: string): readonly SensitiveSpan[] =>
  digitRuns(text, ' .-/').flatMap((run) => {
    if (!standsAlone(text, run)) return []
    if (text[run.start - 1] === '+' && run.digits.length >= 8 && run.digits.length <= 15) {
      return [{ start: run.start - 1, end: run.end }]
    }
    return run.digits.length === 10 && run.digits[0] === '0' && run.digits[1] !== '0'
      ? [{ start: run.start, end: run.end }]
      : []
  })

/**
 * An IBAN candidate: two letters, two digits, then 11 to 30 letters and digits
 * a single space may separate, letters in either case. Unambiguous (a space is
 * never a letter or a digit) and bounded, so it is matched in linear time.
 */
const IBAN_CANDIDATE = /[A-Za-z]{2}\d{2}(?: ?[A-Za-z0-9]){11,30}/g

/**
 * The longest prefix of `candidate` ending at a group boundary that passes
 * mod-97, as its length in characters, or `undefined`.
 */
const longestIbanPrefix = (candidate: string): number | undefined => {
  const boundaries = [...candidate.matchAll(/ |$/g)].map((match) => match.index)
  return boundaries
    .toReversed()
    .find((length) => passesIbanCheck(candidate.slice(0, length).replace(/ /g, '')))
}

/** Every IBAN of `text`: a candidate not glued to a letter or a digit, passing mod-97. */
const ibanSpans = (text: string): readonly SensitiveSpan[] =>
  [...text.matchAll(IBAN_CANDIDATE)].flatMap((match) => {
    if (isAlnum(text[match.index - 1])) return []
    const length = longestIbanPrefix(match[0])
    if (length === undefined) return []
    const span = { start: match.index, end: match.index + length }
    return isAlnum(text[span.end]) ? [] : [span]
  })

/** The local part ending an address, at most 64 characters. */
const EMAIL_LOCAL_TAIL = /[A-Za-z0-9._%+-]{1,64}$/
/** The domain starting an address, at most 255 characters. */
const EMAIL_DOMAIN_HEAD = /^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/

/**
 * An email address: at each `@`, a local part to its left and a dotted domain
 * to its right, each read from a bounded slice — so the scan is linear in the
 * number of `@` characters, whatever the text.
 */
const emailSpans = (text: string): readonly SensitiveSpan[] =>
  [...text.matchAll(/@/g)].flatMap((match) => {
    const at = match.index
    const local = EMAIL_LOCAL_TAIL.exec(text.slice(Math.max(0, at - 64), at))?.[0]
    const domain = EMAIL_DOMAIN_HEAD.exec(text.slice(at + 1, at + 256))?.[0]
    if (local === undefined || domain === undefined) return []
    return [{ start: at - local.length, end: at + 1 + domain.length }]
  })

const SCANNERS: Readonly<Record<Detector, (text: string) => readonly SensitiveSpan[]>> = {
  'card-number': cardSpans,
  iban: ibanSpans,
  email: emailSpans,
  phone: phoneSpans,
  'fr-nir': nirSpans,
  'us-ssn': ssnSpans,
}

/** The spans of the NORMALISED text the detector recognises. */
const scannedSpans = (detector: Detector, scanned: ScannedText): readonly SensitiveSpan[] =>
  SCANNERS[detector](scanned.text)

/**
 * Every span of `text` the detector recognises, in UTF-16 units of `text` as
 * written; a text over the bound is one span. `richText` reads markup as a
 * reader sees it.
 */
export const findSensitiveSpans = (
  detector: Detector,
  text: string,
  richText = false
): readonly SensitiveSpan[] => {
  if (text.length > MAX_SCANNED_LENGTH) return [{ start: 0, end: text.length }]
  const scanned = scannedText(text, richText)
  return scannedSpans(detector, scanned).map((span) => originalSpan(scanned, span))
}

/** The text a value is scanned as: a string, or the text a number is stored as. */
const scannableText = (value: unknown): string | undefined => {
  if (typeof value === 'string') return value
  return typeof value === 'number' || typeof value === 'bigint' ? String(value) : undefined
}

/** Whether `value` holds a match of the detector (a value that is not text or a number holds none). */
export const holdsSensitiveValue = (
  detector: Detector,
  value: unknown,
  richText = false
): boolean => {
  const text = scannableText(value)
  return text !== undefined && findSensitiveSpans(detector, text, richText).length > 0
}

/**
 * `text` with every span's letters and digits but its last four replaced by
 * {@link MASK_CHARACTER}, separators kept: `•••• •••• •••• 4242`. Spans are in
 * UTF-16 units, as the detectors report them; a surrogate pair is one character.
 */
export const maskSpans = (text: string, spans: readonly SensitiveSpan[]): string => {
  if (spans.length === 0) return text
  const characters = [...text.matchAll(/[\s\S]/gu)]
  const hidden = new Set(
    spans.flatMap((span) => {
      const alnum = characters
        .filter((match) => match.index >= span.start && match.index < span.end)
        .filter((match) => isAlnum(match[0]))
        .map((match) => match.index)
      return alnum.slice(0, Math.max(0, alnum.length - 4))
    })
  )
  return replaceCharactersAt(text, hidden, MASK_CHARACTER)
}

// ---------------------------------------------------------------------------
// Rules of a table
// ---------------------------------------------------------------------------

/** The table shape the rules are read from. */
export interface ProtectedTable {
  readonly name: string
  readonly fields: ReadonlyArray<{ readonly name: string; readonly type: string }>
  readonly dataProtection?: readonly DataProtectionRule[] | undefined
}

/**
 * The field names `rule` covers: its `fields`, or every text field of the
 * table — and, for a `block` rule, every AI-compute field, whose output the
 * model writes as a text field holds it.
 */
export const coveredFieldsOf = (
  table: ProtectedTable,
  rule: DataProtectionRule
): readonly string[] =>
  rule.fields ??
  table.fields
    .filter(
      (field) =>
        DATA_PROTECTION_TEXT_TYPES.has(field.type) ||
        (rule.action === 'block' && isAiComputeFieldType(field.type))
    )
    .map((f) => f.name)

/** The rules of `action` the table declares, each with the fields it covers. */
const rulesOf = (table: ProtectedTable | undefined, action: DataProtectionRule['action']) =>
  (table?.dataProtection ?? [])
    .filter((rule) => rule.action === action)
    .map((rule) => ({ rule, fields: new Set(coveredFieldsOf(table as ProtectedTable, rule)) }))

/** One field a `block` rule refuses, and the detector that recognised it. Never the value. */
export interface BlockedValue {
  readonly field: string
  readonly detector: Detector
  /** Position of the row in a bulk write, counted from 0. */
  readonly index?: number
}

/** Every covered field of `values` a `block` rule refuses. */
export const blockedValuesOf = (
  table: ProtectedTable | undefined,
  values: Readonly<Record<string, unknown>>
): readonly BlockedValue[] => {
  const rules = rulesOf(table, 'block')
  if (rules.length === 0) return []
  // Each value is normalised once, whichever rules read it.
  const scans = new Map(
    Object.entries(values).flatMap(([field, value]) => {
      const text = scannableText(value)
      if (text === undefined || !rules.some(({ fields }) => fields.has(field))) return []
      return [[field, text] as const]
    })
  )
  const scanned = new Map(
    [...scans].map(([field, text]) => [
      field,
      text.length > MAX_SCANNED_LENGTH ? undefined : scannedText(text, isRichText(table, field)),
    ])
  )
  return rules.flatMap(({ rule, fields }) =>
    [...scanned]
      .filter(
        ([field, scan]) =>
          fields.has(field) && (scan === undefined || scannedSpans(rule.detect, scan).length > 0)
      )
      .map(([field]) => ({ field, detector: rule.detect }))
  )
}

/**
 * Whether the output a model wrote for an AI-compute field holds a value a
 * `block` rule of its table refuses: such an output is not stored.
 */
export const refusesComputedOutput =
  (table: ProtectedTable | undefined) =>
  (field: string, value: unknown): boolean =>
    blockedValuesOf(table, { [field]: value }).length > 0

/** Whether `field` of the table holds rich text, read as the text a reader sees. */
const isRichText = (table: ProtectedTable | undefined, field: string): boolean =>
  table?.fields.some((candidate) => candidate.name === field && candidate.type === 'rich-text') ??
  false

/** Whether the table declares any `mask` rule. */
export const declaresMaskRules = (table: ProtectedTable | undefined): boolean =>
  rulesOf(table, 'mask').length > 0

/**
 * Who reads a masked value whole: an administrator (`isAdmin`), or a caller
 * holding a role or group the rule's `revealTo` lists.
 */
export interface MaskReader {
  readonly isAdmin: boolean
  readonly roles: readonly string[]
}

const revealsTo = (rule: DataProtectionRule, reader: MaskReader): boolean =>
  reader.isAdmin ||
  (rule.action === 'mask' && (rule.revealTo ?? []).some((role) => reader.roles.includes(role)))

/** The detectors masking `field` for `reader`; empty when she reads it whole. */
export const maskingDetectorsOf = (
  table: ProtectedTable | undefined,
  field: string,
  reader: MaskReader
): readonly Detector[] =>
  rulesOf(table, 'mask')
    .filter(({ rule, fields }) => fields.has(field) && !revealsTo(rule, reader))
    .map(({ rule }) => rule.detect)

/** The fields of the table a reader reads masked. */
export const maskedFieldsFor = (
  table: ProtectedTable | undefined,
  reader: MaskReader
): ReadonlySet<string> =>
  new Set(
    rulesOf(table, 'mask')
      .filter(({ rule }) => !revealsTo(rule, reader))
      .flatMap(({ fields }) => [...fields])
  )

/**
 * `value` as `reader` reads it under the detectors masking its field: the
 * letters and digits each match read, but its last four, masked where they
 * are written.
 */
export const maskValue = (
  value: unknown,
  detectors: readonly Detector[],
  richText = false
): unknown => {
  if (typeof value !== 'string' || detectors.length === 0) return value
  if (value.length > MAX_SCANNED_LENGTH) return maskSpans(value, [{ start: 0, end: value.length }])
  const scanned = scannedText(value, richText)
  const hidden = new Map(
    detectors.flatMap((detector) =>
      scannedSpans(detector, scanned)
        .flatMap((span) => hiddenOriginals(scanned, span))
        .map((piece) => [piece.start, piece] as const)
    )
  )
  return replaceSpansWith(value, [...hidden.values()], MASK_CHARACTER)
}

/** A record's fields as `reader` reads them: each masked field's matches masked. */
export const maskRecordFields = <T extends Readonly<Record<string, unknown>>>(
  table: ProtectedTable | undefined,
  record: T,
  reader: MaskReader
): T => {
  if (!declaresMaskRules(table)) return record
  const masked = maskedFieldsFor(table, reader)
  if (masked.size === 0) return record
  return Object.fromEntries(
    Object.entries(record).map(([field, value]) => [
      field,
      masked.has(field)
        ? maskValue(value, maskingDetectorsOf(table, field, reader), isRichText(table, field))
        : value,
    ])
  ) as T
}

/**
 * The fields of an update to keep: a masked field whose sent value is the
 * masked text `reader` reads of the stored value is left out, so sending a
 * record back as read keeps the stored number.
 */
export const withoutMaskedEchoes = (
  table: ProtectedTable | undefined,
  change: Readonly<Record<string, unknown>>,
  stored: Readonly<Record<string, unknown>> | undefined,
  reader: MaskReader
): Readonly<Record<string, unknown>> => {
  if (stored === undefined || !declaresMaskRules(table)) return change
  return Object.fromEntries(
    Object.entries(change).filter(([field, value]) => {
      const detectors = maskingDetectorsOf(table, field, reader)
      if (detectors.length === 0 || typeof value !== 'string') return true
      const storedValue = stored[field]
      return !(
        typeof storedValue === 'string' &&
        storedValue !== value &&
        maskValue(storedValue, detectors, isRichText(table, field)) === value
      )
    })
  )
}

/**
 * The fields of an update a reader outside `revealTo` edited from their masked
 * text: the sent value still holds {@link MASK_CHARACTER} but is neither the
 * masked text she reads nor the stored value. A masked text is not a value, so
 * such a write is refused rather than storing the mask, and each entry names
 * the field and a detector masking it.
 */
export const maskedEditsOf = (
  table: ProtectedTable | undefined,
  change: Readonly<Record<string, unknown>>,
  stored: Readonly<Record<string, unknown>> | undefined,
  reader: MaskReader
): readonly BlockedValue[] => {
  if (stored === undefined || !declaresMaskRules(table)) return []
  return Object.entries(change).flatMap(([field, value]) => {
    const detectors = maskingDetectorsOf(table, field, reader)
    const [detector] = detectors
    if (detector === undefined || typeof value !== 'string' || !value.includes(MASK_CHARACTER)) {
      return []
    }
    const storedValue = stored[field]
    const read = maskValue(storedValue, detectors, isRichText(table, field))
    return value === storedValue || value === read ? [] : [{ field, detector }]
  })
}

/** The API's sentence for a masked text sent back edited. */
export const maskedEditMessage = (field: string): string =>
  `The value of "${field}" still holds the mask character "${MASK_CHARACTER}": send the field whole, or leave it out to keep the stored value.`

// ---------------------------------------------------------------------------
// What a refusal says (never the value)
// ---------------------------------------------------------------------------

/** What each detector recognises, as a sentence names it, in English and French. */
const DETECTOR_NOUNS: Readonly<Record<Detector, { readonly en: string; readonly fr: string }>> = {
  'card-number': { en: 'a card number', fr: 'un numéro de carte' },
  iban: { en: 'a bank account number (IBAN)', fr: 'un numéro de compte bancaire (IBAN)' },
  email: { en: 'an email address', fr: 'une adresse e-mail' },
  phone: { en: 'a phone number', fr: 'un numéro de téléphone' },
  'fr-nir': { en: 'a French social-security number', fr: 'un numéro de sécurité sociale' },
  'us-ssn': {
    en: 'a US social-security number',
    fr: 'un numéro de sécurité sociale américain',
  },
}

/** The API's sentence for a refused field: names the field and what it looks like. */
export const blockedValueMessage = (blocked: BlockedValue): string =>
  `The value of "${blocked.field}" looks like ${DETECTOR_NOUNS[blocked.detector].en}, which this table does not accept.`

/** A hosted form's sentence under the refused field, in the form's language. */
export const blockedAnswerMessage = (detector: Detector, language: 'en' | 'fr'): string =>
  language === 'fr'
    ? `Cette réponse ressemble à ${DETECTOR_NOUNS[detector].fr}, que ce formulaire n’accepte pas.`
    : `This answer looks like ${DETECTOR_NOUNS[detector].en}, which this form does not accept.`

/** The operators a masked value answers as the stored one does: it is empty when the stored value is. */
const EMPTINESS_OPERATORS: ReadonlySet<string> = new Set(['isEmpty', 'isNotEmpty'])

/** The condition no row matches. */
const MATCH_NOTHING = { or: [] } as const

/**
 * Whether a condition on `field` with `operator` compares the stored text of a
 * field the reader reads masked: every operator does, but an emptiness test.
 * The ONE rule both filter shapes below answer to.
 */
const comparesMaskedText = (
  field: unknown,
  operator: unknown,
  masked: ReadonlySet<string>
): boolean =>
  typeof field === 'string' &&
  masked.has(field) &&
  !(typeof operator === 'string' && EMPTINESS_OPERATORS.has(operator))

/**
 * A reader's filter with every condition on a field she reads masked made to
 * match nothing — except an emptiness test, which the masked text answers as
 * the stored value does. The stored text is never compared for her, so a
 * guess at a masked number (whole or a slice of it) finds no row.
 */
export function withMaskedFieldConditions<T>(filter: T, masked: ReadonlySet<string>): T {
  if (masked.size === 0) return filter
  const rewrite = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(rewrite)
    if (typeof node !== 'object' || node === null) return node
    const record = node as Readonly<Record<string, unknown>>
    if (!('operator' in record)) {
      return Object.fromEntries(Object.entries(record).map(([key, child]) => [key, rewrite(child)]))
    }
    return comparesMaskedText(record['field'], record['operator'], masked) ? MATCH_NOTHING : node
  }
  return rewrite(filter) as T
}

/** A condition of a page read: one entry of its flat list, every entry required. */
interface PageCondition {
  readonly field: string
  readonly operator: string
  readonly value?: unknown
}

/**
 * A page read's conditions under the rule of {@link withMaskedFieldConditions}
 * ({@link comparesMaskedText}), in the page read's own shape, a flat list whose
 * every entry is required: such a condition becomes `in` an empty list, the
 * condition no row matches, so the whole read matches nothing, as the records
 * list's does.
 */
export const withMaskedPageConditions = <C extends PageCondition>(
  conditions: readonly C[],
  masked: ReadonlySet<string> | undefined
): readonly C[] =>
  masked === undefined || masked.size === 0
    ? conditions
    : conditions.map((condition) =>
        comparesMaskedText(condition.field, condition.operator, masked)
          ? ({ ...condition, operator: 'in', value: [] } as C)
          : condition
      )
