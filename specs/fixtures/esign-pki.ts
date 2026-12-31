/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A throwaway in-process PKI for the e-signature test doubles.
 *
 * Generates a self-signed ECDSA P-256 certificate and builds CMS `SignedData`
 * with `@peculiar/asn1-*` and `node:crypto` only, so no spec needs an `openssl`
 * binary. Two consumers: the RFC 3161 TSA double (`tsa-double.ts`), which signs
 * its `TSTInfo` as encapsulated content, and the PDF corpus generator
 * (`pdf-corpus/generate.ts`), which seals `already-signed.pdf` with a detached
 * signature over its byte ranges.
 *
 * Nothing here is a trust anchor: every run makes a new key, and a verifier
 * that wants to check a double's output is handed the certificate
 * (`certificatePem`) by the double that made it.
 */

import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto'
import {
  Attribute,
  CertificateChoices,
  CertificateSet,
  ContentInfo,
  DigestAlgorithmIdentifiers,
  EncapsulatedContent,
  EncapsulatedContentInfo,
  IssuerAndSerialNumber,
  SignedData,
  SignerIdentifier,
  SignerInfo,
  SignerInfos,
  id_data,
  id_signedData,
} from '@peculiar/asn1-cms'
import { ESSCertIDv2, SigningCertificateV2, id_aa_signingCertificateV2 } from '@peculiar/asn1-ess'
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
  id_kp_timeStamping,
} from '@peculiar/asn1-x509'

export const OID = {
  sha256: '2.16.840.1.101.3.4.2.1',
  ecdsaWithSha256: '1.2.840.10045.4.3.2',
  contentType: '1.2.840.113549.1.9.3',
  messageDigest: '1.2.840.113549.1.9.4',
  commonName: '2.5.4.3',
} as const

/** A key and the self-signed certificate that names it. */
export interface TestSigner {
  readonly privateKey: KeyObject
  readonly certificate: Certificate
  readonly certificateDer: Uint8Array
  readonly certificatePem: string
}

export const sha256 = (data: Uint8Array): Uint8Array =>
  new Uint8Array(createHash('sha256').update(data).digest())

export const toArrayBuffer = (bytes: Uint8Array): ArrayBuffer =>
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer

const derLength = (n: number): Uint8Array => {
  if (n < 0x80) return Uint8Array.of(n)
  const bytes: number[] = []
  for (let v = n; v > 0; v >>= 8) bytes.unshift(v & 0xff)
  return Uint8Array.of(0x80 | bytes.length, ...bytes)
}

const tlv = (tag: number, body: Uint8Array): Uint8Array =>
  new Uint8Array(Buffer.concat([Uint8Array.of(tag), derLength(body.length), body]))

/** DER of an OBJECT IDENTIFIER value (asn1-schema has no standalone OID value class). */
export const derObjectIdentifier = (oid: string): Uint8Array => {
  const parts = oid.split('.').map(Number)
  const out: number[] = [parts[0]! * 40 + parts[1]!]
  for (const part of parts.slice(2)) {
    const chunk: number[] = [part & 0x7f]
    for (let v = part >> 7; v > 0; v >>= 7) chunk.unshift((v & 0x7f) | 0x80)
    out.push(...chunk)
  }
  return tlv(0x06, Uint8Array.from(out))
}

/** A positive INTEGER of `length` random bytes, as asn1-schema wants it. */
export const randomPositiveInteger = (length: number): ArrayBuffer => {
  const bytes = randomBytes(length)
  bytes[0] = (bytes[0]! & 0x7f) | 0x01
  return toArrayBuffer(new Uint8Array(bytes))
}

const ecdsaSha256 = (): AlgorithmIdentifier =>
  new AlgorithmIdentifier({ algorithm: OID.ecdsaWithSha256 })

const sha256Algorithm = (): AlgorithmIdentifier =>
  new AlgorithmIdentifier({ algorithm: OID.sha256 })

const signDer = (privateKey: KeyObject, data: Uint8Array): Uint8Array =>
  new Uint8Array(sign('sha256', data, { key: privateKey, dsaEncoding: 'der' }))

const commonNameOf = (commonName: string): Name =>
  new Name([
    new RelativeDistinguishedName([
      new AttributeTypeAndValue({
        type: OID.commonName,
        value: new AttributeValue({ utf8String: commonName }),
      }),
    ]),
  ])

const extension = (extnID: string, critical: boolean, value: unknown): Extension =>
  new Extension({ extnID, critical, extnValue: new OctetString(AsnConvert.serialize(value)) })

/**
 * A fresh P-256 key and a self-signed certificate for it, valid from one hour
 * ago for a year. `timeStamping` adds the critical `id-kp-timeStamping`
 * extended key usage RFC 3161 §2.3 requires of a TSA certificate.
 * `tlsServerIp` makes it a TLS server certificate for that address instead
 * (`id-kp-serverAuth` and an `iPAddress` subject alternative name), the one
 * the FTPS double (`ftp-double.ts`) serves.
 */
