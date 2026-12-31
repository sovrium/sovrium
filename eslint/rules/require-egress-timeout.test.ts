/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import rule, {
  S3_EGRESS_METHODS,
  namesAnS3Client,
  rightmostTypeName,
} from './require-egress-timeout'

/**
 * Behavioural contract for `sovrium/require-egress-timeout`.
 *
 * The negative half is where this rule lives or dies. `.delete(` and `.file(`
 * are `Map` and `FormData` methods; `.list(` and `.stat(` are plausible on a
 * dozen local objects. A bare method-name match would report all of them, the
 * rule would be disabled, and the invariant would go back to being a habit. So
 * the receiver constraint is asserted from both sides: an S3-annotated receiver
 * reports, an identically-named non-S3 receiver stays silent.
 *
 * The harness carries an explicit `files` glob because flat config matches only
 * JavaScript extensions by default — a `.ts` filename otherwise lints NOTHING,
 * which reads exactly like "the rule stayed silent".
 */
const linter = new Linter({ configType: 'flat' })

const config = [
  {
    files: ['**/*.{js,ts,tsx}'],
    plugins: { sovrium: { rules: { 'require-egress-timeout': rule } } },
    rules: { 'sovrium/require-egress-timeout': 'error' },
    languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
  },
] as unknown as Linter.Config[]

const lint = (source: string): readonly Linter.LintMessage[] => {
  const messages = linter.verify(source, config, 'src/infrastructure/probe.ts')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) {
    throw new Error(`Fixture failed to parse: ${fatal.map((m) => m.message).join('; ')}`)
  }
  return messages
}

const idsOf = (source: string): readonly string[] => lint(source).map((m) => m.messageId ?? '?')
const countOf = (source: string): number => lint(source).length

describe('harness', () => {
  test('the fixture path is actually linted', () => {
    expect(idsOf(`const r = await fetch(url)`)).not.toEqual([])
  })
})

describe('fetch', () => {
  test('flags a bare global fetch', () => {
    expect(idsOf(`const r = await fetch(url)`)).toEqual(['unguardedEgress'])
  })

  test('flags a fetch with an init object that has no signal', () => {
    expect(idsOf(`const r = await fetch(url, { method: 'POST', body })`)).toEqual([
      'unguardedEgress',
    ])
  })

  test('SILENT when the call passes a signal', () => {
    expect(idsOf(`const r = await fetch(url, { method: 'GET', signal: c.signal })`)).toEqual([])
  })

  test('SILENT when the signal arrives through a spread-built init', () => {
    expect(idsOf(`const r = await fetch(input, { ...init, signal: controller.signal })`)).toEqual(
      []
    )
  })

  test('SILENT inside withFetchTimeout', () => {
    expect(idsOf(`const r = await withFetchTimeout(fetch(url), init, 5000)`)).toEqual([])
  })

  test('SILENT inside Effect.timeout', () => {
    expect(
      idsOf(`const p = Effect.timeout(Effect.tryPromise(() => fetch(url)), '5 seconds')`)
    ).toEqual([])
  })

  test('SILENT inside Effect.timeoutOrElse', () => {
    expect(idsOf(`const p = Effect.timeoutOrElse(Effect.promise(() => fetch(url)), opts)`)).toEqual(
      []
    )
  })

  test('SILENT on a member-call fetch — someone else’s API, not the global', () => {
    expect(idsOf(`const r = await client.fetch(url)`)).toEqual([])
  })

  test('flags each unguarded fetch independently', () => {
    expect(countOf(`await fetch(a); await fetch(b)`)).toBe(2)
  })
})

describe('sendMail', () => {
  test('flags a transport sendMail', () => {
    expect(idsOf(`await transporter.sendMail(message)`)).toEqual(['unguardedEgress'])
  })

  test('SILENT inside an Effect.timeout', () => {
    expect(
      idsOf(`const p = Effect.timeout(Effect.promise(() => t.sendMail(m)), '10 seconds')`)
    ).toEqual([])
  })
})

