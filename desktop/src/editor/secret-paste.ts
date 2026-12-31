/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether pasted text looks like a key or a password, so the chat keeps it out
 * of the person's message: a key goes in Settings, under Passwords and keys,
 * never in the chat, where it would reach the AI.
 *
 * The shapes are the engine's own, the ones an import strips from code it
 * brings across (`CODE_TOKEN_SHAPES`): known key prefixes, a credential in a
 * URL, a Bearer token, a JSON Web Token, long random hex or base64. One list,
 * so the chat and the import can never disagree on what a key looks like.
 */

import { CODE_TOKEN_SHAPES } from '@/domain/models/import/code-credential-redaction-service'

export const looksSecret = (text: string): boolean => {
  const pasted = text.trim()
  if (pasted === '') return false
  return CODE_TOKEN_SHAPES.some((shape) =>
    [...pasted.matchAll(shape.pattern)].some(
      (hit) => shape.accepts === undefined || shape.accepts(hit.groups ?? {})
    )
  )
}
