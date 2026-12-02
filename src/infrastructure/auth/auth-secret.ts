/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { deriveSubkey, provisionRootSecret } from '@/infrastructure/crypto/root-secret'

/**
 * The signing secret behind sessions, cookies and signed storage URLs.
 *
 * Left to itself, `AUTH_SECRET` would be the weaker of Sovrium's two secrets:
 * nothing validates it, and when it is absent Better Auth substitutes its own
 * publicly-documented default, so "no environment variables" would be quiet
 * rather than safe. Deriving it from the root secret makes the zero-config
 * install genuinely secret-bearing, with no hard-coded fallback anywhere.
 *
 * An explicitly-set `AUTH_SECRET` still wins, and that precedence is not a
 * nicety — deriving over the top of a deployment that already supplies one
 * would invalidate every live session the moment it upgraded.
 *
 * The derivation uses its OWN scrypt salt rather than the root secret verbatim.
 * Handing the same string to an AES-GCM key and to an HMAC signing secret is a
 * key-reuse anti-pattern: a weakness found in one primitive should not become a
 * weakness in the other.
 */

/** Domain-separation salt. Changing it would sign every user out. */
const AUTH_SALT = 'sovrium-auth-salt'

/**
 * The derived secret, computed once per process (scrypt is deliberately slow)
 * and keyed by the root secret it came from, so a root secret resolved anew
 * derives anew. The value is the same as ever: only its cost changes.
 */
let derived: { readonly root: string; readonly secret: string } | undefined

/**
 * Resolve the effective auth secret: the operator's `AUTH_SECRET` when set,
 * otherwise a stable value derived from the root secret.
 *
 * An empty string reads as unset — that is how a shell blanks a variable it
 * still exports, and an empty signing secret is not a secret.
 */
export const resolveAuthSecret = (): string => {
  const explicit = process.env['AUTH_SECRET']
  if (typeof explicit === 'string' && explicit.length > 0) return explicit
  const root = provisionRootSecret().secret
  if (derived?.root !== root) {
    derived = { root, secret: deriveSubkey(AUTH_SALT).toString('hex') }
  }
  return derived.secret
}
