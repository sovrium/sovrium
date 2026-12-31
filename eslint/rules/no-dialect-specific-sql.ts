/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-dialect-specific-sql`
 *
 * Bans PostgreSQL-only `ILIKE` — as a drizzle operator import and as raw SQL
 * text — outside the one module allowed to know about dialects, steering to the
 * portable `containsInsensitive` / `notEndsWithInsensitive` helpers.
 *
 * WHY THIS RULE EXISTS
 * --------------------
 * `GET /api/users/directory` returned **500 on every authenticated request** on
 * SQLite: `SQLiteError: near "ilike": syntax error`. The endpoint's
 * agent-exclusion predicate used drizzle's `ilike` UNCONDITIONALLY — no search
 * term required — so the failure was not "search is broken", it was "the user
 * picker does not exist on this engine". SQLite is the zero-config default:
 * every `sovrium init` and every self-hoster without `DATABASE_URL` runs it.
 *
 * The bug was invisible to the whole pipeline. It is valid TypeScript, valid
 * drizzle, and lints clean. The `@spec` suite defaults to Postgres and
 * `eachDialect` is `@regression`-only for CI budget, so a brand-new endpoint's
 * SQLite arm is never exercised. Nothing in `bun run quality` disagreed.
 *
 * That is the gap this rule closes, at the only layer that can see it without
 * running a database: the SPELLING. `ILIKE` has no SQLite equivalent, so its
 * presence outside a dialect-aware module is a defect by construction, not a
 * style preference.
 *
 * WHAT TO USE INSTEAD
 * -------------------
 * `containsInsensitive(column, text)` from
 * `@/infrastructure/database/sql/dialect-sql-helpers`, which takes RAW text,
 * escapes its metacharacters and emits `lower(col) LIKE lower(pattern) ESCAPE`
 * — case-insensitive BY CONSTRUCTION on both engines, so it does not even need
 * to branch. `searchAnyColumn(term, ...columns)` is the same over several
 * columns. `notEndsWithInsensitive(column, suffix)` excludes a suffix, written
 * as `NOT LIKE` rather than drizzle's `not(...)` so its correctness does not
 * rest on operator precedence.
 *
 * WHY ONLY `ILIKE`
 * ----------------
 * A wider rule over every single-dialect construct (`INTERVAL '`, `NOW()`,
 * `TIMESTAMPTZ`, `jsonb`, `->>`, `json_extract(`, `strftime(`) flags seven files
 * of `src/`, **none of them a bug**. They are the dialect-helpers module itself, pg-core schema
 * declarations, and genuinely PostgreSQL-only features — pgvector embeddings, a
 * `TIMESTAMPTZ` reconciler, Postgres FTS, and the agent-user sync, the last of
 * which is exemplary: it self-skips at its runner boundary with
 * `if (dialect.kind === 'sqlite') return` and explains why in a doc comment.
 *
 * Encoding those seven as an allowlist would mean asserting "each of these is
 * legitimately single-dialect" — seven standing claims that rot silently, in
 * exchange for zero bugs found. A rule whose output is entirely allowlist is a
 * rule that gets disabled. So the scope is the one token with no legitimate use
 * and a certain failure on SQLite.
 *
 * `LIKE` (unqualified) is deliberately NOT matched. It is legal on both engines
 * — the hazard there is that it means different things (case-SENSITIVE on
 * Postgres, ASCII-case-INSENSITIVE on SQLite), which is a semantics problem the
 * `containsInsensitive` convention already addresses, and matching it here would
 * flag the correct `LOWER(x) LIKE LOWER(y)` idiom in
 * `table-queries/filter-operators.ts`.
 *
 * The `tokens` option exists so a future single-dialect construct that DOES
 * earn a ban can be added from the config, without reopening this file.
 *
 * WHAT IT MATCHES (purely syntactic — no type information)
 * -------------------------------------------------------
 *   1. A named import of `ilike` / `notIlike` from `drizzle-orm`.
 *   2. A banned token appearing in the STATIC text of a `sql` / `sql.raw`
 *      tagged template. Interpolated values are never inspected — they are
 *      bound parameters, not SQL.
 *
 * Case-insensitive and word-bounded, so `ilike`, `ILike` and `ILIKE` all match
 * while an identifier such as `isILikeSupported` does not.
 *
 * Exemptions are by FILE, configured via `ignores` in `eslint/dialect.config.ts`
 * — currently just the dialect-helpers module, which must name `ilike` to
 * explain what it replaces. A genuinely PostgreSQL-only call site uses
 * `eslint-disable-next-line` WITH A WRITTEN REASON, the repo's existing idiom
 * for a justified exception, which forces the "this never runs on SQLite"
 * argument to be stated rather than assumed.
 */

