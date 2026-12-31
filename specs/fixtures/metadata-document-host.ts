/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An HTTPS host serving OAuth Client ID Metadata Documents, reachable and
 * trusted by a spawned server under test.
 *
 * WHY
 * ---
 * A client that identifies itself by a metadata document (CIMD) uses an https
 * URL as its `client_id`; the app fetches the JSON at that URL through its
 * guarded egress (`src/infrastructure/egress/host-resolution.ts`): the name is
 * resolved and judged, the request is PINNED to the checked address, and the
 * name travels as `Host` and as the TLS server name the certificate is verified
 * against. A spec therefore needs three things from its environment, and this
 * fixture hands all three back as {@link MetadataDocumentHost.serverEnv}:
 *
 * - `SOVRIUM_TEST_RESOLVE_HOST=<name>=127.0.0.1` — the guard resolves the test
 *   name to loopback without asking the machine's resolver. The product honours
 *   it only while the deployment's address (`BASE_URL`, else the bind host) is
 *   loopback, which the server fixture already pins (`PINNED_LOOPBACK_BIND_ENV`).
 * - `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS=<name>:<port>` — that one name and
 *   port may reach a private address; nothing else is lifted. The global
 *   private-outbound opt-out is deliberately NOT set.
 * - `NODE_EXTRA_CA_CERTS=<dir>/ca.pem` — the per-run CA that signed the host's
 *   leaf certificate (`subjectAltName dNSName=<name>`, `serverAuth`).
 *
 * TRUST -------------------------------------- A `bun` process started with
 * `NODE_EXTRA_CA_CERTS` trusts this CA for `fetch` to the pinned IP with `tls.serverName`, from
 * source AND as a `bun build --compile` binary (CI sets `SOVRIUM_E2E_BINARY`); the hostname is
 * still verified (another `serverName` fails `ERR_TLS_CERT_ALTNAME_INVALID`). Bun reads the
 * variable ONCE, at process start: setting it on `process.env` of a running process changes
 * nothing (`UNABLE_TO_VERIFY_LEAF_SIGNATURE`).
 *
 * THEREFORE THE SERVER UNDER TEST MUST BE SPAWNED. Pass `serverEnv` through
 * `startServerWithSchema(schema, { env: { ...served.serverEnv } })` in a file on
 * the default `serverMode: 'spawn'`, or boot that call with `mode: 'spawn'` in
 * an in-process file: an in-process server runs in the Playwright worker, which
 * started without the CA, and every document fetch fails as untrusted.
 *
 * No product code reads a test CA: trust comes from the runtime's own
 * variable, so the egress keeps verifying certificates exactly as it does in
 * production.
 *
 * KEYS
 * ----
 * The CA and the leaf are minted per call (ECDSA P-256, `@peculiar/asn1-x509`
 * and `node:crypto`, as `./esign-pki` does: no `openssl` binary). The CA
 * certificate is the only file written, in a fresh temp directory removed by
 * `close()`; no private key ever touches the disk, and none is committed.
 *
 * @example
 * ```ts
 * const served = await startMetadataDocumentHost('claude-client.test', {
 *   '/oauth/metadata': { document: (ownUrl) => ({ client_id: ownUrl, client_name: 'Claude' }) },
 * })
 * try {
 *   await startServerWithSchema(app, { env: { MCP_ENABLED: 'true', ...served.serverEnv } })
 *   // … name served.url('/oauth/metadata') as the client id …
 *   expect(served.fetches('/oauth/metadata')).toBe(1)
 * } finally {
 *   await served.close()
 * }
 * ```
 */

import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AsnConvert, OctetString } from '@peculiar/asn1-schema'
import {
  AlgorithmIdentifier,
  AttributeTypeAndValue,
  AttributeValue,
  BasicConstraints,
  Certificate,
  ExtendedKeyUsage,
  Extension,
  Extensions,
  GeneralName,
  KeyUsage,
  KeyUsageFlags,
  Name,
  RelativeDistinguishedName,
  SubjectAlternativeName,
  SubjectPublicKeyInfo,
  TBSCertificate,
  Validity,
  Version,
  id_ce_basicConstraints,
  id_ce_extKeyUsage,
  id_ce_keyUsage,
  id_ce_subjectAltName,
  id_kp_serverAuth,
} from '@peculiar/asn1-x509'
import { OID, randomPositiveInteger, toArrayBuffer } from './esign-pki'
import type { AddressInfo } from 'node:net'

