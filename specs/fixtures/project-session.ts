/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { BrowserContext } from '@playwright/test'

/**
 * A signed-in session on a server started from a project directory
 * (`startAssetProject`), for the specs that need both private assets on disk
 * and an authenticated call — uploading a template into a bucket, opening the
 * console.
 *
 * The authentication fixtures (`createAuthenticatedAdmin`, `signIn`) are bound
 * to the server `startServerWithSchema` starts, so they cannot reach a project
 * server. The project boots its admin from `AUTH_ADMIN_EMAIL` /
 * `AUTH_ADMIN_PASSWORD` (see {@link PROJECT_ADMIN_ENV}), and this helper signs
 * that admin in through the same email-and-password route the login page uses.
 */

/** The admin a project server bootstraps, and the env that bootstraps it. */
export const PROJECT_ADMIN = { email: 'admin@atelier-dupont.example', password: 'AdminPass123!' }
export const PROJECT_ADMIN_ENV: Readonly<Record<string, string>> = {
  AUTH_ADMIN_EMAIL: PROJECT_ADMIN.email,
  AUTH_ADMIN_PASSWORD: PROJECT_ADMIN.password,
}

/** A session cookie on a project server. */
export interface ProjectSession {
  readonly cookie: string
}

/** Sign a user in on a project server and return the session cookie. */
export const signInToProject = async (
  url: string,
  credentials: { readonly email: string; readonly password: string } = PROJECT_ADMIN
): Promise<ProjectSession> => {
  const response = await fetch(`${url}/api/auth/sign-in/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: url },
    body: JSON.stringify(credentials),
  })
  if (!response.ok) throw new Error(`sign-in failed on ${url}: ${response.status}`)
  const cookie = response.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ')
  return { cookie }
}

/** Upload a file into a bucket of a project server, as the signed-in user; returns its key. */
export const uploadToProjectBucket = async (
  url: string,
  session: ProjectSession,
  file: {
    readonly bucket: string
    readonly name: string
    readonly bytes: Buffer
    readonly mimeType: string
  }
): Promise<string> => {
  const form = new FormData()
  form.append('file', new Blob([new Uint8Array(file.bytes)], { type: file.mimeType }), file.name)
  const response = await fetch(`${url}/api/buckets/${file.bucket}/files`, {
    method: 'POST',
    headers: { cookie: session.cookie, Origin: url },
    body: form,
  })
  if (response.status !== 201) throw new Error(`upload failed: ${response.status}`)
  return ((await response.json()) as { key: string }).key
}

/**
 * Sign a user in on a project server THROUGH a browser context, so `page.goto`
 * is signed in.
 *
 * The session is bound to the user agent that created it, so a cookie minted by
 * {@link signInToProject} (Bun's `fetch`) is refused when the browser presents
 * its own. `context.request` sends the browser's user agent and writes the
 * cookie straight into the context's jar.
 */
export const signInContextToProject = async (
  context: BrowserContext,
  url: string,
  credentials: { readonly email: string; readonly password: string } = PROJECT_ADMIN
): Promise<void> => {
  const response = await context.request.post(`${url}/api/auth/sign-in/email`, {
    headers: { Origin: url },
    data: credentials,
  })
  if (!response.ok()) throw new Error(`browser sign-in failed on ${url}: ${response.status()}`)
}
