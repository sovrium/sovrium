/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The browser's half of a passkey's use, shared by the sign-in form and by the
 * dialog that asks for it again. Framework-free: the dialog is drawn by the
 * runtime of the buttons, which ships no React.
 */

/** The answer of this site to a request sent with her cookie; a refusal throws its body, which names its code. */
const accepted = async (path: string, request?: RequestInit): Promise<Response> => {
  const response = await fetch(path, request)
  if (!response.ok) throw await response.json()
  return response
}

export const getJson = async (path: string): Promise<unknown> => (await accepted(path)).json()

export const postJson = (path: string, body: unknown): Promise<unknown> =>
  accepted(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

/** The credential the authenticator produced, in the JSON form the server verifies. */
export const credentialJson = (credential: Credential | null): unknown => {
  if (!(credential instanceof PublicKeyCredential)) throw new TypeError('no credential')
  return credential.toJSON()
}

/**
 * Have the device answer the server's challenge with a passkey it holds: hers
 * alone when she is signed in, any of this site's otherwise. Rejects when the
 * device confirms nothing, and in a browser without passkeys. Once `signal` is
 * aborted the device is no longer asked, and whatever it answers is refused.
 */
export async function answerWithPasskey(signal?: AbortSignal): Promise<unknown> {
  const json = await getJson('/api/auth/passkey/generate-authenticate-options')
  const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON(
    json as PublicKeyCredentialRequestOptionsJSON
  )
  const credential = await navigator.credentials.get({ publicKey, signal })
  signal?.throwIfAborted()
  return credentialJson(credential)
}

/** Have her confirm with her passkey: the server opens her a new session, which proves it. */
export const confirmWithPasskey = async (signal: AbortSignal): Promise<unknown> =>
  postJson('/api/auth/passkey/verify-authentication', { response: await answerWithPasskey(signal) })
