/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createSign, generateKeyPairSync, randomUUID, type KeyObject } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { inflateRawSync } from 'node:zlib'

/**
 * A local SAML 2.0 identity provider for the single sign-on specs, built on
 * samlify — the library the server under test uses as service provider.
 *
 * Runs IN the Playwright worker on an ephemeral `127.0.0.1` port; no network,
 * no third-party tenant. Its signing key and X.509 certificate are generated
 * per instance (nothing is committed), and the certificate is what the spec
 * writes into the app's `auth.sso[].saml.cert`.
 *
 * - `GET /sso` — the HTTP-Redirect single sign-on endpoint. It inflates the
 *   `SAMLRequest`, reads the request `ID`, the service provider `Issuer` and
 *   its `AssertionConsumerServiceURL`, and answers an auto-submitting HTML form
 *   that POSTs a signed `SAMLResponse` (and the `RelayState`) to that ACS URL
 *   as the CURRENT user (see {@link LocalSamlIdp.signInAs}).
 *
 * `signWithForeignKey(true)` signs the assertion with a key the published
 * certificate does not match — the shape of a forged response.
 *
 * samlify is resolved at runtime through a variable specifier: it is a dependency of
 * the server's SSO support rather than of the spec suite.
 */
export interface SamlUser {
  readonly email: string
  readonly firstName: string
  readonly lastName: string
  /** Extra attributes, single- or multi-valued (`memberOf`, `department`…). */
  readonly attributes?: Readonly<Record<string, string | readonly string[]>>
}

export interface LocalSamlIdp {
  /** The identity provider entity id (its Issuer). */
  readonly entityId: string
  /** The HTTP-Redirect single sign-on URL — the app's `saml.entryPoint`. */
  readonly entryPoint: string
  /** The signing certificate, PEM — the app's `saml.cert`. */
  readonly certificate: string
  /** Every `SAMLRequest` received so far, inflated. */
  readonly authnRequests: readonly string[]
  /** Answer the next sign-in as this user. */
  signInAs(user: SamlUser): void
  /** Sign assertions with a key the published certificate does not match. */
  signWithForeignKey(enabled: boolean): void
  close(): Promise<void>
}

// ---------------------------------------------------------------------------
// A self-signed X.509 certificate, DER-encoded by hand (no dependency).
// ---------------------------------------------------------------------------

const derLength = (length: number): Buffer => {
  if (length < 0x80) return Buffer.from([length])
  const bytes: number[] = []
  let rest = length
  while (rest > 0) {
    bytes.unshift(rest & 0xff)
    rest >>= 8
  }
  return Buffer.from([0x80 | bytes.length, ...bytes])
}

const tlv = (tag: number, content: Buffer): Buffer =>
  Buffer.concat([Buffer.from([tag]), derLength(content.length), content])

const sequence = (...parts: readonly Buffer[]): Buffer => tlv(0x30, Buffer.concat(parts))

/**
 * A DER INTEGER of the unsigned number `value` holds, in the fewest bytes, as DER
 * requires: a leading zero byte is written only before a byte whose high bit is set.
 * One left in front of a random serial makes the certificate `INVALID_INTEGER`.
 */
export const derInteger = (value: Buffer): Buffer => {
  const first = value.findIndex((byte) => byte !== 0)
  const digits = first === -1 ? Buffer.from([0]) : value.subarray(first)
  return tlv(0x02, (digits[0] ?? 0) & 0x80 ? Buffer.concat([Buffer.from([0]), digits]) : digits)
}

const derOid = (oid: string): Buffer => {
  const [first = 0, second = 0, ...rest] = oid.split('.').map(Number)
  const body = rest.flatMap((arc) => {
    const out: number[] = [arc & 0x7f]
    let value = arc >> 7
    while (value > 0) {
      out.unshift((value & 0x7f) | 0x80)
      value >>= 7
    }
    return out
  })
  return tlv(0x06, Buffer.from([first * 40 + second, ...body]))
}

const pad = (n: number): string => String(n).padStart(2, '0')

