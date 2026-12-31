/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import {
  containsInsensitive,
  notEndsWithInsensitive,
  searchAnyColumn,
  startsWithLiteral,
} from './dialect-sql-helpers'
import { dialectSqlStrategyFor } from './dialect-sql-strategy'

/**
 * Co-located unit tests for the dialect-aware SQL helpers. Each helper is
 * tested under both `DATABASE_URL` regimes so the dialect-switch logic is
 * exercised end-to-end (rather than mocking `parseDatabaseDialectConfig`).
 *
 * Strategy
 * --------
 * Mutate `process.env.DATABASE_URL` per-test to flip the resolved dialect:
 *   - unset / empty → SQLite (Sovrium's zero-config default)
 *   - `postgres://…` → Postgres
 *
 * The helpers re-read the dialect on EVERY call (no module-init memoization)
 * so this works without process restarts. The previous value is restored in
 * `afterEach` to avoid cross-test pollution.
 */

let originalDatabaseUrl: string | undefined

beforeEach(() => {
  originalDatabaseUrl = process.env.DATABASE_URL
})

afterEach(() => {
  if (originalDatabaseUrl === undefined) {
    delete process.env.DATABASE_URL
  } else {
    process.env.DATABASE_URL = originalDatabaseUrl
  }
})

const useSqlite = (): void => {
  delete process.env.DATABASE_URL
}

const usePostgres = (): void => {
  process.env.DATABASE_URL = 'postgres://test:test@localhost:5432/test'
}

/** Render a SQL fragment to a plain string for assertion (recursive). */
const renderChunk = (chunk: unknown): string => {
  if (chunk === null || chunk === undefined) return ''
  if (typeof chunk === 'string') return chunk
  if (typeof chunk === 'number' || typeof chunk === 'boolean') return String(chunk)
  if (typeof chunk === 'object') {
    // Nested SQL fragment (has queryChunks)
    if ('queryChunks' in chunk) {
      const inner = (chunk as { readonly queryChunks: readonly unknown[] }).queryChunks
      return inner.map(renderChunk).join('')
    }
    // sql.raw / sql.identifier (has value)
    if ('value' in chunk) {
      const v = (chunk as { readonly value: unknown }).value
      if (Array.isArray(v)) return v.join('')
      return String(v ?? '')
    }
    // Drizzle Column object — best-effort: show the column name if present.
    if ('name' in chunk) {
      return String((chunk as { readonly name: unknown }).name ?? '')
    }
  }
  return String(chunk)
}

const render = (fragment: ReturnType<typeof sql>): string =>
  fragment.queryChunks.map(renderChunk).join('')

/** The strategy of the engine the current `usePostgres` / `useSqlite` regime selects. */
const activeStrategy = () =>
  dialectSqlStrategyFor(process.env.DATABASE_URL === undefined ? 'sqlite' : 'postgres')

const dateTruncTimeBucket: ReturnType<typeof activeStrategy>['dateTruncTimeBucket'] = (
  column,
  bucket
) => activeStrategy().dateTruncTimeBucket(column, bucket)

const jsonExtractPath: ReturnType<typeof activeStrategy>['jsonExtractPath'] = (column, key) =>
  activeStrategy().jsonExtractPath(column, key)

const dateIntervalAgo: ReturnType<typeof activeStrategy>['dateIntervalAgo'] = (amount, unit) =>
  activeStrategy().dateIntervalAgo(amount, unit)

describe('dateTruncTimeBucket', () => {
  describe('postgres', () => {
    beforeEach(usePostgres)

    test('emits DATE_TRUNC for day bucket', () => {
      const rendered = render(dateTruncTimeBucket(sql`timestamp`, 'day'))
      expect(rendered).toContain('DATE_TRUNC')
      expect(rendered).toContain("'day'")
      expect(rendered).toContain('::text')
    })

    test('emits DATE_TRUNC for each granularity', () => {
      const buckets = ['hour', 'day', 'week', 'month'] as const
      const rendered = buckets.map((b) => render(dateTruncTimeBucket(sql`timestamp`, b)))
      expect(rendered.every((r) => r.includes('DATE_TRUNC'))).toBe(true)
      expect(rendered[0]).toContain("'hour'")
      expect(rendered[1]).toContain("'day'")
      expect(rendered[2]).toContain("'week'")
      expect(rendered[3]).toContain("'month'")
    })
  })

  describe('sqlite', () => {
    beforeEach(useSqlite)

    test('emits strftime for day bucket', () => {
      const rendered = render(dateTruncTimeBucket(sql`timestamp`, 'day'))
      expect(rendered).toContain('strftime')
      expect(rendered).toContain('unixepoch')
      expect(rendered).not.toContain('DATE_TRUNC')
    })

    test('uses %Y-%m-%d format for day', () => {
      const rendered = render(dateTruncTimeBucket(sql`timestamp`, 'day'))
      expect(rendered).toContain('%Y-%m-%d')
    })

    test('uses %Y-%m-%d %H:00:00 format for hour', () => {
      const rendered = render(dateTruncTimeBucket(sql`timestamp`, 'hour'))
      expect(rendered).toContain('%Y-%m-%d %H:00:00')
    })

    test('uses %Y-W%W format for week', () => {
      const rendered = render(dateTruncTimeBucket(sql`timestamp`, 'week'))
      expect(rendered).toContain('%Y-W%W')
    })

    test('uses %Y-%m format for month', () => {
      const rendered = render(dateTruncTimeBucket(sql`timestamp`, 'month'))
      expect(rendered).toContain('%Y-%m')
      expect(rendered).not.toContain('%Y-%m-%d')
    })
  })
})

