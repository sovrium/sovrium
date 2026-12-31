/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash, generateKeyPairSync, randomUUID, type KeyObject } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { SignJWT, exportJWK } from 'jose'

/**
 * A local OpenID Connect identity provider for the single sign-on specs.
 *
 * Runs IN the Playwright worker on an ephemeral `127.0.0.1` port, so the specs
 * need no network and no third-party credentials. It implements the slice of
 * OpenID Connect a relying party exercises on an authorization-code sign-in:
 *
 * - `GET  /.well-known/openid-configuration` — discovery
 * - `GET  /jwks`                             — the public signing key
 * - `GET  /authorize`                        — auto-consents as the CURRENT user
 *   (see {@link LocalOidcProvider.signInAs}) and 302s back with `code` + `state`
 * - `POST /token`                            — checks the client secret (basic or
 *   post) and the PKCE verifier, then answers an RS256 ID token
 * - `GET  /userinfo`                         — the current user's claims
 *
 * Nothing is consented interactively: the browser passes through `/authorize`
 * and lands back on the relying party, exactly as a provider with an active
 * session behaves. A spec chooses who the provider vouches for with
 * `signInAs(...)` before it starts the flow.
 *
 * `signIdTokensWithForeignKey(true)` signs the ID token with a key the JWKS does
 * NOT publish — the shape of a forged or tampered token — so a spec can assert
 * the relying party refuses it.
 *
 * `issueIdentityOnlyIdTokens(true)` strips every scope claim (`email`,
 * `email_verified`, `name`, `picture`, any extra claim) from the ID token, which
 * then carries only `iss`, `sub`, `aud`, `iat`, `exp` and the `nonce` when one
 * was sent — the shape Sovrium's own OpenID provider issues, where the scope
 * claims are served at UserInfo only. UserInfo keeps answering the full claims.
 *
 * `answerUserinfoAs(user)` makes UserInfo answer these claims (a different
 * `sub` included) for any valid access token, while the ID token still names
 * the user given to `signInAs`, so a spec can assert the relying party refuses a
 * UserInfo subject that differs from the verified ID token's. `undefined`
 * restores the normal answer.
 *
 * `layout: 'sovrium-cloud'` serves the same provider the way a Sovrium Cloud
 * (a Sovrium app's own OAuth server) lays it out: the issuer carries the
 * `/api/auth` base path, and the endpoints are `<issuer>/oauth2/authorize`,
 * `<issuer>/oauth2/token`, `<issuer>/oauth2/userinfo` and `<issuer>/jwks`. It
 * stands in for cloud.sovrium.com in the platform sign-in specs.
 *
 * The relying party fetches discovery, keys and tokens from a loopback address,
 * which an identity-provider client refuses by default as an SSRF guard; the
 * server under test has to trust the configured issuer's origin.
 */
export interface OidcUserClaims {
  readonly sub: string
  readonly email: string
  readonly name: string
  readonly email_verified?: boolean
  /** Any extra claim — `groups`, `department`… — carried in the ID token and userinfo. */
  readonly [claim: string]: unknown
}

/** One request the provider received, for assertions on the flow. */
export interface OidcProviderRequest {
  readonly method: string
  readonly path: string
  readonly query: Readonly<Record<string, string>>
}

/** Where the endpoints live: a generic provider's, or a Sovrium Cloud's. */
export type OidcProviderLayout = 'standard' | 'sovrium-cloud'

/** The issuer path and the endpoint paths of each layout, below the origin. */
const LAYOUTS: Readonly<
  Record<
    OidcProviderLayout,
    {
      readonly base: string
      readonly authorize: string
      readonly token: string
      readonly userinfo: string
      readonly jwks: string
    }
  >
> = {
  standard: {
    base: '',
    authorize: '/authorize',
    token: '/token',
    userinfo: '/userinfo',
    jwks: '/jwks',
  },
  'sovrium-cloud': {
    base: '/api/auth',
    authorize: '/oauth2/authorize',
    token: '/oauth2/token',
    userinfo: '/oauth2/userinfo',
    jwks: '/jwks',
  },
}

