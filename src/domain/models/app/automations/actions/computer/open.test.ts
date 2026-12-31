/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ComputerOpenActionSchema } from './open'

const decode = Schema.decodeUnknownSync(ComputerOpenActionSchema)
const open = (props: Readonly<Record<string, unknown>>) =>
  decode({ name: 'openIt', type: 'computer', operator: 'open', props })

describe('ComputerOpenActionSchema', () => {
  test('should decode a web address, an email and a document', () => {
    expect(open({ url: 'https://portal.example.com/declarations' }).props.url).toContain('https:')
    expect(open({ url: 'mailto:contact@maison-lefevre.example' }).props.url).toContain('mailto:')
    expect(open({ folder: 'contracts', path: 'acme.pdf' }).props.path).toBe('acme.pdf')
  })

  test('should accept a templated address, judged when it is rendered', () => {
    expect(open({ url: '{{trigger.data.link}}' }).props.url).toBe('{{trigger.data.link}}')
  })

  test('should refuse a written address of another scheme', () => {
    for (const url of [
      'file:///etc/passwd',
      'javascript:alert(1)',
      'vscode://open',
      'portal.example.com',
    ]) {
      expect(() => open({ url })).toThrow(/http:, https: and mailto:/)
    }
  })

  test('should refuse both targets, no target, or a folder without a path', () => {
    expect(() => open({ url: 'https://a.example', folder: 'contracts', path: 'a.pdf' })).toThrow(
      /never both/
    )
    expect(() => open({})).toThrow(/needs a target/)
    expect(() => open({ folder: 'contracts' })).toThrow(/both folder and path/)
  })
})
