/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parkedAgentOf, unansweredSubmission } from './agent-park'
import type { ActionRunContext } from '../shared'

const call = {
  id: 'call_send',
  name: 'browser_click',
  arguments: { role: 'button', name: 'Send' },
}

/** The run context of a step resumed from a stored output holding `pendingCall`. */
const resumedWith = (pendingCall: unknown): ActionRunContext =>
  ({ resume: { prior: { output: { pendingCall, held: [], trace: [] } } } }) as never

describe('parkedAgentOf: what the agent resumes from', () => {
  test('the gesture, without what a provider attached to it: no call goes back to the model', () => {
    const attached = { google: { thought_signature: 'c2lnbmF0dXJl' } }
    expect(parkedAgentOf(resumedWith({ ...call, attached }))?.pendingCall).toEqual(call)
    expect(parkedAgentOf(resumedWith(call))?.pendingCall).toEqual(call)
  })

  test('a run paused before an upgrade resumes with nothing sent before', () => {
    expect(parkedAgentOf(resumedWith(call))?.sent).toEqual([])
  })
})

describe('unansweredSubmission', () => {
  test('says nothing was sent, or what an earlier approval had sent', () => {
    expect(unansweredSubmission(1000)).toStartWith('submission_rejected: nobody approved')
    expect(unansweredSubmission(1000)).toEndWith('nothing was sent')
    const second = unansweredSubmission(1000, ['POST https://portal.example.com/declarations'])
    expect(second).toStartWith('Already sent after a person approved it (POST https://portal')
    expect(second).not.toContain('nothing was sent')
  })
})
