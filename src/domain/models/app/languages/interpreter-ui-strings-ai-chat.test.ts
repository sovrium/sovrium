/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { INTERPRETER_UI_STRINGS } from './interpreter-ui-strings'
import { AI_CHAT_UI_STRINGS } from './interpreter-ui-strings-ai-chat'

describe('AI_CHAT_UI_STRINGS', () => {
  const keys = Object.keys(AI_CHAT_UI_STRINGS)

  test('every key sits under `aiChat.` and is part of the interpreter catalogue', () => {
    expect(keys.filter((key) => !key.startsWith('aiChat.'))).toEqual([])
    expect(keys.filter((key) => INTERPRETER_UI_STRINGS[key] === undefined)).toEqual([])
  })

  test('every key ships English and French', () => {
    const incomplete = Object.entries(AI_CHAT_UI_STRINGS)
      .filter(([, catalog]) => !catalog['en'] || !catalog['fr'])
      .map(([key]) => key)
    expect(incomplete).toEqual([])
  })

  test('the panel addresses its reader as « vous » in French', () => {
    expect(AI_CHAT_UI_STRINGS['aiChat.placeholder']?.['fr']).toBe('Posez une question…')
  })
})
