/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The census of `sessionLimitsOf` calls. A road that judges a session (the
 * auth library's session read, the realtime hub's re-check, a subscription's
 * grant check) must read the limits WITH the resolved environment, or a
 * session whose identity provider is gone, renamed or off would outlive it
 * there. A caller reading only a setting passes `undefined` on purpose and is
 * listed as such. A new call fails here until it is classified.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, test } from 'bun:test'

const ROOT = join(import.meta.dir, '..', '..', '..', '..')
const SRC = join(ROOT, 'src')

/** The roads that judge a session, each passing the environment. */
const JUDGING: ReadonlySet<string> = new Set([
  'src/infrastructure/auth/better-auth/auth.ts',
  'src/infrastructure/server/domain-runtime.ts',
  'src/presentation/api/tables/subscription-grant.ts',
])

/** The callers that read a setting only, each passing `undefined` with why. */
const SETTING_ONLY: Readonly<Record<string, string>> = {
  'src/infrastructure/auth/better-auth/session-database-hooks.ts': 'the idle timeout',
  'src/infrastructure/auth/better-auth/session-use-record.ts': 'the idle timeout',
  'src/infrastructure/auth/better-auth/session-replacement.ts': 'single',
  'src/infrastructure/auth/better-auth/guest-accounts.ts': 'a guest session, never a provider’s',
  'src/infrastructure/auth/identity-stamp-live.ts':
    'whether any limit is set; a single sign-on session is never remembered',
}

const sourceFiles = (dir: string): readonly string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : []
  })

/** The second argument of each `sessionLimitsOf(` call in `text`, `''` when it has none. */
const secondArguments = (text: string): readonly string[] =>
  [...text.matchAll(/sessionLimitsOf\(/g)].map((match) => {
    const start = (match.index ?? 0) + match[0].length
    const walk = (at: number, depth: number, comma: number): string => {
      const character = text[at] ?? ')'
      if ('([{'.includes(character)) return walk(at + 1, depth + 1, comma)
      if (')]}'.includes(character)) {
        if (depth === 0) return comma < 0 ? '' : text.slice(comma + 1, at).trim()
        return walk(at + 1, depth - 1, comma)
      }
      if (character === ',' && depth === 0 && comma < 0) return walk(at + 1, depth, at)
      return walk(at + 1, depth, comma)
    }
    return walk(start, 0, -1).replace(/,$/, '').trim()
  })

const calls = sourceFiles(SRC)
  .filter((file) => !file.endsWith('session-limits-service.ts'))
  .flatMap((file) => {
    const text = readFileSync(file, 'utf8')
    return text.includes('sessionLimitsOf(')
      ? secondArguments(text).map((second) => ({ file: relative(ROOT, file), second }))
      : []
  })

describe('every sessionLimitsOf call', () => {
  test('is classified: a road that judges a session, or a caller reading a setting', () => {
    const known = new Set([...JUDGING, ...Object.keys(SETTING_ONLY)])
    expect(calls.filter((call) => !known.has(call.file))).toEqual([])
    expect([...new Set(calls.map((call) => call.file))].toSorted()).toEqual([...known].toSorted())
  })

  test('names its environment: the judging roads pass it, the others pass undefined', () => {
    calls.forEach(({ file, second }) => {
      expect(second, file).not.toBe('')
      if (JUDGING.has(file)) expect(second, file).not.toBe('undefined')
      else expect(second, file).toBe('undefined')
    })
  })
})
