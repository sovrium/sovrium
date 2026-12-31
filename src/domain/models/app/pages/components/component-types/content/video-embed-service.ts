/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The player a `video` component's address opens: a YouTube page
 * (`youtube.com/watch?v=`, `youtu.be/`) or a Vimeo page (`vimeo.com/<id>`)
 * becomes that provider's embed player, which the page draws in a frame; any
 * other address is a video file, drawn by the page itself (`undefined`). A
 * `start` second rides in each provider's own address: YouTube's `start=`
 * query, Vimeo's `#t=<n>s`.
 *
 * The one reading of it: the renderer draws this address, and the desktop
 * pages' frame policy lets the same player's site in.
 */
export const videoEmbedUrlOf = (
  src: string | undefined,
  start: number | undefined
): string | undefined => {
  if (!src) return undefined
  const whole = start === undefined ? undefined : Math.floor(start)
  const youtube = src.match(/youtube\.com\/watch\?v=([\w-]+)/) ?? src.match(/youtu\.be\/([\w-]+)/)
  if (youtube) {
    const query = whole === undefined ? '' : `?start=${whole}`
    return `https://www.youtube.com/embed/${youtube[1]}${query}`
  }
  const vimeo = src.match(/vimeo\.com\/(\d+)/)
  if (vimeo) {
    const fragment = whole === undefined ? '' : `#t=${whole}s`
    return `https://player.vimeo.com/video/${vimeo[1]}${fragment}`
  }
  return undefined
}
