/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createPrivateKey } from 'node:crypto'
import type { CDPSession, Page } from '@playwright/test'

/** A signature algorithm a device can be limited to, with its COSE identifier. */
const COSE_ALGORITHMS = { ES256: -7, RS256: -257 } as const

export type AuthenticatorAlgorithm = keyof typeof COSE_ALGORITHMS

/**
 * A virtual WebAuthn authenticator for the passkey specs, driven through the
 * Chrome DevTools Protocol `WebAuthn` domain (Chromium only).
 *
 * It behaves as a platform authenticator with a built-in, always-verified user
 * (Touch ID that never fails): `navigator.credentials.create()` and `.get()`
 * resolve without a prompt, and the credentials it holds are readable back, so
 * a spec can assert that a registration really stored a key on the
 * "device" and that a sign-in really used one. No hardware, no network.
 *
 * The authenticator belongs to the page's browser context; a fresh context has
 * none. To prove a sign-in used the passkey and not a leftover cookie, clear the
 * context's cookies — never the authenticator — between registration and
 * sign-in.
 *
 * Which signature algorithm the key uses matters, because the server verifies
 * each one through different code. Left alone, Chromium's authenticator takes
 * the first algorithm the server offers, which is Ed25519: the one most real
 * devices do NOT have. Touch ID, phones and most security keys make ES256 keys,
 * and Windows Hello on a TPM makes RS256 ones. Pass `algorithm` to behave like
 * one of those.
 */
export interface VirtualAuthenticator {
  readonly authenticatorId: string
  /** The credentials the authenticator currently holds. */
  credentials(): Promise<
    readonly {
      readonly credentialId: string
      readonly rpId?: string
      readonly signCount: number
      /** The type of the key the device really holds: `ed25519`, `ec` or `rsa`. */
      readonly keyType: string | undefined
    }[]
  >
  /** Remove the authenticator, and its limit from the next document on. */
  remove(): Promise<void>
}

/**
 * Make every document the page opens from now on see a device that only knows
 * one algorithm. The DevTools protocol has no such option, so the offer is
 * narrowed on its way to the authenticator, as a real device narrows it. A site
 * that does not offer the algorithm gets the browser's own refusal: an empty
 * list would silently mean "ES256 or RS256" instead.
 */
const limitToAlgorithm = (page: Page, algorithm: AuthenticatorAlgorithm) =>
  page.addInitScript((alg: number) => {
    const container = navigator.credentials
    const create = container.create.bind(container)
    container.create = async (options?: CredentialCreationOptions) => {
      const publicKey = options?.publicKey
      if (publicKey === undefined) return create(options)
      const pubKeyCredParams = publicKey.pubKeyCredParams.filter((offer) => offer.alg === alg)
      if (pubKeyCredParams.length === 0) {
        throw new DOMException('No offered algorithm is supported', 'NotSupportedError')
      }
      return create({ ...options, publicKey: { ...publicKey, pubKeyCredParams } })
    }
  }, COSE_ALGORITHMS[algorithm])

/** Call it before opening the page that registers: a limit binds the next document on. */
export async function addVirtualAuthenticator(
  page: Page,
  options: { readonly algorithm?: AuthenticatorAlgorithm } = {}
): Promise<VirtualAuthenticator> {
  const limit =
    options.algorithm === undefined ? undefined : await limitToAlgorithm(page, options.algorithm)
  const session: CDPSession = await page.context().newCDPSession(page)
  await session.send('WebAuthn.enable')
  const { authenticatorId } = await session.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  })
  return {
    authenticatorId,
    credentials: async () => {
      const { credentials } = await session.send('WebAuthn.getCredentials', { authenticatorId })
      return credentials.map((credential) => ({
        credentialId: credential.credentialId,
        rpId: credential.rpId,
        signCount: credential.signCount,
        keyType: createPrivateKey({
          key: Buffer.from(credential.privateKey, 'base64'),
          format: 'der',
          type: 'pkcs8',
        }).asymmetricKeyType,
      }))
    },
    remove: async () => {
      await session.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId })
      await limit?.dispose()
    },
  }
}
