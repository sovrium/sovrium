/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Glob } from 'bun'
import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import writeRefresh, { ISLAND_WRITE_BYPASSES, UNLOAD_FLUSH } from '../write-refresh.config'
import rule, { isRecordWriteAddress } from './island-write-through-runtime'

/**
 * Behavioural contract for `sovrium/island-write-through-runtime`, then the
 * real tree. The config carries an explicit `files` glob and the TypeScript
 * parser: a `.tsx` filename with neither lints NOTHING, and every silence below
 * would pass vacuously.
 */
const RULE = 'sovrium/island-write-through-runtime'
const FLUSH_FILE = 'src/presentation/islands/data-table/text-cell-editor.tsx'
const linter = new Linter({ configType: 'flat' })
const configWith = (options: Readonly<Record<string, unknown>>): Linter.Config[] =>
  [
    {
      files: ['**/*.{ts,tsx}'],
      plugins: { sovrium: { rules: { 'island-write-through-runtime': rule } } },
      rules: { [RULE]: ['error', options] },
      languageOptions: {
        parser,
        ecmaVersion: 2022 as const,
        sourceType: 'module' as const,
        parserOptions: { ecmaFeatures: { jsx: true } },
      },
    },
  ] as unknown as Linter.Config[]
const config = configWith({ unloadFlush: [FLUSH_FILE] })

const lint = (source: string, file: string, cfg = config): readonly string[] => {
  const messages = linter.verify(source, cfg, file).filter((m) => m.ruleId === RULE || m.fatal)
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) throw new Error(fatal.map((m) => m.message).join('; '))
  return messages.map((m) => m.messageId ?? '?')
}
const ids = (source: string): readonly string[] =>
  lint(source, 'src/presentation/islands/x/use-x.tsx')

describe('the records address', () => {
  test('a record write route, batch and sub-routes included', () => {
    for (const address of [
      '/api/tables/*/records',
      '/api/tables/*/records/*',
      '/api/tables/*/records/batch/delete',
      '/api/tables/*/records/*/buttons/*',
      '/api/tables/*/records/*/signatures/*',
      '/api/tables/*/records?x=1',
      '/api/tables/*/records/import',
      '/api/tables/*/records/import?x=1',
      '/api/tables/*/records/import/check/*',
      '/api/tables/*/records/*/check',
      '/api/tables/*/records/import/columns/x',
      '/api/tables/*/records/*/columns',
    ]) {
      expect([address, isRecordWriteAddress(address)]).toEqual([address, true])
    }
  })

  test('not a record write: comments, read marks, shares, the import questions, other routes', () => {
    for (const address of [
      '/api/tables/*/records/*/comments',
      '/api/tables/*/records/*/comments/read',
      '/api/tables/*/records/*/read',
      '/api/tables/*/records/*/shares/*',
      '/api/tables/*/records/import/check',
      '/api/tables/*/records/import/check?x=1',
      '/api/tables/*/records/import/columns',
      '/api/tables/*/records/import/columns?x=1',
      '/api/tables/*/proposals/dismiss',
      '/api/buckets/*/files',
      '/api/ai/drafts',
    ]) {
      expect([address, isRecordWriteAddress(address)]).toEqual([address, false])
    }
  })
})

describe('fetchWrite: a bare record write is reported (one canary per address shape)', () => {
  test('a template literal, a const, a local address builder, `+`, and a request helper', () => {
    expect(
      ids(
        [
          "await fetch(`/api/tables/${t}/records`, { method: 'POST', body })",
          'const url = `/api/tables/${t}/records/${id}`',
          "await fetch(url, { method: 'DELETE' })",
          'const at = (t: string, id: string) => `/api/tables/${t}/records/${id}/buttons/x`',
          "void fetch(at(t, id), { method: 'post' })",
          "await fetch('/api/tables/' + t + '/records/' + id, { method: 'PATCH', headers: { 'Content-Type': 'x' } })",
          "await fetch(`/api/tables/${t}/records/${id}`, jsonInit('PATCH', body, h))",
          "await window.fetch(`/api/tables/${t}/records/batch`, { method: 'PUT' })",
        ].join('\n')
      )
    ).toEqual(['fetchWrite', 'fetchWrite', 'fetchWrite', 'fetchWrite', 'fetchWrite', 'fetchWrite'])
  })

  test('headers from an OPTIONAL parameter, or from no handle, prove nothing', () => {
    expect(
      ids(
        [
          'async function post(t: string, headers: Record<string, string> = {}) {',
          "  return fetch(`/api/tables/${t}/records`, { method: 'POST', headers: { ...headers } })",
          '}',
          'async function patch(t: string, headers?: Record<string, string>) {',
          "  return fetch(`/api/tables/${t}/records/1`, { method: 'PATCH', headers })",
          '}',
          'const h = { [MUTATION_ID_HEADER]: sendMutationId() }',
          "await fetch(`/api/tables/${t}/records/1`, { method: 'PATCH', headers: h })",
        ].join('\n')
      )
    ).toEqual(['fetchWrite', 'fetchWrite', 'fetchWrite'])
  })

  test('the message names beginWrite and DL5.3', () => {
    const [message] = linter.verify(
      "fetch('/api/tables/a/records', { method: 'POST' })",
      config,
      'src/presentation/islands/x/y.ts'
    )
    expect(message?.message).toContain('beginWrite')
    expect(message?.message).toContain('DL5.3')
  })
})