describe('jsonExtractPath', () => {
  describe('postgres', () => {
    beforeEach(usePostgres)

    test("emits ->>'key' operator", () => {
      const rendered = render(jsonExtractPath(sql`properties`, 'path'))
      expect(rendered).toContain("->>'path'")
      expect(rendered).not.toContain('json_extract')
    })

    test('inlines each allowed key correctly', () => {
      const keys = [
        'path',
        'title',
        'referrerDomain',
        'utmSource',
        'utmCampaign',
        'deviceType',
        'browserName',
        'osName',
      ] as const
      const rendered = keys.map((k) => render(jsonExtractPath(sql`properties`, k)))
      // Each fragment must contain ->>'<key>' verbatim
      const allMatch = rendered.every((r, i) => r.includes(`->>'${keys[i]}'`))
      expect(allMatch).toBe(true)
    })
  })

  describe('sqlite', () => {
    beforeEach(useSqlite)

    test('emits json_extract function call', () => {
      const rendered = render(jsonExtractPath(sql`properties`, 'path'))
      expect(rendered).toContain('json_extract')
      expect(rendered).toContain("'$.path'")
      expect(rendered).not.toContain('->>')
    })

    test('inlines each allowed key as $.<key> JSONPath', () => {
      const keys = ['utmMedium', 'utmContent', 'utmTerm'] as const
      const rendered = keys.map((k) => render(jsonExtractPath(sql`properties`, k)))
      expect(rendered[0]).toContain("'$.utmMedium'")
      expect(rendered[1]).toContain("'$.utmContent'")
      expect(rendered[2]).toContain("'$.utmTerm'")
    })
  })

  describe('allowlist enforcement', () => {
    beforeEach(useSqlite)

    test('throws for keys outside the allowlist (runtime guard)', () => {
      // Bypass the static type via `as never` to exercise the runtime check.
      expect(() => jsonExtractPath(sql`properties`, "'; DROP TABLE x;--" as never)).toThrow(
        /allowlist/i
      )
    })

    test('throws for unknown keys even under postgres', () => {
      usePostgres()
      expect(() => jsonExtractPath(sql`properties`, 'unknownKey' as never)).toThrow(/allowlist/i)
    })
  })
})

describe('dateIntervalAgo', () => {
  describe('postgres', () => {
    beforeEach(usePostgres)

    test('emits NOW() - INTERVAL for 1 year', () => {
      const rendered = render(dateIntervalAgo(1, 'year'))
      expect(rendered).toContain('NOW()')
      expect(rendered).toContain("INTERVAL '1 year'")
    })

    test('handles each unit', () => {
      expect(render(dateIntervalAgo(7, 'day'))).toContain("INTERVAL '7 day'")
      expect(render(dateIntervalAgo(2, 'month'))).toContain("INTERVAL '2 month'")
      expect(render(dateIntervalAgo(24, 'hour'))).toContain("INTERVAL '24 hour'")
    })
  })

  describe('sqlite', () => {
    beforeEach(useSqlite)

    test('emits epoch-ms INTEGER expression for 1 year', () => {
      // SQLite's `created_at` columns use `integer(mode: 'timestamp_ms')`, so
      // the comparison target must also be an INTEGER epoch-ms value — NOT a
      // TEXT `datetime(...)` result. The helper emits `strftime('%s', ...) * 1000`.
      const rendered = render(dateIntervalAgo(1, 'year'))
      expect(rendered).toContain('strftime')
      expect(rendered).toContain("'now'")
      expect(rendered).toContain("'-1 years'")
      expect(rendered).toContain('* 1000')
    })

    test('pluralizes the unit', () => {
      expect(render(dateIntervalAgo(30, 'day'))).toContain("'-30 days'")
      expect(render(dateIntervalAgo(6, 'month'))).toContain("'-6 months'")
      expect(render(dateIntervalAgo(48, 'hour'))).toContain("'-48 hours'")
    })
  })

  describe('input validation', () => {
    beforeEach(useSqlite)

    test('rejects negative amounts', () => {
      expect(() => dateIntervalAgo(-1, 'day')).toThrow(/non-negative/i)
    })

    test('rejects non-integer amounts', () => {
      expect(() => dateIntervalAgo(1.5, 'day')).toThrow(/integer/i)
    })

    test('accepts zero', () => {
      expect(() => dateIntervalAgo(0, 'day')).not.toThrow()
    })
  })
})

