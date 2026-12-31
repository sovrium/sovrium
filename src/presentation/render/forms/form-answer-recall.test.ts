/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { holdRecallsInMarkdown, releaseRecallsInHtml } from './form-answer-recall'

const recallOf = (text: string) => ({ form: 'f', answers: { nickname: { text } } })

describe('a recalled answer stays text', () => {
  test.each(['- item', '1. x', '++x++', '- ++loud++ Sam'])('%p creates no element', (answer) => {
    const html = releaseRecallsInHtml(
      holdRecallsInMarkdown('We will greet you as {{nickname}}.'),
      recallOf(answer)
    )
    expect(html).not.toMatch(/<(ul|ol|li|u|p)\b/)
    expect(html).toContain(answer)
  })

  test('on a line of its own, a recall is no list item either', () => {
    const html = releaseRecallsInHtml(holdRecallsInMarkdown('Hello\n{{nickname}}'), recallOf('- a'))
    expect(html).not.toMatch(/<(ul|ol|li)\b/)
  })

  test('the author’s own list still draws around a recall', () => {
    const html = releaseRecallsInHtml(
      holdRecallsInMarkdown('- hello {{nickname}}\n- bye'),
      recallOf('++x++')
    )
    expect(html).toContain(
      '<ul><li>hello <span class="form-recall form-recall--nickname">++x++</span></li>'
    )
  })
})