describe('fetchWrite: silent', () => {
  test("a write handle's headers: member, spread, const of one, a required parameter", () => {
    expect(
      ids(
        [
          'const write = beginWrite(intent)',
          "await fetch(`/api/tables/${t}/records`, { method: 'POST', headers: write.headers })",
          "await fetch(`/api/tables/${t}/records/1`, { method: 'PATCH', headers: { 'Content-Type': 'x', ...write.headers } })",
          "const headers = { 'Content-Type': 'x', ...write.headers }",
          "await fetch(`/api/tables/${t}/records/1`, { method: 'DELETE', headers })",
          'writeThrough(intent, (headers) =>',
          "  fetch(`/api/tables/${t}/records/1`, { method: 'DELETE', headers }))",
          'function send(t: string, headers: Readonly<Record<string, string>>) {',
          "  return fetch(`/api/tables/${t}/records/1`, { method: 'PATCH', headers: { ...headers } })",
          '}',
        ].join('\n')
      )
    ).toEqual([])
  })

  test('the import check is silent, and the import it checks is still reported', () => {
    expect(
      ids(
        "await fetch(`/api/tables/${encodeURIComponent(t)}/records/import/check`, { method: 'POST', body })"
      )
    ).toEqual([])
    expect(
      ids(
        "await fetch(`/api/tables/${encodeURIComponent(t)}/records/import`, { method: 'POST', body })"
      )
    ).toEqual(['fetchWrite'])
  })

  test('not a record write: a read, comments, read marks, shares, another route, an unreadable address', () => {
    expect(
      ids(
        [
          'await fetch(`/api/tables/${t}/records/${id}`)',
          "await fetch(`/api/tables/${t}/records/${id}/comments`, { method: 'POST' })",
          "await fetch(`/api/tables/${t}/records/${id}/read`, { method: 'POST' })",
          "await fetch(`/api/tables/${t}/records/${id}/shares/${s}`, { method: 'DELETE' })",
          "await fetch(`/api/buckets/${b}/files`, { method: 'POST', body })",
          "await fetch(config.url, { method: 'POST' })",
          "await fetch(address, { method: 'POST' })",
          "client.fetch('/api/tables/a/records', { method: 'POST' })",
        ].join('\n')
      )
    ).toEqual([])
  })
})

describe('the unload flush, the one permanent exception', () => {
  const flush =
    "void fetch(`/api/tables/${t}/records/${id}`, { method: 'PATCH', body, keepalive: true })"
  const plain = "void fetch(`/api/tables/${t}/records/${id}`, { method: 'PATCH', body })"

  test('a keepalive record write in the named file is silent; a plain one there is not', () => {
    expect(lint(flush, FLUSH_FILE)).toEqual([])
    expect(lint(plain, FLUSH_FILE)).toEqual(['fetchWrite'])
  })

  test('a keepalive record write in any other file is reported', () => {
    expect(ids(flush)).toEqual(['fetchWrite'])
  })
})

describe('clientWrite: the records RPC client', () => {
  test('a write with no options is reported, one with options is not, a read is not', () => {
    expect(
      ids(
        [
          "await api.tables[':tableId'].records[':recordId'].$delete({ param })",
          "await api.tables[':tableId'].records.$post({ json })",
          "await api.tables[':tableId'].records[':recordId'].$patch({ param, json }, { headers })",
          "await api.tables[':tableId'].records.$get({ query })",
          'await api.comments.$post({ json })',
        ].join('\n')
      )
    ).toEqual(['clientWrite', 'clientWrite'])
  })
})

