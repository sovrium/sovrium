/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { codeNoticeBlock, siteLines } from './code-notice'

describe('siteLines', () => {
  test('names the program and each step that runs code', () => {
    expect(
      siteLines({ appTs: true, steps: [{ automation: 'notify-sales', step: 'format' }] })
    ).toEqual([
      'app.ts runs as a program when the project starts.',
      'The automation notify-sales runs TypeScript in its step format, with the access the project has.',
    ])
  })

  test('shows the control characters of a name the source chose, on one line', () => {
    const lines = siteLines({
      appTs: false,
      steps: [{ automation: 'notify\u001b[2K\nsales', step: 'for\u202emat' }],
    })
    expect(lines).toEqual([
      'The automation notify\\x1b[2K\\x0asales runs TypeScript in its step for\\u202emat, with the access the project has.',
    ])
  })

  test('says nothing for a project with no code', () => {
    expect(codeNoticeBlock({ appTs: false, steps: [] }, 'It contains code.')).toEqual([])
  })
})
