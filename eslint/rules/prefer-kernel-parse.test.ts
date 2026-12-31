/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import rule from './prefer-kernel-parse'

/**
 * Behavioural contract for `sovrium/prefer-kernel-parse`. The config carries
 * an explicit `files` glob and the TypeScript parser: a `.ts` filename with
 * neither lints NOTHING, and every silence below would pass vacuously.
 */
const linter = new Linter({ configType: 'flat' })
const config = [
  {
    files: ['**/*.{ts,tsx}'],
    plugins: { sovrium: { rules: { 'prefer-kernel-parse': rule } } },
    rules: { 'sovrium/prefer-kernel-parse': 'error' },
    languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
  },
] as unknown as Linter.Config[]

const ids = (source: string): readonly string[] => {
  const messages = linter.verify(source, config, 'src/application/use-cases/x/y.ts')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) throw new Error(fatal.map((m) => m.message).join('; '))
  return messages.map((m) => m.messageId ?? '?')
}

describe('a hand-rolled parse inside a try is reported', () => {
  test('JSON.parse and new URL in the guarded block', () => {
    expect(
      ids(
        'try { const a = JSON.parse(text) } catch { }\n' +
          'try { const u = new URL(raw) } catch { }\n' +
          "try { globalThis.JSON.parse(t); JSON['parse'](t); new globalThis.URL(r) } catch { }"
      )
    ).toEqual(['json', 'url', 'json', 'json', 'url'])
  })

  test('nested inside the block, a callback included', () => {
    expect(
      ids(
        'try { if (x) { rows.map((r) => JSON.parse(r)) } } catch { }\n' +
          'try { try { } finally { new URL(a) } } catch { }'
      )
    ).toEqual(['json', 'url'])
  })

  test('the message names the kernel module and the pattern doc', () => {
    const [json, url] = linter.verify(
      'try { JSON.parse(t); new URL(u) } catch { }',
      config,
      'src/x.ts'
    )
    expect(json?.message).toContain('@/domain/kernel/format/json-text')
    expect(json?.message).toContain('docs/architecture/patterns/kernel-parsers.md')
    expect(url?.message).toContain('@/domain/kernel/url/parse-url')
    expect(url?.message).toContain('docs/architecture/patterns/kernel-parsers.md')
  })
})

describe('silent', () => {
  test('outside a try, in a catch or finally clause, or a non-throwing parse', () => {
    expect(
      ids(
        'const a = JSON.parse(trusted)\nconst u = new URL(base)\n' +
          'try { } catch { JSON.parse(x) } finally { new URL(y) }\n' +
          'try { URL.parse(r); URL.canParse(r); JSON.stringify(v); other.parse(t) } catch { }'
      )
    ).toEqual([])
  })

  test('a local URL class or JSON object of another name', () => {
    expect(ids('try { new Url(x); Json.parse(t); new URLSearchParams(q) } catch { }')).toEqual([])
  })
})
