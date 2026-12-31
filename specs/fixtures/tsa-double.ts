/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An in-process RFC 3161 time-stamping authority for specs.
 *
 * Answers `application/timestamp-query` POSTs with a `TimeStampResp` whose
 * token is a real CMS `SignedData` over a `TSTInfo`, signed by a fresh P-256
 * certificate carrying the critical `id-kp-timeStamping` usage. Self-contained:
 * `@peculiar/asn1-*` and `node:crypto`, no `openssl` binary at test time.
 *
 * One server per test, on an ephemeral loopback port, so concurrent workers
 * never share state. Point the engine at it through `SIGNATURE_TSA_URL`:
 *
 *   const tsa = await startTsaDouble()
 *   await startServerWithSchema(app, { env: { SIGNATURE_TSA_URL: tsa.url } })
 *   ...
 *   await tsa.stop()
 *
 * Modes (`tsa.setMode()` switches between requests):
 *
 * - `valid` — status granted; the token echoes the request's nonce and
 *   message imprint.
 * - `wrong-nonce` — a well-formed, correctly signed token whose nonce is NOT
 *   the request's: a client that skips the nonce check accepts a replay.
 * - `redirect` — `307` to `<url>/redirected`, which answers like `valid`. A
 *   client with `redirect: 'error'` fails; one that follows succeeds, and
 *   `requests` shows the second hop, so a spec can prove which happened.
 * - `timeout` — accepts the request and never answers (until `stop()`), so the
 *   client's own timeout is what ends it.
 *
 * Every POST is recorded in `requests` with its path, nonce and imprint, so a
 * spec can assert the engine asked for the timestamp over the right bytes.
 */

import { createHash } from 'node:crypto'
import { ContentInfo } from '@peculiar/asn1-cms'
import { AsnConvert, OctetString } from '@peculiar/asn1-schema'
import {
  MessageImprint,
  PKIStatus,
  PKIStatusInfo,
  TimeStampReq,
  TimeStampResp,
  TSTInfo,
  id_ct_tstInfo,
} from '@peculiar/asn1-tsp'
import { AlgorithmIdentifier } from '@peculiar/asn1-x509'
import {
  buildSignedData,
  createTestSigner,
  randomPositiveInteger,
  toArrayBuffer,
  type TestSigner,
} from './esign-pki'

export type TsaMode = 'valid' | 'wrong-nonce' | 'redirect' | 'timeout'

/** The policy OID the double stamps under (an arbitrary test arc). */
export const TSA_DOUBLE_POLICY = '1.3.6.1.4.1.99999.1.1'

export interface TsaRequestRecord {
  readonly path: string
  readonly mode: TsaMode
  readonly contentType: string | null
  /** The request nonce, hex, or undefined when the request carried none. */
  readonly nonceHex: string | undefined
  /** The message imprint's hashed message, hex. */
  readonly imprintHex: string
  readonly imprintAlgorithm: string
  readonly certReq: boolean
}

export interface TsaDouble {
  /** The URL to give the engine (`SIGNATURE_TSA_URL`). */
  readonly url: string
  /** The current mode. */
  readonly mode: TsaMode
  setMode(mode: TsaMode): void
  /** Every POST received, oldest first. */
  readonly requests: readonly TsaRequestRecord[]
  /** The TSA's certificate (PEM), to verify a token it issued. */
  readonly certificatePem: string
  stop(): Promise<void>
}

const hex = (bytes: ArrayBuffer | Uint8Array): string =>
  Buffer.from(new Uint8Array(bytes)).toString('hex')

/** The same nonce with its last byte changed, still a positive INTEGER. */
const otherNonce = (nonce: ArrayBuffer | undefined): ArrayBuffer => {
  if (nonce === undefined) return randomPositiveInteger(8)
  const bytes = new Uint8Array(nonce.slice(0))
  bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 0x01
  return toArrayBuffer(bytes)
}