describe('containsInsensitive / notEndsWithInsensitive', () => {
  // These two do NOT branch on the dialect — that is the point. `ILIKE` is
  // PostgreSQL-only and SQLite rejects it with `near "ilike": syntax error`, so
  // the helper emits the one spelling that is case-insensitive by construction
  // on both. The tests below therefore assert SAMENESS across the dialect
  // switch, where every other helper in this file asserts difference.

  test('never emits ILIKE, on either dialect', () => {
    usePostgres()
    const onPostgres = render(containsInsensitive(sql.identifier('name'), 'ada'))
    useSqlite()
    const onSqlite = render(containsInsensitive(sql.identifier('name'), 'ada'))

    expect(onPostgres.toLowerCase()).not.toContain('ilike')
    expect(onSqlite.toLowerCase()).not.toContain('ilike')
    expect(onPostgres).toBe(onSqlite)
  })

  test('lowers BOTH operands, so the match cannot be case-sensitive on either engine', () => {
    useSqlite()
    const rendered = render(containsInsensitive(sql.identifier('name'), 'ada'))
    expect(rendered).toContain('lower(')
    expect(rendered).toContain('LIKE')
    // Two `lower(` calls: one wrapping the column, one wrapping the pattern.
    // Lowering only the column leaves an uppercase search term matching
    // nothing — the failure this spelling exists to prevent.
    expect(rendered.split('lower(').length - 1).toBe(2)
  })

  test('accepts a sql.identifier operand — what two of the three call sites pass', () => {
    useSqlite()
    expect(render(containsInsensitive(sql.identifier('display_name'), 'x'))).toContain(
      'display_name'
    )
  })

  test('contributes the wildcards itself, so the caller never builds a pattern', () => {
    useSqlite()
    // The caller hands over `ada`; the `%…%` is the helper's, which is what makes
    // an unescaped pattern unrepresentable rather than merely discouraged.
    expect(render(containsInsensitive(sql.identifier('name'), 'ada'))).toContain('%ada%')
  })

  test('escapes the caller text AND declares ESCAPE — the two halves ship together', () => {
    useSqlite()
    const rendered = render(containsInsensitive(sql.identifier('title'), '50%'))
    // The typed `%` is neutralised...
    expect(rendered).toContain('%50\\%%')
    // ...and the clause that gives that backslash its meaning is present.
    // Without it, `bun:sqlite` matches the literal backslash and returns ZERO
    // rows — a silent false negative, worse than an over-match.
    expect(rendered).toContain("ESCAPE '\\'")
  })

  test('the negation spells NOT LIKE rather than wrapping in a bare NOT', () => {
    useSqlite()
    const rendered = render(
      notEndsWithInsensitive(sql.identifier('email'), '@agents.sovrium.local')
    )
    expect(rendered).toContain('NOT LIKE')
    // drizzle's `not()` emits an unparenthesised `not ${condition}`, which is
    // correct only by operator precedence. The disclosure predicate for the
    // user directory must not depend on that.
    expect(rendered.trimStart().toLowerCase().startsWith('not ')).toBe(false)
  })

  test('the negation anchors to the END — a leading wildcard only', () => {
    useSqlite()
    const rendered = render(
      notEndsWithInsensitive(sql.identifier('email'), '@agents.sovrium.local')
    )
    expect(rendered).toContain('%@agents.sovrium.local')
    // A trailing `%` would turn "does not END with" into "does not CONTAIN",
    // which excludes strictly more accounts than intended.
    expect(rendered).not.toContain('@agents.sovrium.local%')
  })

  test('the negation escapes its suffix too, so the exclusion cannot silently widen', () => {
    useSqlite()
    // Today's constant has no metacharacter; this pins the behaviour for the day
    // one is added. An exclusion predicate that stops excluding is how a hidden
    // row becomes a disclosed one.
    const rendered = render(notEndsWithInsensitive(sql.identifier('email'), '@a_b.local'))
    expect(rendered).toContain('%@a\\_b.local')
    expect(rendered).toContain("ESCAPE '\\'")
  })
})

