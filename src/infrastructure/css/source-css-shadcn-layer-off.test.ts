/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { shadcnLightVariables } from './source-css'

describe('shadcnLightVariables', () => {
  test('keeps shadcn names and drops the Sovrium roles', () => {
    const block = shadcnLightVariables(
      ':root {\n    --sv-bg-inset: white;\n    --input: oklch(0.922 0 0);\n    --radius: 0.625rem;\n  }'
    )
    expect(block).toContain('--input: oklch(0.922 0 0);')
    expect(block).toContain('--radius: 0.625rem;')
    expect(block).not.toContain('--sv-bg-inset')
    expect(block.startsWith(':root {')).toBe(true)
  })

  test('the default light root carries the controls’ variables', () => {
    const block = shadcnLightVariables()
    for (const name of [
      '--background',
      '--foreground',
      '--input',
      '--ring',
      '--muted-foreground',
    ]) {
      expect(block).toContain(`${name}:`)
    }
  })
})
