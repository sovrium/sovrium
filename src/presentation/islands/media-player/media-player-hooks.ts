/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useEffect, useState } from 'react'

/** What the drawn player shows of its media element, read from the element itself. */
export interface MediaState {
  readonly paused: boolean
  readonly muted: boolean
  /** The moment, in seconds. */
  readonly time: number
  /** The length, in seconds; 0 while it is not known (or the recording is a live stream). */
  readonly duration: number
  /** Whether the box holding picture and bar is the page's full-screen element. */
  readonly fullScreen: boolean
  /** Whether a subtitles or captions track is showing on the picture. */
  readonly captions: boolean
}

/** A length the element reports, or 0 while it has none it can say. */
const knownSeconds = (seconds: number): number =>
  Number.isFinite(seconds) && seconds > 0 ? seconds : 0

/** The subtitles and captions tracks of a media element, which the Captions toggle shows and hides. */
export const captionTracks = (media: HTMLMediaElement): readonly TextTrack[] =>
  [...media.textTracks].filter((track) => track.kind === 'subtitles' || track.kind === 'captions')

const readState = (media: HTMLMediaElement, box: Element | null): MediaState => ({
  paused: media.paused,
  muted: media.muted,
  time: knownSeconds(media.currentTime),
  duration: knownSeconds(media.duration),
  fullScreen: box !== null && document.fullscreenElement === box,
  captions: captionTracks(media).some((track) => track.mode === 'showing'),
})

/** The element events after which the player reads the element again. */
const MEDIA_EVENTS = [
  'play',
  'pause',
  'volumechange',
  'timeupdate',
  'seeked',
  'seeking',
  'durationchange',
  'loadedmetadata',
  'emptied',
] as const

/**
 * Follow the media element: its state, re-read on every event that changes
 * what the bar shows, so a `seek` action, the keyboard or the element itself
 * moving on are all drawn the same way.
 */
export function useMediaState(
  media: HTMLMediaElement | null,
  box: Element | null
): MediaState | undefined {
  const [state, setState] = useState<MediaState | undefined>(undefined)
  useEffect(() => {
    if (media === null) return undefined
    const read = (): void => setState(readState(media, box))
    read()
    MEDIA_EVENTS.forEach((name) => media.addEventListener(name, read))
    media.textTracks.addEventListener('change', read)
    document.addEventListener('fullscreenchange', read)
    return () => {
      MEDIA_EVENTS.forEach((name) => media.removeEventListener(name, read))
      media.textTracks.removeEventListener('change', read)
      document.removeEventListener('fullscreenchange', read)
    }
  }, [media, box])
  return state
}

/**
 * Take the element over from the browser's own controls, which the server drew
 * for a reader without scripts, and start it when the author asked for
 * `autoplay`, unless the reader's system asks for reduced motion: then it waits
 * on its Play button.
 */
export function useTakeOver(media: HTMLMediaElement | null, autoplay: boolean): void {
  useEffect(() => {
    if (media === null) return
    // eslint-disable-next-line no-param-reassign -- the drawn bar replaces the browser's controls on this element
    media.controls = false
    if (autoplay && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      // A refused start (no source, a blocked autoplay) leaves the player on its Play button.
      media.play().catch(() => undefined)
    }
  }, [media, autoplay])
}

/** A moment of `seconds` as a clock: `1:15`, or `1:02:03` from an hour on. */
export function clockOf(seconds: number): string {
  const whole = Math.floor(knownSeconds(seconds))
  const hours = Math.floor(whole / 3600)
  const minutes = Math.floor((whole % 3600) / 60)
  const rest = String(whole % 60).padStart(2, '0')
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`
}

/** How far one arrow key moves the position, in seconds. */
export const ARROW_STEP_SECONDS = 5

/**
 * The moment a key on the position slider asks for, or `undefined` for a key
 * the slider leaves alone: the arrows move 5 seconds, Home goes to the start
 * and End to the end.
 */
export function momentForKey(key: string, time: number, duration: number): number | undefined {
  if (key === 'ArrowRight' || key === 'ArrowUp') return time + ARROW_STEP_SECONDS
  if (key === 'ArrowLeft' || key === 'ArrowDown') return time - ARROW_STEP_SECONDS
  if (key === 'Home') return 0
  if (key === 'End') return duration
  return undefined
}

/** Move the element to `seconds`, kept inside the recording. */
export function seekTo(media: HTMLMediaElement, seconds: number): void {
  const end = knownSeconds(media.duration)
  const moment = Math.max(0, end > 0 ? Math.min(seconds, end) : seconds)
  // eslint-disable-next-line no-param-reassign -- moving the element is the slider's whole job
  media.currentTime = moment
}
