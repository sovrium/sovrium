/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateAssetReferences, validateSampleDataReferences } from './asset-reference-validation'

const step = (asset: string) => ({
  name: 'render',
  type: 'document',
  operator: 'generateImage',
  props: { template: { asset } },
})

describe('validateAssetReferences', () => {
  test('a declared asset passes', () => {
    expect(
      validateAssetReferences({
        assets: [{ path: 'templates/badge.svg' }],
        automations: [{ name: 'badges', actions: [step('templates/badge.svg')] }],
      })
    ).toEqual([])
  })

  test('an undeclared one is refused, naming the automation and the path', () => {
    const [message] = validateAssetReferences({
      assets: [{ path: 'templates/badge.svg' }],
      automations: [{ name: 'badges', actions: [step('templates/speaker.svg')] }],
    })
    expect(message).toContain('automation "badges"')
    expect(message).toContain('templates/speaker.svg')
  })

  test('nested loop actions, list inputs and action templates are walked', () => {
    const messages = validateAssetReferences({
      automations: [
        {
          name: 'merge',
          actions: [
            {
              type: 'loop',
              operator: 'forEach',
              props: { actions: [{ props: { inputs: [{ asset: 'legal/terms.pdf' }] } }] },
            },
          ],
        },
      ],
      actions: [{ name: 'mailer', action: { props: { attachments: [{ asset: 'x.pdf' }] } } }],
    })
    expect(messages).toHaveLength(2)
    expect(messages[1]).toContain('action template "mailer"')
  })
})

describe('validateSampleDataReferences', () => {
  test('refuses a sampleData path no data asset declares, and accepts a declared one', () => {
    const assets = [
      { path: 'templates/invoice.html', sampleData: 'samples/invoce.json' },
      { path: 'samples/invoice.json' },
    ]
    expect(validateSampleDataReferences({ assets })[0]).toContain(
      'asset "templates/invoice.html": sampleData "samples/invoce.json" is not a declared data asset'
    )
    expect(
      validateSampleDataReferences({
        assets: [{ path: 'templates/invoice.html', sampleData: 'samples/invoice.json' }, assets[1]],
      })
    ).toEqual([])
  })
})