describe('S3 client calls — the receiver constraint is the whole precision', () => {
  const withParam = (body: string): string =>
    `const f = async (client: Bun.S3Client) => { ${body} }`

  test.each([...S3_EGRESS_METHODS])('flags an S3 .%s()', (method) => {
    expect(idsOf(withParam(`await client.${method}(key)`))).toEqual(['unguardedEgress'])
  })

  test('resolves a bare S3Client annotation as well as the qualified one', () => {
    expect(idsOf(`const f = async (c: S3Client) => { await c.write(k, v) }`)).toEqual([
      'unguardedEgress',
    ])
  })

  test('resolves a receiver declared only by an interface member', () => {
    // This is the `s3-adapter.ts` shape: the client is destructured out of a
    // params object, so the only place its type appears is the interface.
    expect(
      idsOf(
        [
          'interface P { readonly client: Bun.S3Client }',
          'const f = async (params: P) => { const { client } = params; await client.write(k, v) }',
        ].join('\n')
      )
    ).toEqual(['unguardedEgress'])
  })

  test('resolves a receiver built by a factory whose name ends in S3Client', () => {
    expect(
      idsOf(`const client = createS3Client(config); await client.list({ maxKeys: 1 })`)
    ).toEqual(['unguardedEgress'])
  })

  test('resolves a receiver built with new Bun.S3Client', () => {
    expect(idsOf(`const c = new Bun.S3Client(opts); await c.exists(key)`)).toEqual([
      'unguardedEgress',
    ])
  })

  // `presign` is the one S3 method that never leaves the process: it is declared
  // `presign(path, options?): string` at `vendor/bun/packages/bun-types/s3.d.ts:1148`,
  // where every method the rule DOES flag returns a `Promise`. Signing is local
  // arithmetic over the credentials, so there is no request to bound — pinned
  // from both sides, because a receiver that resolves is exactly the condition
  // under which a re-added `presign` would start reporting again.
  test('SILENT on a bare presign — signing is local, not a request', () => {
    expect(idsOf(withParam(`return client.presign(key, { bucket, expiresIn })`))).toEqual([])
  })

  // PAIRED, and the pairing is the point. A silent fixture proves nothing on its
  // own: if the receiver failed to resolve, `presign` would be silent for the
  // wrong reason and this test would pass vacuously forever. So each shape is
  // linted twice — once with `presign` (must be 0) and once with `stat` (must be
  // 1) — which attributes the silence to the METHOD NAME rather than to a
  // receiver the rule never recognised.
  test.each([
    ['parameter annotation', 'const f = async (c: Bun.S3Client) => { return c.METHOD(key) }'],
    ['new Bun.S3Client', 'const c = new Bun.S3Client(opts); c.METHOD(key)'],
    ['S3Client-suffixed factory', 'const c = createS3Client(config); c.METHOD(key)'],
    [
      'interface member',
      'interface P { readonly client: Bun.S3Client }\nconst f = (p: P) => { const { client } = p; return client.METHOD(k) }',
    ],
  ] as const)('SILENT on presign via %s, while stat on the same shape reports', (_label, tpl) => {
    expect(countOf(tpl.replaceAll('METHOD', 'presign'))).toBe(0)
    expect(countOf(tpl.replaceAll('METHOD', 'stat'))).toBe(1)
  })

  test('presign is not in the egress set', () => {
    expect(S3_EGRESS_METHODS.has('presign')).toBe(false)
  })

  test('SILENT on Map.delete — the same method name, a different receiver', () => {
    expect(idsOf(`const cache = new Map(); cache.delete(key)`)).toEqual([])
  })

  test('SILENT on FormData.file and an unknown receiver', () => {
    expect(idsOf(`form.file(k); anything.list(); other.stat()`)).toEqual([])
  })

  test('SILENT on an S3 method that is not egress', () => {
    expect(idsOf(`const f = async (client: Bun.S3Client) => client.size`)).toEqual([])
  })

  test('SILENT inside an Effect.timeout', () => {
    expect(
      idsOf(
        `const f = (client: Bun.S3Client) => Effect.timeout(Effect.promise(() => client.list()), d)`
      )
    ).toEqual([])
  })
})

describe('rightmostTypeName — qualified and bare resolve the same', () => {
  const typeIn = (source: string): string | undefined => {
    const local = new Linter({ configType: 'flat' })
    let found: string | undefined
    const probe = {
      files: ['**/*.ts'],
      plugins: {
        p: {
          rules: {
            probe: {
              create() {
                return {
                  Identifier(node: unknown) {
                    const n = node as { name?: string; typeAnnotation?: unknown }
                    if (n.typeAnnotation) found ??= rightmostTypeName(n.typeAnnotation)
                  },
                }
              },
            },
          },
        },
      },
      rules: { 'p/probe': 'error' },
      languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
    } as unknown as Linter.Config
    local.verify(source, [probe], 'probe.ts')
    return found
  }

  test.each([
    ['const f = (c: Bun.S3Client) => c', 'S3Client'],
    ['const f = (c: S3Client) => c', 'S3Client'],
    ['const f = (c: A.B.S3Client) => c', 'S3Client'],
    ['const f = (c: string) => c', undefined],
  ] as const)('%s -> %s', (source, expected) => {
    expect(typeIn(source)).toBe(expected as never)
  })
})

describe('namesAnS3Client — suffix, not substring', () => {
  test.each([
    ['createS3Client', true],
    ['S3Client', true],
    ['makeBunS3Client', true],
    ['S3ClientFactory', false],
    ['createHttpClient', false],
  ] as const)('%s -> %s', (name, expected) => {
    expect(namesAnS3Client(name)).toBe(expected)
  })
})