describe('startsWithLiteral', () => {
  // The case-SENSITIVE, metacharacter-literal prefix match. Its two properties
  // are asserted HERE rather than through the bucket-files API because neither
  // is observable end-to-end: the stored mimeTypes come from a fixed
  // extension→MIME table that contains no `%` or `_`, so a pattern carrying one
  // matches nothing whether the code is right or wrong.

  test('never emits LIKE — the operator that means two different things per engine', () => {
    // Bare `LIKE` is case-sensitive on Postgres and ASCII-case-INSENSITIVE on
    // SQLite, and an `ESCAPE` clause does not change that (measured: `mime LIKE
    // 'IMAGE/%' ESCAPE '\'` still returns the `image/png` rows on bun:sqlite).
    // A re-derivation reaching for `like()` is exactly the regression this pins.
    usePostgres()
    const onPostgres = render(startsWithLiteral(sql.identifier('mime_type'), 'image/'))
    useSqlite()
    const onSqlite = render(startsWithLiteral(sql.identifier('mime_type'), 'image/'))

    expect(onPostgres.toUpperCase()).not.toContain('LIKE')
    expect(onSqlite.toUpperCase()).not.toContain('LIKE')
    // Same SQL on both: this helper belongs in this module because the DIALECTS
    // diverge, not because the emitted fragment does.
    expect(onPostgres).toBe(onSqlite)
  })

  test('never folds case — the prefix arm must agree with its own `eq()` sibling', () => {
    useSqlite()
    const rendered = render(startsWithLiteral(sql.identifier('mime_type'), 'image/'))
    // `lower(` would make `?type=IMAGE/` match while `?type=IMAGE/PNG` (the
    // exact arm, a plain `=`) does not — one knob holding two rules.
    expect(rendered).not.toContain('lower(')
  })

  test('compares a slice as wide as the prefix, anchored at position 1', () => {
    useSqlite()
    const rendered = render(startsWithLiteral(sql.identifier('mime_type'), 'image/'))
    expect(rendered).toContain('substr(')
    // 'image/'.length === 6. A wrong width silently turns a prefix match into a
    // different question: too short over-matches, too long matches nothing.
    expect(rendered).toContain(', 1, 6)')
    expect(rendered).toContain('image/')
  })

  test('leaves LIKE metacharacters ALONE — they are literal by construction here', () => {
    useSqlite()
    const rendered = render(startsWithLiteral(sql.identifier('mime_type'), 'image%/'))
    // No escaping, because there is no pattern language to escape INTO: the
    // prefix is compared, not matched. `image%/` therefore selects only values
    // that literally begin `image%/` and can never widen into `image/png` — the
    // over-match a bare `like('image%/%')` would produce.
    expect(rendered).toContain('image%/')
    expect(rendered).not.toContain('image\\%/')
    expect(rendered).toContain(', 1, 7)')
  })

  test('accepts a sql.identifier operand, like the other text helpers', () => {
    useSqlite()
    expect(render(startsWithLiteral(sql.identifier('mime_type'), 'text/'))).toContain('mime_type')
  })

  test('BINDS the prefix as a parameter — only the slice WIDTH is inlined (S3)', () => {
    useSqlite()
    // Compiled through a real drizzle dialect rather than the hand-rolled
    // `render()` walker every other test in this block uses: that walker prints a
    // bound `Param` exactly like inlined text, so all of them would pass just as
    // happily on an interpolated prefix. `sqlToQuery` is what distinguishes the
    // two, and this helper is the one place in the file that reaches for
    // `sql.raw` on a value DERIVED from the caller's input.
    const injected = "img'; DROP TABLE user; --"
    const { sql: text, params } = new PgDialect().sqlToQuery(
      startsWithLiteral(sql.identifier('mime_type'), injected)
    )

    expect(text).toBe('substr("mime_type", 1, 25) = $1')
    expect(text).not.toContain('DROP TABLE')
    expect(params).toEqual([injected])
  })

  test('the inlined slice width is always digits, whatever the prefix contains', () => {
    useSqlite()
    // `sql.raw(String(prefix.length))` is the only un-bound fragment here, and it
    // is safe because `String.length` cannot be anything but a non-negative
    // integer. Pinned so a re-derivation that raws the PREFIX instead of its
    // length — the shape this test exists to forbid — fails here rather than in
    // production.
    for (const prefix of ["'; --", 'image/', '%_\\', '🙂']) {
      const { sql: text } = new PgDialect().sqlToQuery(
        startsWithLiteral(sql.identifier('mime_type'), prefix)
      )
      expect(text).toMatch(/^substr\("mime_type", 1, \d+\) = \$1$/)
    }
  })
})