describe('hookWrite: the record mutation hooks', () => {
  test('a mutation without headers is reported, through a bound const and a carried value', () => {
    expect(
      ids(
        [
          'const update = useUpdateRecord(table)',
          'await update.mutateAsync({ recordId, fields })',
          'const remove = useDeleteRecord(table)',
          'remove.mutate(recordId)',
          'await ctx.updateRecord.mutateAsync({ recordId, fields })',
        ].join('\n')
      )
    ).toEqual(['hookWrite', 'hookWrite', 'hookWrite'])
  })

  test('a mutation sending the handle headers, and an unrelated mutation, are silent', () => {
    expect(
      ids(
        [
          'const updateRecord = useUpdateRecord(table)',
          'await updateRecord.mutateAsync({ recordId, fields, headers: write.headers })',
          'await createMutation.mutateAsync(name)',
          'editMutation.mutate({ commentId, content })',
        ].join('\n')
      )
    ).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// The real tree: the baseline is exact, both ways, and the walk saw the tree.
// ---------------------------------------------------------------------------

const REPO = join(import.meta.dir, '..', '..')
const CANDIDATE = /fetch\(|\$(?:post|patch|put|delete)\(|\.mutate(?:Async)?\(/
const FLOOR_WALKED = 900
const FLOOR_PARSED = 80

const realEntry = writeRefresh.find((entry) => entry.rules?.[RULE] !== undefined)
const realOptions = (realEntry?.rules?.[RULE] as readonly unknown[] | undefined)?.[1] ?? {}
const exempt = (file: string): boolean =>
  /\.test\.tsx?$/.test(file) ||
  /^src\/presentation\/islands\/runtime\/apply-write[^/]*\.ts$/.test(file)

const census = (() => {
  const files = [...new Glob('src/presentation/islands/**/*.{ts,tsx}').scanSync(REPO)]
    .map((file) => file.split('\\').join('/'))
    .filter((file) => !exempt(file))
  const sources = files.map((file) => ({ file, source: readFileSync(join(REPO, file), 'utf-8') }))
  const candidates = sources.filter(({ source }) => CANDIDATE.test(source))
  const real = configWith(realOptions as Record<string, unknown>)
  const counts = Object.fromEntries(
    candidates
      .map(({ file, source }) => [file, lint(source, file, real).length] as const)
      .filter(([, count]) => count > 0)
  )
  return { walked: files.length, parsed: candidates.length, counts }
})()

describe('the real tree', () => {
  test('the scope is the one the real config lints', () => {
    expect(realEntry?.files).toEqual([
      'src/presentation/islands/**/*.ts',
      'src/presentation/islands/**/*.tsx',
    ])
    expect(realEntry?.ignores).toContain('src/presentation/islands/runtime/apply-write*.ts')
    expect(realOptions).toEqual({ unloadFlush: Object.keys(UNLOAD_FLUSH) })
  })

  test('the walk saw the tree (floors on what was READ, never on what was found)', () => {
    expect(census.walked).toBeGreaterThanOrEqual(FLOOR_WALKED)
    expect(census.parsed).toBeGreaterThanOrEqual(FLOOR_PARSED)
  })

  test('every site is frozen in eslint-suppressions.json at its exact count, and nothing else is', () => {
    const suppressions = JSON.parse(
      readFileSync(join(REPO, 'eslint-suppressions.json'), 'utf-8')
    ) as Record<string, Record<string, { readonly count: number }>>
    const frozen = Object.fromEntries(
      Object.entries(suppressions).flatMap(([file, rules]) =>
        rules[RULE] === undefined ? [] : [[file, rules[RULE].count]]
      )
    )
    // A converted site leaves both: `bun run lint:prune-suppressions` and its row below.
    expect(frozen).toEqual(census.counts)
  })

  test('every frozen file has its reason, and every reason a frozen file', () => {
    expect(Object.keys(ISLAND_WRITE_BYPASSES).toSorted()).toEqual(
      Object.keys(census.counts).toSorted()
    )
  })

  test('each unload-flush exemption still covers a live keepalive write', () => {
    for (const file of Object.keys(UNLOAD_FLUSH)) {
      const source = readFileSync(join(REPO, file), 'utf-8')
      const exempted = lint(source, file, configWith({ unloadFlush: [file] })).length
      const unexempted = lint(source, file, configWith({ unloadFlush: [] })).length
      expect([file, unexempted - exempted]).toEqual([file, 1])
    }
  })
})
