/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useState, type ReactElement } from 'react'
import {
  CaptionsGlyph,
  FullScreenGlyph,
  PauseGlyph,
  PlayGlyph,
  VolumeGlyph,
} from './media-player-glyphs'
import {
  captionTracks,
  clockOf,
  useMediaState,
  useTakeOver,
  type MediaState,
} from './media-player-hooks'
import { PositionBar } from './media-player-position'

/**
 * The player Sovrium draws for an `audio` or a `video` with `controls`.
 *
 * The media element stays the server's `<audio>` or `<video>`, with the
 * browser's own controls for a reader without scripts. This island enhances
 * it from an empty host beside it, in the box the server drew around both: it
 * takes the controls over and draws one named group under the picture, with
 * Play or Pause, the position slider, the elapsed and total time, and Mute or
 * Unmute; a video adds Captions (when it declares a track) and Full screen,
 * which shows the whole box. The words come resolved in the page language and
 * the classes finished (recipe, design part, floor), both from the server.
 *
 * Everything shown is read back from the element on its own events, so a
 * `seek` action or the element moving on draws the same way as a press here.
 */

interface MediaPlayerIslandProps {
  readonly kind: 'audio' | 'video'
  readonly words: Readonly<Record<string, string>>
  readonly classes: Readonly<Record<'controls' | 'button' | 'bar' | 'time', string>>
  readonly autoplay?: boolean
  readonly captions?: boolean
}

/** One button of the bar, named by its words alone (its mark is hidden). */
function BarButton({
  props,
  name,
  pressed,
  onPress,
  children,
}: {
  readonly props: MediaPlayerIslandProps
  readonly name: string | undefined
  readonly pressed?: boolean
  readonly onPress: () => void
  readonly children: ReactElement
}): ReactElement {
  return (
    <button
      type="button"
      aria-label={name}
      aria-pressed={pressed}
      data-slot={`${props.kind}-button`}
      className={props.classes.button}
      onClick={onPress}
    >
      {children}
    </button>
  )
}

/** Show the first caption track, or hide every one showing. */
const toggleCaptions = (media: HTMLMediaElement, showing: boolean): void => {
  const tracks = captionTracks(media)
  tracks.forEach((track, index) => {
    // eslint-disable-next-line no-param-reassign -- a track is shown or hidden through its mode
    track.mode = !showing && index === 0 ? 'showing' : 'hidden'
  })
}

/** Put the box holding picture and bar in full screen, or leave it. */
const toggleFullScreen = (box: Element | null, shown: boolean): void => {
  const request = shown ? document.exitFullscreen() : box?.requestFullscreen()
  // A refused request (no gesture, an embedding page that forbids it) leaves the page as it was.
  request?.catch(() => undefined)
}

/** The video's own buttons: Captions when it declares a track, and Full screen. */
function VideoButtons({
  props,
  media,
  box,
  state,
}: {
  readonly props: MediaPlayerIslandProps
  readonly media: HTMLMediaElement
  readonly box: Element | null
  readonly state: MediaState
}): ReactElement | null {
  if (props.kind !== 'video') return null
  const { words } = props
  return (
    <>
      {props.captions === true && (
        <BarButton
          props={props}
          name={words['captions']}
          pressed={state.captions}
          onPress={() => toggleCaptions(media, state.captions)}
        >
          <CaptionsGlyph />
        </BarButton>
      )}
      <BarButton
        props={props}
        name={state.fullScreen ? words['exitFullScreen'] : words['fullScreen']}
        onPress={() => toggleFullScreen(box, state.fullScreen)}
      >
        <FullScreenGlyph shown={state.fullScreen} />
      </BarButton>
    </>
  )
}

/** The bar's controls, once the element is known. */
function Controls({
  props,
  media,
  box,
  state,
}: {
  readonly props: MediaPlayerIslandProps
  readonly media: HTMLMediaElement
  readonly box: Element | null
  readonly state: MediaState
}): ReactElement {
  const { words } = props
  return (
    <>
      <BarButton
        props={props}
        name={state.paused ? words['play'] : words['pause']}
        onPress={() => (state.paused ? void media.play().catch(() => undefined) : media.pause())}
      >
        {state.paused ? <PlayGlyph /> : <PauseGlyph />}
      </BarButton>
      <PositionBar
        kind={props.kind}
        words={props.words}
        className={props.classes.bar}
        media={media}
        state={state}
      />
      <span
        data-slot={`${props.kind}-time`}
        className={props.classes.time}
      >
        {clockOf(state.time)} / {clockOf(state.duration)}
      </span>
      <BarButton
        props={props}
        name={state.muted ? words['unmute'] : words['mute']}
        onPress={() => {
          // eslint-disable-next-line no-param-reassign -- muting is a property of the element
          media.muted = !media.muted
        }}
      >
        <VolumeGlyph muted={state.muted} />
      </BarButton>
      <VideoButtons
        props={props}
        media={media}
        box={box}
        state={state}
      />
    </>
  )
}

/** The element the server drew in the same box as this island's host. */
const mediaIn = (box: Element | null): HTMLMediaElement | null =>
  box?.querySelector<HTMLMediaElement>(':scope > audio, :scope > video') ?? null

export default function MediaPlayerIsland(props: MediaPlayerIslandProps): ReactElement {
  const [group, setGroup] = useState<HTMLDivElement | null>(null)
  // The group sits in the island's host, which sits in the server's box.
  const box = group?.parentElement?.parentElement ?? null
  const media = mediaIn(box)
  const state = useMediaState(media, box)
  useTakeOver(media, props.autoplay === true)
  return (
    <div
      ref={setGroup}
      role="group"
      aria-label={props.words['player']}
      data-slot={`${props.kind}-controls`}
      className={props.classes.controls}
    >
      {media !== null && state !== undefined && (
        <Controls
          props={props}
          media={media}
          box={box}
          state={state}
        />
      )}
    </div>
  )
}
