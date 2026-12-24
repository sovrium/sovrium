/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { type ReactElement, useContext } from 'react'
import { videoEmbedUrlOf } from '@/domain/models/app/pages/components/component-types/content/video-embed-service'
import { resolveClasses } from '@/presentation/design/resolve-classes'
import { omitInternalMarkers } from '../props/internal-marker-props'
import { ImagePriorityContext, type ImagePriorityClaim } from './image-priority'
import { renderDrawnMediaPlayer, type DrawnMediaPlayer } from './media-player-renderer'
import type { ElementProps } from './html-element-renderer'
import type { SvgDrawing } from '@/domain/kernel/sanitize/html-sanitization'

/**
 * Loading defaults for an `<img>`: an image the author left unconfigured is
 * deferred (`loading="lazy"`) so it costs nothing until it nears the viewport,
 * while a hero — the likeliest Largest Contentful Paint element — is fetched
 * first (`loading="eager"` + `fetchpriority="high"`). A page with no hero
 * fetches its first unconfigured image first instead (`fetchpriority="high"`,
 * not lazy), once per page (`image-priority.ts`). An explicit `props.loading`
 * always wins, and an image the author deferred gets no priority hint and
 * passes it on. Width and height pass through untouched when the author
 * declares them.
 */
function withLoadingDefaults(
  props: ElementProps,
  hero: boolean,
  claim: ImagePriorityClaim
): ElementProps {
  if (props.loading !== undefined) return props
  const hasPriority = props.fetchPriority !== undefined || props.fetchpriority !== undefined
  if (!hero) {
    return !hasPriority && claim()
      ? { ...props, fetchPriority: 'high' }
      : { ...props, loading: 'lazy' }
  }
  return hasPriority
    ? { ...props, loading: 'eager' }
    : { ...props, loading: 'eager', fetchPriority: 'high' }
}

/**
 * One `<img>` with its loading defaults applied, then the attributes its
 * variant always writes. A component, so it reads the page's priority claim.
 */
// eslint-disable-next-line react-refresh/only-export-components -- server-rendered only (renderToString), never hot-reloaded; the renderers below are its only callers
function DefaultedImage({
  props,
  hero,
  own,
}: {
  readonly props: ElementProps
  readonly hero: boolean
  readonly own: ElementProps
}): ReactElement {
  const claim = useContext(ImagePriorityContext)
  return (
    <img
      {...omitInternalMarkers(withLoadingDefaults(props, hero, claim))}
      alt={(props.alt as string | undefined) || ''}
      data-slot="image"
      {...own}
    />
  )
}

/** Stable empty attribute set for the bare image, which writes nothing of its own. */
const NO_OWN_ATTRIBUTES: ElementProps = {}

/**
 * Renders image element
 */
export function renderImage(props: ElementProps): ReactElement {
  return (
    <DefaultedImage
      props={props}
      hero={false}
      own={NO_OWN_ATTRIBUTES}
    />
  )
}

/**
 * Renders avatar image with circular border-radius
 * Includes default dimensions to ensure visibility even when image fails to load
 */
export function renderAvatar(props: ElementProps): ReactElement {
  const style = {
    ...((props.style as Record<string, unknown> | undefined) || {}),
    minWidth: '48px',
    minHeight: '48px',
    width: '48px',
    height: '48px',
  }

  return (
    <DefaultedImage
      props={props}
      hero={false}
      own={{
        style,
        className: resolveClasses('rounded-full', props.className as string | undefined),
      }}
    />
  )
}

/**
 * Renders thumbnail image with moderate border-radius
 * Applies md radius (0.375rem) for soft corners while preserving aspect ratio
 */
export function renderThumbnail(props: ElementProps): ReactElement {
  return (
    <DefaultedImage
      props={props}
      hero={false}
      own={{ className: resolveClasses('rounded-md', props.className as string | undefined) }}
    />
  )
}

/**
 * Renders hero image with rounded-xl corners
 */
export function renderHeroImage(props: ElementProps): ReactElement {
  return (
    <DefaultedImage
      props={props}
      hero={true}
      own={{ className: resolveClasses('rounded-xl', props.className as string | undefined) }}
    />
  )
}

/** The camelCase prop React writes a hyphenated SVG attribute from. */
const svgPropName = (attribute: string): string =>
  attribute.replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase())

/** A sanitised `style` attribute as the object React takes. */
const styleObject = (style: string): Readonly<Record<string, string>> =>
  Object.fromEntries(
    style.split('; ').map((declaration) => {
      const colon = declaration.indexOf(':')
      return [svgPropName(declaration.slice(0, colon)), declaration.slice(colon + 1).trim()]
    })
  )

/** The root attributes of a drawing as React props. */
const drawingRootProps = (attributes: SvgDrawing['attributes']): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(attributes).map(([name, value]) =>
      name === 'style' ? [name, styleObject(value)] : [svgPropName(name), value]
    )
  )

/** Whether a prop of the image node means anything on a drawing: an image's own do not. */
const reachesDrawing = (prop: string): boolean =>
  ['id', 'className', 'width', 'height', 'style', 'hidden'].includes(prop) ||
  prop.startsWith('aria-') ||
  (prop.startsWith('data-') && !/^data-(?:src|alt|loading|object|fetch|decoding|sizes)/.test(prop))

/**
 * Renders a sanitised drawing into the page, as the image it stands for: named
 * by `alt` alone through `role="img"`, or hidden from assistive technology when
 * it has none, as an `<img>` with an empty `alt` reads. The markup is the output
 * of `sanitizeSvgDrawing`, the only thing this ever writes.
 */
