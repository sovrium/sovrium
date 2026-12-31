/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  escapeLikeMetacharacters,
  escapeSqlString,
  formatSqlValue,
  formatLikePattern,
  quoteSqlIdentifier,
} from './sql-formatting'

describe('quoteSqlIdentifier', () => {
  test('leaves a valid bare snake_case identifier unquoted', () => {
    expect(quoteSqlIdentifier('test_view')).toBe('test_view')
  })

  test('leaves a leading-underscore identifier unquoted', () => {
    expect(quoteSqlIdentifier('_internal')).toBe('_internal')
  })

  test('quotes a kebab-case identifier (hyphen is invalid bare)', () => {
    expect(quoteSqlIdentifier('active-orders')).toBe('"active-orders"')
  })

  test('quotes an identifier starting with a digit', () => {
    expect(quoteSqlIdentifier('123')).toBe('"123"')
  })

  test('quotes an identifier with uppercase letters', () => {
    expect(quoteSqlIdentifier('MyView')).toBe('"MyView"')
  })

  test('doubles embedded double-quotes when quoting', () => {
    expect(quoteSqlIdentifier('a"b-c')).toBe('"a""b-c"')
  })

  test('quotes a SQL key word that has the shape of a bare identifier', () => {
    expect(quoteSqlIdentifier('all')).toBe('"all"')
    expect(quoteSqlIdentifier('order')).toBe('"order"')
    expect(quoteSqlIdentifier('window')).toBe('"window"')
  })

  test('leaves a name that merely contains a key word bare', () => {
    expect(quoteSqlIdentifier('all_orders')).toBe('all_orders')
    expect(quoteSqlIdentifier('order_lines')).toBe('order_lines')
  })
})

describe('escapeSqlString', () => {
  test('escapes single quotes by doubling them', () => {
    expect(escapeSqlString("it's")).toBe("it''s")
  })

  test('handles multiple single quotes', () => {
    expect(escapeSqlString("it's a 'test'")).toBe("it''s a ''test''")
  })

  test('returns unchanged string without quotes', () => {
    expect(escapeSqlString('hello')).toBe('hello')
  })
})

describe('formatSqlValue', () => {
  test('wraps strings in quotes with escaping', () => {
    expect(formatSqlValue('hello')).toBe("'hello'")
    expect(formatSqlValue("it's")).toBe("'it''s'")
  })

  test('formats numbers directly', () => {
    expect(formatSqlValue(42)).toBe('42')
    expect(formatSqlValue(3.14)).toBe('3.14')
  })

  test('formats booleans directly', () => {
    expect(formatSqlValue(true)).toBe('true')
    expect(formatSqlValue(false)).toBe('false')
  })

  test('formats null as NULL', () => {
    expect(formatSqlValue(null)).toBe('NULL')
  })

  test('formats objects as JSON strings', () => {
    expect(formatSqlValue({ a: 1 })).toBe('\'{"a":1}\'')
  })

  test('formats arrays as JSON strings', () => {
    expect(formatSqlValue([1, 2])).toBe("'[1,2]'")
  })
})

describe('formatLikePattern', () => {
  test('generates contains pattern with wildcards', () => {
    expect(formatLikePattern('test', 'contains')).toBe("'%test%'")
  })

  test('generates startsWith pattern', () => {
    expect(formatLikePattern('test', 'startsWith')).toBe("'test%'")
  })

  test('generates endsWith pattern', () => {
    expect(formatLikePattern('test', 'endsWith')).toBe("'%test'")
  })

  test('escapes single quotes in patterns', () => {
    expect(formatLikePattern("it's", 'contains')).toBe("'%it''s%'")
  })

  test('converts non-string values to strings', () => {
    expect(formatLikePattern(42, 'contains')).toBe("'%42%'")
  })
})

describe('escapeLikeMetacharacters', () => {
  // The ORDER of substitution is the whole content of this function, and it is
  // the part a re-derivation gets wrong: escape the escape character first, or a
  // caller's own backslash eats the character after it.

  test('escapes the escape character FIRST, so a Windows path survives intact', () => {
    // Not `C:\\\Users` — a two-pass implementation that handled `%`/`_` before
    // `\` would double-escape its own prefixes and make the row unreachable.
    expect(escapeLikeMetacharacters('C:\\Users')).toBe('C:\\\\Users')
  })

  test('escapes the wildcards a caller typed as text', () => {
    expect(escapeLikeMetacharacters('50%')).toBe('50\\%')
    expect(escapeLikeMetacharacters('Draft_v2')).toBe('Draft\\_v2')
  })

  test('leaves ordinary text untouched', () => {
    expect(escapeLikeMetacharacters('Quarterly review')).toBe('Quarterly review')
  })

  test('pins the FTS namespace prefixes the command-search sweep relies on', () => {
    // These two constants feed a `LIKE … ESCAPE '\\'` that builds a DROP list.
    // The pins exist so a change to the escaper cannot silently widen it.
    expect(escapeLikeMetacharacters('fts__')).toBe('fts\\_\\_')
    expect(escapeLikeMetacharacters('cs_fts_')).toBe('cs\\_fts\\_')
  })

  test('escapes every metacharacter in one pass, including a combination', () => {
    expect(escapeLikeMetacharacters('a_b%c\\d')).toBe('a\\_b\\%c\\\\d')
  })
})

describe('formatLikePattern — LIKE metacharacters', () => {
  test('escapes %, _ and a backslash so they match themselves', () => {
    expect(formatLikePattern('50%', 'contains')).toBe("'%50\\%%'")
    expect(formatLikePattern('a_b', 'startsWith')).toBe("'a\\_b%'")
    expect(formatLikePattern('k\\slash', 'endsWith')).toBe("'%k\\\\slash'")
  })

  test('still doubles a quote after the LIKE escaping', () => {
    expect(formatLikePattern("it's 5%", 'contains')).toBe("'%it''s 5\\%%'")
  })
})
