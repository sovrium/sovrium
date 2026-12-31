/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { cn } from '@/presentation/design/class-merge'
import {
  computeMediaPlayerPartClasses,
  type MediaPlayerPart,
} from '@/presentation/design/media-player-default-classes'
import type { Languages } from '@/domain/models/app/languages'
import type { ComponentDesignResolution } from '@/presentation/design/resolve-component-classes'
import type { ReactElement } from 'react'

/**
 * The player Sovrium draws for a self-hosted `audio` or `video` with
 * `controls`: the box the server draws around the element, and what it hands
 * the `media-player` island that draws the bar in it.
 *
 * The element keeps the browser's own controls in the markup, so a reader
 * without scripts can still play it; the island takes them over once it has
 * loaded. A player without `controls` is never wrapped and loads no player.
 */
export interface DrawnMediaPlayer {
  /** The box's finished classes: an audio's `root`, a video's `player` part. */
  readonly box: string
  /** The island's props: its words in the page language, its parts' classes. */
  readonly island: Readonly<Record<string, unknown>>
}

/** The parts of the bar, each drawn by the island with the classes the server finished. */
const BAR_PARTS = ['controls', 'button', 'bar', 'time'] as const

/** One part's finished classes: the recipe (unless the design replaces it), the part, its floor. */
export const mediaPlayerPartClass = (
  design: ComponentDesignResolution | undefined,
  part: MediaPlayerPart
): string =>
  cn(
    design?.replace === true ? '' : computeMediaPlayerPartClasses(part),
    design?.parts[part],
    design?.partFloors[part]
  )

/** The words of the player, in the page language: renamable under `sovrium.<key>`. */
const wordsOf = (
  kind: 'audio' | 'video',
  lang: string | undefined,
  languages: Languages | undefined
): Readonly<Record<string, string>> => {
  const word = (key: string): string =>
    resolveInterpreterString(`mediaPlayer.${key}`, lang, languages)
  const common = {
    player: word(kind),
    play: word('play'),
    pause: word('pause'),
    mute: word('mute'),
    unmute: word('unmute'),
    position: word('position'),
    positionOf: word('positionOf'),
  }
  return kind === 'audio'
    ? common
    : {
        ...common,
        fullScreen: word('fullScreen'),
        exitFullScreen: word('exitFullScreen'),
        captions: word('captions'),
      }
}

/** Whether a video declares a track the Captions toggle can show. */
const declaresCaptions = (tracks: unknown): boolean =>
  Array.isArray(tracks) &&
  tracks.some((track: { readonly kind?: unknown } | undefined) =>
    ['subtitles', 'captions'].includes(String(track?.kind ?? 'subtitles'))
  )

/**
 * The drawn player of one media element: its box's classes and the island's
 * props. `box` is the class list the box wears (an audio's resolved `root`, a
 * video's `player` part).
 */
export function drawnMediaPlayerOf(config: {
  readonly kind: 'audio' | 'video'
  readonly box: string
  readonly props: Readonly<Record<string, unknown>>
  readonly design: ComponentDesignResolution | undefined
  readonly lang: string | undefined
  readonly languages: Languages | undefined
}): DrawnMediaPlayer {
  const { kind, props, design } = config
  return {
    box: config.box,
    island: {
      kind,
      words: wordsOf(kind, config.lang, config.languages),
      classes: Object.fromEntries(
        BAR_PARTS.map((part) => [part, mediaPlayerPartClass(design, part)])
      ),
      ...(props['autoplay'] === true && { autoplay: true }),
      ...(kind === 'video' && declaresCaptions(props['tracks']) && { captions: true }),
    },
  }
}

/**
 * The box around the element and the island's empty host. An audio's box is
 * named `audio` (the element inside it is not, so the name stays on one
 * element); a video's is `video-player`, and the picture keeps `video`.
 */
export function renderDrawnMediaPlayer(
  kind: 'audio' | 'video',
  player: DrawnMediaPlayer,
  media: ReactElement
): ReactElement {
  return (
    <div
      data-slot={kind === 'audio' ? 'audio' : 'video-player'}
      className={player.box}
    >
      {media}
      <div
        data-island="media-player"
        data-island-props={JSON.stringify(player.island)}
      />
    </div>
  )
}
