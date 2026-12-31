/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useMemo, type KeyboardEvent, type PointerEvent, type ReactElement } from 'react'
import { clockOf, momentForKey, seekTo, type MediaState } from './media-player-hooks'

/** The fraction of the track a pointer at `clientX` is on. */
const fractionAt = (track: HTMLElement, clientX: number): number => {
  const box = track.getBoundingClientRect()
  return box.width > 0 ? Math.min(1, Math.max(0, (clientX - box.left) / box.width)) : 0
}

/** The position slider: Tab reaches it, the arrows, Home and End move it, a pointer drags it. */
export function PositionBar({
  kind,
  words,
  className,
  media,
  state,
}: {
  readonly kind: 'audio' | 'video'
  readonly words: Readonly<Record<string, string>>
  readonly className: string
  readonly media: HTMLMediaElement
  readonly state: MediaState
}): ReactElement {
  const seekToPointer = (event: PointerEvent<HTMLDivElement>): void =>
    seekTo(media, fractionAt(event.currentTarget, event.clientX) * state.duration)
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const moment = momentForKey(event.key, media.currentTime, state.duration)
    if (moment === undefined) return
    event.preventDefault()
    seekTo(media, moment)
  }
  const percent = state.duration > 0 ? (state.time / state.duration) * 100 : 0
  const fill = useMemo(() => ({ width: `${percent}%` }), [percent])
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={words['position']}
      aria-valuemin={0}
      aria-valuemax={Math.round(state.duration)}
      aria-valuenow={Math.round(state.time)}
      aria-valuetext={(words['positionOf'] ?? '{elapsed}')
        .replace('{elapsed}', clockOf(state.time))
        .replace('{total}', clockOf(state.duration))}
      data-slot={`${kind}-bar`}
      className={className}
      onKeyDown={onKeyDown}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId)
        seekToPointer(event)
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) seekToPointer(event)
      }}
    >
      <span style={fill} />
    </div>
  )
}
