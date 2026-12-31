/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { createConnection, createServer as createTcpServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ed25519 } from '@noble/curves/ed25519.js'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { keccak_256 } from '@noble/hashes/sha3.js'
import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
  TEST_ENCRYPTION_KEY,
} from '@/specs/fixtures/cli'
import { awaitGracefulExit } from '@/specs/fixtures/server'
import { sovriumArgv } from '@/specs/fixtures/spawn-sovrium'
import type { ExecuteQueryFn, ServerFixtures } from '@/specs/fixtures/types'
import type {
  APIRequestContext,
  APIResponse,
  Browser,
  BrowserContext,
  Page,
} from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for wallet sign-in (`auth.strategies[].type: wallet`)
 *
 * User Story: US-AUTH-WALLET-SIGN-IN
 * Source: docs/user-stories/as-developer/authentication/wallet-sign-in.md
 * Schema: src/domain/models/app/auth/strategies/strategy.ts (`WalletStrategySchema`),
 *         src/domain/models/api/auth/auth.ts (the two routes' bodies)
 * Decision: DEC-1541 (amended by A1), DEC-1548
 *
 * The app is a print studio's members' area: collectors sign in with the
 * wallet that holds their editions. The wallets are fixed test keys; the
 * spec signs with them exactly as a wallet does (EIP-191 over an EIP-4361
 * message for Ethereum, Ed25519 over a Sign-In With Solana message), so no
 * wallet extension and no chain node is involved.
 */

// ── Wallets ──────────────────────────────────────────────────────────────────

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex')
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text)

/** The address of an Ethereum key in its EIP-55 checksum form. */
const checksumAddress = (lowerHex: string): string => {
  const hash = hex(keccak_256(utf8(lowerHex)))
  return `0x${[...lowerHex].map((c, i) => (parseInt(hash[i] ?? '0', 16) >= 8 ? c.toUpperCase() : c)).join('')}`
}

interface Wallet {
  readonly chain: 'ethereum' | 'solana'
  readonly address: string
  readonly sign: (message: string) => string
}

/** An Ethereum wallet on a fixed key, signing as `personal_sign` does (EIP-191). */
const ethereumWallet = (secretHex: string): Wallet => {
  const secret = Uint8Array.from(Buffer.from(secretHex, 'hex'))
  const publicKey = secp256k1.getPublicKey(secret, false)
  const address = checksumAddress(hex(keccak_256(publicKey.slice(1)).slice(-20)))
  return {
    chain: 'ethereum',
    address,
    sign: (message) => {
      const bytes = utf8(message)
      const digest = keccak_256(
        Uint8Array.from([...utf8(`\x19Ethereum Signed Message:\n${bytes.length}`), ...bytes])
      )
      // noble's recovered form is the recovery byte first, then r and s
      const signed = secp256k1.sign(digest, secret, { prehash: false, format: 'recovered' })
      const recovery = signed[0] ?? 0
      return `0x${hex(signed.slice(1))}${(27 + recovery).toString(16)}`
    },
  }
}

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

/** Base58 (the Bitcoin alphabet), as Solana writes addresses and signatures. */
const base58 = (bytes: Uint8Array): string => {
  const digits: number[] = [0]
  for (const byte of bytes) {
    let carry = byte
    for (let i = 0; i < digits.length; i += 1) {
      carry += (digits[i] ?? 0) << 8
      digits[i] = carry % 58
      carry = Math.floor(carry / 58)
    }
    while (carry > 0) {
      digits.push(carry % 58)
      carry = Math.floor(carry / 58)
    }
  }
  const leadingZeros = bytes.findIndex((byte) => byte !== 0)
  const zeros = '1'.repeat(leadingZeros === -1 ? bytes.length : leadingZeros)
  return (
    zeros +
    digits
      .toReversed()
      .map((d) => BASE58[d])
      .join('')
      .replace(/^1+/, '')
  )
}

/** A Solana wallet on a fixed Ed25519 seed, signing the message's UTF-8 bytes. */
const solanaWallet = (seedHex: string): Wallet => {
  const seed = Uint8Array.from(Buffer.from(seedHex, 'hex'))
  return {
    chain: 'solana',
    address: base58(ed25519.getPublicKey(seed)),
    sign: (message) => base58(ed25519.sign(utf8(message), seed)),
  }
}

/** Inès's wallet, holding two editions of the studio. */
const INES = ethereumWallet('4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318')
/** Théo's wallet, a collector who has not joined yet. */
const THEO = ethereumWallet('8da4ef21b864d2cc526dbdb2a120bd2874c36c9d0a1fb7f8c63d7f7a8b41de8f')
/** Ana's Solana wallet. */
const ANA = solanaWallet('9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60')

// ── Messages ─────────────────────────────────────────────────────────────────

interface MessageFields {
  readonly domain: string
  readonly uri: string
  readonly nonce: string
  readonly issuedAt: string
  readonly chainId?: number
  /** A Solana message's Chain ID line (`mainnet`, `solana:devnet`), absent by default. */
  readonly solanaChainId?: string
  readonly expirationTime?: string
}

const STATEMENT = 'Sign in to the Atelier Lumen collectors’ area.'

/** An EIP-4361 message, line for line as the EIP writes it. */
const ethereumMessage = (wallet: Wallet, fields: MessageFields): string =>
  [
    `${fields.domain} wants you to sign in with your Ethereum account:`,
    wallet.address,
    '',
    STATEMENT,
    '',
    `URI: ${fields.uri}`,
    'Version: 1',
    `Chain ID: ${String(fields.chainId ?? 1)}`,
    `Nonce: ${fields.nonce}`,
    `Issued At: ${fields.issuedAt}`,
    ...(fields.expirationTime === undefined ? [] : [`Expiration Time: ${fields.expirationTime}`]),
  ].join('\n')

/** A Sign-In With Solana message, in the same layout with the Solana header. */
const solanaMessage = (wallet: Wallet, fields: MessageFields): string =>
  [
    `${fields.domain} wants you to sign in with your Solana account:`,
    wallet.address,
    '',
    STATEMENT,
    '',
    `URI: ${fields.uri}`,
    'Version: 1',
    ...(fields.solanaChainId === undefined ? [] : [`Chain ID: ${fields.solanaChainId}`]),
    `Nonce: ${fields.nonce}`,
    `Issued At: ${fields.issuedAt}`,
  ].join('\n')

const messageFor = (wallet: Wallet, fields: MessageFields): string =>
  wallet.chain === 'ethereum' ? ethereumMessage(wallet, fields) : solanaMessage(wallet, fields)

const minutesAgo = (minutes: number): string =>
  new Date(Date.now() - minutes * 60_000).toISOString()

// ── The app ──────────────────────────────────────────────────────────────────

interface WalletOptions {
  readonly chains?: readonly ('ethereum' | 'solana')[]
  readonly ethereumChainIds?: readonly number[]
  readonly allowSignUp?: boolean
  readonly withWallet?: boolean
}

/** The studio's members' area: collectors read the editions once signed in. */
const studioApp = (options: WalletOptions = {}) => ({
  name: 'atelier-lumen',
  auth: {
    allowSignUp: true,
    defaultRole: 'member',
    strategies: [
      { type: 'emailAndPassword' as const, requireEmailVerification: false },
      ...(options.withWallet === false
        ? []
        : [
            {
              type: 'wallet' as const,
              chains: options.chains ?? (['ethereum', 'solana'] as const),
              ethereumChainIds: options.ethereumChainIds ?? [1, 8453],
              ...(options.allowSignUp === undefined ? {} : { allowSignUp: options.allowSignUp }),
            },
          ]),
    ],
  },
  tables: [
    {
      id: 1,
      name: 'editions',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'run', type: 'integer' as const },
      ],
      permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
    },
  ],
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Atelier Lumen', description: 'The collectors’ area' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Atelier Lumen' }],
    },
    {
      // The studio's own sign-in page, at the default sign-in path, so the
      // engine serves none of its own and `validate` has nothing to warn about.
      name: 'sign-in',
      path: '/login',
      meta: { lang: 'en-US', title: 'Sign in · Atelier Lumen', description: 'Collectors sign in' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Sign in to Atelier Lumen' },
      ],
    },
  ],
})

/**
 * The boot options of a development session: without `BASE_URL`, wallet sign-in
 * answers only in dev mode (`SOVRIUM_DEV_MODE=on`, which `sovrium dev` sets),
 * so every boot of the studio that signs someone in declares it, as that
 * command does.
 */
type BootOptions = NonNullable<Parameters<ServerFixtures['startServerWithSchema']>[1]>

const inDevMode = (options: BootOptions = {}): BootOptions => ({
  ...options,
  env: { ...options.env, SOVRIUM_DEV_MODE: 'on' },
})

