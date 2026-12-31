/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The console's failure and report parts, as the prototype draws them: the
 * destructive Alert a failed read is drawn in, the id it was answered under with
 * its copy control, and "Report on GitHub" with the line saying where it goes.
 *
 * Live draws these from islands (`reported-failure.tsx`,
 * `report-problem-link.tsx`, `admin-report-link-island.tsx`) once the report
 * read answers. The prototype draws the answered state, with the islands' own
 * class recipes and words (`report-read.ts`), so the markup is live's.
 */

import {
  COPY_BUTTON_CLASS,
  REPORT_LINK_CLASS,
  REPORT_LINK_OUTLINE_CLASS,
  RETRY_BUTTON_CLASS,
  reportStringsOf,
} from '@/presentation/islands/parts/report-read'
import { FAILURE_ALERT_CLASS } from '@/presentation/islands/parts/reported-failure'
import { attrJson, type Loose } from './board-parts'
import { esc, findAll, fragment, getAttr, insertAt, setAttr, type El, type Node } from './html'

/** The report words, in English as the console sends them. */
export const REPORT = reportStringsOf(undefined)

const glyph = (body: string, extra = ''): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${extra}>${body}</svg>`

const COPY_GLYPH = glyph(
  '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"></rect><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"></path>'
)
const EXTERNAL_GLYPH = glyph(
  '<path d="M15 3h6v6"></path><path d="M10 14 21 3"></path><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>',
  ' data-icon="inline-end"'
)
const ALERT_GLYPH = glyph(
  '<circle cx="12" cy="12" r="10"></circle><line x1="12" x2="12" y1="8" y2="12"></line><line x1="12" x2="12.01" y1="16" y2="16"></line>'
)

/** The two layouts of an id with its copy control (`CopyableId`). */
const ID_LAYOUT = {
  inline: {
    line: 'text-muted-foreground flex flex-wrap items-center gap-x-1.5 text-xs',
    label: '',
    id: 'text-foreground font-mono break-all',
  },
  stacked: {
    line: 'flex min-w-0 flex-col gap-0.5',
    label: 'text-muted-foreground text-xs',
    id: 'text-foreground font-mono text-sm break-all',
  },
} as const

/** An id with its copy control; the copy shows the console's "Copied". */
export const copyableId = (
  id: string,
  label: string,
  copyLabel: string,
  layout: keyof typeof ID_LAYOUT = 'inline'
): string => {
  const l = ID_LAYOUT[layout]
  return `<p class="${l.line}"><span${l.label ? ` class="${l.label}"` : ''}>${esc(label)}</span><span class="inline-flex min-w-0 items-center gap-1"><code class="${l.id}">${esc(id)}</code><button type="button" aria-label="${esc(copyLabel)}" data-slot="button" class="${COPY_BUTTON_CLASS}" onClick="{{ui.copied}}">${COPY_GLYPH}</button></span></p>`
}

/** "Report on GitHub", opening a prefilled issue (a placeholder address in the prototype). */
export const reportLink = (
  variant: 'ghost' | 'outline' = 'ghost',
  label = REPORT.problem
): string =>
  `<a href="#" target="_blank" rel="noopener noreferrer" data-slot="button" class="${variant === 'outline' ? REPORT_LINK_OUTLINE_CLASS : REPORT_LINK_CLASS}">${esc(label)}<span class="sr-only"> ${esc(REPORT.opensInNewTab)}</span>${EXTERNAL_GLYPH}</a>`

/** The line under a report link: where it goes, and that nothing is sent yet. */
export const reportNote = (): string =>
  `<p class="text-muted-foreground text-xs">${esc(REPORT.hint)}</p>`

/**
 * A read that failed on the server, as the console draws it under the request
 * id it was answered under: what failed, what to do, the id, the report before
 * Retry, and where the report goes (`ReportedFailure` in a destructive Alert).
 */
export const reportedFailure = (input: {
  readonly sentence: string
  readonly requestId: string
  readonly retry?: string
}): string =>
  `<div data-slot="alert" data-variant="destructive" data-read-error="true" class="${FAILURE_ALERT_CLASS}">${ALERT_GLYPH}<p role="alert" data-slot="alert-title" class="text-destructive col-start-2 font-medium tracking-tight">${esc(input.sentence)}</p><div data-slot="alert-description" class="text-muted-foreground col-start-2 flex flex-col gap-1 text-sm"><p>${esc(REPORT.readFailed)}</p>${copyableId(input.requestId, REPORT.requestId, REPORT.copyRequestId)}<div class="flex flex-wrap items-center gap-2 pt-2">${reportLink()}${input.retry === undefined ? '' : `<button type="button" data-slot="button" class="${RETRY_BUTTON_CLASS}" onClick="{{bar.retry}}">${esc(input.retry)}</button>`}</div>${reportNote()}</div></div>`

/**
 * `nodes` with every text run drawn from an attribute instead
 * (`[data-proto-text]::before`, `proto.css`): what a node's text reads as for
 * an import is its text runs, so markup added inside a config node that keeps
 * no text must carry none.
 */
const textless = (nodes: Node[]): Node[] =>
  nodes.map((node) => {
    if (node.kind === 'text')
      return node.text.trim() === ''
        ? node
        : (fragment(
            `<span data-proto-text="${node.text.replace(/"/g, '&quot;')}"></span>`
          )[0] as Node)
    node.children = textless(node.children)
    for (const c of node.children) c.parent = node
    return node
  })

/** The request id a failed read is answered under in the prototype. */
export const SAMPLE_REQUEST_ID = 'req_7f3a9c2e41b8'

/**
 * Every `admin-report-link` container (drawn empty by the export): a run's id
 * with its copy control, or a run's report link with its note, as the island
 * draws them once the report read answers.
 */
export const drawReportLinks = (pageRoot: El, runId: string): void => {
  for (const host of findAll(pageRoot, (e) => getAttr(e, 'data-island') === 'admin-report-link')) {
    const p: Loose = attrJson(host, 'data-island-props') ?? {}
    if (p.runId === undefined) continue
    const html =
      p.part === 'id'
        ? copyableId(runId, REPORT.runId, REPORT.copyRunId, 'stacked')
        : `${reportLink()}<div class="order-last basis-full">${reportNote()}</div>`
    setAttr(host, 'data-proto-redrawn', '')
    // the container is a config node the import reads text from, and keeps none: draw its words
    // from attributes, so the import still reads the board back unchanged
    insertAt(host, host.children.length, textless(fragment(html)))
  }
}
