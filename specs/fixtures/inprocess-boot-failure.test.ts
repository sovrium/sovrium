/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { toBootFailure } from './inprocess-boot-failure'

/**
 * The shape `createTaggedError` builds: an anonymous class, `{ _tag, cause }`, no message.
 * Returned straight from a function, as `createTaggedError` does: a class expression bound
 * to a `const` takes the binding's name, so it would not be anonymous.
 */
const anonymousTaggedClass = (tag: string) =>
  class {
    readonly _tag = tag
    constructor(readonly cause: unknown) {}
  }

const taggedFailure = (tag: string, cause: unknown): object =>
  new (anonymousTaggedClass(tag))(cause)

/** The CLI's rendering of a tagged failure, reduced to what these tests need. */
const format = (failure: unknown): string => {
  const { _tag, cause } = failure as { readonly _tag: string; readonly cause: unknown }
  return `[${_tag}] ${String(cause)}`
}

describe('toBootFailure', () => {
  test('a tagged refusal becomes an Error carrying the text the CLI prints', () => {
    const refusal = taggedFailure(
      'AppValidationError',
      'AI_BASE_URL is required for the Ollama provider.'
    )
    expect(refusal instanceof Error).toBe(false)
    expect(refusal.constructor.name).toBe('')

    const error = toBootFailure(refusal, format)
    expect(error).toBeInstanceOf(Error)
    expect(error.message).toMatch(/AI_BASE_URL.*required.*Ollama/i)
    expect(error.message).toStartWith('Sovrium failed to start: [AppValidationError] ')
    expect(error.cause).toBe(refusal)
  })

  test('an Error passes through untouched, class and message included', () => {
    class ServerCreationError extends Error {}
    const original = new ServerCreationError('port in use')
    expect(toBootFailure(original, format)).toBe(original)
  })

  test('a rejection with no tag still becomes an Error', () => {
    expect(toBootFailure('boom', (value) => String(value)).message).toBe(
      'Sovrium failed to start: boom'
    )
  })
})