/** The authority and origin a message must name: this app's, as the browser reaches it. */
const appAddress = async (page: Page): Promise<{ domain: string; uri: string }> => {
  await page.goto('/')
  const url = new URL(page.url())
  return { domain: url.host, uri: `${url.origin}/` }
}

/** A browser of its own, at the server `page` reached. */
const anotherBrowser = (browser: Browser, page: Page): Promise<BrowserContext> =>
  browser.newContext({ baseURL: new URL(page.url()).origin })

const askNonce = (request: APIRequestContext, chain: 'ethereum' | 'solana') =>
  request.post('/api/auth/wallet/nonce', { data: { chain } })

/** A nonce the app issued for `chain`, expecting the route to answer. */
const issuedNonce = async (
  request: APIRequestContext,
  chain: 'ethereum' | 'solana'
): Promise<string> => {
  const response = await askNonce(request, chain)
  expect(response.status(), `a ${chain} nonce is issued`).toBe(200)
  const { nonce } = (await response.json()) as { readonly nonce: string }
  expect(nonce).toMatch(/^[A-Za-z0-9]{8,}$/)
  return nonce
}

const sendSignIn = (
  request: APIRequestContext,
  wallet: Wallet,
  message: string,
  signature: string = wallet.sign(message)
): Promise<APIResponse> =>
  request.post('/api/auth/sign-in/wallet', {
    data: { chain: wallet.chain, message, signature },
  })

/** Sign `wallet` in on `request` with a fresh nonce and a well-formed message. */
const signInWith = async (
  request: APIRequestContext,
  page: Page,
  wallet: Wallet,
  fields: Partial<MessageFields> = {}
): Promise<{ readonly response: APIResponse; readonly message: string }> => {
  const nonce = fields.nonce ?? (await issuedNonce(request, wallet.chain))
  const message = messageFor(wallet, {
    ...(await appAddress(page)),
    nonce,
    issuedAt: new Date().toISOString(),
    ...fields,
  })
  return { response: await sendSignIn(request, wallet, message), message }
}

interface SessionUser {
  readonly id: string
  readonly email: string | null
  readonly name: string
  readonly role?: string | null
}

const sessionUser = async (request: APIRequestContext): Promise<SessionUser | null> => {
  const response = await request.get('/api/auth/get-session')
  const body = (await response.json()) as { readonly user?: SessionUser } | null
  return body?.user ?? null
}

/** The wallet addresses held by `userId`, as the engine stores them. */
const walletRows = async (
  executeQuery: ExecuteQueryFn,
  userId: string
): Promise<readonly { readonly chain: string; readonly address: string }[]> => {
  const result = await executeQuery(
    'SELECT chain, address FROM auth.wallet_address WHERE user_id = $1 ORDER BY chain',
    [userId]
  )
  return result.rows as readonly { readonly chain: string; readonly address: string }[]
}

const accountCount = async (executeQuery: ExecuteQueryFn): Promise<number> => {
  const result = await executeQuery('SELECT count(*)::int AS n FROM auth."user"')
  return (result.rows[0] as { readonly n: number }).n
}

/** The refusal every wallet sign-in that does not sign anyone in gets, read once. */
const refusalOf = async (
  response: APIResponse
): Promise<{ readonly status: number; readonly body: unknown }> => ({
  status: response.status(),
  body: await response.json(),
})

