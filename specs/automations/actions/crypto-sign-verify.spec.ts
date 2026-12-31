/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import { generateSigningKey } from '@/specs/fixtures/host-actions'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Ed25519 Signatures (crypto/sign, crypto/verify)
 *
 * User Story: US-AUTOMATIONS-ACTIONS-CRYPTO-SIGN-VERIFY
 * Source: docs/user-stories/as-developer/automations/actions/crypto-sign-verify.md
 *
 * The payload signed throughout is a bundle manifest, the case these operators
 * exist for: a control plane signs what it publishes, and every node verifies
 * it with the public half only.
 */

const MANIFEST = JSON.stringify({
  format: 'sovrium-bundle',
  formatVersion: 1,
  app: { name: 'crm', slug: 'crm' },
  configHash: '9f2c1d0a7b6e5f4c3b2a19087f6e5d4c3b2a19087f6e5d4c3b2a19087f6e5d4c',
})

test.describe('US-AUTOMATIONS-ACTIONS-CRYPTO-SIGN-VERIFY: Ed25519 Signatures', () => {
  test(
    'APP-AUTOMATION-ACTION-CRYPTO-SIGN-001: sign makes a standard Ed25519 signature that an independent Ed25519 verifier accepts',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an app holding a release-signing key in its environment
      const key = generateSigningKey('cloud-2026')
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          env: [{ key: 'RELEASE_SIGNING_KEY' }],
          automations: [
            {
              name: 'sign-manifest',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'signManifest',
                  type: 'crypto',
                  operator: 'sign',
                  props: {
                    data: '{{trigger.data.manifest}}',
                    privateKey: '$env.RELEASE_SIGNING_KEY',
                    algorithm: 'ed25519',
                    keyId: 'cloud-2026',
                  },
                },
                respondWithStepOutput('{{steps.signManifest}}'),
              ],
            },
          ],
        },
        { env: { RELEASE_SIGNING_KEY: key.seedBase64 } }
      )
      await createAuthenticatedAdmin()

      // WHEN: the automation signs a manifest
      const response = await request.post('/api/automations/sign-manifest/webhook', {
        data: { manifest: MANIFEST },
      })

      // THEN: it answers a base64 64-byte signature with the key identifier
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.keyId).toBe('cloud-2026')
      const signature = String(body.output?.signature)
      expect(Buffer.from(signature, 'base64')).toHaveLength(64)

      // AND: Node's own Ed25519 verifier accepts it for that manifest, and only that one
      expect(key.verify(MANIFEST, signature)).toBe(true)
      expect(key.verify(MANIFEST.replace('crm', 'erp'), signature)).toBe(false)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CRYPTO-SIGN-002: a private key written inline in the config is refused when the config is read',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a config that pastes the private key itself instead of naming an env var
      const key = generateSigningKey('cloud-2026')

      // WHEN: the server reads it
      // THEN: it refuses to start, naming the prop — the configuration is code,
      // and code reaches a git remote
      // Startup rejection IS the readback
      await expect(
        startServerWithSchema({
          name: 'test-app',
          automations: [
            {
              name: 'sign-manifest',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'signManifest',
                  type: 'crypto',
                  operator: 'sign',
                  props: {
                    data: '{{trigger.data.manifest}}',
                    privateKey: key.seedBase64,
                    algorithm: 'ed25519',
                  },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/privateKey/)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CRYPTO-VERIFY-001: verify accepts a signature made by sign, and answers false for altered data',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an automation that signs what it is sent, then verifies what it
      // received against that signature with the public key only
      const key = generateSigningKey('cloud-2026')
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          env: [{ key: 'RELEASE_SIGNING_KEY' }],
          automations: [
            {
              name: 'sign-then-verify',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'signManifest',
                  type: 'crypto',
                  operator: 'sign',
                  props: {
                    data: '{{trigger.data.manifest}}',
                    privateKey: '$env.RELEASE_SIGNING_KEY',
                    algorithm: 'ed25519',
                  },
                },
                {
                  name: 'checkManifest',
                  type: 'crypto',
                  operator: 'verify',
                  props: {
                    data: '{{trigger.data.received}}',
                    signature: '{{steps.signManifest.signature}}',
                    publicKey: '{{trigger.data.publicKey}}',
                    algorithm: 'ed25519',
                  },
                },
                respondWithStepOutput('{{steps.checkManifest}}'),
              ],
            },
          ],
        },
        { env: { RELEASE_SIGNING_KEY: key.seedBase64 } }
      )
      await createAuthenticatedAdmin()

      // WHEN: the received manifest is the one that was signed
      const intact = await request.post('/api/automations/sign-then-verify/webhook', {
        data: { manifest: MANIFEST, received: MANIFEST, publicKey: key.publicKeyBase64 },
      })

      // THEN: it verifies
      expect(intact.status()).toBe(200)
      expect((await intact.json()).output?.valid).toBe(true)

      // WHEN: one character of the received manifest was changed on the way
      const altered = await request.post('/api/automations/sign-then-verify/webhook', {
        data: {
          manifest: MANIFEST,
          received: MANIFEST.replace('"formatVersion":1', '"formatVersion":2'),
          publicKey: key.publicKeyBase64,
        },
      })

      // THEN: the step still succeeds — a bad signature is a verdict, not a fault —
      // and answers false
      expect(altered.status()).toBe(200)
      expect((await altered.json()).output?.valid).toBe(false)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CRYPTO-VERIFY-002: verify finds the public key by keyId among SOVRIUM_BUNDLE_PUBLIC_KEYS',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a host trusting two control-plane keys, and an automation that
      // verifies by key identifier
      const current = generateSigningKey('cloud-2026')
      const next = generateSigningKey('cloud-2027')
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'verify-by-key-id',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'checkManifest',
                  type: 'crypto',
                  operator: 'verify',
                  props: {
                    data: '{{trigger.data.manifest}}',
                    signature: '{{trigger.data.signature}}',
                    keyId: 'cloud-2026',
                    algorithm: 'ed25519',
                  },
                },
                respondWithStepOutput('{{steps.checkManifest}}'),
              ],
            },
          ],
        },
        {
          env: {
            SOVRIUM_BUNDLE_PUBLIC_KEYS: `${current.publicKeysEntry},${next.publicKeysEntry}`,
          },
        }
      )
      await createAuthenticatedAdmin()

      // WHEN: the manifest arrives signed by the key the step names
      const signedByNamedKey = await request.post('/api/automations/verify-by-key-id/webhook', {
        data: { manifest: MANIFEST, signature: current.sign(MANIFEST) },
      })

      // THEN: it verifies
      expect(signedByNamedKey.status()).toBe(200)
      expect((await signedByNamedKey.json()).output?.valid).toBe(true)

      // WHEN: it arrives signed by the other trusted key
      const signedByOtherKey = await request.post('/api/automations/verify-by-key-id/webhook', {
        data: { manifest: MANIFEST, signature: next.sign(MANIFEST) },
      })

      // THEN: it does not — the identifier selects one key, it does not open the whole keyring
      expect(signedByOtherKey.status()).toBe(200)
      expect((await signedByOtherKey.json()).output?.valid).toBe(false)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 4 @spec tests - covers: crypto/sign, crypto/verify, inline-key refusal
  // ============================================================================
  test(
    'APP-AUTOMATION-ACTION-CRYPTO-SIGN-VERIFY-REGRESSION: user can complete full Ed25519 signature workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const key = generateSigningKey('cloud-2026')
      const next = generateSigningKey('cloud-2027')

      await test.step('APP-AUTOMATION-ACTION-CRYPTO-SIGN-002: Refuse a private key written inline', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            automations: [
              {
                name: 'sign-manifest',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'signManifest',
                    type: 'crypto',
                    operator: 'sign',
                    props: {
                      data: '{{trigger.data.manifest}}',
                      privateKey: key.seedBase64,
                      algorithm: 'ed25519',
                    },
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/privateKey/)
      })

      await test.step('Setup: Start server with signing and verifying automations', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            env: [{ key: 'RELEASE_SIGNING_KEY' }],
            automations: [
              {
                name: 'sign-manifest',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'signManifest',
                    type: 'crypto',
                    operator: 'sign',
                    props: {
                      data: '{{trigger.data.manifest}}',
                      privateKey: '$env.RELEASE_SIGNING_KEY',
                      algorithm: 'ed25519',
                      keyId: 'cloud-2026',
                    },
                  },
                  respondWithStepOutput('{{steps.signManifest}}'),
                ],
              },
              {
                name: 'sign-then-verify',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'signManifest',
                    type: 'crypto',
                    operator: 'sign',
                    props: {
                      data: '{{trigger.data.manifest}}',
                      privateKey: '$env.RELEASE_SIGNING_KEY',
                      algorithm: 'ed25519',
                    },
                  },
                  {
                    name: 'checkManifest',
                    type: 'crypto',
                    operator: 'verify',
                    props: {
                      data: '{{trigger.data.received}}',
                      signature: '{{steps.signManifest.signature}}',
                      publicKey: '{{trigger.data.publicKey}}',
                      algorithm: 'ed25519',
                    },
                  },
                  respondWithStepOutput('{{steps.checkManifest}}'),
                ],
              },
              {
                name: 'verify-by-key-id',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'checkManifest',
                    type: 'crypto',
                    operator: 'verify',
                    props: {
                      data: '{{trigger.data.manifest}}',
                      signature: '{{trigger.data.signature}}',
                      keyId: 'cloud-2026',
                      algorithm: 'ed25519',
                    },
                  },
                  respondWithStepOutput('{{steps.checkManifest}}'),
                ],
              },
            ],
          },
          {
            env: {
              RELEASE_SIGNING_KEY: key.seedBase64,
              SOVRIUM_BUNDLE_PUBLIC_KEYS: `${key.publicKeysEntry},${next.publicKeysEntry}`,
            },
          }
        )
        await createAuthenticatedAdmin()
      })

      await test.step('APP-AUTOMATION-ACTION-CRYPTO-SIGN-001: Sign a manifest with a standard Ed25519 signature', async () => {
        const response = await request.post('/api/automations/sign-manifest/webhook', {
          data: { manifest: MANIFEST },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.keyId).toBe('cloud-2026')
        expect(key.verify(MANIFEST, String(body.output?.signature))).toBe(true)
      })

      await test.step('APP-AUTOMATION-ACTION-CRYPTO-VERIFY-001: Verify a signature, and refuse altered data', async () => {
        const intact = await request.post('/api/automations/sign-then-verify/webhook', {
          data: { manifest: MANIFEST, received: MANIFEST, publicKey: key.publicKeyBase64 },
        })
        expect(intact.status()).toBe(200)
        expect((await intact.json()).output?.valid).toBe(true)
        const altered = await request.post('/api/automations/sign-then-verify/webhook', {
          data: {
            manifest: MANIFEST,
            received: MANIFEST.replace('"formatVersion":1', '"formatVersion":2'),
            publicKey: key.publicKeyBase64,
          },
        })
        expect(altered.status()).toBe(200)
        expect((await altered.json()).output?.valid).toBe(false)
      })

      await test.step('APP-AUTOMATION-ACTION-CRYPTO-VERIFY-002: Verify by keyId among the trusted keys', async () => {
        const named = await request.post('/api/automations/verify-by-key-id/webhook', {
          data: { manifest: MANIFEST, signature: key.sign(MANIFEST) },
        })
        expect((await named.json()).output?.valid).toBe(true)
        const other = await request.post('/api/automations/verify-by-key-id/webhook', {
          data: { manifest: MANIFEST, signature: next.sign(MANIFEST) },
        })
        expect((await other.json()).output?.valid).toBe(false)
      })
    }
  )
})
