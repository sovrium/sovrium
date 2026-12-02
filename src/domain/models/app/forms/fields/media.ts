/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * Media a hosted form shows between its questions (on a `section`) or on a
 * question (between its label and its control).
 *
 * Every address follows the rules of the form's cover image: a path on this
 * site or an `https://` address, with no space or control character. A PDF is
 * read from this site only, and an embed only from the page of a YouTube or
 * Vimeo video, whose id the engine reads to build the player's address itself:
 * the author's address is never framed.
 */

/** A path on this site, or an `https://` address. */
const SITE_OR_HTTPS =
  // eslint-disable-next-line no-control-regex -- the control range is the point: an address carrying one is refused
  /^(?![\s\S]*[\s\u0000-\u001f\u007f])(?:https:\/\/[^/\s][^\s]*|\/(?![/\\])[^\s]+)$/

/** The file part of an address: what comes before a query or a fragment. */
const filePart = (source: string): string => source.split(/[?#]/, 1)[0] ?? ''

/** A check that `source` is on this site or https, and its file ends with one of `extensions`. */
const mediaFileCheck = (what: string, extensions: readonly string[]) =>
  Schema.makeFilter<string>(
    (source) =>
      (SITE_OR_HTTPS.test(source) &&
        extensions.some((extension) => filePart(source).toLowerCase().endsWith(extension))) ||
      `A form ${what} must be a path on this site (starting with /) or an https:// address, ending in ${extensions.join(', ')}; got ${JSON.stringify(source)}`,
    { toJsonSchema: () => ({ pattern: SITE_OR_HTTPS.source }) }
  )

/** A path on this site only, ending in `.pdf`. */
const SITE_PDF = /^\/(?![/\\])[^\s?#]+\.pdf$/i

const pdfCheck = Schema.makeFilter<string>(
  (source) =>
    SITE_PDF.test(source) ||
    `A form PDF must be a file of this site, a path starting with / and ending in .pdf; got ${JSON.stringify(source)}`,
  { toJsonSchema: () => ({ pattern: SITE_PDF.source }) }
)

/** A path on this site only, ending in `.vtt`: a browser drops captions of another site unless it allows them. */
const SITE_VTT = /^\/(?![/\\])[^\s?#]+\.vtt$/i

const captionsCheck = Schema.makeFilter<string>(
  (source) =>
    SITE_VTT.test(source) ||
    `A video's captions must be a file of this site, a path starting with / and ending in .vtt; got ${JSON.stringify(source)}`,
  { toJsonSchema: () => ({ pattern: SITE_VTT.source }) }
)

/** The pages of a video the engine knows how to play: YouTube's three, and Vimeo's. */
const EMBED_PAGES: readonly RegExp[] = [
  /^https:\/\/(?:www\.|m\.)?youtube\.com\/watch\?v=[A-Za-z0-9_-]{11}(?:&[A-Za-z0-9_=&.-]*)?$/,
  /^https:\/\/youtu\.be\/[A-Za-z0-9_-]{11}(?:\?[A-Za-z0-9_=&.-]*)?$/,
  /^https:\/\/(?:www\.)?youtube\.com\/shorts\/[A-Za-z0-9_-]{11}$/,
  /^https:\/\/(?:www\.)?vimeo\.com\/\d{1,12}$/,
]

const embedCheck = Schema.makeFilter<string>(
  (source) =>
    EMBED_PAGES.some((page) => page.test(source)) ||
    `A form embed must be the page of a YouTube video (https://www.youtube.com/watch?v=…, https://youtu.be/…) or of a Vimeo video (https://vimeo.com/…); got ${JSON.stringify(source)}`
)

const titleOf = (what: string) =>
  Schema.String.annotate({
    description: `The ${what}'s name, read by a screen reader as its accessible name. Accepts a \`$t:\` key.`,
  }).pipe(Schema.check(Schema.isMinLength(1)))

const caption = Schema.optional(
  Schema.String.annotate({
    description: 'Words printed under the media, as text. Accepts a `$t:` key.',
  })
)

const FormMediaImageSchema = Schema.Struct({
  type: Schema.Literal('image').annotate({ description: 'A picture.' }),
  src: Schema.String.annotate({
    description:
      "Where the picture is read from: a path on this site, such as a file of the app's public folder (`/menu/tagine.avif`), or an `https://` address. Loaded only as the respondent scrolls to it.",
  }).pipe(
    Schema.check(
      mediaFileCheck('image', ['.avif', '.webp', '.png', '.jpg', '.jpeg', '.gif', '.svg'])
    )
  ),
  alt: Schema.String.annotate({
    description:
      'Text read out in place of the picture by a screen reader, and shown when it cannot load. An empty string marks a picture that only decorates. Accepts a `$t:` key.',
  }),
  caption,
})

const FormMediaVideoSchema = Schema.Struct({
  type: Schema.Literal('video').annotate({ description: 'A video file.' }),
  src: Schema.String.annotate({
    description:
      'Where the video file is read from: a path on this site or an `https://` address, ending in `.mp4` or `.webm`. Drawn with the browser controls; it never plays by itself and fetches only its size until played.',
  }).pipe(Schema.check(mediaFileCheck('video', ['.mp4', '.webm']))),
  title: titleOf('video'),
  captions: Schema.optional(
    Schema.String.annotate({
      description:
        "A captions file (`.vtt`) for the video, a path on this site, such as a file of the app's public folder (`/media/kitchen.en.vtt`), offered as its captions track. Captions on another site are refused: a browser drops them unless that site allows it.",
    }).pipe(Schema.check(captionsCheck))
  ),
  caption,
})

const FormMediaAudioSchema = Schema.Struct({
  type: Schema.Literal('audio').annotate({ description: 'A sound file.' }),
  src: Schema.String.annotate({
    description:
      'Where the sound file is read from: a path on this site or an `https://` address, ending in `.mp3`, `.m4a`, `.ogg` or `.wav`. Drawn with the browser controls; it never plays by itself and fetches nothing until played.',
  }).pipe(Schema.check(mediaFileCheck('audio file', ['.mp3', '.m4a', '.ogg', '.wav']))),
  title: titleOf('sound'),
  caption,
})

const FormMediaPdfSchema = Schema.Struct({
  type: Schema.Literal('pdf').annotate({ description: 'A PDF document of this site.' }),
  src: Schema.String.annotate({
    description:
      "Where the PDF is read from: a path on this site, such as a file of the app's public folder (`/menu/spring-menu.pdf`). A PDF on another site is refused. Drawn in a frame, with a link that opens it in a new tab.",
  }).pipe(Schema.check(pdfCheck)),
  title: titleOf('document'),
  caption,
})

const FormMediaEmbedSchema = Schema.Struct({
  type: Schema.Literal('embed').annotate({ description: 'A YouTube or Vimeo video.' }),
  src: Schema.String.annotate({
    description:
      "The page of a YouTube video (`https://www.youtube.com/watch?v=…`, `https://youtu.be/…`, `https://www.youtube.com/shorts/…`) or of a Vimeo video (`https://vimeo.com/…`). Drawn as a button: nothing is asked of YouTube or Vimeo until the respondent presses it, and the player then opens in a sandboxed frame whose address the engine builds from the video's id (YouTube's no-cookie player, Vimeo's do-not-track one). Any other site is refused.",
  }).pipe(Schema.check(embedCheck)),
  title: titleOf('video'),
  caption,
})

/**
 * A picture, a video, a sound, a PDF or a YouTube or Vimeo video drawn on a
 * hosted form, chosen by `type`.
 */
export const FormMediaSchema = Schema.Union([
  FormMediaImageSchema,
  FormMediaVideoSchema,
  FormMediaAudioSchema,
  FormMediaPdfSchema,
  FormMediaEmbedSchema,
]).annotate({
  identifier: 'FormMedia',
  title: 'Form Media',
  description:
    'A picture (`image`), a video file (`video`), a sound file (`audio`), a PDF of this site (`pdf`) or a YouTube or Vimeo video (`embed`), chosen by `type`, drawn on a hosted form. Its alt text, title and caption are printed as text.',
})

/** @public */
export type FormMedia = Schema.Schema.Type<typeof FormMediaSchema>