/**
 * One answer the host gives at a path. `document` receives the address it is
 * served from (`url(path)`), so a document can name itself as its `client_id`
 * whatever port the host was given. `redirectTo` answers `302` with that
 * `Location`, a path being made absolute on this host.
 */
export type MetadataRoute =
  | { readonly document: (ownUrl: string) => unknown }
  | { readonly json: unknown }
  | { readonly body: string; readonly contentType: string }
  | { readonly redirectTo: string }

/**
 * An HTTPS host serving metadata documents, as the server under test reaches it.
 *
 * - `url(path)` is `https://<hostname>:<port><path>`, the address a client id names.
 * - `serverEnv` is what the SPAWNED server under test must boot with to reach
 *   and trust this host, and nothing more: the test resolver hint, the one
 *   listed private host and port, and the extra CA. The private-outbound
 *   opt-out is NOT in it.
 * - `fetches(path)` counts the requests the host received at `path` (query
 *   string ignored), unknown paths included.
 * - `close()` stops the host and removes the CA file; calling it twice is harmless.
 */
export interface MetadataDocumentHost {
  readonly hostname: string
  readonly port: number
  readonly url: (path: string) => string
  readonly serverEnv: Readonly<Record<string, string>>
  readonly fetches: (path: string) => number
  readonly close: () => Promise<void>
}

const ECDSA_WITH_SHA256 = '1.2.840.10045.4.3.2'

const commonName = (value: string): Name =>
  new Name([
    new RelativeDistinguishedName([
      new AttributeTypeAndValue({
        type: OID.commonName,
        value: new AttributeValue({ utf8String: value }),
      }),
    ]),
  ])

const extension = (extnID: string, critical: boolean, value: unknown): Extension =>
  new Extension({ extnID, critical, extnValue: new OctetString(AsnConvert.serialize(value)) })

const toPem = (der: Uint8Array): string => {
  const lines =
    Buffer.from(der)
      .toString('base64')
      .match(/.{1,64}/g) ?? []
  return `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----\n`
}

/** A certificate for `subjectKey`, signed by `issuerKey`; a CA when `dnsName` is absent. */
const issueCertificate = (input: {
  readonly subject: string
  readonly issuer: string
  readonly subjectKey: KeyObject
  readonly issuerKey: KeyObject
  readonly dnsName?: string
}): string => {
  const isAuthority = input.dnsName === undefined
  const now = Date.now()
  const tbsCertificate = new TBSCertificate({
    version: Version.v3,
    serialNumber: randomPositiveInteger(16),
    signature: new AlgorithmIdentifier({ algorithm: ECDSA_WITH_SHA256 }),
    issuer: commonName(input.issuer),
    subject: commonName(input.subject),
    validity: new Validity({
      notBefore: new Date(now - 60 * 60 * 1000),
      notAfter: new Date(now + 24 * 60 * 60 * 1000),
    }),
    subjectPublicKeyInfo: AsnConvert.parse(
      input.subjectKey.export({ type: 'spki', format: 'der' }),
      SubjectPublicKeyInfo
    ),
    extensions: new Extensions([
      extension(id_ce_basicConstraints, true, new BasicConstraints({ cA: isAuthority })),
      extension(
        id_ce_keyUsage,
        true,
        new KeyUsage(
          isAuthority
            ? KeyUsageFlags.keyCertSign | KeyUsageFlags.cRLSign
            : KeyUsageFlags.digitalSignature
        )
      ),
      ...(input.dnsName === undefined
        ? []
        : [
            extension(id_ce_extKeyUsage, false, new ExtendedKeyUsage([id_kp_serverAuth])),
            extension(
              id_ce_subjectAltName,
              false,
              new SubjectAlternativeName([new GeneralName({ dNSName: input.dnsName })])
            ),
          ]),
    ]),
  })
  const tbsDer = new Uint8Array(AsnConvert.serialize(tbsCertificate))
  const signature = sign('sha256', tbsDer, { key: input.issuerKey, dsaEncoding: 'der' })
  const certificate = new Certificate({
    tbsCertificate,
    signatureAlgorithm: new AlgorithmIdentifier({ algorithm: ECDSA_WITH_SHA256 }),
    signatureValue: toArrayBuffer(new Uint8Array(signature)),
  })
  return toPem(new Uint8Array(AsnConvert.serialize(certificate)))
}

