/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { getAiChatLabels } from './ai-chat-labels'

const leaves = (value: unknown, path = ''): readonly (readonly [string, unknown])[] =>
  typeof value === 'object' && value !== null
    ? Object.entries(value).flatMap(([key, inner]) => leaves(inner, `${path}${key}.`))
    : [[path.slice(0, -1), value]]

describe('getAiChatLabels', () => {
  test('every label of the panel is a non-empty string, in English and in French', () => {
    const english = leaves(getAiChatLabels('en'))
    const french = leaves(getAiChatLabels('fr-FR'))
    expect(english.map(([path]) => path)).toEqual(french.map(([path]) => path))
    expect([...english, ...french].filter(([, v]) => typeof v !== 'string' || v === '')).toEqual([])
    expect(english.map(([path]) => path)).toContain('composer.voiceError')
  })

  test('an author renames a label under `sovrium.aiChat.<key>`', () => {
    const labels = getAiChatLabels('fr', {
      default: 'fr',
      supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
      translations: { fr: { 'sovrium.aiChat.placeholder': 'Posez votre question…' } },
    } as never)
    expect(labels.placeholder).toBe('Posez votre question…')
    expect(labels.branch.retry).toBe('Réessayer')
  })

  test('a language the engine does not ship reads English', () => {
    expect(getAiChatLabels('de').placeholder).toBe('Ask a question…')
    expect(getAiChatLabels(undefined).retry).toBe('Retry')
  })
})
