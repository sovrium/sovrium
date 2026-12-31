/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  changedWhileWaitingError,
  keptForResumeOf,
  matchResumeFrames,
  parseResumeCursor,
  shownCursorOf,
  type ResumeFrame,
} from './run-resume-cursor-service'

const wait = (name: string) => ({ name, type: 'delay', operator: 'wait' })

const ACTIONS = [
  { name: 'compose', type: 'code' },
  {
    name: 'routeByPlan',
    type: 'path',
    props: {
      paths: [
        {
          name: 'enterprise',
          actions: [
            { name: 'eachSeat', type: 'loop', props: { actions: [wait('spaceOut'), wait('x')] } },
          ],
        },
      ],
    },
  },
]

const FRAMES: readonly ResumeFrame[] = [
  { step: 'routeByPlan', index: 1, kind: 'path', branch: 'enterprise', selected: ['enterprise'] },
  { step: 'eachSeat', index: 0, kind: 'loop', item: 1, itemValue: 'ines@acme.test' },
  { step: 'spaceOut', index: 0 },
]

const parse = (frames: readonly unknown[]) => parseResumeCursor({ v: 1, frames })

describe('parseResumeCursor', () => {
  test('reads a version-1 cursor back', () => {
    expect(parseResumeCursor({ v: 1, frames: FRAMES })).toEqual({ v: 1, frames: FRAMES })
  })

  test('keeps what the run holds to go on with, and shows it to nobody', () => {
    const kept = {
      kept: [{ row: 0, at: '/output/password', value: 'Genet-47' }],
      secrets: ['tok_1'],
      passwords: ['Genet-47'],
    }
    const cursor = { v: 1, frames: FRAMES, ...kept }
    expect(parseResumeCursor(cursor)).toEqual(cursor as never)
    expect(keptForResumeOf(cursor)).toEqual(kept)
    const shown = shownCursorOf(cursor)
    expect(JSON.stringify(shown)).not.toMatch(/Genet-47|tok_1|ines@acme/)
    expect(shown).toMatchObject({ v: 1, frames: [{ step: 'routeByPlan' }, { item: 1 }, {}] })
  })

  test('a run paused inside a step keeps the same without a frame', () => {
    const cursor = { v: 1, frames: [], passwords: ['Genet-47'] }
    expect(parseResumeCursor(cursor)).toBeUndefined()
    expect(keptForResumeOf(cursor)).toEqual({ passwords: ['Genet-47'] })
    expect(keptForResumeOf(null)).toEqual({})
  })

  test('refuses anything else', () => {
    expect(parseResumeCursor(null)).toBeUndefined()
    expect(parseResumeCursor({ v: 2, frames: FRAMES })).toBeUndefined()
    expect(parseResumeCursor({ v: 1, frames: [] })).toBeUndefined()
    expect(parseResumeCursor({ v: 1, frames: [{ step: 3 }] })).toBeUndefined()
  })

  test('refuses a cursor whose frames a park could not have written', () => {
    const [path, loop, waitStep] = FRAMES
    expect(parse([{ step: 'spaceOut', index: -1 }])).toBeUndefined()
    expect(parse([{ step: 'spaceOut', index: 0.5 }])).toBeUndefined()
    expect(parse([path, { ...loop, item: -1 }, waitStep])).toBeUndefined()
    expect(parse([path, { step: 'eachSeat', index: 0, kind: 'loop' }, waitStep])).toBeUndefined()
    expect(parse([{ step: 'routeByPlan', index: 1, kind: 'path' }, loop, waitStep])).toBeUndefined()
    expect(parse([{ step: 'routeByPlan', index: 1 }, loop, waitStep])).toBeUndefined()
    expect(parse([path, loop])).toBeUndefined()
  })
})

describe('matchResumeFrames', () => {
  test('answers the position of each frame in the current configuration', () => {
    expect(matchResumeFrames(ACTIONS, FRAMES)).toEqual({ ok: true, positions: [1, 0, 0] })
  })

  test('a frame matches by name, wherever the step moved in its body', () => {
    const moved = [ACTIONS[1], ACTIONS[0]] as typeof ACTIONS
    expect(matchResumeFrames(moved, FRAMES)).toEqual({ ok: true, positions: [0, 0, 0] })
  })

  test('a renamed wait step is missing, inside the loop that held it', () => {
    const [, path] = ACTIONS
    const renamed = JSON.parse(JSON.stringify([path]).replace('spaceOut', 'pause'))
    const match = matchResumeFrames(renamed, FRAMES)
    expect(match).toEqual({ ok: false, missing: 'spaceOut', within: 'eachSeat' })
    if (!match.ok) {
      expect(changedWhileWaitingError(match)).toMatch(/changed while the run was waiting/)
      expect(changedWhileWaitingError(match)).toContain("'spaceOut'")
    }
  })

  test('a removed branch, or a container of another kind, does not match', () => {
    const renamedBranch = JSON.parse(JSON.stringify(ACTIONS).replace('"enterprise"', '"plus"'))
    expect(matchResumeFrames(renamedBranch, FRAMES)).toMatchObject({
      ok: false,
      missing: 'enterprise',
    })
    const notALoop = [{ name: 'eachSeat', type: 'code' }]
    expect(matchResumeFrames(notALoop, FRAMES.slice(1))).toMatchObject({ ok: false })
  })

  test('a removed top-level step is missing from the automation itself', () => {
    const match = matchResumeFrames([ACTIONS[0]] as typeof ACTIONS, FRAMES)
    expect(match).toEqual({ ok: false, missing: 'routeByPlan' })
    if (!match.ok) expect(changedWhileWaitingError(match)).toContain('no longer one of its steps')
  })
})
