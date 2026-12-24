/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { type ReactElement } from 'react'
import { resolveClasses } from '@/presentation/design/resolve-classes'
import { omitInternalMarkers } from '../props/internal-marker-props'
import { buildAccessibilityRole, buildScrollAttributes } from './html-element-helpers'
import { readerZoneBody } from './reader-zone-time'

/**
 * Common props for all rendered elements
 */
export interface ElementProps {
  readonly [key: string]: unknown
  readonly className?: string
  readonly 'data-component'?: string
}

/**
 * Configuration for renderHTMLElement
 */
export type HTMLElementConfig = {
  /** `a` is a card or an item served as a link to the page its click opens. */
  readonly type:
    | 'div'
    | 'span'
    | 'section'
    | 'header'
    | 'footer'
    | 'main'
    | 'article'
    | 'aside'
    | 'nav'
    | 'ol'
    | 'a'
  readonly props: ElementProps
  readonly content: string | undefined
  readonly children: readonly React.ReactNode[]
  readonly interactions?: unknown
}

/**
 * Renders HTML structural elements (div, span, section, and HTML5 semantic elements)
 *
 * If content starts with '<', it's treated as HTML and rendered via dangerouslySetInnerHTML.
 * Otherwise, content is rendered as plain text.
 *
 * SECURITY: use of dangerouslySetInnerHTML
 * - Content: Schema-defined HTML from page configuration
 * - Source: Validated Page schema (section.content property)
 * - Purpose: Render rich HTML content in structural elements
 * - Condition: content starts with '<' AND the resolver has not pinned it to
 *   the text branch via `data-content-plain-text`
 *
 * THAT SECOND CONDITION IS LOAD-BEARING. With `startsWith('<')` as the only
 * gate, "content is from server configuration, not user input" is FALSE for
 * any content carrying a `$record.*` binding: the author writes the literal
 * `'$record.bio'`, which does not start with `<`, and the RECORD then decides at
 * request time which branch this function takes. A stored value beginning with
 * `<` would flip the element into the raw-HTML path — stored XSS against every
 * subsequent visitor, needing no authentication to plant. Do not label this
 * branch low-risk.
 *
 * The verdict is settled where provenance is still known, from the AUTHOR's
 * template alone: a value interpolated into an author HTML template is
 * HTML-escaped, and `data-content-plain-text` is set whenever a value would
 * otherwise have flipped this branch. Two functions take that decision —
 * `substituteScopesInContent` (resolve/record-substitution.ts) for `$record.*`
 * and a `repeat` element's own name, and `substituteTemplatesDeep`
 * (resolve/html-template-values.ts) for the `$app.*`, `$param.*` and
 * `$query.*` page passes. Do not "simplify" that pin away, and do not add a new
 * interpolation path into `content` without routing it through one of them —
 * by the time a string arrives here, author markup and substituted data are one
 * string and indistinguishable.
 *
 * For user-generated RICH TEXT that is meant to render as markup, use
 * renderCustomHTML, which applies the canonical `sanitizeRichTextHTML`.
 *
 * For section elements, automatically adds role="region" for accessibility best practices,
 * ensuring sections are properly identified in the accessibility tree.
 *
 * Supports scroll interactions via data attributes for IntersectionObserver.
 */
export function renderHTMLElement(config: HTMLElementConfig): ReactElement {
  const { type, props, content, children, interactions } = config
  const Element = type

  // Resolver→renderer signals, not markup: strip them here so they never reach
  // the DOM.
  //
  // `data-content-plain-text` is the content pin (see the note above) and is
  // named explicitly because it is the one signal that does NOT carry the
  // underscore prefix — it has to look like a `data-*` attribute upstream.
  //
  // The underscore-prefixed marker family is handled by `omitInternalMarkers`,
  // which every renderer that spreads author props onto a DOM element calls.
  // Enumerating marker keys inline per renderer lets them leak: a data source
  // bound to a structural type would land here clean, while the same source
  // bound to a `link`, `image`, `audio`, `iframe`, `list`, `paragraph` or form
  // leaf would reach a renderer that spreads props unfiltered, and React would
  // answer each one with "React does not recognize the `_dataSourceBound` prop
  // on a DOM element". Enumerating keys
  // per renderer closes one type at a time; the shared prefix test closes the
  // class. See `props/internal-marker-props.ts` for why the strip cannot move
  // upstream — the markers are read by the renderers that own their types.
  const { 'data-content-plain-text': plainTextPin, ...rest } = props
  const authorProps = omitInternalMarkers(rest)
  const contentIsPinnedToText = plainTextPin === true

  // Build element props immutably
  const accessibilityRole = buildAccessibilityRole(
    type,
    children.length > 0,
    !!content,
    authorProps
  )
  const scrollAttributes = buildScrollAttributes(interactions)
  const elementProps = { ...authorProps, ...accessibilityRole, ...scrollAttributes }

  // If the AUTHOR's content looks like HTML (starts with '<'), render as HTML.
  // Record-derived content never reaches this branch — see the note above.
  if (!contentIsPinnedToText && content?.trim().startsWith('<')) {
    return (
      <Element
        {...elementProps}
        // eslint-disable-next-line sovrium/require-sanitized-html -- author HTML from page config; the $record values interpolated into it are HTML-escaped upstream by substituteScopesInContent, and the $app, $param and $query values by substituteTemplatesDeep
        dangerouslySetInnerHTML={{ __html: content }}
      />
    )
  }

  return <Element {...elementProps}>{readerZoneBody(content, children, props)}</Element>
}