export const createTestSigner = (options: {
  readonly commonName: string
  readonly timeStamping?: boolean
  readonly tlsServerIp?: string
}): TestSigner => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const name = commonNameOf(options.commonName)
  const now = Date.now()
  const usage = options.timeStamping
    ? KeyUsageFlags.digitalSignature
    : KeyUsageFlags.digitalSignature | KeyUsageFlags.nonRepudiation
  const extensions = new Extensions([
    extension(id_ce_basicConstraints, true, new BasicConstraints({ cA: false })),
    extension(id_ce_keyUsage, true, new KeyUsage(usage)),
    ...(options.timeStamping
      ? [extension(id_ce_extKeyUsage, true, new ExtendedKeyUsage([id_kp_timeStamping]))]
      : []),
    ...(options.tlsServerIp === undefined
      ? []
      : [
          extension(id_ce_extKeyUsage, false, new ExtendedKeyUsage([id_kp_serverAuth])),
          extension(
            id_ce_subjectAltName,
            false,
            new SubjectAlternativeName([new GeneralName({ iPAddress: options.tlsServerIp })])
          ),
        ]),
  ])
  const tbsCertificate = new TBSCertificate({
    version: Version.v3,
    serialNumber: randomPositiveInteger(16),
    signature: ecdsaSha256(),
    issuer: name,
    validity: new Validity({
      notBefore: new Date(now - 60 * 60 * 1000),
      notAfter: new Date(now + 365 * 24 * 60 * 60 * 1000),
    }),
    subject: name,
    subjectPublicKeyInfo: AsnConvert.parse(
      publicKey.export({ type: 'spki', format: 'der' }),
      SubjectPublicKeyInfo
    ),
    extensions,
  })
  const tbsDer = new Uint8Array(AsnConvert.serialize(tbsCertificate))
  const certificate = new Certificate({
    tbsCertificate,
    signatureAlgorithm: ecdsaSha256(),
    signatureValue: toArrayBuffer(signDer(privateKey, tbsDer)),
  })
  const certificateDer = new Uint8Array(AsnConvert.serialize(certificate))
  const base64 = Buffer.from(certificateDer).toString('base64')
  const lines = base64.match(/.{1,64}/g) ?? []
  const certificatePem = `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----\n`
  return { privateKey, certificate, certificateDer, certificatePem }
}

/**
 * CMS `SignedData` (in a `ContentInfo`) signed by `signer`, with the three
 * signed attributes CAdES and RFC 3161 tokens carry: content-type,
 * message-digest and signing-certificate-v2.
 *
 * - With `encapsulated`, the bytes travel inside (`eContent`) and the digest is
 *   computed over them: the shape of an RFC 3161 `TimeStampToken`.
 * - Without it, the signature is DETACHED over `id-data` and the caller passes
 *   the digest of the content it covers: the shape of a PAdES `/Contents`.
 */
export const buildSignedData = (input: {
  readonly signer: TestSigner
  readonly eContentType?: string
  readonly encapsulated?: Uint8Array
  readonly detachedDigest?: Uint8Array
}): Uint8Array => {
  const eContentType = input.eContentType ?? id_data
  const digest =
    input.encapsulated !== undefined ? sha256(input.encapsulated) : input.detachedDigest
  if (digest === undefined) throw new Error('buildSignedData: pass encapsulated or detachedDigest')
  const { signer } = input
  const signedAttrs = [
    new Attribute({
      attrType: OID.contentType,
      attrValues: [toArrayBuffer(derObjectIdentifier(eContentType))],
    }),
    new Attribute({
      attrType: OID.messageDigest,
      attrValues: [AsnConvert.serialize(new OctetString(digest))],
    }),
    new Attribute({
      attrType: id_aa_signingCertificateV2,
      attrValues: [
        AsnConvert.serialize(
          new SigningCertificateV2({
            // hashAlgorithm omitted: DEFAULT sha256, which DER forbids encoding.
            certs: [new ESSCertIDv2({ certHash: new OctetString(sha256(signer.certificateDer)) })],
          })
        ),
      ],
    }),
  ]
  // DER SET OF: sort the encoded elements, sign over the SET (tag 0x31), and
  // embed them as [0] IMPLICIT in the same order.
  const encoded = signedAttrs
    .map((attribute) => ({ attribute, der: new Uint8Array(AsnConvert.serialize(attribute)) }))
    .sort((a, b) => Buffer.compare(Buffer.from(a.der), Buffer.from(b.der)))
  const toSign = tlv(0x31, new Uint8Array(Buffer.concat(encoded.map((entry) => entry.der))))
  const tbs = signer.certificate.tbsCertificate
  const signerInfo = new SignerInfo({
    version: 1,
    sid: new SignerIdentifier({
      issuerAndSerialNumber: new IssuerAndSerialNumber({
        issuer: tbs.issuer,
        serialNumber: tbs.serialNumber,
      }),
    }),
    digestAlgorithm: sha256Algorithm(),
    signedAttrs: encoded.map((entry) => entry.attribute),
    signatureAlgorithm: ecdsaSha256(),
    signature: new OctetString(signDer(signer.privateKey, toSign)),
  })
  const signedData = new SignedData({
    version: input.encapsulated !== undefined ? 3 : 1,
    digestAlgorithms: new DigestAlgorithmIdentifiers([sha256Algorithm()]),
    encapContentInfo: new EncapsulatedContentInfo({
      eContentType,
      ...(input.encapsulated !== undefined
        ? { eContent: new EncapsulatedContent({ single: new OctetString(input.encapsulated) }) }
        : {}),
    }),
    certificates: new CertificateSet([new CertificateChoices({ certificate: signer.certificate })]),
    signerInfos: new SignerInfos([signerInfo]),
  })
  return new Uint8Array(
    AsnConvert.serialize(
      new ContentInfo({ contentType: id_signedData, content: AsnConvert.serialize(signedData) })
    )
  )
}