const utcTime = (date: Date): Buffer => {
  const text = `${pad(date.getUTCFullYear() % 100)}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  return tlv(0x17, Buffer.from(text, 'ascii'))
}

const commonName = (cn: string): Buffer =>
  sequence(tlv(0x31, sequence(derOid('2.5.4.3'), tlv(0x0c, Buffer.from(cn, 'utf-8')))))

/** A PEM self-signed certificate for `publicKey`, valid one day either side of now. */
export const selfSignedCertificatePem = (
  privateKey: KeyObject,
  publicKey: KeyObject,
  cn: string,
  serial: Buffer = Buffer.from(randomUUID().replace(/-/g, '').slice(0, 16), 'hex')
): string => {
  const algorithm = sequence(derOid('1.2.840.113549.1.1.11'), Buffer.from([0x05, 0x00]))
  const now = Date.now()
  const tbs = sequence(
    tlv(0xa0, derInteger(Buffer.from([2]))),
    derInteger(serial),
    algorithm,
    commonName(cn),
    sequence(utcTime(new Date(now - 86_400_000)), utcTime(new Date(now + 86_400_000))),
    commonName(cn),
    publicKey.export({ type: 'spki', format: 'der' })
  )
  const signature = createSign('sha256').update(tbs).sign(privateKey)
  const der = sequence(tbs, algorithm, tlv(0x03, Buffer.concat([Buffer.from([0]), signature])))
  const body = der.toString('base64').replace(/(.{64})/g, '$1\n')
  return `-----BEGIN CERTIFICATE-----\n${body}\n-----END CERTIFICATE-----\n`
}

// ---------------------------------------------------------------------------
// samlify, resolved at runtime.
// ---------------------------------------------------------------------------

/** The slice of samlify this fixture calls. */
interface Samlify {
  readonly setSchemaValidator: (validator: { validate: () => Promise<string> }) => void
  readonly IdentityProvider: (settings: Record<string, unknown>) => SamlifyIdp
  readonly ServiceProvider: (settings: Record<string, unknown>) => unknown
  readonly SamlLib: {
    readonly replaceTagsByValue: (template: string, values: Record<string, string>) => string
  }
}

/** samlify's `createLoginResponse` signature, as one tuple (it is an external API). */
type CreateLoginResponseArgs = readonly [
  sp: unknown,
  requestInfo: Record<string, unknown>,
  binding: string,
  user: Record<string, unknown>,
  customTagReplacement: (template: string) => { id: string; context: string },
]

interface SamlifyIdp {
  readonly createLoginResponse: (...args: CreateLoginResponseArgs) => Promise<{ context: string }>
}

const SAMLIFY_SPECIFIER = 'samlify'
const POST_BINDING = 'urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST'
const REDIRECT_BINDING = 'urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect'
const EMAIL_FORMAT = 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress'
const BASIC_FORMAT = 'urn:oasis:names:tc:SAML:2.0:attrname-format:basic'

const LOGIN_RESPONSE_TEMPLATE =
  '<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="{ID}" Version="2.0" IssueInstant="{IssueInstant}" Destination="{Destination}" InResponseTo="{InResponseTo}"><saml:Issuer>{Issuer}</saml:Issuer><samlp:Status><samlp:StatusCode Value="{StatusCode}"/></samlp:Status><saml:Assertion ID="{AssertionID}" Version="2.0" IssueInstant="{IssueInstant}" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"><saml:Issuer>{Issuer}</saml:Issuer><saml:Subject><saml:NameID Format="{NameIDFormat}">{NameID}</saml:NameID><saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer"><saml:SubjectConfirmationData NotOnOrAfter="{SubjectConfirmationDataNotOnOrAfter}" Recipient="{SubjectRecipient}" InResponseTo="{InResponseTo}"/></saml:SubjectConfirmation></saml:Subject><saml:Conditions NotBefore="{ConditionsNotBefore}" NotOnOrAfter="{ConditionsNotOnOrAfter}"><saml:AudienceRestriction><saml:Audience>{Audience}</saml:Audience></saml:AudienceRestriction></saml:Conditions>{AttributeStatement}</saml:Assertion></samlp:Response>'

/** The attribute a template tag is filled from: `memberOf` → `attrMemberOf`. */
const attrTag = (name: string): string => `attr${name.charAt(0).toUpperCase()}${name.slice(1)}`

const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

/** Inflate an HTTP-Redirect `SAMLRequest` and read the three values the response needs. */
const readAuthnRequest = (
  encoded: string
): { readonly xml: string; readonly id: string; readonly issuer: string; readonly acs: string } => {
  const xml = inflateRawSync(Buffer.from(encoded, 'base64')).toString('utf-8')
  const id = /\sID="([^"]+)"/.exec(xml)?.[1] ?? ''
  const acs = /AssertionConsumerServiceURL="([^"]+)"/.exec(xml)?.[1] ?? ''
  const issuer = /<(?:saml2?:)?Issuer[^>]*>([^<]+)</.exec(xml)?.[1] ?? ''
  return { xml, id, issuer, acs }
}

const pem = (key: KeyObject): string => key.export({ type: 'pkcs8', format: 'pem' }).toString()

/** Start a local SAML identity provider. Close it in a `finally`. */
export async function createLocalSamlIdp(): Promise<LocalSamlIdp> {
  const saml = (await import(SAMLIFY_SPECIFIER)) as Samlify
  saml.setSchemaValidator({ validate: () => Promise.resolve('skipped') })

  const signing = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const foreign = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const certificate = selfSignedCertificatePem(signing.privateKey, signing.publicKey, 'spec-idp')
  const foreignCertificate = selfSignedCertificatePem(
    foreign.privateKey,
    foreign.publicKey,
    'spec-idp'
  )

  const authnRequests: string[] = []
  const state: { user?: SamlUser; foreign: boolean; base: string } = { foreign: false, base: '' }

  const identityProvider = (attributeNames: readonly string[]) =>
    saml.IdentityProvider({
      entityID: `${state.base}/metadata`,
      privateKey: pem(state.foreign ? foreign.privateKey : signing.privateKey),
      signingCert: state.foreign ? foreignCertificate : certificate,
      isAssertionEncrypted: false,
      nameIDFormat: [EMAIL_FORMAT],
      singleSignOnService: [{ Binding: REDIRECT_BINDING, Location: `${state.base}/sso` }],
      loginResponseTemplate: {
        context: LOGIN_RESPONSE_TEMPLATE,
        attributes: attributeNames.map((name) => ({
          name,
          valueTag: name,
          nameFormat: BASIC_FORMAT,
          valueXsiType: 'xs:string',
        })),
      },
    })

  const respond = async (res: ServerResponse, query: URLSearchParams): Promise<void> => {
    const user = state.user
    const encoded = query.get('SAMLRequest')
    if (user === undefined || encoded === null) {
      res.writeHead(400, { 'content-type': 'text/plain' })
      res.end('no current user or no SAMLRequest')
      return
    }
    const request = readAuthnRequest(encoded)
    authnRequests.push(request.xml)
    const attributes: Record<string, string> = {
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      ...Object.fromEntries(
        Object.entries(user.attributes ?? {}).map(([name, value]) => [
          name,
          typeof value === 'string' ? value : value.join(','),
        ])
      ),
    }
    const idp = identityProvider(Object.keys(attributes))
    const sp = saml.ServiceProvider({
      entityID: request.issuer,
      assertionConsumerService: [{ Binding: POST_BINDING, Location: request.acs }],
      wantAssertionsSigned: true,
    })
    const now = new Date()
    const later = new Date(now.getTime() + 5 * 60 * 1000)
    const { context } = await idp.createLoginResponse(
      sp,
      { extract: { request: { id: request.id } } },
      'post',
      attributes,
      (template) => {
        const id = `_${randomUUID()}`
        return {
          id,
          context: saml.SamlLib.replaceTagsByValue(template, {
            ID: id,
            AssertionID: `_${randomUUID()}`,
            Destination: request.acs,
            Audience: request.issuer,
            EntityID: request.issuer,
            SubjectRecipient: request.acs,
            Issuer: `${state.base}/metadata`,
            IssueInstant: now.toISOString(),
            AssertionConsumerServiceURL: request.acs,
            StatusCode: 'urn:oasis:names:tc:SAML:2.0:status:Success',
            ConditionsNotBefore: now.toISOString(),
            ConditionsNotOnOrAfter: later.toISOString(),
            SubjectConfirmationDataNotOnOrAfter: later.toISOString(),
            NameIDFormat: EMAIL_FORMAT,
            NameID: user.email,
            InResponseTo: request.id,
            AuthnStatement: '',
            ...Object.fromEntries(
              Object.entries(attributes).map(([name, value]) => [attrTag(name), value])
            ),
          }),
        }
      }
    )
    const relayState = query.get('RelayState') ?? ''
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(
      `<!doctype html><html><body><form id="saml" method="post" action="${escapeHtml(request.acs)}">` +
        `<input type="hidden" name="SAMLResponse" value="${escapeHtml(context)}">` +
        `<input type="hidden" name="RelayState" value="${escapeHtml(relayState)}">` +
        `<button type="submit">Continue</button></form>` +
        `<script>document.getElementById('saml').submit()</script></body></html>`
    )
  }

  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', state.base)
    if (url.pathname === '/sso') {
      void respond(res, url.searchParams).catch((error: unknown) => {
        res.writeHead(500, { 'content-type': 'text/plain' })
        res.end(error instanceof Error ? error.message : String(error))
      })
      return
    }
    res.writeHead(404)
    res.end()
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  state.base = `http://127.0.0.1:${String(port)}`

  return {
    entityId: `${state.base}/metadata`,
    entryPoint: `${state.base}/sso`,
    certificate,
    authnRequests,
    signInAs: (user) => {
      state.user = user
    },
    signWithForeignKey: (enabled) => {
      state.foreign = enabled
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}