/** A `rejection` response, for a body that is not a `TimeStampReq`. */
const encodeRejection = (): Uint8Array<ArrayBuffer> =>
  new Uint8Array(
    AsnConvert.serialize(
      new TimeStampResp({ status: new PKIStatusInfo({ status: PKIStatus.rejection }) })
    )
  )

/** Build a granted `TimeStampResp` for `request`, with `nonce` in the token. */
export const issueTimestamp = (
  signer: TestSigner,
  request: TimeStampReq,
  nonce: ArrayBuffer | undefined
): Uint8Array<ArrayBuffer> => {
  const tstInfo = new TSTInfo({
    version: 1,
    policy: request.reqPolicy ?? TSA_DOUBLE_POLICY,
    messageImprint: new MessageImprint({
      hashAlgorithm: new AlgorithmIdentifier({
        algorithm: request.messageImprint.hashAlgorithm.algorithm,
      }),
      hashedMessage: new OctetString(request.messageImprint.hashedMessage.buffer),
    }),
    serialNumber: randomPositiveInteger(12),
    genTime: new Date(Math.floor(Date.now() / 1000) * 1000),
    ordering: false,
    ...(nonce !== undefined ? { nonce } : {}),
  })
  const token = buildSignedData({
    signer,
    eContentType: id_ct_tstInfo,
    encapsulated: new Uint8Array(AsnConvert.serialize(tstInfo)),
  })
  const response = new TimeStampResp({
    status: new PKIStatusInfo({ status: PKIStatus.granted }),
    timeStampToken: AsnConvert.parse(token, ContentInfo),
  })
  return new Uint8Array(AsnConvert.serialize(response))
}

const REPLY_HEADERS = { 'content-type': 'application/timestamp-reply' }

/** Start a TSA double on an ephemeral loopback port. */
export const startTsaDouble = async (options?: { readonly mode?: TsaMode }): Promise<TsaDouble> => {
  const signer = createTestSigner({ commonName: 'Sovrium Test TSA', timeStamping: true })
  const requests: TsaRequestRecord[] = []
  const hanging = new Set<() => void>()
  let mode: TsaMode = options?.mode ?? 'valid'

  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const path = new URL(req.url).pathname
      if (req.method !== 'POST') return new Response('POST only', { status: 405 })
      const body = new Uint8Array(await req.arrayBuffer())
      let request: TimeStampReq
      try {
        request = AsnConvert.parse(body, TimeStampReq)
      } catch {
        return new Response(encodeRejection(), { status: 200, headers: REPLY_HEADERS })
      }
      const modeNow: TsaMode = path.endsWith('/redirected') ? 'valid' : mode
      requests.push({
        path,
        mode: modeNow,
        contentType: req.headers.get('content-type'),
        nonceHex: request.nonce === undefined ? undefined : hex(request.nonce),
        imprintHex: hex(request.messageImprint.hashedMessage.buffer),
        imprintAlgorithm: request.messageImprint.hashAlgorithm.algorithm,
        certReq: request.certReq,
      })
      if (modeNow === 'redirect') {
        return new Response(null, {
          status: 307,
          headers: { location: `${new URL(req.url).origin}/tsa/redirected` },
        })
      }
      if (modeNow === 'timeout') {
        // Never answer: the client's timeout ends the exchange. stop() releases it.
        return new Promise<Response>((resolve) => {
          hanging.add(() => resolve(new Response(null, { status: 503 })))
        })
      }
      const nonce = modeNow === 'wrong-nonce' ? otherNonce(request.nonce) : request.nonce
      return new Response(issueTimestamp(signer, request, nonce), {
        status: 200,
        headers: REPLY_HEADERS,
      })
    },
  })

  return {
    url: `http://127.0.0.1:${server.port}/tsa`,
    get mode() {
      return mode
    },
    setMode(next) {
      mode = next
    },
    requests,
    certificatePem: signer.certificatePem,
    async stop() {
      for (const release of hanging) release()
      hanging.clear()
      await server.stop(true)
    },
  }
}

/** The SHA-256 imprint a client would send for `data` (helper for assertions). */
export const tsaImprintHex = (data: Uint8Array): string =>
  createHash('sha256').update(data).digest('hex')
