/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { choiceColorOf } from './choice-colors-service'

describe('choiceColorOf', () => {
  test('maps an Airtable palette name to its hex fill', () => {
    expect(choiceColorOf('airtable', 'redLight2')).toBe('#FFDCE5')
    expect(choiceColorOf('airtable', 'greenBright')).toBe('#20C933')
    expect(choiceColorOf('airtable', 'grayDark1')).toBe('#444444')
  })

  test('maps a Notion colour name to its tag fill', () => {
    expect(choiceColorOf('notion', 'red')).toBe('#FFE2DD')
    expect(choiceColorOf('notion', 'default')).toBe('#E3E2E0')
  })

  test('gives no colour for an unknown name, a non-string or a tool with no palette', () => {
    expect(choiceColorOf('airtable', 'chartreuse')).toBeUndefined()
    expect(choiceColorOf('airtable', 3)).toBeUndefined()
    expect(choiceColorOf('csv', 'redLight2')).toBeUndefined()
  })
})