export interface LocalOidcProvider {
  /** The issuer URL: `http://127.0.0.1:<port>`, plus `/api/auth` for the `sovrium-cloud` layout. */
  readonly issuer: string
  /** The client id the provider accepts. */
  readonly clientId: string
  /** The client secret the provider accepts. */
  readonly clientSecret: string
  /** Every request received so far, in order. */
  readonly requests: readonly OidcProviderRequest[]
  /** Vouch for this user on the next `/authorize`. */
  signInAs(user: OidcUserClaims): void
  /** Sign ID tokens with a key the JWKS does not publish. */
  signIdTokensWithForeignKey(enabled: boolean): void
  /** Issue ID tokens carrying only the identity claims; the scope claims stay at UserInfo. */
  issueIdentityOnlyIdTokens(enabled: boolean): void
  /** Answer UserInfo with these claims for any valid access token; `undefined` restores normal. */
  answerUserinfoAs(user: OidcUserClaims | undefined): void
  /** Stop listening. */
  close(): Promise<void>
}

interface PendingCode {
  readonly user: OidcUserClaims
  readonly nonce?: string
  readonly redirectUri: string
  readonly codeChallenge?: string
}

const readBody = (req: IncomingMessage): Promise<string> =>
  new Promise((resolve) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')))
  })

