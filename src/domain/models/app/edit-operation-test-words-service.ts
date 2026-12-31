/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The words a condition's test is said with, read one way wherever they come:
 * as the test of a condition (`"is": "greater-than"`), in a sentence ("Total
 * greater than 1000", « Total plus de 1000 ») or at the head of a value
 * ("before today"); and the words each test is said back with. Pure.
 */

import { CONDITION_TESTS, type ConditionTest } from '@/domain/models/api/config'

/** How a test opens, with the "is" before it: "is more than", « est plus de ». */
const opening = (words: string): Readonly<RegExp> =>
  new RegExp(String.raw`^(?:(?:is|est)\s+)?(?:${words})\s+(.+)$`, 'iu')

/**
 * What a comparison is said with, when it is not the order of days: a quantity
 * ("more than") or a symbol (">"), which count the time gone by when what
 * follows says how long ago.
 */
export type SaidWith = 'quantity' | 'symbol'

/** A test a text may open with, its value after it. */
interface SaidTest {
  readonly is: ConditionTest
  readonly pattern: Readonly<RegExp>
  /** Read only on a detail whose values are in an order. */
  readonly ordered?: boolean
  readonly with?: SaidWith
}

/** The three ways a comparison is said: the order of days, a quantity, a symbol. */
const comparison = (
  is: ConditionTest,
  said: { readonly order: string; readonly quantity: string; readonly symbol: string }
): readonly SaidTest[] => [
  { is, pattern: opening(said.order), ordered: true },
  { is, pattern: opening(said.quantity), ordered: true, with: 'quantity' },
  {
    is,
    pattern: new RegExp(String.raw`^${said.symbol}\s*(.+)$`, 'u'),
    ordered: true,
    with: 'symbol',
  },
]

/** Each test a text may open with, the first match taken; `ordered` tests read only on an ordered detail. */
export const SAID_TESTS: ReadonlyArray<SaidTest> = [
  { is: 'empty', pattern: /^(?:is\s+)?empty$/i },
  { is: 'filled', pattern: /^(?:is\s+)?filled$/i },
  { is: 'not-equal-to', pattern: /^(?:is\s+not\s+|not\s+|!=\s*|<>\s*)(.+)$/i },
  ...comparison('at-least', {
    order: 'on-or-after',
    quantity: 'at least|au moins',
    symbol: '>=',
  }),
  ...comparison('at-most', { order: 'on-or-before', quantity: 'at most|au plus', symbol: '<=' }),
  ...comparison('before', {
    order: 'before|avant',
    quantity: 'less than|under|below|moins de',
    symbol: '<',
  }),
  ...comparison('after', {
    order: 'after|apr[e\u00e8]s',
    quantity: 'greater than|more than|over|above|plus de',
    symbol: '>',
  }),
  { is: 'equal-to', pattern: /^(?:is\s+|==?\s*)(.+)$/i },
]

/**
 * "greater than or equal to" is "at least", and "on or after" one word: their
 * "or" joins no conditions. The two stay apart, since a quantity counts the
 * time gone by where an order of days does not.
 */
export const withPlainTests = (text: string): string =>
  text
    .replace(/\b(?:greater|more) than or equal to\b/gi, 'at least')
    .replace(/\bless than or equal to\b/gi, 'at most')
    .replace(/\bon or (after|before)\b/gi, 'on-or-$1')

/**
 * The test `word` says, itself when it is one ("at least" is `at-least`), and
 * what it is said with otherwise: "greater-than" and « plus de » are "after",
 * each a quantity.
 */
export const testSaidWith = (
  word: string
): { readonly is: ConditionTest; readonly with?: SaidWith | undefined } | undefined => {
  const said = word.trim().toLowerCase()
  const test = CONDITION_TESTS.find((each) => each === said)
  if (test !== undefined) return { is: test }
  const plain = said.replace(/[-_\s]+/g, ' ')
  const text = `${withPlainTests(plain)} it`
  const found = SAID_TESTS.find(({ pattern }) => pattern.test(text))
  if (found === undefined) return undefined
  return found.is === plain.replaceAll(' ', '-')
    ? { is: found.is }
    : { is: found.is, with: found.with }
}

/** The test `word` says, whatever it is said with. */
export const testSaid = (word: string): ConditionTest | undefined => testSaidWith(word)?.is

const TEST_WORDS: Readonly<Record<ConditionTest, string>> = {
  'equal-to': 'is',
  'not-equal-to': 'is not',
  before: 'is before',
  after: 'is after',
  'at-least': 'is on or after',
  'at-most': 'is on or before',
  empty: 'is empty',
  filled: 'is filled',
}

/** What the tests of an order are said as on a number. */
const NUMBER_WORDS: Readonly<Partial<Record<ConditionTest, string>>> = {
  before: 'is less than',
  after: 'is more than',
  'at-least': 'is at least',
  'at-most': 'is at most',
}

/** A test as a person reads it: "is before" on a date, "is less than" on a number. */
export const testWords = (is: ConditionTest, onNumber: boolean): string =>
  (onNumber ? NUMBER_WORDS[is] : undefined) ?? TEST_WORDS[is]