import type { Rule } from 'eslint'

/**
 * Aliased off `Rule.Node` rather than importing from `estree` directly:
 * `@types/estree` is only present transitively (it is not in `package.json`),
 * so a direct import trips Knip's unlisted-dependency check. The two sibling
 * rules in this directory carry the same note.
 */
type Node = Rule.Node
type ImportDeclaration = Extract<Node, { type: 'ImportDeclaration' }>
type TaggedTemplateExpression = Extract<Node, { type: 'TaggedTemplateExpression' }>

/** drizzle operators with no SQLite equivalent. */
const BANNED_IMPORT_NAMES = new Set(['ilike', 'notIlike'])

/** Module exporting those operators. */
const DRIZZLE_MODULE = 'drizzle-orm'

/** SQL keywords banned in raw template text. See the scope note in the header. */
const DEFAULT_TOKENS: readonly string[] = ['ILIKE']

/** `sql`…`` or `sql.raw`…`` — the two drizzle tag spellings. */
const isSqlTag = (node: TaggedTemplateExpression): boolean => {
  const tag = node.tag
  if (tag.type === 'Identifier') return tag.name === 'sql'
  if (tag.type === 'MemberExpression') {
    return (
      tag.object.type === 'Identifier' &&
      tag.object.name === 'sql' &&
      tag.property.type === 'Identifier' &&
      tag.property.name === 'raw'
    )
  }
  return false
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Ban PostgreSQL-only ILIKE outside dialect-aware modules; use containsInsensitive instead.',
    },
    schema: [
      {
        type: 'object',
        properties: {
          tokens: {
            type: 'array',
            items: { type: 'string' },
            description: 'SQL keywords banned in raw `sql` template text.',
          },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      bannedImport:
        '`{{name}}` is PostgreSQL-only — SQLite rejects it with `near "ilike": syntax error`, ' +
        'and an unconditional predicate using it returns 500 on EVERY request on the ' +
        'zero-config default engine. Use `containsInsensitive` / `notEndsWithInsensitive` from ' +
        '@/infrastructure/database/sql/dialect-sql-helpers, which emit ' +
        '`lower(col) LIKE lower(pattern)` — case-insensitive on both engines.',
      bannedToken:
        '`{{token}}` in raw SQL is PostgreSQL-only and is a syntax error on SQLite, the ' +
        'zero-config default engine. Use `containsInsensitive` / `notEndsWithInsensitive` from ' +
        '@/infrastructure/database/sql/dialect-sql-helpers. If this statement provably never ' +
        'runs on SQLite, disable this line WITH the reason it cannot.',
    },
  },

  create(context) {
    const options = (context.options[0] ?? {}) as { readonly tokens?: readonly string[] }
    const tokens = options.tokens ?? DEFAULT_TOKENS
    // Word-bounded + case-insensitive so `isILikeSupported` is not a match.
    const matchers = tokens.map((token) => [token, new RegExp(`\\b${token}\\b`, 'i')] as const)

    return {
      ImportDeclaration(node: ImportDeclaration): void {
        if (node.source.value !== DRIZZLE_MODULE) return
        for (const specifier of node.specifiers) {
          if (specifier.type !== 'ImportSpecifier') continue
          const imported = specifier.imported
          if (imported.type !== 'Identifier') continue
          if (!BANNED_IMPORT_NAMES.has(imported.name)) continue
          context.report({
            node: specifier as unknown as Node,
            messageId: 'bannedImport',
            data: { name: imported.name },
          })
        }
      },

      TaggedTemplateExpression(node: TaggedTemplateExpression): void {
        if (!isSqlTag(node)) return
        for (const quasi of node.quasi.quasis) {
          // `cooked` is null only for invalid escapes; `raw` is always present.
          const text = quasi.value.cooked ?? quasi.value.raw
          for (const [token, matcher] of matchers) {
            if (!matcher.test(text)) continue
            context.report({
              node: quasi as unknown as Node,
              messageId: 'bannedToken',
              data: { token },
            })
          }
        }
      },
    }
  },
}

export default rule
