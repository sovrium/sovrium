/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Exit } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { validateAiConfiguration } from './validate-ai-configuration'
import type { App } from '@/domain/models/app'

const run = (app: object, env: Record<string, string | undefined>) =>
  Effect.runSyncExit(
    validateAiConfiguration(app as App).pipe(Effect.provideService(ProcessEnv, env))
  )

const expectFailureMatching = (
  app: object,
  env: Record<string, string | undefined>,
  re: RegExp
) => {
  const exit = run(app, env)
  expect(Exit.isFailure(exit)).toBe(true)
  if (Exit.isFailure(exit)) {
    const message = String(
      (exit.cause as { error?: { message?: string } }).error?.message ?? exit.cause
    )
    expect(message).toMatch(re)
  }
}

describe('validateAiConfiguration', () => {
  test('succeeds when AI_PROVIDER is set (with API key) and schema has AI fields', () => {
    const app = {
      name: 'app',
      tables: [{ id: 1, name: 't', fields: [{ id: 1, name: 's', type: 'ai-summary' }] }],
    }
    expect(Exit.isSuccess(run(app, { AI_PROVIDER: 'anthropic', AI_API_KEY: 'sk-ant-test' }))).toBe(
      true
    )
  })

  test('fails when an API-key provider is set without AI_API_KEY (or alias)', () => {
    expectFailureMatching(
      { name: 'app' },
      { AI_PROVIDER: 'anthropic' },
      /AI_API_KEY.*required.*Anthropic/i
    )
  })

  test('accepts ANTHROPIC_API_KEY as an alias for AI_API_KEY', () => {
    expect(
      Exit.isSuccess(
        run({ name: 'app' }, { AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'sk-ant' })
      )
    ).toBe(true)
  })

  test('does not require an API key for the ollama provider', () => {
    expect(
      Exit.isSuccess(
        run({ name: 'app' }, { AI_PROVIDER: 'ollama', AI_BASE_URL: 'http://localhost:11434' })
      )
    ).toBe(true)
  })

  test('requires a base URL for the ollama provider', () => {
    expectFailureMatching(
      { name: 'app' },
      { AI_PROVIDER: 'ollama' },
      /AI_BASE_URL.*required.*Ollama/i
    )
  })

  test('accepts OLLAMA_BASE_URL as an alias for AI_BASE_URL', () => {
    expect(
      Exit.isSuccess(
        run({ name: 'app' }, { AI_PROVIDER: 'ollama', OLLAMA_BASE_URL: 'http://localhost:11434' })
      )
    ).toBe(true)
  })

  test('requires a base URL for the openai-compatible provider', () => {
    expectFailureMatching(
      { name: 'app' },
      { AI_PROVIDER: 'openai-compatible', AI_API_KEY: 'sk-test' },
      /AI_BASE_URL.*required/i
    )
  })

  test('succeeds when AI_PROVIDER is unset and schema has no AI features', () => {
    expect(Exit.isSuccess(run({ name: 'app' }, {}))).toBe(true)
  })

  test('succeeds when AI_PROVIDER is unset but schema declares AI fields (DEC-030)', () => {
    // Under the two-phase baseline-then-refined contract the deterministic
    // baseline is the guaranteed floor, so an AI-compute table boots with AI
    // off (refinement is simply disabled) — no provider is required.
    const app = {
      name: 'app',
      tables: [{ id: 1, name: 't', fields: [{ id: 1, name: 's', type: 'ai-summary' }] }],
    }
    expect(Exit.isSuccess(run(app, {}))).toBe(true)
  })

  test('succeeds when AI_PROVIDER is unset but schema declares agents (boots inert, DEC-057)', () => {
    // An app declaring `agents:` with no AI provider boots: the agents come up INERT (discoverable
    // but not runnable), so a template deployed without an AI key is a working app with the
    // assistant simply switched off. The inert warning is surfaced separately on
    // `body.ai.warnings[]`; validation itself succeeds.
    const app = { name: 'app', agents: [{ name: 'a', role: 'member', systemPrompt: 'help' }] }
    expect(Exit.isSuccess(run(app, {}))).toBe(true)
  })

  test('treats an empty AI_PROVIDER the same as unset for agents (boots inert, DEC-057)', () => {
    // An empty/whitespace `AI_PROVIDER` is "no AI choice made", the same inert
    // path as fully unset — boot succeeds rather than failing.
    const app = { name: 'app', agents: [{ name: 'a', role: 'member', systemPrompt: 'help' }] }
    expect(Exit.isSuccess(run(app, { AI_PROVIDER: '   ' }))).toBe(true)
  })

  test('fails with the supported list when AI_PROVIDER is unrecognised', () => {
    expectFailureMatching(
      { name: 'app' },
      { AI_PROVIDER: 'chatgpt' },
      /Unknown AI_PROVIDER.*anthropic.*openai.*mistral.*google.*ollama.*openai-compatible/i
    )
  })

  test('fails when AI_TEMPERATURE is above the 0-1 range', () => {
    expectFailureMatching(
      { name: 'app' },
      { AI_TEMPERATURE: '1.5' },
      /AI_TEMPERATURE.*between 0 and 1/i
    )
  })

  test('fails when AI_TEMPERATURE is below the 0-1 range', () => {
    expectFailureMatching(
      { name: 'app' },
      { AI_TEMPERATURE: '-0.2' },
      /AI_TEMPERATURE.*between 0 and 1/i
    )
  })

  test('fails when AI_TEMPERATURE is not a number', () => {
    expectFailureMatching({ name: 'app' }, { AI_TEMPERATURE: 'warm' }, /AI_TEMPERATURE.*number/i)
  })

  test('accepts AI_TEMPERATURE within range', () => {
    expect(Exit.isSuccess(run({ name: 'app' }, { AI_TEMPERATURE: '0.3' }))).toBe(true)
  })

  test('fails when AI_MAX_TOKENS is not a positive integer', () => {
    expectFailureMatching(
      { name: 'app' },
      { AI_MAX_TOKENS: '0' },
      /AI_MAX_TOKENS.*positive integer/i
    )
    expectFailureMatching(
      { name: 'app' },
      { AI_MAX_TOKENS: '12.5' },
      /AI_MAX_TOKENS.*positive integer/i
    )
  })

  test('accepts a positive integer AI_MAX_TOKENS', () => {
    expect(Exit.isSuccess(run({ name: 'app' }, { AI_MAX_TOKENS: '4096' }))).toBe(true)
  })
})