/** A per-run CA and a leaf it signed for `hostname`. Only the CA certificate is meant to leave memory. */
const mintCertificates = (
  hostname: string
): { readonly caPem: string; readonly leafPem: string; readonly leafKeyPem: string } => {
  const authority = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const leaf = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const caName = `Sovrium E2E metadata host CA (${hostname})`
  return {
    caPem: issueCertificate({
      subject: caName,
      issuer: caName,
      subjectKey: authority.publicKey,
      issuerKey: authority.privateKey,
    }),
    leafPem: issueCertificate({
      subject: hostname,
      issuer: caName,
      subjectKey: leaf.publicKey,
      issuerKey: authority.privateKey,
      dnsName: hostname,
    }),
    leafKeyPem: leaf.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
  }
}

/** A DNS name the hint, the allow-list and a certificate SAN all accept: lower-case labels, no port. */
const HOSTNAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/

const listen = (server: Server): Promise<number> =>
  new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port))
  })

/**
 * Start the HTTPS metadata host for `hostname` on 127.0.0.1, answering each
 * listed path; any other path answers `404`. See the module comment for how the
 * server under test must be started.
 */
export const startMetadataDocumentHost = async (
  hostname: string,
  routes: Readonly<Record<string, MetadataRoute>>
): Promise<MetadataDocumentHost> => {
  if (!HOSTNAME.test(hostname)) {
    throw new Error(
      `startMetadataDocumentHost: "${hostname}" is not a lower-case DNS name with a dot and no port`
    )
  }
  const { caPem, leafPem, leafKeyPem } = mintCertificates(hostname)
  const directory = mkdtempSync(join(tmpdir(), 'sovrium-metadata-host-'))
  const caFile = join(directory, 'ca.pem')
  writeFileSync(caFile, caPem, { mode: 0o600 })

  const counts = new Map<string, number>()
  const origin = { value: '' }
  const url = (path: string): string => new URL(path, origin.value).href

  const server = createServer({ cert: leafPem, key: leafKeyPem }, (request, response) => {
    const path = new URL(request.url ?? '/', origin.value).pathname
    counts.set(path, (counts.get(path) ?? 0) + 1)
    const route = routes[path]
    if (route === undefined) {
      response.writeHead(404, { 'content-type': 'text/plain' }).end('not found')
    } else if ('redirectTo' in route) {
      response.writeHead(302, { location: url(route.redirectTo) }).end()
    } else if ('body' in route) {
      response.writeHead(200, { 'content-type': route.contentType }).end(route.body)
    } else {
      const payload = 'document' in route ? route.document(url(path)) : route.json
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(payload))
    }
  })

  const port = await listen(server).catch((error: unknown) => {
    rmSync(directory, { recursive: true, force: true })
    throw error
  })
  origin.value = `https://${hostname}:${port}`

  const closed = { value: false }
  const close = async (): Promise<void> => {
    if (closed.value) return
    closed.value = true
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections()
    })
    rmSync(directory, { recursive: true, force: true })
  }

  return {
    hostname,
    port,
    url,
    serverEnv: {
      SOVRIUM_TEST_RESOLVE_HOST: `${hostname}=127.0.0.1`,
      SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `${hostname}:${port}`,
      NODE_EXTRA_CA_CERTS: caFile,
    },
    fetches: (path) => counts.get(new URL(path, origin.value).pathname) ?? 0,
    close,
  }
}
