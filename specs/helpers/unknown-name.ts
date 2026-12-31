/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@/specs/fixtures'
import type { APIResponse } from '@playwright/test'

/**
 * Expect a request refused with 400 because of `name`, a name its route does
 * not know. The message says the name as it was sent, as a word of its own:
 * `rol` is not found in `role`.
 */
export async function expectRefusedNaming(answer: APIResponse, name: string): Promise<void> {
  const body = await answer.text()
  expect(answer.status(), `${name}: ${body.slice(0, 200)}`).toBe(400)
  expect(body).toMatch(new RegExp(`\\b${name}\\b`))
}
