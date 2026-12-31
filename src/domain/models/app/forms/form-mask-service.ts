/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Input masks (`mask` on a text or phone question): `#` a digit, `@` an ASCII
 * letter, `*` either, `\` makes the next character literal, and every other
 * character is written for the respondent. The answer is stored as shown.
 *
 * A mask is read as a fixed sequence of slots, one per character of the
 * answer, so every check here is a single pass over the answer: the server's
 * refusal compares lengths first and then slot by slot, and the browser's
 * `pattern` is one character class or one literal per slot, with nothing that
 * can repeat or backtrack.
 */

/** One slot of a mask: a placeholder the respondent fills, or a character written for them. */
export type MaskSlot =
  { readonly fill: 'digit' | 'letter' | 'either' } | { readonly literal: string }

const PLACEHOLDERS: Readonly<Record<string, 'digit' | 'letter' | 'either'>> = {
  '#': 'digit',
  '@': 'letter',
  '*': 'either',
}

/** The slots of a mask, in order. */
export const maskSlots = (mask: string): ReadonlyArray<MaskSlot> =>
  Array.from(mask).reduce<{ readonly slots: ReadonlyArray<MaskSlot>; readonly escaped: boolean }>(
    (acc, char) => {
      if (acc.escaped) return { slots: [...acc.slots, { literal: char }], escaped: false }
      if (char === '\\') return { slots: acc.slots, escaped: true }
      const fill = PLACEHOLDERS[char]
      return {
        slots: [...acc.slots, fill === undefined ? { literal: char } : { fill }],
        escaped: false,
      }
    },
    { slots: [], escaped: false }
  ).slots

const DIGIT = /^[0-9]$/
const LETTER = /^[A-Za-z]$/

/** Whether one character fills one slot. */
const fitsSlot = (char: string, slot: MaskSlot): boolean => {
  if ('literal' in slot) return char === slot.literal
  if (slot.fill === 'digit') return DIGIT.test(char)
  if (slot.fill === 'letter') return LETTER.test(char)
  return DIGIT.test(char) || LETTER.test(char)
}

/** Whether `answer` fills the mask exactly, as shown: one character per slot. */
export const fillsMask = (answer: string, mask: string): boolean => {
  const slots = maskSlots(mask)
  // A slot holds one character, two code units at most: a longer answer is refused unread.
  if (answer.length > slots.length * 2) return false
  const chars = Array.from(answer)
  return (
    chars.length === slots.length && chars.every((char, index) => fitsSlot(char, slots[index]!))
  )
}

/** The characters a pattern must escape to read them literally (the `v`-flag syntax characters). */
const PATTERN_SYNTAX = /[\\^$.*+?()[\]{}|/-]/

/** One literal character, written so a `pattern` reads it as itself. */
const literalPattern = (char: string): string => {
  if (char === '-') return '\\x2D'
  return PATTERN_SYNTAX.test(char) ? `\\${char}` : char
}

/**
 * The `pattern` attribute a page without JavaScript holds the answer to: one
 * class or one literal per slot, so the browser reads it in one pass.
 */
export const maskPattern = (mask: string): string =>
  maskSlots(mask)
    .map((slot) => {
      if ('literal' in slot) return literalPattern(slot.literal)
      if (slot.fill === 'digit') return '[0-9]'
      if (slot.fill === 'letter') return '[A-Za-z]'
      return '[A-Za-z0-9]'
    })
    .join('')

/** Whether a mask asks for digits only: a phone keypad suits it. */
export const maskTakesDigitsOnly = (mask: string): boolean =>
  maskSlots(mask).every((slot) => 'literal' in slot || slot.fill === 'digit')

/** The number of characters a filled mask holds. */
export const maskLength = (mask: string): number => maskSlots(mask).length

/** A field carrying a mask, as a submission reads it. */
interface MaskedFieldShape {
  readonly kind: string
  readonly column?: string
  readonly name?: string
  readonly mask?: string
}

/**
 * The first masked field whose posted answer does not fill its mask: its
 * answer name and its mask. An answer left empty is the required rule's to
 * judge; anything that is not text is refused. Own keys only.
 */
export const findUnfilledMask = (
  fields: ReadonlyArray<MaskedFieldShape>,
  values: Readonly<Record<string, unknown>>
): { readonly name: string; readonly mask: string } | undefined =>
  fields.flatMap((field) => {
    const name = field.kind === 'table-field' ? field.column : field.name
    if (field.mask === undefined || name === undefined || !Object.hasOwn(values, name)) return []
    const answer = values[name]
    if (answer === undefined || answer === null || answer === '') return []
    const filled = typeof answer === 'string' && fillsMask(answer, field.mask)
    return filled ? [] : [{ name, mask: field.mask }]
  })[0]
