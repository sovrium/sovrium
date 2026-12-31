/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The explore records of one run folder → its `behaviour.md`: per
 * page and role, what every link, button and form did. Pure.
 *
 * Same two link rules as `render-index.ts`: PNG evidence is linked with IMAGE
 * syntax only (the PNGs are gitignored, and `Docs Link Drift` skips nothing
 * else), and a site path is written as code, never as a link.
 */

import { escapeMarkdownTableCell } from '@/domain/kernel/markdown/markdown-escaping'
import { REQUEST_TYPES, requestCountsLine, searchOf } from './action-signals'
import {
  exploreTotalsOf,
  requestsByTypeOf,
  scopeOf,
  type FormRun,
  type ItemOutcome,
  type ItemSignals,
  type PageBehaviour,
} from './explore-record'

const cell = (text: string): string => escapeMarkdownTableCell(text.replace(/\s*\n\s*/g, ' '))
const code = (text: string): string => `\`${text.replaceAll('`', "'")}\``

const evidenceOf = (item: ItemOutcome): string =>
  item.evidence === undefined
    ? '—'
    : `![before](${item.evidence.before}) ![after](${item.evidence.after})`

/** Why the row is not `nothing`, one phrase per signal that moved. */
export const whyOf = (s: ItemSignals): string =>
  s.why
    .map((reason) => {
      switch (reason) {
        case 'pixels':
          return `pixels ${((s.pixelDiff ?? 0) * 100).toFixed(1)}%`
        case 'popup':
          return `tab ${s.popups.map(code).join(', ')}`
        case 'download':
          return `download ${s.downloads.map(code).join(', ')}`
        case 'clipboard':
          return `clipboard ×${String(s.clipboardWrites)}`
        case 'file-chooser':
          return `file chooser ×${String(s.fileChoosers)}`
        case 'focus':
          return `focus → ${code(s.focusTarget ?? '?')}`
        case 'requests':
          return `requests ${REQUEST_TYPES.filter((t) => s.requestsByType[t] > 0)
            .map((t) => `${t} ${String(s.requestsByType[t])}`)
            .join(', ')}`
        case 'document':
          return `document load ×${String(s.documentLoads)}`
        case 'url':
          return `url ${code(s.urlAfter)}`
        case 'url-search':
          return `url search ${code(searchOf(s.urlAfter) || '(cleared)')}`
      }
    })
    .join(', ')

const outcomeOf = (item: ItemOutcome): string => {
  if (item.notExecuted !== undefined)
    return `not-executed: ${item.notExecuted}${item.detail === undefined ? '' : ` (${item.detail})`}`
  const parts = [
    item.verdict,
    ...(item.nav === undefined ? [] : [`→ ${code(item.nav.to)}`]),
    ...(item.opened.length === 0 ? [] : [`opened ${item.opened.map((o) => `“${o}”`).join(', ')}`]),
    ...(item.toast === undefined ? [] : [`toast ${item.toast.variant}: “${item.toast.text}”`]),
    ...(item.detail === undefined ? [] : [item.detail]),
    ...(item.signals === undefined || item.signals.why.length === 0
      ? []
      : [`why: ${whyOf(item.signals)}`]),
  ]
  return parts.join(' · ')
}

/** A form run's verdict, and why when it carries signals. */
const formOutcomeOf = (run: FormRun): string =>
  [
    run.verdict,
    ...(run.detail === undefined ? [] : [run.detail]),
    ...(run.signals === undefined || run.signals.why.length === 0
      ? []
      : [`why: ${whyOf(run.signals)}`]),
  ].join(' · ')

const requestsOf = (item: ItemOutcome): string =>
  item.requests.length === 0
    ? '—'
    : item.requests
        .slice(0, 4)
        .map((r) => code(`${r.method} ${r.path} ${String(r.status)}`))
        .join(' ') + (item.requests.length > 4 ? ` +${String(item.requests.length - 4)}` : '')

