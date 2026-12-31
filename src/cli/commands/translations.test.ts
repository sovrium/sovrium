/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium translations` never asks an AI provider and never reaches the
 * network: the product does not translate its own configuration with an AI of
 * its own. Held two ways: the command's program requires no service at all
 * (its `R` is `never`, so no AI port or outbound client can be provided to
 * it), and neither the command nor the service it reports with imports one.
 */

import { readFileSync } from 'node:fs'
import { chmod, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { CliRefusal } from '@/cli/runtime/run-command'
import { handleTranslationsCommand, lockWriteRefusal, writeLock } from './translations'
import type { CliStop, CommandArgs } from '@/cli/runtime/run-command'
import type { Effect } from 'effect'

/** Compiles only while the command's program requires no service. */
const requiresNothing: (args: CommandArgs) => Effect.Effect<void, CliStop, never> =
  handleTranslationsCommand

const SOURCES = [
  join(import.meta.dir, 'translations.ts'),
  join(import.meta.dir, '../../domain/models/app/languages/translations-check-service.ts'),
  join(import.meta.dir, '../../domain/models/app/languages/translation-rules-service.ts'),
]

/** Module specifiers that would reach a provider or the network. */
const FORBIDDEN = [
  /ai-service/,
  /\/infrastructure\/ai\//,
  /\/egress\//,
  /outbound/i,
  /^@\/presentation/,
]

/** Every module a source file imports. */
const importsOf = (source: string): readonly string[] =>
  [...source.matchAll(/from '([^']+)'/g)].map((match) => match[1] ?? '')

describe('sovrium translations', () => {
  test('requires no service, so no AI port can reach it', () => {
    expect(typeof requiresNothing).toBe('function')
  })

  test('imports no AI service and no outbound client, and calls no fetch', () => {
    for (const path of SOURCES) {
      const source = readFileSync(path, 'utf8')
      const reaching = importsOf(source).filter((specifier) =>
        FORBIDDEN.some((pattern) => pattern.test(specifier))
      )
      expect({ path, reaching, fetches: /\bfetch\(/.test(source) }).toEqual({
        path,
        reaching: [],
        fetches: false,
      })
    }
  })
})

describe('a lock that cannot be written', () => {
  const lockPath = '/srv/site/translations.lock.json'

  test.each(['EACCES', 'EPERM', 'EROFS'])(
    'a directory it may not write in (%s) is refused in plain words',
    (code) => {
      expect(lockWriteRefusal({ code }, lockPath)).toEqual({
        headline: 'The lock cannot be written in /srv/site, which is not writable.',
        guidance: "Make that directory writable, then run 'sovrium translations lock' again.",
      })
    }
  )

  test('a directory at its name is refused in plain words', () => {
    expect(lockWriteRefusal({ code: 'EISDIR' }, lockPath)).toEqual({
      headline:
        '/srv/site/translations.lock.json is a directory, so the lock cannot be written there.',
      guidance: "Move or remove that directory, then run 'sovrium translations lock' again.",
    })
  })

  test('any other failure is not dressed as a refusal', () => {
    expect(lockWriteRefusal({ code: 'ENOSPC' }, lockPath)).toBeUndefined()
    expect(lockWriteRefusal(new Error('boom'), lockPath)).toBeUndefined()
  })

  // A process running as root writes anywhere: the permission cannot be taken from it.
  test.skipIf(process.getuid?.() === 0)(
    'in a directory it may not write in, the existing lock is untouched and no new file is left',
    async () => {
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-translations-lock-'))
      const path = join(dir, 'translations.lock.json')
      await writeFile(path, '{"previous":true}\n')
      await chmod(dir, 0o555)
      try {
        const refused = await writeLock(path, { version: 1, languages: {} } as never).catch(
          (error: unknown) => error
        )
        expect(refused).toBeInstanceOf(CliRefusal)
        expect((refused as CliRefusal).headline).toBe(
          `The lock cannot be written in ${dir}, which is not writable.`
        )
        expect(await readFile(path, 'utf8')).toBe('{"previous":true}\n')
        expect(await readdir(dir)).toEqual(['translations.lock.json'])
      } finally {
        await chmod(dir, 0o755)
        await rm(dir, { recursive: true, force: true })
      }
    }
  )
})
