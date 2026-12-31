/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  argumentTypeSentence,
  aritySentence,
  blankOnErrorNotice,
  cellReferenceSentence,
  circleSentence,
  closedVocabularySentence,
  currentOutsideListSentence,
  emailSentence,
  localeSentence,
  patternSentence,
  timeZoneSentence,
  tooDeepSentence,
  tooLongSentence,
  tooWideSentence,
  unknownFunctionSentence,
  unreadableSentence,
} from './formula-sentences'

const at = { field: 'label', table: 'contacts' }

describe('the formula sentences, word for word', () => {
  test('S1 with and without a nearest spelling', () => {
    expect(unknownFunctionSentence(at, 'UPPERCASE', 'UPPER')).toBe(
      "Formula field 'label' of table 'contacts' calls UPPERCASE(), which is not a formula function. Did you mean UPPER()?"
    )
    expect(unknownFunctionSentence(at, 'pg_read_file')).toBe(
      "Formula field 'label' of table 'contacts' calls pg_read_file(), which is not a formula function."
    )
  })

  test('S2, S2b and S3', () => {
    expect(aritySentence(at, 'LEFT', 0, '1 or 2')).toBe(
      "Formula field 'label' of table 'contacts' calls LEFT() with 0 arguments; LEFT() takes 1 or 2."
    )
    expect(argumentTypeSentence(at, 'ROUND', 'text', 'number')).toBe(
      "Formula field 'label' of table 'contacts' gives ROUND() a text where it takes a number."
    )
    expect(closedVocabularySentence(at, ';')).toBe(
      "Formula field 'label' of table 'contacts' uses ;, which a formula cannot use: a formula reads the fields of its own record and calls formula functions."
    )
  })

  test('S4a, S4b, S4c and S5', () => {
    expect(tooLongSentence(at, 8400, 8192)).toBe(
      "Formula field 'label' of table 'contacts' is 8400 characters long; a formula holds at most 8192."
    )
    expect(tooDeepSentence(at, 65, 64)).toBe(
      "Formula field 'label' of table 'contacts' nests 65 levels deep; a formula nests at most 64."
    )
    expect(tooWideSentence(at, 101, 100)).toBe(
      "Formula field 'label' of table 'contacts' reads 101 fields; a formula reads at most 100."
    )
    expect(circleSentence('ledger', ['net', 'gross', 'net'])).toBe(
      "Formula fields of table 'ledger' read each other in a circle: net → gross → net. Remove one of these references."
    )
  })

  test('S6 to S12 and the N1 notice', () => {
    expect(unreadableSentence(at, 7, 'comparisons do not chain')).toBe(
      "Formula field 'label' of table 'contacts' cannot be read at character 7: comparisons do not chain."
    )
    expect(patternSentence(at, 'REGEX_MATCH')).toContain(
      'gives REGEX_MATCH() a pattern a formula cannot run'
    )
    expect(localeSentence(at, 'ja')).toBe(
      "Formula field 'label' of table 'contacts' asks for the locale 'ja', which formulas do not know; the locales are de, en, es, fr, it, nl and pt."
    )
    expect(timeZoneSentence(at, 'Mars/Olympus')).toBe(
      "Formula field 'label' of table 'contacts' asks for the time zone 'Mars/Olympus', which is not an IANA time zone."
    )
    expect(emailSentence(at)).toBe(
      "Formula field 'label' of table 'contacts' calls EMAIL(), which a formula cannot use: a member's address is shown by the user field itself."
    )
    expect(cellReferenceSentence(at, 'B2')).toBe(
      "Formula field 'label' of table 'contacts' reads B2, a cell reference; a table formula reads fields by name."
    )
    expect(currentOutsideListSentence(at)).toBe(
      "Formula field 'label' of table 'contacts' uses current outside a list function; current is the element a list function reads."
    )
    expect(blankOnErrorNotice(at, ['a division by zero'])).toBe(
      "Formula field 'label' of table 'contacts' answers blank where its formula meets an error (a division by zero); IFERROR() gives another value instead."
    )
  })
})
