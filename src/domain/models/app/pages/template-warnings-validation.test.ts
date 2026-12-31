/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectTemplateWarnings } from './template-warnings-validation'

describe('collectTemplateWarnings', () => {
  test('warns about a template named with the reserved console- prefix', () => {
    // GIVEN: a site header named like a piece of the console
    const config = { components: [{ name: 'console-header', type: 'container' }] }

    // WHEN / THEN: one warning names the template and the prefix
    const warnings = collectTemplateWarnings(config)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]?.message).toMatch(/console-header[\s\S]*console-[\s\S]*reserved/)
  })

  test('warns about guidance on a transparent template', () => {
    // GIVEN: a transparent page frame that documents itself
    const config = {
      components: [
        {
          name: 'page-frame',
          type: 'container',
          render: 'transparent',
          guidance: { usage: 'Frames every page' },
        },
      ],
    }

    // WHEN / THEN: one warning says the guidance is drawn nowhere
    expect(collectTemplateWarnings(config).map((warning) => warning.message)).toEqual([
      expect.stringContaining('drawn nowhere'),
    ])
  })

  test('says nothing about an ordinary template, or a config with none', () => {
    // GIVEN: a named template with guidance, and configs without templates
    const config = {
      components: [{ name: 'studio-header', type: 'container', guidance: { usage: 'Top' } }],
    }

    // WHEN / THEN: no warning at all
    expect(collectTemplateWarnings(config)).toEqual([])
    expect(collectTemplateWarnings({})).toEqual([])
    expect(collectTemplateWarnings('not a config')).toEqual([])
  })
})
