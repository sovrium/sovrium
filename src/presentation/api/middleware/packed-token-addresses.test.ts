/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Glob } from 'bun'
import { describe, expect, test } from 'bun:test'
import {
  isPackedTokenAddress,
  PACKED_TOKEN_ADDRESSES,
  packedTokenBodyLimitBytes,
} from './packed-token-addresses'

describe('the addresses that read a packed token', () => {
  test.each([
    '/api/auth/passkey/verify-registration',
    '/api/auth/passkey/verify-authentication',
    '/api/auth/sign-in/social',
    '/api/auth/link-social',
    '/api/auth/oauth2/token',
    '/api/auth/oauth2/introspect',
    '/api/auth/oauth2/revoke',
    '/api/auth/oauth2/userinfo',
    '/api/auth/oauth2/end-session',
    '/api/auth/oauth2/client/rotate-keys',
    '/api/auth/oauth2/consent',
  ])('%s is one, in any letter case and with trailing slashes', (path) => {
    expect(isPackedTokenAddress(path)).toBe(true)
    expect(isPackedTokenAddress(path.toUpperCase())).toBe(true)
    expect(isPackedTokenAddress(`${path}/`)).toBe(true)
    expect(isPackedTokenAddress(`${path}//`)).toBe(true)
  })

  test.each([
    '/api/auth/sign-in/email',
    '/api/auth/sign-in/social/callback',
    '/api/auth/oauth2/continue',
    '/api/auth/oauth2/register',
    '/api/auth/passkey/update-passkey',
    '/oauth2/token',
    '/api/tables/oauth2/token',
  ])('%s keeps the ordinary limit', (path) => {
    expect(isPackedTokenAddress(path)).toBe(false)
  })

  test('their limit is 64 KiB, or the API limit when that is lower', () => {
    expect(packedTokenBodyLimitBytes(1024 * 1024)).toBe(65_536)
    expect(packedTokenBodyLimitBytes(65_536)).toBe(65_536)
    expect(packedTokenBodyLimitBytes(65_535)).toBe(65_535)
    expect(packedTokenBodyLimitBytes(1000)).toBe(1000)
  })
})

/**
 * Every place the installed sign-in library unpacks JSON encoded inside a text,
 * and where that text comes from: the addresses of the list above whose body
 * carries it, or why no body does. A version that unpacks one somewhere new
 * fails here. Read where the new text comes from: from a body, its address goes
 * on the list; from anywhere else, the reason goes below.
 */
type Source = readonly string[] | string

/** A provider's identity token, sent by a page that holds it; else read from the provider's own answer. */
const SIGN_IN: Source = ['/sign-in/social', '/link-social']
const COOKIE: Source = 'a cookie'
const HEADER: Source = 'a request header'

const UNPACKED: Readonly<Record<string, { readonly times: number; readonly from: Source }>> = {
  'better-auth/dist/api/routes/email-verification.mjs': { times: 1, from: "a link's query" },
  'better-auth/dist/cookies/jwt.mjs': { times: 2, from: COOKIE },
  'better-auth/dist/crypto/jwt.mjs': { times: 4, from: COOKIE },
  'better-auth/dist/plugins/generic-oauth/index.mjs': { times: 1, from: SIGN_IN },
  'better-auth/dist/plugins/generic-oauth/providers/line.mjs': { times: 1, from: SIGN_IN },
  'better-auth/dist/plugins/generic-oauth/providers/microsoft-entra-id.mjs': {
    times: 1,
    from: SIGN_IN,
  },
  'better-auth/dist/plugins/jwt/cookie-cache.mjs': { times: 3, from: COOKIE },
  'better-auth/dist/plugins/jwt/verify.mjs': { times: 1, from: 'a call the server makes itself' },
  '@better-auth/core/dist/oauth2/dpop.mjs': { times: 2, from: HEADER },
  '@better-auth/core/dist/oauth2/verify.mjs': { times: 2, from: HEADER },
  '@better-auth/core/dist/oauth2/verify-id-token.mjs': { times: 1, from: SIGN_IN },
  '@better-auth/core/dist/social-providers/apple.mjs': { times: 1, from: SIGN_IN },
  '@better-auth/core/dist/social-providers/cognito.mjs': { times: 1, from: SIGN_IN },
  '@better-auth/core/dist/social-providers/facebook.mjs': { times: 1, from: SIGN_IN },
  '@better-auth/core/dist/social-providers/google.mjs': { times: 3, from: SIGN_IN },
  '@better-auth/core/dist/social-providers/kakao.mjs': { times: 1, from: SIGN_IN },
  '@better-auth/core/dist/social-providers/line.mjs': { times: 1, from: SIGN_IN },
  '@better-auth/core/dist/social-providers/microsoft-entra-id.mjs': { times: 1, from: SIGN_IN },
  '@better-auth/core/dist/social-providers/paybin.mjs': { times: 1, from: SIGN_IN },
  '@better-auth/core/dist/social-providers/paypal.mjs': { times: 1, from: SIGN_IN },
  '@better-auth/core/dist/social-providers/twitch.mjs': { times: 1, from: SIGN_IN },
  // An access token, a sign-out hint and a client's own assertion.
  '@better-auth/oauth-provider/dist/authorize.mjs': {
    times: 10,
    from: [
      '/oauth2/token',
      '/oauth2/introspect',
      '/oauth2/revoke',
      '/oauth2/userinfo',
      '/oauth2/end-session',
      '/oauth2/client/rotate-keys',
    ],
  },
  '@better-auth/passkey/dist/index.mjs': {
    times: 3,
    from: ['/passkey/verify-registration', '/passkey/verify-authentication'],
  },
}