const json = (res: ServerResponse, status: number, body: unknown): void => {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

/** `base64url(sha256(verifier))`, the S256 code challenge. */
const s256 = (verifier: string): string => createHash('sha256').update(verifier).digest('base64url')

/** The client credentials from a basic header or a form body. */
const clientCredentials = (
  req: IncomingMessage,
  form: URLSearchParams
): { readonly id?: string; readonly secret?: string } => {
  const header = req.headers.authorization
  if (header?.startsWith('Basic ')) {
    const [id, secret] = Buffer.from(header.slice(6), 'base64')
      .toString('utf-8')
      .split(':')
      .map((part) => decodeURIComponent(part))
    return { id, secret }
  }
  return { id: form.get('client_id') ?? undefined, secret: form.get('client_secret') ?? undefined }
}

/**
 * Start a local OpenID Connect provider. Close it in a `finally` (or an
 * `afterEach`) — it holds a port.
 */
export async function createLocalOidcProvider(options?: {
  readonly clientId?: string
  readonly clientSecret?: string
  readonly layout?: OidcProviderLayout
}): Promise<LocalOidcProvider> {
  const layout = LAYOUTS[options?.layout ?? 'standard']
  const clientId = options?.clientId ?? 'sovrium-spec-client'
  const clientSecret = options?.clientSecret ?? 'spec-oidc-client-secret-7f3a'
  const kid = `spec-${randomUUID().slice(0, 8)}`
  const signing = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const foreign = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const publicJwk = { ...(await exportJWK(signing.publicKey)), kid, alg: 'RS256', use: 'sig' }

  const requests: OidcProviderRequest[] = []
  const codes = new Map<string, PendingCode>()
  const accessTokens = new Map<string, OidcUserClaims>()
  const state: {
    user?: OidcUserClaims
    userinfoOverride?: OidcUserClaims
    foreignKey: boolean
    identityOnly: boolean
    issuer: string
  } = {
    foreignKey: false,
    identityOnly: false,
    issuer: '',
  }

  const signIdToken = (pending: PendingCode): Promise<string> => {
    const key: KeyObject = state.foreignKey ? foreign.privateKey : signing.privateKey
    const { sub, ...claims } = pending.user
    const scopeClaims = state.identityOnly ? {} : { email_verified: true, ...claims }
    return new SignJWT({
      ...scopeClaims,
      ...(pending.nonce === undefined ? {} : { nonce: pending.nonce }),
    })
      .setProtectedHeader({ alg: 'RS256', kid })
      .setIssuer(state.issuer)
      .setAudience(clientId)
      .setSubject(sub)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(key)
  }

  const handleAuthorize = (res: ServerResponse, query: URLSearchParams): void => {
    const redirectUri = query.get('redirect_uri')
    if (query.get('client_id') !== clientId || redirectUri === null) {
      json(res, 400, { error: 'invalid_request' })
      return
    }
    const target = new URL(redirectUri)
    if (state.user === undefined) {
      target.searchParams.set('error', 'login_required')
    } else {
      const code = randomUUID()
      codes.set(code, {
        user: state.user,
        nonce: query.get('nonce') ?? undefined,
        redirectUri,
        codeChallenge: query.get('code_challenge') ?? undefined,
      })
      target.searchParams.set('code', code)
    }
    const callerState = query.get('state')
    if (callerState !== null) target.searchParams.set('state', callerState)
    res.writeHead(302, { location: target.toString() })
    res.end()
  }

  const handleToken = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const form = new URLSearchParams(await readBody(req))
    const client = clientCredentials(req, form)
    if (client.id !== clientId || client.secret !== clientSecret) {
      json(res, 401, { error: 'invalid_client' })
      return
    }
    const pending = codes.get(form.get('code') ?? '')
    codes.delete(form.get('code') ?? '')
    if (
      form.get('grant_type') !== 'authorization_code' ||
      pending === undefined ||
      pending.redirectUri !== form.get('redirect_uri')
    ) {
      json(res, 400, { error: 'invalid_grant' })
      return
    }
    const verifier = form.get('code_verifier')
    if (
      pending.codeChallenge !== undefined &&
      (verifier === null || s256(verifier) !== pending.codeChallenge)
    ) {
      json(res, 400, { error: 'invalid_grant', error_description: 'PKCE verification failed' })
      return
    }
    const accessToken = randomUUID()
    accessTokens.set(accessToken, pending.user)
    json(res, 200, {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: 300,
      scope: 'openid email profile',
      id_token: await signIdToken(pending),
    })
  }

  const handleUserinfo = (req: IncomingMessage, res: ServerResponse): void => {
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '') ?? ''
    const user = accessTokens.get(token)
    if (user === undefined) {
      json(res, 401, { error: 'invalid_token' })
      return
    }
    json(res, 200, { email_verified: true, ...(state.userinfoOverride ?? user) })
  }

  const discovery = () => ({
    issuer: state.issuer,
    authorization_endpoint: `${state.issuer}${layout.authorize}`,
    token_endpoint: `${state.issuer}${layout.token}`,
    userinfo_endpoint: `${state.issuer}${layout.userinfo}`,
    jwks_uri: `${state.issuer}${layout.jwks}`,
    response_types_supported: ['code'],
    subject_types_supported: ['public'],
    id_token_signing_alg_values_supported: ['RS256'],
    scopes_supported: ['openid', 'email', 'profile', 'groups'],
    token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post'],
    code_challenge_methods_supported: ['S256'],
    grant_types_supported: ['authorization_code'],
    claims_supported: ['sub', 'email', 'email_verified', 'name', 'groups'],
  })

  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', state.issuer)
    requests.push({
      method: req.method ?? 'GET',
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
    })
    const path = url.pathname.startsWith(layout.base)
      ? url.pathname.slice(layout.base.length)
      : url.pathname
    if (path === '/.well-known/openid-configuration') return json(res, 200, discovery())
    if (path === layout.jwks) return json(res, 200, { keys: [publicJwk] })
    if (path === layout.authorize) return handleAuthorize(res, url.searchParams)
    if (path === layout.token && req.method === 'POST') {
      void handleToken(req, res)
      return undefined
    }
    if (path === layout.userinfo) return handleUserinfo(req, res)
    return json(res, 404, { error: 'not_found' })
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  state.issuer = `http://127.0.0.1:${String(port)}${layout.base}`

  return {
    issuer: state.issuer,
    clientId,
    clientSecret,
    requests,
    signInAs: (user) => {
      state.user = user
    },
    signIdTokensWithForeignKey: (enabled) => {
      state.foreignKey = enabled
    },
    issueIdentityOnlyIdTokens: (enabled) => {
      state.identityOnly = enabled
    },
    answerUserinfoAs: (user) => {
      state.userinfoOverride = user
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}