export function renderInlineDrawing(props: ElementProps, drawing: SvgDrawing): ReactElement {
  const own = Object.fromEntries(
    Object.entries(omitInternalMarkers(props)).filter(([prop]) => reachesDrawing(prop))
  )
  const name =
    typeof props.alt === 'string' && props.alt !== ''
      ? { role: 'img', 'aria-label': props.alt }
      : { 'aria-hidden': true }
  return (
    <svg
      {...drawingRootProps(drawing.attributes)}
      {...own}
      {...name}
      data-slot="image"
      // eslint-disable-next-line sovrium/require-sanitized-html -- SvgDrawing.markup is sanitizeSvgDrawing output: the caller reads it through inlineDrawingOf, whose private symbol only the sanitising pass writes
      dangerouslySetInnerHTML={{ __html: drawing.markup }}
    />
  )
}

interface VideoTrack {
  readonly src: string
  readonly kind?: string
  readonly srclang?: string
  readonly label?: string
  readonly default?: boolean
}

/**
 * The second `props.start` names, or `undefined` when it names none. A
 * `$record.<field>` was already substituted with the row's value, so a number
 * written as text is read here too; anything else, a negative included, is no
 * start at all.
 */
function startSecond(start: unknown): number | undefined {
  const seconds = typeof start === 'string' && start.trim() !== '' ? Number(start) : start
  return typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0
    ? seconds
    : undefined
}

/**
 * A self-hosted file cued at `start`, through the media-fragment start every
 * browser honours (`#t=<seconds>`): the player opens there, paused, before any
 * script runs. An address that already carries a fragment is left as written.
 */
function withStartFragment(src: string | undefined, start: number | undefined): string | undefined {
  if (src === undefined || start === undefined || src.includes('#')) return src
  return `${src}#t=${start}`
}

/**
 * Whether Sovrium draws its own player for a media element: it asks for
 * `controls`, and it is not a YouTube or Vimeo address, which keeps its own.
 */
export function drawsMediaPlayer(props: Readonly<Record<string, unknown>> | undefined): boolean {
  if (props?.['controls'] !== true) return false
  const { src } = props
  return typeof src !== 'string' || videoEmbedUrlOf(src, undefined) === undefined
}

/**
 * Renders video element.
 *
 * - YouTube/Vimeo URLs auto-convert to an iframe embed.
 * - `autoplay` maps to React's `autoPlay`; `tracks[]` render as `<track>`
 *   children; non-DOM props (`aspectRatio`, `tracks`, `sources`, `start`) are
 *   stripped. `aspectRatio` has already reached `style`, for either element
 *   (`processComponentStyle`).
 * - `start` cues the player at that second: in the embed's address, or in the
 *   file's media fragment.
 */
export function renderVideo(
  props: ElementProps,
  children: readonly React.ReactNode[],
  player?: DrawnMediaPlayer
): ReactElement {
  const {
    autoplay,
    aspectRatio: _ar,
    tracks,
    sources: _sources,
    src,
    start,
    ...rest
  } = omitInternalMarkers(props) as {
    autoplay?: boolean
    aspectRatio?: string
    tracks?: readonly VideoTrack[]
    sources?: unknown
    src?: string
    start?: unknown
    [key: string]: unknown
  }
  const startAt = startSecond(start)

  const embedUrl = videoEmbedUrlOf(src, startAt)
  if (embedUrl) {
    return (
      <iframe
        {...rest}
        src={embedUrl}
        title={(rest['title'] as string | undefined) ?? 'Video'}
        data-slot="video"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
        allowFullScreen
      />
    )
  }

  const trackChildren = tracks?.map((track, i) => (
    <track
      key={i}
      src={track.src}
      kind={track.kind}
      srcLang={track.srclang}
      label={track.label}
      default={track.default}
    />
  ))

  // A drawn player starts the element itself, unless the reader asks for reduced motion.
  const video = (
    <video
      {...rest}
      src={withStartFragment(src, startAt)}
      autoPlay={player === undefined ? autoplay : undefined}
      data-slot="video"
    >
      {trackChildren}
      {children}
    </video>
  )
  return player === undefined ? video : renderDrawnMediaPlayer('video', player, video)
}

/**
 * Renders audio element. `start` cues the player at that second through the
 * file's media fragment, and is never written onto the element.
 */
export function renderAudio(
  props: ElementProps,
  children: readonly React.ReactNode[],
  player?: DrawnMediaPlayer
): ReactElement {
  const { start, src, autoplay, ...rest } = omitInternalMarkers(props) as {
    start?: unknown
    src?: string
    autoplay?: unknown
    [key: string]: unknown
  }
  const audio = (
    <audio
      {...rest}
      {...(player === undefined && autoplay !== undefined && { autoplay })}
      {...(src !== undefined && { src: withStartFragment(src, startSecond(start)) })}
      data-slot={player === undefined ? 'audio' : 'audio-media'}
    >
      {children}
    </audio>
  )
  return player === undefined ? audio : renderDrawnMediaPlayer('audio', player, audio)
}

/**
 * Renders iframe element. `aspectRatio` has already reached `style`
 * (`processComponentStyle`), and is never written onto the element.
 */
export function renderIframe(
  props: ElementProps,
  children: readonly React.ReactNode[]
): ReactElement {
  const { aspectRatio: _ratio, ...rest } = omitInternalMarkers(props)
  return (
    <iframe
      {...rest}
      data-slot="iframe"
    >
      {children}
    </iframe>
  )
}
