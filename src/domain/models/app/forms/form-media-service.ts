/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The player an embed (`media.type: embed`) opens, built by the engine from
 * the video's id alone.
 *
 * The schema already refused any address that is not the page of a YouTube or
 * Vimeo video. Here the id is read out of that page again, against its own
 * strict pattern, and the player's address is written from it on a fixed
 * host: YouTube's no-cookie player, Vimeo's do-not-track one. The author's
 * address is never framed, so nothing of it (a query, a fragment, a lookalike
 * host) can reach the frame.
 */

import { parseUrl } from '@/domain/kernel/url/parse-url'

/** The two providers the engine plays. */
export type FormEmbedProvider = 'YouTube' | 'Vimeo'

/** The player of an embed: its provider, and the address the frame opens. */
export interface FormEmbedPlayer {
  readonly provider: FormEmbedProvider
  readonly player: string
}

/** A YouTube id: eleven characters of `A-Za-z0-9_-`. */
const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/

/** A Vimeo id: digits. */
const VIMEO_ID = /^\d{1,12}$/

/** The id a YouTube page names, by the three page shapes the schema accepts. */
const youtubeIdOf = (url: Readonly<URL>): string | undefined => {
  const host = url.hostname
  if (host === 'youtu.be') return url.pathname.slice(1)
  if (host !== 'youtube.com' && host !== 'www.youtube.com' && host !== 'm.youtube.com')
    return undefined
  if (url.pathname === '/watch') return url.searchParams.get('v') ?? undefined
  const shorts = /^\/shorts\/([^/]+)$/.exec(url.pathname)
  return shorts?.[1]
}

/** The id a Vimeo page names. */
const vimeoIdOf = (url: Readonly<URL>): string | undefined =>
  url.hostname === 'vimeo.com' || url.hostname === 'www.vimeo.com'
    ? /^\/([^/]+)$/.exec(url.pathname)?.[1]
    : undefined

/** The address `source` parses to, over https with no credentials; nothing otherwise. */
const httpsUrlOf = (source: string): Readonly<URL> | undefined => {
  const url = parseUrl(source)
  return url?.protocol === 'https:' && url.username === '' && url.password === '' ? url : undefined
}

/**
 * The player of a YouTube or Vimeo page, built from the video's id, or nothing
 * for any other address (the schema refuses those first).
 */
export const formEmbedPlayerOf = (source: string): FormEmbedPlayer | undefined => {
  const url = httpsUrlOf(source)
  if (url === undefined) return undefined
  const youtube = youtubeIdOf(url)
  if (youtube !== undefined && YOUTUBE_ID.test(youtube)) {
    return { provider: 'YouTube', player: `https://www.youtube-nocookie.com/embed/${youtube}` }
  }
  const vimeo = vimeoIdOf(url)
  if (vimeo !== undefined && VIMEO_ID.test(vimeo)) {
    return { provider: 'Vimeo', player: `https://player.vimeo.com/video/${vimeo}?dnt=1` }
  }
  return undefined
}

/** The hosts an embed's frame may open: the only ones a form page lets a frame reach. */
export const FORM_EMBED_PLAYER_ORIGINS: readonly string[] = [
  'https://www.youtube-nocookie.com',
  'https://player.vimeo.com',
]

/** Whether a form draws media on a section or a question (`media`). */
export const formDrawsMedia = (form: { readonly fields: ReadonlyArray<object> }): boolean =>
  form.fields.some(
    (field) => 'media' in field && (field as { readonly media?: unknown }).media !== undefined
  )
