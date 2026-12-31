/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The interpreter strings of the player Sovrium draws for an `audio` or a
 * `video` with `controls`: the name of the player, of each of its buttons and
 * of its position slider, and how the slider reads its moment aloud. The
 * server resolves them in the page language and hands them to the player.
 * Part of the interpreter catalogue through the controls table; an author
 * renames any key under `sovrium.<key>`.
 */
export const MEDIA_PLAYER_UI_STRINGS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'mediaPlayer.audio': { en: 'Audio player', fr: 'Lecteur audio' },
  'mediaPlayer.video': { en: 'Video player', fr: 'Lecteur vidéo' },
  'mediaPlayer.play': { en: 'Play', fr: 'Lecture' },
  'mediaPlayer.pause': { en: 'Pause', fr: 'Pause' },
  'mediaPlayer.mute': { en: 'Mute', fr: 'Couper le son' },
  'mediaPlayer.unmute': { en: 'Unmute', fr: 'Rétablir le son' },
  'mediaPlayer.position': { en: 'Playback position', fr: 'Position de lecture' },
  /** How the slider reads its moment: `{elapsed}` and `{total}` are times such as `0:05` and `1:15`. */
  'mediaPlayer.positionOf': { en: '{elapsed} of {total}', fr: '{elapsed} sur {total}' },
  'mediaPlayer.fullScreen': { en: 'Full screen', fr: 'Plein écran' },
  'mediaPlayer.exitFullScreen': { en: 'Exit full screen', fr: 'Quitter le plein écran' },
  'mediaPlayer.captions': { en: 'Captions', fr: 'Sous-titres' },
}