/**
 * Configuration for renderStatusBadge — the badge variant that renders a
 * colored dot followed by a status label.
 */
export type StatusBadgeConfig = {
  readonly props: ElementProps
  readonly dotClassName: string
  readonly label: string | undefined
}

/**
 * Render the status-indicator variant of the `badge` component. Emits a
 * wrapper `<span>` (inheriting `props.id`, `props.className`, etc. exactly
 * like the default badge) containing a `<span data-status-dot>` for the dot
 * and a sibling `<span>` for the label text. The dot's color and pulse
 * animation are encoded as Tailwind utility classes on the dot's className.
 *
 * The wrapper is rendered with `inline-flex items-center gap-1.5` when no
 * author className is present so the dot and label line up; an author can
 * override by supplying their own `className` via `props.className`.
 */
export function renderStatusBadge(config: StatusBadgeConfig): ReactElement {
  const { props, dotClassName, label } = config
  const authorClassName = props.className
  const wrapperClassName = resolveClasses(
    'inline-flex items-center gap-1.5',
    typeof authorClassName === 'string' ? authorClassName : undefined
  )
  const wrapperProps = { ...omitInternalMarkers(props), className: wrapperClassName }
  return (
    <span {...wrapperProps}>
      <span
        data-status-dot
        className={dotClassName}
      />
      {label === undefined ? undefined : <span>{label}</span>}
    </span>
  )
}

/**
 * Renders heading elements (h1-h6)
 */
export function renderHeading(
  level: 1 | 2 | 3 | 4 | 5 | 6,
  props: ElementProps,
  content: string | undefined,
  children: readonly React.ReactNode[]
): ReactElement {
  const HeadingTag = `h${level}` as 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6'
  return (
    <HeadingTag {...omitInternalMarkers(props)}>
      {readerZoneBody(content, children, props)}
    </HeadingTag>
  )
}

/**
 * Renders text element with dynamic level
 *
 * The text element supports a 'level' prop to determine the HTML tag.
 * If level is h1-h6, renders as heading.
 * If level is p, renders as paragraph.
 * If level is label, renders as label.
 * Otherwise renders as span to ensure proper ARIA generic role.
 */
const TEXT_ELEMENT_TAGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'label'] as const

/** The `element` values the `text` renderer draws as themselves; any other is drawn by `renderTextElement`. */
const SELF_DRAWN_TEXT_ELEMENTS: ReadonlySet<string> = new Set([
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
  'pre',
  'code',
  'blockquote',
  'label',
  'kbd',
])

/**
 * The element a `text` node is actually drawn as, for `design.components.text.elements`:
 * its `element` when the renderer draws that element itself, else what
 * {@link renderTextElement} falls back to (a `level` it honours, or a `span`).
 * A markdown `text` draws an article, keyed by no element.
 *
 * @param element - The node's `element`, if any.
 * @param props - The node's resolved `props`.
 */
export const drawnTextElement = (
  element: string | undefined,
  props: Readonly<Record<string, unknown>> | undefined
): string | undefined => {
  if (props?.['format'] === 'markdown') return undefined
  if (element !== undefined && SELF_DRAWN_TEXT_ELEMENTS.has(element)) return element
  const level = props?.['level']
  return TEXT_ELEMENT_TAGS.includes(level as (typeof TEXT_ELEMENT_TAGS)[number])
    ? (level as string)
    : 'span'
}

/**
 * The element a node of `type` is drawn as, for `design.components.<type>.elements`:
 * only a `text` has one.
 *
 * @param type - The node's component type.
 * @param component - The node.
 * @param props - The node's resolved `props`.
 */
export const drawnElementOf = (
  type: string,
  component: unknown,
  props: Readonly<Record<string, unknown>> | undefined
): string | undefined =>
  type === 'text'
    ? drawnTextElement((component as { readonly element?: string }).element, props)
    : undefined

export function renderTextElement(
  props: ElementProps,
  content: string | undefined,
  children: readonly React.ReactNode[]
): ReactElement {
  const { level } = props
  const Tag = TEXT_ELEMENT_TAGS.includes(level as (typeof TEXT_ELEMENT_TAGS)[number])
    ? (level as keyof React.JSX.IntrinsicElements)
    : 'span'

  // Default to span for inline text to ensure proper ARIA generic role
  // span elements with text content maintain generic role in ARIA tree
  return <Tag {...omitInternalMarkers(props)}>{readerZoneBody(content, children, props)}</Tag>
}
