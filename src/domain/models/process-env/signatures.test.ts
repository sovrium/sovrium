/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { generateKeyPairSync, type KeyObject } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import { createTestSigner } from '@/specs/fixtures/esign-pki'
import {
  checkSealMaterial,
  missingOtpSecretRefusal,
  parseSignatureEnv,
  signatureEnvRefusal,
} from './signatures'

const KEY = '-----BEGIN PRIVATE KEY-----\nMIGHAgEAMBMG\n-----END PRIVATE KEY-----'
const CHAIN = '-----BEGIN CERTIFICATE-----\nMIIBszCCAVmg\n-----END CERTIFICATE-----'
const SECRET = 'a'.repeat(32)

describe('parseSignatureEnv', () => {
  test('nothing set is a valid deployment with no seal, no timestamp and no codes', () => {
    expect(parseSignatureEnv({})).toEqual({ ok: true, config: {} })
  })

  test('reads every variable', () => {
    const parsed = parseSignatureEnv({
      SIGNATURE_SEAL_KEY: KEY,
      SIGNATURE_SEAL_CERT_CHAIN: CHAIN,
      SIGNATURE_TSA_URL: 'https://tsa.example.com/tsr',
      SIGNATURE_OTP_SECRET: SECRET,
    })
    expect(parsed).toEqual({
      ok: true,
      config: {
        seal: { key: KEY, certChain: CHAIN },
        tsaUrl: 'https://tsa.example.com/tsr',
        otpSecret: SECRET,
      },
    })
  })

  test('refuses a seal key without its chain', () => {
    const parsed = parseSignatureEnv({ SIGNATURE_SEAL_KEY: KEY })
    expect(parsed.ok).toBe(false)
  })

  test('refuses a key that is not PEM, a short secret and a non-http timestamp URL', () => {
    expect(
      parseSignatureEnv({ SIGNATURE_SEAL_KEY: 'key', SIGNATURE_SEAL_CERT_CHAIN: CHAIN }).ok
    ).toBe(false)
    expect(parseSignatureEnv({ SIGNATURE_OTP_SECRET: 'short' }).ok).toBe(false)
    expect(parseSignatureEnv({ SIGNATURE_TSA_URL: 'ftp://tsa' }).ok).toBe(false)
  })

  test('treats a blank value as unset', () => {
    expect(parseSignatureEnv({ SIGNATURE_TSA_URL: '  ' })).toEqual({ ok: true, config: {} })
  })
})

describe('missingOtpSecretRefusal', () => {
  test('needs no secret when no flow verifies', () => {
    expect(missingOtpSecretRefusal({}, [])).toBeUndefined()
  })

  test('names the verifying flows when the secret is missing', () => {
    expect(missingOtpSecretRefusal({}, ['employment_contract'])).toContain('"employment_contract"')
  })

  test('names the command scope that prints the secret', () => {
    expect(missingOtpSecretRefusal({}, ['nda'])).toContain('sovrium secret generate signatures.')
  })

  test('is satisfied by a secret', () => {
    expect(missingOtpSecretRefusal({ otpSecret: SECRET }, ['nda'])).toBeUndefined()
  })
})

const pkcs8 = (key: KeyObject): string => key.export({ type: 'pkcs8', format: 'pem' }) as string

describe('checkSealMaterial', () => {
  const signer = createTestSigner({ commonName: 'Seal' })

  test('a P-256 key with its own certificate first is usable', () => {
    const checked = checkSealMaterial({
      key: pkcs8(signer.privateKey),
      certChain: signer.certificatePem,
    })
    expect(checked).toMatchObject({ ok: true, material: { chainPem: [expect.any(String)] } })
  })

  test('an RSA key under 2048 bits is refused, naming its size', () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 1024 })
    const checked = checkSealMaterial({ key: pkcs8(privateKey), certChain: signer.certificatePem })
    expect(checked).toMatchObject({ ok: false })
    expect(checked.ok ? '' : checked.error).toContain('1024 bits')
  })

  test('a key on another curve is refused', () => {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-521' })
    const checked = checkSealMaterial({ key: pkcs8(privateKey), certChain: signer.certificatePem })
    expect(checked.ok ? '' : checked.error).toContain('P-256 or P-384')
  })

  test('a block that is not a private key is refused', () => {
    expect(
      checkSealMaterial({ key: signer.certificatePem, certChain: signer.certificatePem })
    ).toMatchObject({ ok: false })
  })

  test('a chain whose first certificate names another key is refused', () => {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    const checked = checkSealMaterial({ key: pkcs8(privateKey), certChain: signer.certificatePem })
    expect(checked.ok ? '' : checked.error).toContain('put the seal certificate first')
  })

  test('a chain holding no certificate is refused', () => {
    const checked = checkSealMaterial({
      key: pkcs8(signer.privateKey),
      certChain: '-----BEGIN PUBLIC KEY-----\nAA==\n-----END PUBLIC KEY-----',
    })
    expect(checked.ok ? '' : checked.error).toContain('PEM CERTIFICATE block')
  })
})

describe('signatureEnvRefusal', () => {
  test('no seal configured lets the boot through', () => {
    expect(signatureEnvRefusal({})).toBeUndefined()
  })

  test('a seal that cannot sign refuses the boot', () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 1024 })
    const signer = createTestSigner({ commonName: 'Seal' })
    expect(
      signatureEnvRefusal({
        SIGNATURE_SEAL_KEY: pkcs8(privateKey),
        SIGNATURE_SEAL_CERT_CHAIN: signer.certificatePem,
      })
    ).toContain('RSA key of 1024 bits')
  })
})
