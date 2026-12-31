/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a sheet's name may hold, and when two names are the same name.
 *
 * A name is shown on a tab, in an export and in a reference to another sheet,
 * so it may not hold a character that is not drawn or that reorders the text
 * around it: a control (`Cc`), a lone surrogate (`Cs`), a line or paragraph
 * separator (`Zl`, `Zp`), a bidirectional control (`Bidi_Control`) or a
 * default-ignorable code point (`Default_Ignorable_Code_Point`), except where
 * an emoji needs one to stay whole: a variation selector U+FE0E or U+FE0F
 * directly after an emoji, a zero-width joiner between two pictographs, and
 * the tag characters of a flag such as Scotland's. Nor may it begin or end
 * with white space: a name is never trimmed, since a stored name must be the
 * name sent. Two names are the same name when their keys are equal
 * ({@link sheetNameKey}). Pure.
 */

/** The codes a sheet name is refused with. */
export type SheetNameRefusalCode = 'sheet-name-characters' | 'sheet-name-spaces'

/** Why a name is refused: its code, shared by the envelope and the editor, and the sentence. */
export interface SheetNameRefusal {
  readonly code: SheetNameRefusalCode
  readonly message: string
}

/** The refusal a name holding a character that is not drawn or that reorders text meets. */
export const SHEET_NAME_CHARACTERS_REFUSAL =
  'A sheet name may not hold control, direction or invisible characters'

/** The refusal a name beginning or ending with white space meets. */
export const SHEET_NAME_SPACES_REFUSAL = 'A sheet name may not begin or end with a space'

const NEVER_DRAWN = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Bidi_Control}]/u
const IGNORABLE = /\p{Default_Ignorable_Code_Point}/u
const EMOJI = /\p{Emoji}/u
const PICTOGRAPH = /\p{Extended_Pictographic}/u
const MODIFIER = /\p{Emoji_Modifier}/u
const WHITE_SPACE = /\p{White_Space}/u

const VS15 = 0xfe_0e
const VS16 = 0xfe_0f
const ZWJ = 0x20_0d
const BLACK_FLAG = 0x1_f3_f4
const TAG_FIRST = 0xe_00_20
const TAG_LAST = 0xe_00_7e
const CANCEL_TAG = 0xe_00_7f

const isTag = (codePoint: number | undefined): boolean =>
  codePoint !== undefined && codePoint >= TAG_FIRST && codePoint <= TAG_LAST

const matches = (pattern: Readonly<RegExp>, codePoint: number | undefined): boolean =>
  codePoint !== undefined && pattern.test(String.fromCodePoint(codePoint))

/** Where the run of tag characters around `at` begins and ends (exclusive). */
const tagRunAround = (
  codePoints: readonly number[],
  at: number
): { readonly start: number; readonly end: number } => {
  const before = codePoints
    .slice(0, at)
    .toReversed()
    .findIndex((point) => !isTag(point))
  const start = before === -1 ? 0 : at - before
  const after = codePoints.slice(at).findIndex((point) => !isTag(point))
  return { start, end: after === -1 ? codePoints.length : at + after }
}

/** Whether a tag run around `at` starts directly after U+1F3F4 and is ended by U+E007F. */
const isFlagTag = (codePoints: readonly number[], at: number): boolean => {
  const { start, end } = tagRunAround(codePoints, at)
  return codePoints[start - 1] === BLACK_FLAG && codePoints[end] === CANCEL_TAG
}

/** Whether the default-ignorable code point at `at` keeps an emoji whole. */
const keepsEmojiWhole = (codePoints: readonly number[], at: number): boolean => {
  const point = codePoints[at]
  const previous = codePoints[at - 1]
  if (point === VS15 || point === VS16) return matches(EMOJI, previous)
  if (point === ZWJ) {
    const joinsAfter =
      matches(PICTOGRAPH, previous) || matches(MODIFIER, previous) || previous === VS16
    return joinsAfter && matches(PICTOGRAPH, codePoints[at + 1])
  }
  if (isTag(point)) return isFlagTag(codePoints, at)
  return point === CANCEL_TAG && isTag(previous) && isFlagTag(codePoints, at - 1)
}

/** Whether the code point at `at` may not stand in a name. */
const isRefusedAt = (codePoints: readonly number[], at: number): boolean => {
  const point = codePoints[at]
  if (matches(NEVER_DRAWN, point)) return true
  return matches(IGNORABLE, point) && !keepsEmojiWhole(codePoints, at)
}

/** `true` for a name a sheet may have, else the code and the sentence refusing it. */
export const sheetNameCheck = (name: string): true | SheetNameRefusal => {
  const codePoints = [...name].map((character) => character.codePointAt(0) ?? 0)
  if (codePoints.some((_point, at) => isRefusedAt(codePoints, at))) {
    return { code: 'sheet-name-characters', message: SHEET_NAME_CHARACTERS_REFUSAL }
  }
  const edges = [codePoints[0], codePoints.at(-1)]
  return edges.some((point) => matches(WHITE_SPACE, point))
    ? { code: 'sheet-name-spaces', message: SHEET_NAME_SPACES_REFUSAL }
    : true
}

/** {@link sheetNameCheck} as a schema filter reads it: `true`, or the sentence. */
export const sheetNameCharactersCheck = (name: string): true | string => {
  const verdict = sheetNameCheck(name)
  return verdict === true || verdict.message
}

const VARIATION_SELECTORS = /[\uFE0E\uFE0F]/gu
const WHITE_SPACE_RUNS = /\p{White_Space}+/gu

/**
 * The key two sheet names are compared by: NFKC-normalised, the emoji
 * variation selectors U+FE0E and U+FE0F removed, lowercased, and every run of
 * white space made one space.
 */
export const sheetNameKey = (name: string): string =>
  name
    .normalize('NFKC')
    .replaceAll(VARIATION_SELECTORS, '')
    .toLowerCase()
    .replaceAll(WHITE_SPACE_RUNS, ' ')