/**
 * Every place a schema of the library parses JSON written as text, and where
 * that text comes from. A schema runs before anybody is identified, so a body
 * whose schema parses one is held to the list's size too.
 */
const PARSED_BY_A_SCHEMA: Readonly<
  Record<string, { readonly times: number; readonly from: Source }>
> = {
  // The same schema also reads back the request the server stored itself.
  '@better-auth/oauth-provider/dist/authorize.mjs': { times: 1, from: ['/oauth2/consent'] },
  'better-auth/dist/plugins/organization/schema.mjs': {
    times: 1,
    from: 'a schema no address of the library uses',
  },
}

const UNPACKS =
  /\b(?:decodeJwt|decodeProtectedHeader|jwtVerify|compactVerify|compactDecrypt|flattenedVerify|generalVerify|jwtDecrypt|verifyRegistrationResponse|verifyAuthenticationResponse|isoBase64URL\.toUTF8String)\(/g

/**
 * How many calls that parse JSON each file of the library holds. None reads a
 * body's text but those {@link PARSED_BY_A_SCHEMA} names and the passkey's
 * client data: the others read what the server stored, signed or encrypted
 * itself, a provider's answer, a cookie or an address. One more call, in a file
 * known or new, fails here: read where its text comes from before raising the count.
 */
const PARSING_CALLS: Readonly<Record<string, number>> = {
  '@better-auth/api-key/dist/index.mjs': 12,
  '@better-auth/cimd/dist/index.mjs': 1,
  '@better-auth/core/dist/db/adapter/factory.mjs': 2,
  '@better-auth/core/dist/utils/json.mjs': 2,
  '@better-auth/oauth-provider/dist/authorize.mjs': 9,
  '@better-auth/oauth-provider/dist/resource-challenge.mjs': 1,
  '@better-auth/passkey/dist/index.mjs': 3,
  '@better-auth/sso/dist/index.mjs': 18,
  '@better-auth/telemetry/dist/node.mjs': 2,
  'better-auth/dist/client/broadcast-channel.mjs': 1,
  'better-auth/dist/client/config.mjs': 1,
  'better-auth/dist/client/parser.mjs': 2,
  'better-auth/dist/cookies/cache.mjs': 1,
  'better-auth/dist/cookies/index.mjs': 1,
  'better-auth/dist/cookies/session-store.mjs': 1,
  'better-auth/dist/db/internal-adapter.mjs': 16,
  'better-auth/dist/oauth2/callback.mjs': 1,
  'better-auth/dist/plugins/jwt/adapter.mjs': 1,
  'better-auth/dist/plugins/jwt/cookie-cache.mjs': 1,
  'better-auth/dist/plugins/jwt/index.mjs': 1,
  'better-auth/dist/plugins/jwt/sign.mjs': 2,
  'better-auth/dist/plugins/jwt/verify.mjs': 2,
  'better-auth/dist/plugins/magic-link/index.mjs': 1,
  'better-auth/dist/plugins/oauth-popup/index.mjs': 3,
  'better-auth/dist/plugins/oauth-proxy/index.mjs': 3,
  'better-auth/dist/plugins/organization/adapter.mjs': 2,
  'better-auth/dist/plugins/organization/has-permission.mjs': 1,
  'better-auth/dist/plugins/organization/routes/crud-access-control.mjs': 4,
  'better-auth/dist/plugins/organization/routes/crud-org.mjs': 1,
  'better-auth/dist/plugins/organization/schema.mjs': 1,
  'better-auth/dist/plugins/two-factor/backup-codes/index.mjs': 3,
  'better-auth/dist/state.mjs': 2,
}

const PARSING_CALL = /\b(?:JSON\.parse|parseJSON|safeJSONParse|safeJsonParse)\(/g

const LIBRARY = new URL('../../../../node_modules/', import.meta.url).pathname

const libraryFiles = async (): Promise<readonly string[]> => {
  const patterns = ['better-auth/dist/**/*.mjs', '@better-auth/*/dist/**/*.mjs']
  const scanned = await Promise.all(
    patterns.map((pattern) => Array.fromAsync(new Glob(pattern).scan({ cwd: LIBRARY })))
  )
  return scanned.flat()
}

/** A file's name without the hash its bundler gives a shared chunk. */
const stableName = (path: string): string =>
  path.replace(/-(?=[\w-]*[A-Z\d])[\w-]{8}\.mjs$/, '.mjs')

/** The top-level statements of a bundled file: each starts at the left margin. */
const statementsOf = (source: string): readonly string[] => source.split(/\n(?=[A-Za-z])/)

const PARSES = /\b(?:JSON\.parse|parseJSON|safeJSONParse|safeJsonParse)\b/

/** The names of a file's functions that parse JSON, or call one that does. */
const parsersOf = (statements: readonly string[], known: ReadonlySet<string>): RegExp => {
  const calls =
    known.size === 0 ? PARSES : new RegExp(`${PARSES.source}|\\b(?:${[...known].join('|')})\\b`)
  const found = new Set(
    statements.flatMap((statement) => {
      const name = /^(?:export )?(?:async )?(?:function|const|let|var) ([\w$]+)/.exec(
        statement
      )?.[1]
      return name !== undefined && calls.test(statement) ? [name.replaceAll('$', '\\$')] : []
    })
  )
  return found.size === known.size ? calls : parsersOf(statements, found)
}

/** What stands between the bracket at `from` and the one closing it, texts skipped. */
const argumentsAt = (source: string, from: number): string => {
  const token = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`|[()]/g
  token.lastIndex = from
  const state = { depth: 0 }
  for (let match = token.exec(source); match !== null; match = token.exec(source)) {
    if (match[0] === '(') state.depth += 1
    if (match[0] === ')') state.depth -= 1
    if (state.depth === 0) return source.slice(from, match.index)
  }
  return source.slice(from)
}

const SCHEMA_STEP =
  /(?:\.(?:refine|superRefine|transform|check|overwrite)|\bpreprocess|\bcodec)(?=\()/g

/** How many steps of the schemas in `source` parse JSON, themselves or through a function of the file. */
const schemaParsesIn = (source: string): number => {
  const parses = parsersOf(statementsOf(source), new Set())
  return [...source.matchAll(SCHEMA_STEP)].filter((step) =>
    parses.test(argumentsAt(source, step.index + step[0].length))
  ).length
}

/** The files of the library where `count` finds something, and how many times. */
const countedInLibrary = async (count: (source: string) => number) => {
  const found = await Promise.all(
    (await libraryFiles()).map(async (path) => {
      const source = await Bun.file(`${LIBRARY}${path}`).text()
      return [stableName(path), count(source)] as const
    })
  )
  return Object.fromEntries(found.filter(([, times]) => times > 0).toSorted())
}

/** The counts a list above says. */
const listed = (places: Readonly<Record<string, { readonly times: number }>>) =>
  Object.fromEntries(
    Object.entries(places)
      .map(([path, { times }]) => [path, times] as const)
      .toSorted()
  )

describe('the reading of the library for schemas that parse JSON', () => {
  test.each([
    ['z.string().transform((v) => JSON.parse(v))', 1],
    ['z.string().refine((v) => read(v) !== void 0, { error: "not (JSON" })', 1],
    ['z.preprocess((v) => safeJSONParse(v), z.object({}))', 1],
    ['z.string().transform(read)', 1],
    ['z.string().transform((v) => parseInt(v))', 0],
    ['z.string(); JSON.parse(stored)', 0],
  ])('%s holds %d', (schema, expected) => {
    const helpers = [
      'function parse(value) {\n\treturn JSON.parse(value);\n}',
      'function read(value) {\n\treturn parse(value);\n}',
    ]
    expect(schemaParsesIn([...helpers, `const schema = ${schema};`].join('\n'))).toBe(expected)
  })
})

describe('the installed sign-in library', () => {
  test('unpacks a token only where this list says', async () => {
    // A layout this test no longer knows would find nothing, and pass.
    expect((await libraryFiles()).length).toBeGreaterThan(300)
    const unpacking = await countedInLibrary((source) => source.match(UNPACKS)?.length ?? 0)
    expect(unpacking).toEqual(listed(UNPACKED))
  })

  test('parses JSON written as text in a schema only where this list says', async () => {
    expect(await countedInLibrary(schemaParsesIn)).toEqual(listed(PARSED_BY_A_SCHEMA))
  })

  test('parses JSON as many times in each file as this list says', async () => {
    const parsing = await countedInLibrary((source) => source.match(PARSING_CALL)?.length ?? 0)
    expect(parsing).toEqual(PARSING_CALLS)
  })

  test('every address of the list is one it serves, and is read by a place above', async () => {
    const named = [UNPACKED, PARSED_BY_A_SCHEMA]
      .flatMap((places) => Object.values(places))
      .flatMap(({ from }) => (typeof from === 'string' ? [] : from))
    expect([...new Set(named)].toSorted()).toEqual([...PACKED_TOKEN_ADDRESSES].toSorted())
    const sources = await Promise.all(
      (await libraryFiles()).map((path) => Bun.file(`${LIBRARY}${path}`).text())
    )
    const unserved = PACKED_TOKEN_ADDRESSES.filter(
      (address) => !sources.some((source) => source.includes(`"${address}"`))
    )
    expect(unserved).toEqual([])
  })
})
