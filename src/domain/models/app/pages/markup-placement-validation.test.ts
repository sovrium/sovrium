/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectMarkupPlacementRefusals } from './markup-placement-validation'

/** A one-page app whose HTML content is `content`, with templates and placements. */
const appWith = (
  content: string,
  templates: readonly unknown[] = [],
  placements: readonly unknown[] = []
): Record<string, unknown> => ({
  name: 'markup',
  ...(templates.length > 0 && { components: templates }),
  pages: [
    {
      name: 'markup',
      path: '/markup/:value',
      components: [{ type: 'container', content }, ...placements],
    },
  ],
})

const messages = (config: unknown): readonly string[] => collectMarkupPlacementRefusals(config)

describe('collectMarkupPlacementRefusals', () => {
  test('names the page, the path, the value, the place and what to use instead', () => {
    expect(messages(appWith('<script>go("$param.value")</script>'))).toEqual([
      'page "markup" (pages[0].components[0].content): $param.value is placed in a <script> element, where it would be written empty. Put it in a data attribute (data-value="$param.value") and read it from the script or the style, or use a component\'s property.',
    ])
  })

  test('warns once per placement, however often the value is written there', () => {
    expect(messages(appWith('<h-$param.value>T</h-$param.value>'))).toHaveLength(1)
  })

  test('names a template by its own value, and not the page that places it', () => {
    const warnings = messages(
      appWith(
        '<p>Steps</p>',
        [{ name: 'step-script', type: 'container', content: '<b onclick="go(\'$step\')">' }],
        [{ component: 'step-script', vars: { step: '$param.value' } }]
      )
    )
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toStartWith(
      'template "step-script" (components[0].content): $step is placed in an event handler (onclick)'
    )
  })

  test('says nothing of text, attribute values and addresses (the control)', () => {
    expect(
      messages(appWith('<p title="$param.v" data-v=$param.v>$param.v</p><a href="$param.v">x</a>'))
    ).toEqual([])
  })

  test('says nothing of a token the engine does not fill (the control)', () => {
    expect(messages(appWith('<script>go($el.value, `${x}`)</script>'))).toEqual([])
    expect(
      messages(
        appWith('<p>x</p>', [{ name: 't', type: 'container', content: '<script>$step</script>' }])
      )
    ).toEqual([])
  })

  test('names no release', () => {
    for (const message of messages(appWith('<script>go("$param.value")</script>'))) {
      expect(message).not.toMatch(/refused|deprecated|\d+\.\d+/)
    }
  })
})
