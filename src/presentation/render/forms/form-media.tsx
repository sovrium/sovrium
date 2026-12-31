/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/* eslint-disable react-refresh/only-export-components -- SSR-only: the media,
   its resolution and the classes its frames share are read together. */

/**
 * The media a hosted form shows on a `section` (at its place, under its heading)
 * or on a question (between its label and its control).
 *
 * Every address was checked when the config was read: a path on this site or an
 * `https://` address, a PDF of this site only, an embed only from the page of a
 * YouTube or Vimeo video. Nothing heavy is fetched before it is wanted: a picture
 * loads lazily, a video asks for its size only, a sound for nothing, and neither
 * plays by itself. An embed asks nothing of its provider either: it is drawn as
 * a link to the video's page, which the form's runtime turns into a button; the
 * press opens a sandboxed frame on the player the engine built from the video's
 * id (`formEmbedPlayerOf`), never on the author's address. Alt text, titles and
 * captions are printed as text.
 */

import { formEmbedPlayerOf } from '@/domain/models/app/forms/form-media-service'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import {
  buttonSlotAttributes,
  computeButtonDefaultClasses,
} from '@/presentation/design/button-default-classes'
import { resolveText } from './form-field-text'
import type { FormMedia } from '@/domain/models/app/forms'
import type { FormEmbedProvider } from '@/domain/models/app/forms/form-media-service'
import type { Languages } from '@/domain/models/app/languages'

/** Media resolved for one render: its texts in the page language, an embed's player built. */
export type ResolvedFormMedia =
  | {
      readonly type: 'image'
      readonly src: string
      readonly alt: string
      readonly caption?: string
    }
  | {
      readonly type: 'video'
      readonly src: string
      readonly title: string
      readonly captions?: string
      readonly caption?: string
    }
  | {
      readonly type: 'audio'
      readonly src: string
      readonly title: string
      readonly caption?: string
    }
  | {
      readonly type: 'pdf'
      readonly src: string
      readonly title: string
      readonly newTab: string
      readonly caption?: string
    }
  | {
      readonly type: 'embed'
      readonly src: string
      readonly title: string
      readonly provider: FormEmbedProvider
      readonly player: string
      readonly loadLabel: string
      readonly caption?: string
    }

/** What the texts of one render are read in. */
interface MediaTextContext {
  readonly languages: Languages | undefined
  readonly activeLang: string | undefined
  /** The page language, for the engine's own words. */
  readonly lang: string
}

const textOf = (value: string, ctx: MediaTextContext): string =>
  resolveText(value, ctx.languages, '', ctx.activeLang)

const captionOf = (caption: string | undefined, ctx: MediaTextContext) =>
  caption === undefined ? {} : { caption: textOf(caption, ctx) }

/** An embed resolved: its player built from the id; nothing when none can be (refused at load). */
const resolveEmbed = (
  media: Extract<FormMedia, { readonly type: 'embed' }>,
  ctx: MediaTextContext
): ResolvedFormMedia | undefined => {
  const built = formEmbedPlayerOf(media.src)
  if (built === undefined) return undefined
  const title = textOf(media.title, ctx)
  const words = resolveInterpreterString('form.mediaEmbedLoad', ctx.lang, ctx.languages)
  return {
    type: 'embed',
    src: media.src,
    title,
    ...built,
    loadLabel: words.replace('{title}', title).replace('{provider}', built.provider),
    ...captionOf(media.caption, ctx),
  }
}

/** A field's or a section's media, its texts resolved for this render. */
export const resolveFormMedia = (
  media: FormMedia | undefined,
  ctx: MediaTextContext
): ResolvedFormMedia | undefined => {
  if (media === undefined) return undefined
  if (media.type === 'embed') return resolveEmbed(media, ctx)
  const caption = captionOf(media.caption, ctx)
  if (media.type === 'image') {
    return { type: 'image', src: media.src, alt: textOf(media.alt, ctx), ...caption }
  }
  const title = textOf(media.title, ctx)
  if (media.type === 'video') {
    const captions = media.captions === undefined ? {} : { captions: media.captions }
    return { type: 'video', src: media.src, title, ...captions, ...caption }
  }
  if (media.type === 'audio') return { type: 'audio', src: media.src, title, ...caption }
  const newTab = resolveInterpreterString('link.opensInNewTab', ctx.lang, ctx.languages)
  return { type: 'pdf', src: media.src, title, newTab, ...caption }
}

/** A frame of the shape a video plays in, so nothing under it moves as it loads. */
const FRAME_CLASS = 'aspect-video w-full rounded-lg bg-muted'

/** The drawn media, before its caption. */
function MediaBody({ media }: { readonly media: ResolvedFormMedia }) {
  if (media.type === 'image')
    return (
      <img
        src={media.src}
        alt={media.alt}
        loading="lazy"
        decoding="async"
        className={`${FRAME_CLASS} object-contain`}
      />
    )
  if (media.type === 'video')
    return (
      <video
        src={media.src}
        controls
        preload="metadata"
        aria-label={media.title}
        className={FRAME_CLASS}
      >
        {media.captions !== undefined && (
          <track
            kind="captions"
            src={media.captions}
            default
          />
        )}
      </video>
    )
  if (media.type === 'audio')
    return (
      <audio
        src={media.src}
        controls
        preload="none"
        aria-label={media.title}
        className="w-full"
      />
    )
  if (media.type === 'pdf') return <PdfFrame media={media} />
  return <EmbedFacade media={media} />
}

/**
 * A PDF of this site in a frame named by its title, with a link that opens it
 * in a new tab, for a phone that draws no PDF in a frame.
 */
function PdfFrame({
  media,
}: {
  readonly media: Extract<ResolvedFormMedia, { readonly type: 'pdf' }>
}) {
  return (
    <>
      <iframe
        src={media.src}
        title={media.title}
        loading="lazy"
        className="border-border aspect-3/4 w-full rounded-lg border"
      />
      <a
        href={media.src}
        target="_blank"
        rel="noopener noreferrer"
        className="w-fit underline underline-offset-4"
      >
        {media.title}
        <span className="sr-only"> ({media.newTab})</span>
      </a>
    </>
  )
}

/**
 * An embed before it is pressed: a link to the video's page (what a page with
 * no script keeps), carrying the player the engine built, which the form's
 * runtime opens in place when it is pressed.
 */
function EmbedFacade({
  media,
}: {
  readonly media: Extract<ResolvedFormMedia, { readonly type: 'embed' }>
}) {
  return (
    <div
      className={`${FRAME_CLASS} flex items-center justify-center`}
      data-form-embed=""
    >
      <a
        {...buttonSlotAttributes()}
        href={media.src}
        target="_blank"
        rel="noopener noreferrer"
        className={computeButtonDefaultClasses()}
        data-form-embed-player={media.player}
        data-form-embed-title={media.title}
      >
        {media.loadLabel}
      </a>
    </div>
  )
}

/**
 * A field's or a section's media, with its caption under it; nothing without one.
 *
 * @cssPart form:media
 */
export function FormMediaItem({ media }: { readonly media: ResolvedFormMedia | undefined }) {
  if (media === undefined) return undefined
  return (
    <figure
      className="flex flex-col gap-2"
      data-form-media={media.type}
    >
      <MediaBody media={media} />
      {media.caption !== undefined && (
        <figcaption className="text-muted-foreground text-sm">{media.caption}</figcaption>
      )}
    </figure>
  )
}
