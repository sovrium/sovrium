/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { applyActiveSectionVariant } from '@/domain/models/app/design'
import { CHROME_FOCUS_RING } from '@/presentation/design/chrome-focus-ring'
import { cn } from '@/presentation/design/class-merge'
import { resolveLucideIcon } from '@/presentation/render/elements/lucide-resolver'
import { DOCS_CONTENT_MEASURE_CLASSES, DOCS_TOC_FRAME_CLASSES } from './docs-frame'
import type { DocsChromeLabels } from './docs-chrome-labels'
import type { ResolvedMarkdownPage } from './markdown-page-resolver'
import type { ReactElement } from 'react'

/**
 * Indent a TOC entry by its heading level so nested headings (h3 under h2)
 * read as a hierarchy in the right rail. Level 2 = flush, each deeper level
 * adds left padding.
 */
const tocIndentClass = (level: number): string => {
  if (level <= 2) return ''
  if (level === 3) return 'pl-3'
  return 'pl-6'
}

/**
 * A TOC link at rest, and its default look while the scroll-spy marks it as the
 * section being read (`data-active="true"`). Utilities, not a style sheet, so
 * the `tocLinkActive` part merges over them.
 */
const TOC_LINK_CLASS =
  'hover:border-border-strong text-muted-foreground hover:text-foreground -ml-px block border-l border-transparent pl-3 transition-colors duration-150 data-[active=true]:border-border-strong data-[active=true]:text-foreground data-[active=true]:font-medium'

type TocHeadings = NonNullable<ResolvedMarkdownPage['tocHeadings']>

/** The outline's list of section links, shared by the side rail and the phone control. */
const renderTocList = (
  headings: TocHeadings,
  parts: ResolvedMarkdownPage['parts']
): Readonly<ReactElement> => {
  const linkClass = cn(TOC_LINK_CLASS, applyActiveSectionVariant(parts?.['tocLinkActive']))
  return (
    <ol className="border-border space-y-2 border-l">
      {headings.map((heading) => (
        <li
          key={heading.id}
          data-toc-level={heading.level}
          className={tocIndentClass(heading.level)}
        >
          <a
            href={`#${heading.id}`}
            data-toc-link={heading.id}
            className={linkClass}
          >
            {heading.text}
          </a>
        </li>
      ))}
    </ol>
  )
}

export const renderToc = (
  markdown: ResolvedMarkdownPage,
  labels: DocsChromeLabels
): Readonly<ReactElement> | undefined => {
  if (markdown.tocHeadings === undefined || markdown.tocHeadings.length === 0) return undefined
  const sidebar = markdown.tocPosition === 'sidebar'
  return (
    <nav
      data-component="markdown-toc"
      data-component-type="toc"
      data-position={markdown.tocPosition ?? 'top'}
      aria-label={labels.outline}
      className={cn(
        sidebar
          ? // The offset clears the two-row docs header (6.5rem) unless `frame.stickyOffset` says otherwise.
            `text-sm ${DOCS_TOC_FRAME_CLASSES} hidden shrink-0 self-start overflow-y-auto py-12 pr-4 xl:block`
          : 'mb-6 text-sm',
        markdown.parts?.['toc']
      )}
    >
      <p className="text-foreground-subtle mb-3 text-sm font-semibold tracking-wide uppercase">
        {labels.onThisPage}
      </p>
      {renderTocList(markdown.tocHeadings, markdown.parts)}
    </nav>
  )
}

/**
 * The phone's way to the outline: below `xl`, where the side rail is hidden, a
 * collapsed disclosure above the article text holding the same section links,
 * named by the rail's own title. Native `<details>`, so it opens and closes
 * from the keyboard and reports its own open state with no script and no
 * authored role. Drawn only beside a side rail, and never for an article with
 * no headings.
 */
export const renderPhoneToc = (
  markdown: ResolvedMarkdownPage,
  labels: DocsChromeLabels
): Readonly<ReactElement> | undefined => {
  if (markdown.tocPosition !== 'sidebar' || markdown.collectionNav === undefined) return undefined
  if (markdown.tocHeadings === undefined || markdown.tocHeadings.length === 0) return undefined
  const Chevron = resolveLucideIcon('chevron-down')
  return (
    <details
      data-component="docs-toc-disclosure"
      className={cn(
        'group/toc border-border mb-6 rounded-md border px-3 py-2 text-sm xl:hidden [&>summary]:list-none',
        DOCS_CONTENT_MEASURE_CLASSES
      )}
    >
      <summary
        className={cn(
          'text-muted-foreground hover:text-foreground flex cursor-pointer items-center justify-between rounded-sm font-medium [&::-webkit-details-marker]:hidden',
          CHROME_FOCUS_RING
        )}
      >
        {labels.onThisPage}
        {Chevron && (
          <Chevron
            aria-hidden="true"
            size={16}
            color="currentColor"
            strokeWidth={2}
            className="ml-2 size-4 shrink-0 -rotate-90 transition-transform duration-150 group-open/toc:rotate-0"
          />
        )}
      </summary>
      <div className="mt-3 pb-1">{renderTocList(markdown.tocHeadings, markdown.parts)}</div>
    </details>
  )
}