describe('searchAnyColumn', () => {
  // The shared `?q=` predicate for admin list endpoints. Its most important
  // property is the one that produces NOTHING: an absent term must contribute no
  // condition, because "no search" means the unfiltered page and never "match
  // nothing". A helper that returned a false predicate here would blank the
  // table the moment an operator cleared the box.

  test('an absent term contributes NO condition — "no search", not "match nothing"', () => {
    useSqlite()
    expect(searchAnyColumn(undefined, sql.identifier('email'), sql.identifier('name'))).toEqual([])
  })

  test('an empty term contributes NO condition either', () => {
    useSqlite()
    // `searchTermSchema` already folds `''` / whitespace-only to `undefined`, so
    // this is defence in depth for a caller that hands over a raw string.
    expect(searchAnyColumn('', sql.identifier('email'))).toEqual([])
  })

  test('no columns contributes NO condition, rather than a dangling OR', () => {
    useSqlite()
    // drizzle's `or()` returns `undefined` for an empty operand list. Dropping
    // that guard would spread `undefined` into a WHERE list.
    expect(searchAnyColumn('ada')).toEqual([])
  })

  test('a term yields exactly ONE condition, OR-ing every column', () => {
    useSqlite()
    const conditions = searchAnyColumn(
      'ada',
      sql.identifier('email'),
      sql.identifier('display_name')
    )
    expect(conditions).toHaveLength(1)
    const rendered = render(conditions[0] as ReturnType<typeof sql>)
    expect(rendered).toContain('email')
    expect(rendered).toContain('display_name')
    expect(rendered.toLowerCase()).toContain(' or ')
  })

  test('a single column yields a plain condition with no OR', () => {
    useSqlite()
    const conditions = searchAnyColumn('ada', sql.identifier('email'))
    expect(conditions).toHaveLength(1)
    expect(render(conditions[0] as ReturnType<typeof sql>).toLowerCase()).not.toContain(' or ')
  })

  test('inherits the literal-metacharacter contract on EVERY column', () => {
    useSqlite()
    const rendered = render(
      searchAnyColumn('50%', sql.identifier('filename'), sql.identifier('key'))[0] as ReturnType<
        typeof sql
      >
    )
    // Both branches carry the neutralised `%` and the ESCAPE clause that gives
    // the backslash its meaning — one branch escaping and the other not is
    // exactly the drift a shared helper exists to prevent.
    expect(rendered.split('%50\\%%').length - 1).toBe(2)
    expect(rendered.split("ESCAPE '\\'").length - 1).toBe(2)
  })

  test('emits the SAME SQL on both dialects — no ILIKE anywhere', () => {
    usePostgres()
    const onPostgres = render(
      searchAnyColumn('ada', sql.identifier('email'), sql.identifier('name'))[0] as ReturnType<
        typeof sql
      >
    )
    useSqlite()
    const onSqlite = render(
      searchAnyColumn('ada', sql.identifier('email'), sql.identifier('name'))[0] as ReturnType<
        typeof sql
      >
    )
    expect(onPostgres).toBe(onSqlite)
    expect(onPostgres.toLowerCase()).not.toContain('ilike')
  })

  test('BINDS the operator term as a parameter — it is never inlined into the SQL text', () => {
    useSqlite()
    // Compiled through a real drizzle dialect rather than the hand-rolled
    // `render()` walker above: that walker prints a bound `Param` exactly like
    // inlined text, so it would pass on an injected string. `sqlToQuery` is what
    // actually distinguishes the two (S3).
    const condition = searchAnyColumn(
      "ada'; DROP TABLE user; --",
      sql.identifier('email'),
      sql.identifier('name')
    )[0] as ReturnType<typeof sql>
    const { sql: text, params } = new PgDialect().sqlToQuery(condition)

    expect(text).not.toContain('DROP TABLE')
    expect(text).toContain('$1')
    expect(text).toContain('$2')
    // The same pattern is bound once per column, wildcards and all.
    expect(params).toEqual(["%ada'; DROP TABLE user; --%", "%ada'; DROP TABLE user; --%"])
  })
})