async function validateConfig(
  config: Record<string, unknown>
): Promise<{ readonly exitCode: number | null; readonly stderr: string }> {
  const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const result = await captureCliCommand('validate', [configPath])
    return { exitCode: result.exitCode, stderr: result.stderr }
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

// ── The criteria ─────────────────────────────────────────────────────────────

/** -001: what validation refuses, naming the key. */
async function expectWalletConfigChecked(): Promise<void> {
  const refusals: readonly [Record<string, unknown>, string][] = [
    [{ type: 'wallet', chains: [] }, 'no chain is listed'],
    [{ type: 'wallet', chains: ['ethereum', 'ethereum'] }, 'lists "ethereum" twice'],
    [{ type: 'wallet', chains: ['solana'], ethereumChainIds: [1] }, 'ethereum is not in chains'],
    [{ type: 'wallet', chains: ['bitcoin'] }, 'chains'],
  ]
  for (const [wallet, words] of refusals) {
    const app = studioApp()
    const refused = await validateConfig({
      ...app,
      auth: { ...app.auth, strategies: [app.auth.strategies[0], wallet] },
    })
    expect(refused.exitCode, JSON.stringify(wallet)).toBe(1)
    expect(refused.stderr, JSON.stringify(wallet)).toContain(words)
  }
  const accepted = await validateConfig(studioApp())
  expect(accepted.exitCode).toBe(0)
  expect(accepted.stderr).toBe('')
}

/** -002: an Ethereum wallet signs in, and comes back to the same account. */
async function expectEthereumSignIn(
  request: APIRequestContext,
  page: Page,
  executeQuery: ExecuteQueryFn
): Promise<void> {
  const { response } = await signInWith(request, page, INES)
  expect(response.status()).toBe(200)

  const user = await sessionUser(request)
  expect(user).not.toBeNull()
  // A wallet account holds no email address, and is named after its wallet
  expect(user?.email ?? null).toBeNull()
  expect(user?.name).toBe(`${INES.address.slice(0, 6)}…${INES.address.slice(-4)}`)
  expect(user?.role).toBe('member')
  expect(await walletRows(executeQuery, user!.id)).toEqual([
    { chain: 'ethereum', address: INES.address.toLowerCase() },
  ])
  const editions = await request.get('/api/tables/editions/records')
  expect(editions.status()).toBe(200)

  // Signing in again, with a new nonce, reaches the same account
  await request.post('/api/auth/sign-out', { data: {} })
  const again = await signInWith(request, page, INES)
  expect(again.response.status()).toBe(200)
  expect((await sessionUser(request))?.id).toBe(user!.id)
}

/** -003: a Solana wallet signs in. */
async function expectSolanaSignIn(
  request: APIRequestContext,
  page: Page,
  executeQuery: ExecuteQueryFn
): Promise<void> {
  const { response } = await signInWith(request, page, ANA)
  expect(response.status()).toBe(200)
  const user = await sessionUser(request)
  expect(user?.email ?? null).toBeNull()
  expect(user?.name).toBe(`${ANA.address.slice(0, 4)}…${ANA.address.slice(-4)}`)
  expect(await walletRows(executeQuery, user!.id)).toEqual([
    { chain: 'solana', address: ANA.address },
  ])
}

/** -004: every message the app did not prepare for itself is refused alike, and signs nobody in. */
async function expectForeignMessagesRefused(
  browser: Browser,
  page: Page,
  executeQuery: ExecuteQueryFn
): Promise<void> {
  const own = await appAddress(page)
  const before = await accountCount(executeQuery)
  const collector = await anotherBrowser(browser, page)
  const request = collector.request

  // The control: a message the app prepared signs Théo in, and is then spent
  const control = await signInWith(request, page, THEO)
  expect(control.response.status()).toBe(200)
  await request.post('/api/auth/sign-out', { data: {} })
  const signedUp = await accountCount(executeQuery)
  expect(signedUp).toBe(before + 1)

  const fresh = async (): Promise<string> => issuedNonce(request, 'ethereum')
  const attempts: readonly [string, () => Promise<APIResponse>][] = [
    [
      'a message for another site',
      async () =>
        (await signInWith(request, page, THEO, { domain: 'atelier-lumen.example' })).response,
    ],
    [
      'a URI on another origin',
      async () =>
        (await signInWith(request, page, THEO, { uri: 'https://atelier-lumen.example/' })).response,
    ],
    [
      'a chain id the app does not list',
      async () => (await signInWith(request, page, THEO, { chainId: 137 })).response,
    ],
    ['the nonce already spent', () => sendSignIn(request, THEO, control.message)],
    [
      'a nonce the app never issued',
      async () => (await signInWith(request, page, THEO, { nonce: 'q7Zt4mNw8pLx2VbK' })).response,
    ],
    [
      'a message issued six minutes ago',
      async () =>
        (await signInWith(request, page, THEO, { nonce: await fresh(), issuedAt: minutesAgo(6) }))
          .response,
    ],
    [
      'a message past its expiration time',
      async () =>
        (
          await signInWith(request, page, THEO, {
            nonce: await fresh(),
            issuedAt: minutesAgo(2),
            expirationTime: minutesAgo(1),
          })
        ).response,
    ],
    [
      'a signature by another wallet',
      async () => {
        const message = ethereumMessage(THEO, {
          ...own,
          nonce: await fresh(),
          issuedAt: new Date().toISOString(),
        })
        return sendSignIn(request, THEO, message, INES.sign(message))
      },
    ],
  ]

  const refusals: { readonly label: string; readonly status: number; readonly body: unknown }[] = []
  for (const [label, attempt] of attempts) {
    refusals.push({ label, ...(await refusalOf(await attempt())) })
    expect(await sessionUser(request), `${label}: nobody is signed in`).toBeNull()
  }
  for (const refusal of refusals) {
    expect(refusal.status, refusal.label).toBe(401)
    expect(refusal.body, refusal.label).toEqual(refusals[0]?.body)
  }
  expect(await accountCount(executeQuery)).toBe(signedUp)
  await collector.close()
}

// ── The criteria of DEC-1548 Amendment A1 ─────────────────────────────

/**
 * A POST to the app carrying a `Host` of the caller's choosing, sent as the
 * bytes say: the browser and the API client both put the address they dial in
 * `Host`, which is what this criterion must not do.
 */
const postWithHost = (
  origin: string,
  path: string,
  host: string,
  body: unknown
): Promise<{ readonly status: number; readonly setCookie: boolean }> =>
  new Promise((resolve, reject) => {
    const url = new URL(path, origin)
    const payload = JSON.stringify(body)
    const outgoing = httpRequest(
      {
        hostname: url.hostname,
        port: url.port,
        path: url.pathname,
        method: 'POST',
        headers: {
          host,
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(payload),
        },
      },
      (answer) => {
        answer.resume()
        answer.on('end', () =>
          resolve({
            status: answer.statusCode ?? 0,
            setCookie: (answer.headers['set-cookie'] ?? []).length > 0,
          })
        )
      }
    )
    outgoing.on('error', reject)
    outgoing.end(payload)
  })

/** The public key Ed25519 calls the identity point: small order, held by nobody. */
const IDENTITY_POINT = Uint8Array.from([1, ...new Array<number>(31).fill(0)])

/** The chain id rows `userId`'s wallets keep. */
const walletChainIds = async (
  executeQuery: ExecuteQueryFn,
  userId: string
): Promise<readonly (string | number | null)[]> => {
  const result = await executeQuery('SELECT chain_id FROM auth.wallet_address WHERE user_id = $1', [
    userId,
  ])
  return (result.rows as readonly { readonly chain_id: string | number | null }[]).map(
    (row) => row.chain_id
  )
}

const accountsHolding = async (executeQuery: ExecuteQueryFn, address: string): Promise<number> => {
  const result = await executeQuery(
    'SELECT count(*)::int AS n FROM auth.wallet_address WHERE lower(address) = lower($1)',
    [address]
  )
  return (result.rows[0] as { readonly n: number }).n
}

// ── When BASE_URL is required (DEC-1548 Amendment A3) ────────────────────────

/**
 * A relay on this machine that passes bytes both ways and adds nothing, as a
 * layer-4 proxy or a bare `proxy_pass` does: what reaches the app looks like a
 * request made on its own machine.
 */
const startByteRelay = async (
  target: URL
): Promise<{ origin: string; close: () => Promise<void> }> => {
  const relay: Server = createTcpServer((inbound) => {
    const outbound = createConnection({ host: target.hostname, port: Number(target.port) })
    inbound.pipe(outbound)
    outbound.pipe(inbound)
    inbound.on('error', () => outbound.destroy())
    outbound.on('error', () => inbound.destroy())
  })
  await new Promise<void>((resolve) => relay.listen(0, '127.0.0.1', resolve))
  const address = relay.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  return {
    origin: `http://127.0.0.1:${String(port)}`,
    close: () => new Promise<void>((resolve) => relay.close(() => resolve())),
  }
}

/** A POST over a Unix domain socket, with the host a proxy in front would send. */
const postOverSocket = (socketPath: string, path: string, body: unknown): Promise<number> =>
  new Promise((resolve, reject) => {
    const payload = JSON.stringify(body)
    const outgoing = httpRequest(
      {
        socketPath,
        path,
        method: 'POST',
        headers: {
          host: 'localhost',
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(payload),
        },
        timeout: 5000,
      },
      (answer) => {
        answer.resume()
        answer.on('end', () => resolve(answer.statusCode ?? 0))
      }
    )
    outgoing.on('timeout', () => outgoing.destroy(new Error('socket request timed out')))
    outgoing.on('error', reject)
    outgoing.end(payload)
  })

/** `sovrium start` on a Unix socket, in dev mode, until `/api/health` answers there. */
const startStudioOnSocket = async (): Promise<{
  readonly socketPath: string
  readonly output: () => string
  readonly stop: () => Promise<void>
}> => {
  const runDir = await mkdtemp(join(tmpdir(), 'sovrium-wallet-sock-'))
  const socketPath = join(runDir, 'app.sock')
  const configPath = await createTempConfigFile(JSON.stringify(studioApp()), 'json')
  const child = spawn(...sovriumArgv(['start', configPath]), {
    env: {
      ...process.env,
      SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
      SOVRIUM_LOCK_DIR: join(runDir, 'state'),
      SOVRIUM_DATA_DIR: join(runDir, 'data'),
      SOVRIUM_LISTEN_UNIX: socketPath,
      SOVRIUM_DEV_MODE: 'on',
      BASE_URL: '',
      PORT: '',
    },
    stdio: 'pipe',
  })
  const chunks: string[] = []
  child.stdout?.on('data', (data: Buffer) => chunks.push(data.toString()))
  child.stderr?.on('data', (data: Buffer) => chunks.push(data.toString()))
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline && child.exitCode === null) {
    const health = await new Promise<number>((resolve) => {
      const probe = httpRequest({ socketPath, path: '/api/health', timeout: 2000 }, (answer) => {
        answer.resume()
        resolve(answer.statusCode ?? 0)
      })
      probe.on('error', () => resolve(0))
      probe.end()
    })
    if (health === 200) break
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  return {
    socketPath,
    output: () => chunks.join(''),
    stop: async () => {
      await awaitGracefulExit(child, { timeoutMs: 5000 })
      await rm(runDir, { recursive: true, force: true })
      await cleanupTempConfigFile(configPath)
    },
  }
}

/** The start lines that name wallet sign-in. */
const walletStartLines = (output: string): readonly string[] =>
  output.split('\n').filter((line) => line.includes('Wallet sign-in'))

// ── The specs ────────────────────────────────────────────────────────────────

test.describe('US-AUTH-WALLET-SIGN-IN: Sign in with an Ethereum or Solana wallet', () => {
  test(
    'API-AUTH-WALLET-001: validation refuses a wallet strategy listing no chain, a chain twice, a chain it does not know, or Ethereum chain ids without Ethereum, naming the key',
    { tag: ['@spec', '@domain:auth'] },
    async () => {
      // GIVEN: the studio writing wallet strategies it cannot mean
      // WHEN: each config is validated
      // THEN: each is refused with the words that name the key, and the studio's own validates
      await expectWalletConfigChecked()
    }
  )

  test(
    'API-AUTH-WALLET-002: an Ethereum wallet signs a message carrying a nonce the app issued, and the sign-in opens a session on a new account with no email address, named after the wallet, holding the default role, and a second sign-in reaches the same account',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      const request = page.request
      // GIVEN: the studio accepts Ethereum and Solana wallets, and sign-up is open
      await startServerWithSchema(studioApp(), inDevMode())

      // WHEN: Inès asks for a nonce, signs the studio's message with her wallet and sends it
      // THEN: she is signed in on a new account holding her address and no email,
      //       reads the editions, and signs in again later to the same account
      await expectEthereumSignIn(request, page, executeQuery)
    }
  )

  test(
    'API-AUTH-WALLET-003: a Solana wallet signs a Sign-In With Solana message, and the sign-in opens a session on a new account holding the base58 address and no email address',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      const request = page.request
      // GIVEN: the studio accepts Solana wallets
      await startServerWithSchema(studioApp(), inDevMode())

      // WHEN: Ana signs the studio's message with her Solana wallet
      // THEN: she is signed in on an account holding her address as Solana writes it
      await expectSolanaSignIn(request, page, executeQuery)
    }
  )

  test(
    'API-AUTH-WALLET-004: a message for another site, a URI on another origin, a chain id the strategy does not list, a spent or never-issued nonce, a message issued more than five minutes ago or past its expiration time, and a signature by another wallet are each refused with the same 401 answer, and none opens a session or makes an account',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery }) => {
      // GIVEN: the studio accepts Ethereum chains 1 and 8453, and Théo signed in once
      await startServerWithSchema(studioApp(), inDevMode())

      // WHEN: messages the studio did not prepare for itself are sent, each signed
      // THEN: each is refused with one answer, nobody is signed in, and no account is made
      await expectForeignMessagesRefused(browser, page, executeQuery)
    }
  )

  test(
    'API-AUTH-WALLET-005: with the strategy closed to sign-up, a well-signed message from an address with no account gets exactly the answer a bad signature gets and makes no account, while an address that already has an account signs in',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery }) => {
      // GIVEN: Inès joined while sign-up was open; the studio then closes wallet sign-up
      await startServerWithSchema(studioApp(), inDevMode())
      await appAddress(page)
      const ines = await anotherBrowser(browser, page)
      expect((await signInWith(ines.request, page, INES)).response.status()).toBe(200)
      await ines.close()
      await startServerWithSchema(studioApp({ allowSignUp: false }), inDevMode())
      await appAddress(page)
      const before = await accountCount(executeQuery)

      // WHEN: Théo, who has no account, signs a well-formed message with his own wallet
      const theo = await anotherBrowser(browser, page)
      const unknown = await refusalOf((await signInWith(theo.request, page, THEO)).response)

      // AND: a message is sent with a signature that does not match its address
      const own = await appAddress(page)
      const forged = ethereumMessage(THEO, {
        ...own,
        nonce: await issuedNonce(theo.request, 'ethereum'),
        issuedAt: new Date().toISOString(),
      })
      const badSignature = await refusalOf(
        await sendSignIn(theo.request, THEO, forged, INES.sign(forged))
      )

      // THEN: the two answers are the same, and no account was made
      expect(unknown.status).toBe(401)
      expect(unknown).toEqual(badSignature)
      expect(await sessionUser(theo.request)).toBeNull()
      expect(await accountCount(executeQuery)).toBe(before)
      await theo.close()

      // AND: Inès, who has an account, still signs in
      const back = await anotherBrowser(browser, page)
      expect((await signInWith(back.request, page, INES)).response.status()).toBe(200)
      expect((await sessionUser(back.request))?.email ?? null).toBeNull()
      await back.close()
    }
  )

  test(
    'API-AUTH-WALLET-006: the 21st wallet sign-in from one client address within the window is refused with 429 before its signature is read, even a well-signed one, and opens no session',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      const request = page.request
      // GIVEN: the studio, with an hour-long limit window, and twenty sign-ins with a
      //        wrong signature from one address
      await startServerWithSchema(studioApp(), inDevMode({ rateLimitWindowSeconds: 3600 }))
      const own = await appAddress(page)
      for (let attempt = 1; attempt <= 20; attempt += 1) {
        const message = ethereumMessage(THEO, {
          ...own,
          nonce: await issuedNonce(request, 'ethereum'),
          issuedAt: new Date().toISOString(),
        })
        const refused = await sendSignIn(request, THEO, message, INES.sign(message))
        expect(refused.status(), `attempt ${String(attempt)}`).toBe(401)
      }
      const before = await accountCount(executeQuery)

      // WHEN: the 21st arrives, rightly signed by Théo's own wallet
      const message = ethereumMessage(THEO, {
        ...own,
        nonce: 'm4Rk8Qz2Tn6WvYp3',
        issuedAt: new Date().toISOString(),
      })
      const limited = await sendSignIn(request, THEO, message)

      // THEN: it is refused as too many, and nobody is signed in
      expect(limited.status()).toBe(429)
      expect(await sessionUser(request)).toBeNull()
      expect(await accountCount(executeQuery)).toBe(before)
    }
  )

  test(
    'API-AUTH-WALLET-007: an app without the wallet strategy answers 404 to a nonce and to a wallet sign-in, and an app listing only Ethereum answers 404 to a Solana nonce, as to a route that does not exist',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      const request = page.request
      // GIVEN: the studio before it offered wallets
      await startServerWithSchema(studioApp({ withWallet: false }), inDevMode())

      // WHEN: a nonce and a sign-in are asked for
      const nonce = await askNonce(request, 'ethereum')
      const message = ethereumMessage(INES, {
        ...(await appAddress(page)),
        nonce: 'p9Lc3Vx7Hq2Nd5Tw',
        issuedAt: new Date().toISOString(),
      })
      const signIn = await sendSignIn(request, INES, message)

      // THEN: both answer as a route that does not exist
      const missing = await request.post('/api/auth/sign-in/nothing-here', { data: {} })
      expect(nonce.status()).toBe(404)
      expect(signIn.status()).toBe(404)
      expect(missing.status()).toBe(404)

      // WHEN: the studio offers Ethereum wallets only
      await startServerWithSchema(studioApp({ chains: ['ethereum'] }), inDevMode())

      // THEN: an Ethereum nonce is issued, a Solana one is not
      expect((await askNonce(request, 'ethereum')).status()).toBe(200)
      expect((await askNonce(request, 'solana')).status()).toBe(404)
    }
  )

  test(
    'API-AUTH-WALLET-008: without BASE_URL, on a server listening on every address, a nonce or a sign-in carrying the host of another site answers 404 and opens no session, and the start log says so once',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, serverOutput }) => {
      // GIVEN: the studio, started without BASE_URL and listening on every address
      await startServerWithSchema(studioApp(), {
        mode: 'spawn',
        env: { SOVRIUM_BIND_HOST: '0.0.0.0' },
      })
      const own = await appAddress(page)
      const origin = new URL(own.uri).origin
      const before = await accountCount(executeQuery)

      // THEN: the start log names the missing setting once
      expect(
        serverOutput()
          .split('\n')
          .filter((line) => line.includes('Wallet sign-in') && line.includes('BASE_URL'))
      ).toHaveLength(1)

      // WHEN: a nonce is asked by a request carrying another host
      const relayed = 'collectors.atelier-lumen.example'
      const nonceElsewhere = await postWithHost(origin, '/api/auth/wallet/nonce', relayed, {
        chain: 'ethereum',
      })

      // AND: a message naming that host is sent with that host
      const message = ethereumMessage(THEO, {
        domain: relayed,
        uri: `http://${relayed}/`,
        nonce: 'r5Wq2Ln8Tk4Hz7Pc',
        issuedAt: new Date().toISOString(),
      })
      const signInElsewhere = await postWithHost(origin, '/api/auth/sign-in/wallet', relayed, {
        chain: 'ethereum',
        message,
        signature: THEO.sign(message),
      })

      // THEN: both answer as a route that does not exist, and nobody is signed in
      expect(nonceElsewhere.status).toBe(404)
      expect(signInElsewhere.status).toBe(404)
      expect(signInElsewhere.setCookie).toBe(false)
      expect(await accountCount(executeQuery)).toBe(before)
    }
  )

  test(
    'API-AUTH-WALLET-009: a Solana sign-in naming a public key of small order, such as the identity point, is refused with the one 401 whatever its signature, and makes no account',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the studio accepts Solana wallets
      await startServerWithSchema(studioApp(), inDevMode())
      const own = await appAddress(page)
      const request = page.request
      const before = await accountCount(executeQuery)

      // WHEN: a message names the identity point as its address, with the signature
      //       that point satisfies for any message
      const address = base58(IDENTITY_POINT)
      const message = solanaMessage(
        { chain: 'solana', address, sign: () => '' },
        { ...own, nonce: await issuedNonce(request, 'solana'), issuedAt: new Date().toISOString() }
      )
      const smallOrder = await refusalOf(
        await request.post('/api/auth/sign-in/wallet', {
          data: {
            chain: 'solana',
            message,
            signature: base58(Uint8Array.from([1, ...new Array<number>(63).fill(0)])),
          },
        })
      )

      // THEN: it is refused as any bad signature is, and no account holds that address
      const forged = solanaMessage(ANA, {
        ...own,
        nonce: await issuedNonce(request, 'solana'),
        issuedAt: new Date().toISOString(),
      })
      expect(smallOrder).toEqual(
        await refusalOf(await sendSignIn(request, ANA, forged, THEO.sign(forged)))
      )
      expect(await sessionUser(request)).toBeNull()
      expect(await accountCount(executeQuery)).toBe(before)
      expect(await accountsHolding(executeQuery, address)).toBe(0)
    }
  )

  test(
    'API-AUTH-WALLET-010: a first sign-in naming a listed chain id above 2^31 opens a session and keeps that chain id, while a message naming an unlisted chain id that large is refused with the one 401, leaves no account behind, and the same address then signs in on chain 1',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery }) => {
      // GIVEN: the studio accepts Ethereum mainnet and a chain whose id is 11297108109
      await startServerWithSchema(studioApp({ ethereumChainIds: [1, 11_297_108_109] }), inDevMode())
      await appAddress(page)

      // WHEN: Inès signs in for the first time on that chain
      const ines = await anotherBrowser(browser, page)
      const large = await signInWith(ines.request, page, INES, { chainId: 11_297_108_109 })

      // THEN: she is signed in, and her wallet keeps the chain id she signed for
      expect(large.response.status()).toBe(200)
      const user = await sessionUser(ines.request)
      expect((await walletChainIds(executeQuery, user!.id)).map(Number)).toEqual([11_297_108_109])
      await ines.close()

      // WHEN: Théo, with no account, signs a message naming chain id 3000000000, not listed
      const before = await accountCount(executeQuery)
      const theo = await anotherBrowser(browser, page)
      const unlisted = await signInWith(theo.request, page, THEO, { chainId: 3_000_000_000 })

      // THEN: it is the one 401, and no account, not even an empty one, was left behind
      expect(unlisted.response.status()).toBe(401)
      expect(await accountCount(executeQuery)).toBe(before)
      expect(await accountsHolding(executeQuery, THEO.address)).toBe(0)

      // AND: Théo then signs in on chain 1, his address not held by anything left over
      const mainnet = await signInWith(theo.request, page, THEO, { chainId: 1 })
      expect(mainnet.response.status()).toBe(200)
      expect(await accountCount(executeQuery)).toBe(before + 1)
      await theo.close()
    }
  )

  test(
    'API-AUTH-WALLET-011: five first sign-ins of one address sent at once, each with its own nonce, each answer 200 or the one 401 and never 500, and leave exactly one account holding the address',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery }) => {
      // GIVEN: the studio, and Théo's wallet open in five tabs, each holding a nonce
      await startServerWithSchema(studioApp(), inDevMode())
      const own = await appAddress(page)
      const tabs = await Promise.all(Array.from({ length: 5 }, () => anotherBrowser(browser, page)))
      const messages = await Promise.all(
        tabs.map(async (tab) =>
          ethereumMessage(THEO, {
            ...own,
            nonce: await issuedNonce(tab.request, 'ethereum'),
            issuedAt: new Date().toISOString(),
          })
        )
      )

      // WHEN: the five first sign-ins arrive together
      const answers = await Promise.all(
        tabs.map((tab, index) => sendSignIn(tab.request, THEO, messages[index] ?? ''))
      )

      // THEN: none failed on the server, at least one signed Théo in, and one account holds him
      const statuses = answers.map((answer) => answer.status())
      expect(
        statuses.every((status) => status === 200 || status === 401),
        String(statuses)
      ).toBe(true)
      expect(statuses).toContain(200)
      expect(await accountsHolding(executeQuery, THEO.address)).toBe(1)
      await Promise.all(tabs.map((tab) => tab.close()))
    }
  )

  test(
    'API-AUTH-WALLET-012: a Solana message whose Chain ID line names a cluster, as mainnet or solana:devnet, signs in, while one naming anything else does not read and answers 400',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema }) => {
      // GIVEN: the studio accepts Solana wallets
      await startServerWithSchema(studioApp(), inDevMode())
      await appAddress(page)

      // WHEN: Ana signs a message naming mainnet, then one naming solana:devnet
      for (const cluster of ['mainnet', 'solana:devnet']) {
        const tab = await anotherBrowser(browser, page)
        const signed = await signInWith(tab.request, page, ANA, { solanaChainId: cluster })

        // THEN: each signs her in
        expect(signed.response.status(), cluster).toBe(200)
        await tab.close()
      }

      // WHEN: a message names a chain that is not a Solana cluster
      const tab = await anotherBrowser(browser, page)
      const other = await signInWith(tab.request, page, ANA, { solanaChainId: 'polygon' })

      // THEN: it does not read
      expect(other.response.status()).toBe(400)
      expect(await sessionUser(tab.request)).toBeNull()
      await tab.close()
    }
  )

  test(
    'API-AUTH-WALLET-013: a message whose header writes a scheme is read only when that scheme is the one the app answers on: another scheme gets the one 401 and opens no session, while its own signs in',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the studio, reached over http on this machine
      await startServerWithSchema(studioApp(), inDevMode())
      const own = await appAddress(page)
      const request = page.request
      const before = await accountCount(executeQuery)

      // WHEN: Théo signs a message whose header names https and the studio's host
      const otherScheme = ethereumMessage(THEO, {
        ...own,
        domain: `https://${own.domain}`,
        nonce: await issuedNonce(request, 'ethereum'),
        issuedAt: new Date().toISOString(),
      })
      const refused = await refusalOf(await sendSignIn(request, THEO, otherScheme))

      // THEN: it is the refusal a bad signature gets, and no account is made
      const forged = ethereumMessage(THEO, {
        ...own,
        nonce: await issuedNonce(request, 'ethereum'),
        issuedAt: new Date().toISOString(),
      })
      expect(refused).toEqual(
        await refusalOf(await sendSignIn(request, THEO, forged, INES.sign(forged)))
      )
      expect(await sessionUser(request)).toBeNull()
      expect(await accountCount(executeQuery)).toBe(before)

      // CONTROL: a header naming http and the studio's host signs him in
      const ownScheme = ethereumMessage(THEO, {
        ...own,
        domain: `http://${own.domain}`,
        nonce: await issuedNonce(request, 'ethereum'),
        issuedAt: new Date().toISOString(),
      })
      expect((await sendSignIn(request, THEO, ownScheme)).status()).toBe(200)
    }
  )

  test(
    "API-AUTH-WALLET-014: without BASE_URL, on a server listening beyond this machine, the wallet routes are off whatever host a request carries, its own machine's included, and the start log says wallet sign-in is off until BASE_URL is set",
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, serverOutput }) => {
      // GIVEN: the studio, started without BASE_URL and listening on every address
      await startServerWithSchema(studioApp(), {
        mode: 'spawn',
        env: { SOVRIUM_BIND_HOST: '0.0.0.0' },
      })
      const own = await appAddress(page)
      const origin = new URL(own.uri).origin
      const port = new URL(own.uri).port
      const before = await accountCount(executeQuery)

      // THEN: the start log says wallet sign-in is off, and why
      expect(
        serverOutput()
          .split('\n')
          .filter((line) => line.includes('Wallet sign-in is off') && line.includes('BASE_URL'))
      ).toHaveLength(1)

      // WHEN: a nonce and a sign-in carry this machine's own name as their host
      const ownName = `localhost:${port}`
      const nonce = await postWithHost(origin, '/api/auth/wallet/nonce', ownName, {
        chain: 'ethereum',
      })
      const message = ethereumMessage(THEO, {
        domain: ownName,
        uri: `http://${ownName}/`,
        nonce: 'h3Vn9Qx2Lm7Tc4Wd',
        issuedAt: new Date().toISOString(),
      })
      const signIn = await postWithHost(origin, '/api/auth/sign-in/wallet', ownName, {
        chain: 'ethereum',
        message,
        signature: THEO.sign(message),
      })

      // AND: the page's own client asks for a nonce at the address it reached
      const fromHere = await askNonce(page.request, 'ethereum')

      // THEN: all three answer as a route that does not exist, and nobody is signed in
      expect(nonce.status).toBe(404)
      expect(signIn.status).toBe(404)
      expect(signIn.setCookie).toBe(false)
      expect(fromHere.status()).toBe(404)
      expect(await accountCount(executeQuery)).toBe(before)
    }
  )

  test(
    'API-AUTH-WALLET-015: in dev mode without BASE_URL, on a server listening on this machine only, a nonce or a sign-in carrying a forwarding header answers 404, while one without is served',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the studio in dev mode, on this machine only, without BASE_URL
      await startServerWithSchema(studioApp(), inDevMode())
      const own = await appAddress(page)
      const request = page.request
      const before = await accountCount(executeQuery)

      // WHEN: a nonce and a sign-in arrive through something that forwarded them
      const forwardings: readonly Record<string, string>[] = [
        { 'x-forwarded-for': '198.51.100.24' },
        { 'x-forwarded-host': 'collectors.atelier-lumen.example' },
        { forwarded: 'for=198.51.100.24;host=collectors.atelier-lumen.example' },
      ]
      for (const headers of forwardings) {
        const label = Object.keys(headers)[0] ?? ''
        const nonce = await request.post('/api/auth/wallet/nonce', {
          headers,
          data: { chain: 'ethereum' },
        })
        const message = ethereumMessage(THEO, {
          ...own,
          nonce: await issuedNonce(request, 'ethereum'),
          issuedAt: new Date().toISOString(),
        })
        const signIn = await request.post('/api/auth/sign-in/wallet', {
          headers,
          data: { chain: 'ethereum', message, signature: THEO.sign(message) },
        })

        // THEN: each answers as a route that does not exist
        expect(nonce.status(), `${label}: nonce`).toBe(404)
        expect(signIn.status(), `${label}: sign-in`).toBe(404)
      }
      expect(await accountCount(executeQuery)).toBe(before)

      // CONTROL: without a forwarding header, Théo signs in
      expect((await signInWith(request, page, THEO)).response.status()).toBe(200)
    }
  )

  test(
    'API-AUTH-WALLET-016: a sign-up automation fired by a first wallet sign-in reads the account with no email address and the wallet name, and fires once',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the studio logs every new member through a sign-up automation
      const studio = studioApp()
      await startServerWithSchema(
        {
          ...studio,
          tables: [
            ...studio.tables,
            {
              id: 2,
              name: 'member_log',
              fields: [
                { id: 1, name: 'member_name', type: 'single-line-text' as const },
                { id: 2, name: 'member_email', type: 'single-line-text' as const },
              ],
            },
          ],
          automations: [
            {
              name: 'log-new-member',
              trigger: { type: 'auth' as const, events: ['signUp' as const] },
              actions: [
                {
                  name: 'logMember',
                  type: 'record' as const,
                  operator: 'create' as const,
                  props: {
                    table: 'member_log',
                    data: {
                      member_name: '{{trigger.data.user.name}}',
                      member_email: '[{{trigger.data.user.email}}]',
                    },
                  },
                },
              ],
            },
          ],
        },
        inDevMode()
      )
      await appAddress(page)

      // WHEN: Inès signs in with her wallet for the first time
      expect((await signInWith(page.request, page, INES)).response.status()).toBe(200)

      // THEN: one entry, with her wallet's name and no address
      const entries = async () =>
        (await executeQuery('SELECT member_name, member_email FROM member_log ORDER BY id'))
          .rows as readonly { readonly member_name: string; readonly member_email: string }[]
      await expect.poll(async () => (await entries()).length).toBe(1)
      expect(await entries()).toEqual([
        {
          member_name: `${INES.address.slice(0, 6)}…${INES.address.slice(-4)}`,
          member_email: '[]',
        },
      ])
    }
  )

  test(
    'API-AUTH-WALLET-017: a plain start without BASE_URL, listening on this machine, keeps wallet sign-in off: reached through a relay on the same machine that adds no header, a nonce and a sign-in answer 404, and the start log says it is off until BASE_URL is set',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, serverOutput }) => {
      // GIVEN: the studio started as `sovrium start` starts it: no BASE_URL, no dev mode,
      //        on this machine's loopback address
      await startServerWithSchema(studioApp(), { mode: 'spawn' })
      const own = await appAddress(page)
      const relay = await startByteRelay(new URL(own.uri))
      const before = await accountCount(executeQuery)

      try {
        // THEN: the start log says wallet sign-in is off, and nothing else about it
        expect(walletStartLines(serverOutput())).toEqual([
          expect.stringContaining('Wallet sign-in is off until BASE_URL is set'),
        ])

        // WHEN: a nonce and a sign-in arrive through the relay, naming the address it listens at
        const relayed = new URL(relay.origin).host
        const nonce = await page.request.post(`${relay.origin}/api/auth/wallet/nonce`, {
          data: { chain: 'ethereum' },
        })
        const message = ethereumMessage(THEO, {
          domain: relayed,
          uri: `${relay.origin}/`,
          nonce: 'b8Kd3Wq6Ty1Pz9Lm',
          issuedAt: new Date().toISOString(),
        })
        const signIn = await page.request.post(`${relay.origin}/api/auth/sign-in/wallet`, {
          data: { chain: 'ethereum', message, signature: THEO.sign(message) },
        })

        // THEN: both answer as a route that does not exist, and nobody is signed in
        expect(nonce.status()).toBe(404)
        expect(signIn.status()).toBe(404)
        expect(await accountCount(executeQuery)).toBe(before)

        // AND: the server's own address answers the same
        expect((await askNonce(page.request, 'ethereum')).status()).toBe(404)
      } finally {
        await relay.close()
      }
    }
  )

  test(
    'API-AUTH-WALLET-018: on a Unix-socket listener without BASE_URL, dev mode included, a nonce and a sign-in answer 404, and the start log says wallet sign-in is off until BASE_URL is set',
    { tag: ['@spec', '@domain:auth'] },
    async () => {
      test.skip(process.platform === 'win32', 'no Unix domain socket listener on Windows')

      // GIVEN: the studio listening on a Unix socket for a proxy, in dev mode, without BASE_URL
      const server = await startStudioOnSocket()
      try {
        // WHEN: a nonce and a sign-in arrive over the socket
        const nonce = await postOverSocket(server.socketPath, '/api/auth/wallet/nonce', {
          chain: 'ethereum',
        })
        const message = ethereumMessage(THEO, {
          domain: 'localhost',
          uri: 'http://localhost/',
          nonce: 'c2Nf7Hr4Vx9Qb5Js',
          issuedAt: new Date().toISOString(),
        })
        const signIn = await postOverSocket(server.socketPath, '/api/auth/sign-in/wallet', {
          chain: 'ethereum',
          message,
          signature: THEO.sign(message),
        })

        // THEN: both answer as a route that does not exist
        expect(nonce, server.output()).toBe(404)
        expect(signIn).toBe(404)

        // AND: the start log says wallet sign-in is off
        expect(walletStartLines(server.output())).toEqual([
          expect.stringContaining('Wallet sign-in is off until BASE_URL is set'),
        ])
      } finally {
        await server.stop()
      }
    }
  )

  test(
    'API-AUTH-WALLET-019: without BASE_URL, wallet sign-in answers in dev mode on this machine and says so at start, while the same server started without dev mode answers 404 and says it is off',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, serverOutput }) => {
      // GIVEN: the studio started as `sovrium dev` starts it: dev mode, this machine, no BASE_URL
      await startServerWithSchema(studioApp(), inDevMode({ mode: 'spawn' }))
      await appAddress(page)

      // THEN: the start log says it answers on this machine only
      expect(walletStartLines(serverOutput())).toEqual([
        expect.stringContaining(
          'Wallet sign-in answers only on this machine until BASE_URL is set'
        ),
      ])

      // AND: Inès signs in with her wallet
      expect((await signInWith(page.request, page, INES)).response.status()).toBe(200)
      await page.request.post('/api/auth/sign-out', { data: {} })

      // WHEN: the same studio is started without dev mode, on the same database
      await startServerWithSchema(studioApp(), { mode: 'spawn' })
      await appAddress(page)

      // THEN: wallet sign-in is off, and the second start's log says so
      expect(walletStartLines(serverOutput()).at(-1)).toContain(
        'Wallet sign-in is off until BASE_URL is set'
      )
      expect((await askNonce(page.request, 'ethereum')).status()).toBe(404)
    }
  )

  test(
    'API-AUTH-WALLET-020: with BASE_URL set, on a server listening on every address, wallet sign-in answers at that origin: a message naming it signs in, and one naming the address the request reached is refused with the one 401',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the studio at its public address, listening on every address
      const publicOrigin = 'https://collectors.atelier-lumen.example'
      await startServerWithSchema(studioApp(), {
        mode: 'spawn',
        env: { BASE_URL: publicOrigin, SOVRIUM_BIND_HOST: '0.0.0.0' },
      })
      const reached = await appAddress(page)
      const asTheStudio = { origin: publicOrigin }
      const nonceFor = async (): Promise<string> => {
        const answer = await page.request.post('/api/auth/wallet/nonce', {
          headers: asTheStudio,
          data: { chain: 'ethereum' },
        })
        expect(answer.status()).toBe(200)
        return ((await answer.json()) as { readonly nonce: string }).nonce
      }
      const send = (message: string) =>
        page.request.post('/api/auth/sign-in/wallet', {
          headers: asTheStudio,
          data: { chain: 'ethereum', message, signature: THEO.sign(message) },
        })
      const before = await accountCount(executeQuery)

      // WHEN: Théo signs a message naming the address the request reached
      const local = await send(
        ethereumMessage(THEO, {
          ...reached,
          nonce: await nonceFor(),
          issuedAt: new Date().toISOString(),
        })
      )

      // THEN: it is the one 401, and no account is made
      expect(local.status()).toBe(401)
      expect(await accountCount(executeQuery)).toBe(before)

      // WHEN: he signs a message naming the studio's public origin
      const published = await send(
        ethereumMessage(THEO, {
          domain: new URL(publicOrigin).host,
          uri: `${publicOrigin}/`,
          nonce: await nonceFor(),
          issuedAt: new Date().toISOString(),
        })
      )

      // THEN: he is signed in
      expect(published.status()).toBe(200)
      expect(await accountCount(executeQuery)).toBe(before + 1)
    }
  )

  test(
    'API-AUTH-WALLET-REGRESSION: a collector signs in with her Ethereum wallet and another with his Solana wallet, while messages the app did not prepare, closed sign-up and the rate ceiling refuse alike',
    { tag: ['@regression', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery, serverOutput }) => {
      const request = page.request

      await test.step('API-AUTH-WALLET-001: validation names the key', async () => {
        await expectWalletConfigChecked()
      })

      await test.step('API-AUTH-WALLET-008: without BASE_URL, another host is not served', async () => {
        // A spawn step, first: the server listens on every address, without BASE_URL
        await startServerWithSchema(studioApp(), {
          mode: 'spawn',
          env: { SOVRIUM_BIND_HOST: '0.0.0.0' },
        })
        const own = await appAddress(page)
        const origin = new URL(own.uri).origin
        const before = await accountCount(executeQuery)
        expect(
          serverOutput()
            .split('\n')
            .filter((line) => line.includes('Wallet sign-in') && line.includes('BASE_URL'))
        ).toHaveLength(1)
        const relayed = 'collectors.atelier-lumen.example'
        const nonceElsewhere = await postWithHost(origin, '/api/auth/wallet/nonce', relayed, {
          chain: 'ethereum',
        })
        const message = ethereumMessage(THEO, {
          domain: relayed,
          uri: `http://${relayed}/`,
          nonce: 'r5Wq2Ln8Tk4Hz7Pc',
          issuedAt: new Date().toISOString(),
        })
        const signInElsewhere = await postWithHost(origin, '/api/auth/sign-in/wallet', relayed, {
          chain: 'ethereum',
          message,
          signature: THEO.sign(message),
        })
        expect(nonceElsewhere.status).toBe(404)
        expect(signInElsewhere.status).toBe(404)
        expect(signInElsewhere.setCookie).toBe(false)
        expect(await accountCount(executeQuery)).toBe(before)
      })

      await test.step('API-AUTH-WALLET-014: bound beyond this machine, wallet sign-in is off', async () => {
        // The same spawned server: it listens on every address, without BASE_URL
        const own = await appAddress(page)
        const origin = new URL(own.uri).origin
        const ownName = `localhost:${new URL(own.uri).port}`
        const before = await accountCount(executeQuery)
        expect(
          serverOutput()
            .split('\n')
            .filter((line) => line.includes('Wallet sign-in is off') && line.includes('BASE_URL'))
        ).toHaveLength(1)
        const nonce = await postWithHost(origin, '/api/auth/wallet/nonce', ownName, {
          chain: 'ethereum',
        })
        const message = ethereumMessage(THEO, {
          domain: ownName,
          uri: `http://${ownName}/`,
          nonce: 'h3Vn9Qx2Lm7Tc4Wd',
          issuedAt: new Date().toISOString(),
        })
        const signIn = await postWithHost(origin, '/api/auth/sign-in/wallet', ownName, {
          chain: 'ethereum',
          message,
          signature: THEO.sign(message),
        })
        expect(nonce.status).toBe(404)
        expect(signIn.status).toBe(404)
        expect(signIn.setCookie).toBe(false)
        expect((await askNonce(request, 'ethereum')).status()).toBe(404)
        expect(await accountCount(executeQuery)).toBe(before)
      })

      await test.step('API-AUTH-WALLET-019: a dev session on this machine answers, a plain start does not', async () => {
        // Spawn steps: the studio as `sovrium dev` starts it, then as `sovrium start` does
        await startServerWithSchema(studioApp(), inDevMode({ mode: 'spawn' }))
        await appAddress(page)
        // The output gathers every spawned start of this test: the last line is this start's
        expect(walletStartLines(serverOutput()).at(-1)).toContain(
          'Wallet sign-in answers only on this machine until BASE_URL is set'
        )
        expect((await signInWith(request, page, INES)).response.status()).toBe(200)
        await request.post('/api/auth/sign-out', { data: {} })
        await startServerWithSchema(studioApp(), { mode: 'spawn' })
        await appAddress(page)
        expect(walletStartLines(serverOutput()).at(-1)).toContain(
          'Wallet sign-in is off until BASE_URL is set'
        )
        expect((await askNonce(request, 'ethereum')).status()).toBe(404)
      })

      await test.step('API-AUTH-WALLET-017: a relay on the same machine is not served', async () => {
        // The same plain start: no BASE_URL, no dev mode, this machine's loopback address
        const own = await appAddress(page)
        const relay = await startByteRelay(new URL(own.uri))
        const before = await accountCount(executeQuery)
        try {
          const relayed = new URL(relay.origin).host
          const nonce = await request.post(`${relay.origin}/api/auth/wallet/nonce`, {
            data: { chain: 'ethereum' },
          })
          const message = ethereumMessage(THEO, {
            domain: relayed,
            uri: `${relay.origin}/`,
            nonce: 'b8Kd3Wq6Ty1Pz9Lm',
            issuedAt: new Date().toISOString(),
          })
          const signIn = await request.post(`${relay.origin}/api/auth/sign-in/wallet`, {
            data: { chain: 'ethereum', message, signature: THEO.sign(message) },
          })
          expect(nonce.status()).toBe(404)
          expect(signIn.status()).toBe(404)
          expect(await accountCount(executeQuery)).toBe(before)
        } finally {
          await relay.close()
        }
      })

      await test.step('API-AUTH-WALLET-018: a Unix-socket listener is not served, dev mode included', async () => {
        if (process.platform === 'win32') return
        const server = await startStudioOnSocket()
        try {
          const nonce = await postOverSocket(server.socketPath, '/api/auth/wallet/nonce', {
            chain: 'ethereum',
          })
          expect(nonce, server.output()).toBe(404)
          expect(walletStartLines(server.output())).toEqual([
            expect.stringContaining('Wallet sign-in is off until BASE_URL is set'),
          ])
        } finally {
          await server.stop()
        }
      })

      await startServerWithSchema(studioApp(), inDevMode())

      await test.step('API-AUTH-WALLET-002: an Ethereum wallet signs in', async () => {
        await expectEthereumSignIn(request, page, executeQuery)
        await request.post('/api/auth/sign-out', { data: {} })
      })

      await test.step('API-AUTH-WALLET-003: a Solana wallet signs in', async () => {
        await expectSolanaSignIn(request, page, executeQuery)
        await request.post('/api/auth/sign-out', { data: {} })
      })

      await test.step('API-AUTH-WALLET-009: a small-order Solana key signs nobody in', async () => {
        const own = await appAddress(page)
        const before = await accountCount(executeQuery)
        const address = base58(IDENTITY_POINT)
        const message = solanaMessage(
          { chain: 'solana', address, sign: () => '' },
          {
            ...own,
            nonce: await issuedNonce(request, 'solana'),
            issuedAt: new Date().toISOString(),
          }
        )
        const smallOrder = await request.post('/api/auth/sign-in/wallet', {
          data: {
            chain: 'solana',
            message,
            signature: base58(Uint8Array.from([1, ...new Array<number>(63).fill(0)])),
          },
        })
        expect(smallOrder.status()).toBe(401)
        expect(await sessionUser(request)).toBeNull()
        expect(await accountCount(executeQuery)).toBe(before)
        expect(await accountsHolding(executeQuery, address)).toBe(0)
      })

      await test.step('API-AUTH-WALLET-012: a Solana message may name its cluster', async () => {
        for (const cluster of ['mainnet', 'solana:devnet']) {
          const tab = await anotherBrowser(browser, page)
          const signed = await signInWith(tab.request, page, ANA, { solanaChainId: cluster })
          expect(signed.response.status(), cluster).toBe(200)
          await tab.close()
        }
        const tab = await anotherBrowser(browser, page)
        const other = await signInWith(tab.request, page, ANA, { solanaChainId: 'polygon' })
        expect(other.response.status()).toBe(400)
        expect(await sessionUser(tab.request)).toBeNull()
        await tab.close()
      })

      await test.step('API-AUTH-WALLET-004: foreign messages are refused alike', async () => {
        await expectForeignMessagesRefused(browser, page, executeQuery)
      })

      await test.step("API-AUTH-WALLET-013: a scheme in the header must be the app's own", async () => {
        const own = await appAddress(page)
        const collector = await anotherBrowser(browser, page)
        const otherScheme = ethereumMessage(THEO, {
          ...own,
          domain: `https://${own.domain}`,
          nonce: await issuedNonce(collector.request, 'ethereum'),
          issuedAt: new Date().toISOString(),
        })
        const refused = await sendSignIn(collector.request, THEO, otherScheme)
        expect(refused.status()).toBe(401)
        expect(await sessionUser(collector.request)).toBeNull()
        const ownScheme = ethereumMessage(THEO, {
          ...own,
          domain: `http://${own.domain}`,
          nonce: await issuedNonce(collector.request, 'ethereum'),
          issuedAt: new Date().toISOString(),
        })
        expect((await sendSignIn(collector.request, THEO, ownScheme)).status()).toBe(200)
        await collector.close()
      })

      await test.step('API-AUTH-WALLET-015: a forwarded request is not served without BASE_URL', async () => {
        const own = await appAddress(page)
        const forwarder = await anotherBrowser(browser, page)
        const forwardings: readonly Record<string, string>[] = [
          { 'x-forwarded-for': '198.51.100.24' },
          { forwarded: 'for=198.51.100.24;host=collectors.atelier-lumen.example' },
        ]
        for (const headers of forwardings) {
          const nonce = await forwarder.request.post('/api/auth/wallet/nonce', {
            headers,
            data: { chain: 'ethereum' },
          })
          const message = ethereumMessage(THEO, {
            ...own,
            nonce: 'w8Kd3Rn6Tq2Lx9Vb',
            issuedAt: new Date().toISOString(),
          })
          const signIn = await forwarder.request.post('/api/auth/sign-in/wallet', {
            headers,
            data: { chain: 'ethereum', message, signature: THEO.sign(message) },
          })
          expect(nonce.status()).toBe(404)
          expect(signIn.status()).toBe(404)
        }
        expect(await sessionUser(forwarder.request)).toBeNull()
        await forwarder.close()
      })

      await test.step('API-AUTH-WALLET-005: closed sign-up answers as a bad signature', async () => {
        // The same database: Inès and Théo hold accounts from the steps above
        await startServerWithSchema(studioApp({ allowSignUp: false }), inDevMode())
        await appAddress(page)
        const before = await accountCount(executeQuery)
        const stranger = ethereumWallet(
          'c87509a1c067bbde78beb793e6fa76530b6382a4c0241e5e4a9ec0a0f44dc0d3'
        )
        const visitor = await anotherBrowser(browser, page)
        const unknown = await refusalOf(
          (await signInWith(visitor.request, page, stranger)).response
        )
        const own = await appAddress(page)
        const forged = ethereumMessage(stranger, {
          ...own,
          nonce: await issuedNonce(visitor.request, 'ethereum'),
          issuedAt: new Date().toISOString(),
        })
        expect(unknown).toEqual(
          await refusalOf(await sendSignIn(visitor.request, stranger, forged, INES.sign(forged)))
        )
        expect(await accountCount(executeQuery)).toBe(before)
        expect((await signInWith(visitor.request, page, INES)).response.status()).toBe(200)
        await visitor.close()
      })

      await test.step('API-AUTH-WALLET-010: a listed chain id above 2^31 is kept', async () => {
        // A reboot step: the studio also accepts a chain whose id is 11297108109
        await startServerWithSchema(
          studioApp({ ethereumChainIds: [1, 11_297_108_109] }),
          inDevMode({ freshDatabase: true })
        )
        await appAddress(page)
        const ines = await anotherBrowser(browser, page)
        const large = await signInWith(ines.request, page, INES, { chainId: 11_297_108_109 })
        expect(large.response.status()).toBe(200)
        const user = await sessionUser(ines.request)
        expect((await walletChainIds(executeQuery, user!.id)).map(Number)).toEqual([11_297_108_109])
        await ines.close()
        const before = await accountCount(executeQuery)
        const theo = await anotherBrowser(browser, page)
        const unlisted = await signInWith(theo.request, page, THEO, { chainId: 3_000_000_000 })
        expect(unlisted.response.status()).toBe(401)
        expect(await accountCount(executeQuery)).toBe(before)
        expect(await accountsHolding(executeQuery, THEO.address)).toBe(0)
        const mainnet = await signInWith(theo.request, page, THEO, { chainId: 1 })
        expect(mainnet.response.status()).toBe(200)
        await theo.close()
      })

      await test.step('API-AUTH-WALLET-011: first sign-ins of one address at once make one account', async () => {
        const own = await appAddress(page)
        const newcomer = ethereumWallet(
          'c87509a1c067bbde78beb793e6fa76530b6382a4c0241e5e4a9ec0a0f44dc0d3'
        )
        const tabs = await Promise.all(
          Array.from({ length: 5 }, () => anotherBrowser(browser, page))
        )
        const messages = await Promise.all(
          tabs.map(async (tab) =>
            ethereumMessage(newcomer, {
              ...own,
              nonce: await issuedNonce(tab.request, 'ethereum'),
              issuedAt: new Date().toISOString(),
            })
          )
        )
        const statuses = (
          await Promise.all(
            tabs.map((tab, index) => sendSignIn(tab.request, newcomer, messages[index] ?? ''))
          )
        ).map((answer) => answer.status())
        expect(
          statuses.every((status) => status === 200 || status === 401),
          String(statuses)
        ).toBe(true)
        expect(statuses).toContain(200)
        expect(await accountsHolding(executeQuery, newcomer.address)).toBe(1)
        await Promise.all(tabs.map((tab) => tab.close()))
      })

      await test.step('API-AUTH-WALLET-007: no wallet strategy, no wallet routes', async () => {
        await startServerWithSchema(studioApp({ chains: ['ethereum'] }), inDevMode())
        expect((await askNonce(request, 'solana')).status()).toBe(404)
        await startServerWithSchema(studioApp({ withWallet: false }), inDevMode())
        expect((await askNonce(request, 'ethereum')).status()).toBe(404)
      })

      await test.step('API-AUTH-WALLET-016: a sign-up automation reads no address', async () => {
        // A reboot step: the studio with a sign-up automation, on a fresh database
        const studio = studioApp()
        await startServerWithSchema(
          {
            ...studio,
            tables: [
              ...studio.tables,
              {
                id: 2,
                name: 'member_log',
                fields: [{ id: 1, name: 'member_email', type: 'single-line-text' as const }],
              },
            ],
            automations: [
              {
                name: 'log-new-member',
                trigger: { type: 'auth' as const, events: ['signUp' as const] },
                actions: [
                  {
                    name: 'logMember',
                    type: 'record' as const,
                    operator: 'create' as const,
                    props: {
                      table: 'member_log',
                      data: { member_email: '[{{trigger.data.user.email}}]' },
                    },
                  },
                ],
              },
            ],
          },
          inDevMode({ freshDatabase: true })
        )
        await appAddress(page)
        expect((await signInWith(page.request, page, INES)).response.status()).toBe(200)
        await expect
          .poll(async () => (await executeQuery('SELECT member_email FROM member_log')).rows)
          .toEqual([{ member_email: '[]' }])
      })

      await test.step('API-AUTH-WALLET-020: with BASE_URL, served at that origin', async () => {
        // A spawn step: the studio at its public address, listening on every address
        const publicOrigin = 'https://collectors.atelier-lumen.example'
        await startServerWithSchema(studioApp(), {
          mode: 'spawn',
          freshDatabase: true,
          env: { BASE_URL: publicOrigin, SOVRIUM_BIND_HOST: '0.0.0.0' },
        })
        await appAddress(page)
        const asTheStudio = { origin: publicOrigin }
        const nonce = await page.request.post('/api/auth/wallet/nonce', {
          headers: asTheStudio,
          data: { chain: 'ethereum' },
        })
        const message = ethereumMessage(THEO, {
          domain: new URL(publicOrigin).host,
          uri: `${publicOrigin}/`,
          nonce: ((await nonce.json()) as { readonly nonce: string }).nonce,
          issuedAt: new Date().toISOString(),
        })
        const signIn = await page.request.post('/api/auth/sign-in/wallet', {
          headers: asTheStudio,
          data: { chain: 'ethereum', message, signature: THEO.sign(message) },
        })
        expect(signIn.status()).toBe(200)
      })

      await test.step('API-AUTH-WALLET-006: the rate ceiling holds', async () => {
        // A reboot step: a fresh server starts with no sign-in counted
        await startServerWithSchema(
          studioApp(),
          inDevMode({ freshDatabase: true, rateLimitWindowSeconds: 3600 })
        )
        const own = await appAddress(page)
        for (let attempt = 1; attempt <= 20; attempt += 1) {
          const message = ethereumMessage(THEO, {
            ...own,
            nonce: await issuedNonce(request, 'ethereum'),
            issuedAt: new Date().toISOString(),
          })
          expect((await sendSignIn(request, THEO, message, INES.sign(message))).status()).toBe(401)
        }
        const message = ethereumMessage(THEO, {
          ...own,
          nonce: 'm4Rk8Qz2Tn6WvYp3',
          issuedAt: new Date().toISOString(),
        })
        expect((await sendSignIn(request, THEO, message)).status()).toBe(429)
      })
    }
  )
})
