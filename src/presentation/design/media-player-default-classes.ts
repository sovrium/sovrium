/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The player Sovrium draws for an `audio` or a `video` with `controls`.
 *
 * The bar of controls is a row under the picture (never over it): the ghost
 * icon buttons of the button recipe, a thin position track filled up to the
 * moment, and the elapsed and total time in tabular figures so the row does
 * not jitter as the clock runs. A video's `player` is the box holding the
 * picture and the bar, which is what goes full screen; an audio's box is its
 * `root` (`interactive-content-default-classes.ts`). The design parts are
 * `controls`, `button`, `bar` and `time`, plus `player` on a video.
 */

import { computeButtonDefaultClasses } from './button-default-classes'

/** One part of the drawn player. */
export type MediaPlayerPart = 'player' | 'controls' | 'button' | 'bar' | 'time'

/**
 * A video's box: the picture over the bar. Full screen, the picture takes the
 * room the bar leaves and the box takes the page's ground.
 */
const PLAYER =
  'flex w-full flex-col gap-1 [&:fullscreen]:bg-background [&:fullscreen>video]:min-h-0 [&:fullscreen>video]:flex-1'

/** The row of controls, spanning its box. */
const CONTROLS = 'flex w-full items-center gap-1'

/** A ghost icon button, which reads as pressed while its state is on (captions). */
const BUTTON = `${computeButtonDefaultClasses({ variant: 'ghost', size: 'icon' })} aria-pressed:bg-muted`

/**
 * The position track: as tall as a hairline, with room around it to aim at,
 * filled up to the moment by its one child. Focus draws the button's ring.
 */
const BAR =
  'relative h-1.5 min-w-16 flex-1 cursor-pointer touch-none rounded-full bg-muted outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&>span]:absolute [&>span]:inset-y-0 [&>span]:left-0 [&>span]:rounded-full [&>span]:bg-primary'

/** The elapsed and total time. */
const TIME = 'shrink-0 px-1 text-xs text-muted-foreground tabular-nums'

const RECIPES: Readonly<Record<MediaPlayerPart, string>> = {
  player: PLAYER,
  controls: CONTROLS,
  button: BUTTON,
  bar: BAR,
  time: TIME,
}

/** The recipe of one part of the drawn player. */
export const computeMediaPlayerPartClasses = (part: MediaPlayerPart): string => RECIPES[part]
