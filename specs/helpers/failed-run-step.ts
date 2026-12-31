/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@playwright/test'
import type { APIRequestContext, APIResponse } from '@playwright/test'

/**
 * The error a failed run recorded on its step `stepName`, read from run history
 * by the signed-in caller, on either database. The webhook must have answered
 * the failed-run body, which names the run, and the step must be the failed one.
 */
export async function expectStepFailed(
  request: APIRequestContext,
  response: APIResponse,
  stepName: string
): Promise<string> {
  const answered = await response.text()
  expect(response.status(), answered).toBe(500)
  const { id } = JSON.parse(answered) as { readonly id?: string }
  const detail = await request.get(`/api/automations/runs/${String(id)}`)
  expect(detail.status()).toBe(200)
  const run = (await detail.json()) as {
    readonly status: string
    readonly steps: ReadonlyArray<{
      readonly name: string
      readonly status: string
      readonly error: string | null
    }>
  }
  expect(run.status).toBe('failed')
  const step = run.steps.find(({ name }) => name === stepName)
  expect(step?.status).toBe('failed')
  return step?.error ?? ''
}