const errorsOf = (item: ItemOutcome): string => {
  const n = item.errors.console.length + item.errors.page.length
  return n === 0 ? '—' : cell([...item.errors.page, ...item.errors.console].slice(0, 2).join(' / '))
}

/** The per-route request summary under a section heading; nothing for a record without signals. */
const requestsSummaryOf = (items: readonly ItemOutcome[]): readonly string[] => {
  const counts = requestsByTypeOf(items)
  return counts === undefined ? [] : [`Requests: ${requestCountsLine(counts)}.`, '']
}

const pageLines = (page: PageBehaviour): readonly string[] =>
  page.roles.flatMap((role) => [
    '',
    `## ${code(page.page)} — ${role.role} · ${scopeOf(page, role).host} (${scopeOf(page, role).dataset})`,
    '',
    ...requestsSummaryOf(role.items),
    '| # | Element (role / name) | Outcome | Requests | Errors | Evidence |',
    '| --- | --- | --- | --- | --- | --- |',
    ...role.items.map(
      (item, i) =>
        `| ${String(i + 1)} | ${cell(`${item.role} / ${item.parent === undefined ? '' : `${item.parent} > `}${item.name || '(unnamed)'}`)}${item.repeatCount === undefined ? '' : ` ×${String(item.repeatCount)}`}${item.chrome === true ? ' (chrome)' : ''} | ${cell(outcomeOf(item))} | ${requestsOf(item)} | ${errorsOf(item)} | ${evidenceOf(item)} |`
    ),
    ...(role.forms.length === 0
      ? []
      : [
          '',
          '| Form | Run | Refused by | Field errors | Request | Toast | Outcome |',
          '| --- | --- | --- | --- | --- | --- | --- |',
          ...role.forms.map(
            (f) =>
              `| ${cell(f.form)} | ${f.run}${f.field === undefined ? '' : ` (${cell(f.field)})`} | ${f.notExecuted === undefined ? (f.refusedBy ?? '—') : `not-executed: ${f.notExecuted}`} | ${f.fieldErrors.length === 0 ? '—' : cell(f.fieldErrors.join(', '))} | ${f.request === undefined ? '—' : code(`${f.request.method} ${f.request.path} ${String(f.request.status)}`)} | ${f.toast === undefined ? '—' : cell(`${f.toast.variant}: ${f.toast.text}`)} | ${cell(formOutcomeOf(f))} |`
          ),
        ]),
    '',
    `Declared, not in DOM: ${role.coverage.declaredNotInDom.length === 0 ? 'none' : role.coverage.declaredNotInDom.map(code).join(', ')}.`,
    '',
    `In DOM, not declared: ${role.coverage.inDomNotDeclared.length === 0 ? 'none' : role.coverage.inDomNotDeclared.map(code).join(', ')}.`,
  ])

/** The whole `behaviour.md` for one console group's run folder. */
export const renderBehaviour = (input: {
  readonly folder: string
  readonly runId: string
  readonly pages: readonly PageBehaviour[]
}): string => {
  const pages = input.pages.toSorted((a, b) => a.page.localeCompare(b.page))
  const t = exploreTotalsOf(pages)
  return `${[
    `# Behaviour record — ${code(input.folder)} — ${input.runId}`,
    '',
    `> ${String(t.pages)} page(s) × ${t.roles.join(', ')} · ${String(t.items)} item(s): ${String(t.executed)} executed, ${String(t.notExecuted)} not executed · ${String(t.nothing)} did nothing · ${String(t.errors)} errored · ${String(t.formRuns)} form run(s)`,
    ...(t.requestsByType === undefined
      ? []
      : [`> Requests caused by the executed items: ${requestCountsLine(t.requestsByType)}.`]),
    '> Source: scripted live pass (`--explore`). Evidence PNGs under `captures/explore/` are gitignored; `behaviour/*.json` holds every field.',
    ...pages.flatMap(pageLines),
  ].join('\n')}\n`
}
