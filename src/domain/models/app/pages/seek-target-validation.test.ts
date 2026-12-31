/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateAllSeekTargets } from './seek-target-validation'

const seek = (target: string) => ({ type: 'seek', target, time: '$record.start' })
const player = { type: 'video', props: { id: 'call-player', src: '/media/call.mp4' } }
const meeting = (components: readonly unknown[]) => ({ pages: [{ name: 'meeting', components }] })

describe('validateAllSeekTargets', () => {
  test('accepts a seek whose target is a video or an audio on its page', () => {
    expect(
      validateAllSeekTargets(meeting([{ type: 'list', onRowClick: seek('call-player') }, player]))
    ).toBe(true)
    const audio = { type: 'audio', props: { id: 'call-player' } }
    expect(
      validateAllSeekTargets(meeting([{ type: 'button', action: seek('call-player') }, audio]))
    ).toBe(true)
  })

  test('refuses a target naming no component, naming the target and the page', () => {
    const result = validateAllSeekTargets(
      meeting([{ type: 'list', onRowClick: seek('cal-player') }, player])
    )
    expect(result).toContain("seek: target 'cal-player' (on page 'meeting') names no component")
  })

  test('refuses a target naming a component that is not a player, naming its type', () => {
    const notes = { type: 'textarea', props: { id: 'notes' } }
    const result = validateAllSeekTargets(
      meeting([{ type: 'list', onRowClick: seek('notes') }, notes])
    )
    expect(result).toContain("'notes'")
    expect(result).toContain('names a textarea')
  })

  test('finds a seek at any depth and counts a player inside a closed dialog', () => {
    const dialog = { type: 'dialog', props: { id: 'watch' }, children: [player] }
    const rows = { type: 'list', children: [{ type: 'button', action: seek('call-player') }] }
    expect(validateAllSeekTargets(meeting([rows, dialog]))).toBe(true)
    const card = { type: 'gallery', galleryCard: { onClick: seek('elsewhere') } }
    expect(validateAllSeekTargets(meeting([card, player]))).toContain("'elsewhere'")
  })

  test('leaves what cannot be known statically alone', () => {
    expect(
      validateAllSeekTargets(meeting([{ type: 'button', action: seek('clip-$record.id') }]))
    ).toBe(true)
    const rowPlayer = { type: 'audio', props: { id: 'clip-$record.id' } }
    expect(
      validateAllSeekTargets(meeting([rowPlayer, { type: 'button', action: seek('typo') }]))
    ).toBe(true)
    expect(
      validateAllSeekTargets(
        meeting([{ $ref: 'player-card' }, { type: 'button', action: seek('typo') }])
      )
    ).toBe(true)
  })

  test('does not reach across pages, and accepts an app with no pages', () => {
    const app = {
      pages: [
        { name: 'meeting', components: [{ type: 'button', action: seek('call-player') }] },
        { name: 'watch', components: [player] },
      ],
    }
    expect(validateAllSeekTargets(app)).toContain("(on page 'meeting')")
    expect(validateAllSeekTargets({})).toBe(true)
  })
})
