/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/* eslint-disable react-refresh/only-export-components -- SSR-only results page
   co-located with its `renderFormResultsPage` serialisation helper; never
   participates in client-side HMR. Mirrors form-closed-renderer.tsx. */

import { renderToString } from 'react-dom/server'
import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import { findDeclaredDirection } from '@/domain/models/app/languages/language-detection'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { getVersionedCssPath } from '@/infrastructure/css/versioned-css-path'
import { FormAccountBar, type FormAccountReader } from './form-account-bar'
import { resolveDocumentLang } from './form-document-lang'
import { resolveFormDensityStep } from './form-field-resolver'
import { resolveText } from './form-field-text'
import { FormHead } from './form-head'
import { FormRobotsTag } from './form-sharing-card'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type {
  FormResultsView,
  QuestionSummary,
} from '@/domain/models/app/forms/form-results-service'

/**
 * A form's results page (`results`): one region per question, named by its
 * label, each figure written as text beside its bar so a screen reader reads
 * what the eye reads. A server-drawn page with no script, no tracker and no
 * consent banner; every label, word and answer is written as text.
 */

/** The page's words and number notation, in the document language. */
interface ResultsWords {
  readonly word: (key: string, values?: Readonly<Record<string, string | number>>) => string
  readonly text: (value: string) => string
  readonly number: (value: number) => string
  readonly percent: (share: number) => string
}

const wordsFor = (app: Readonly<App>, documentLang: string, activeLang?: string): ResultsWords => {
  const locale =
    app.languages?.supported.find((language) => language.code === documentLang)?.locale ??
    documentLang
  const decimals = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 })
  const percents = new Intl.NumberFormat(locale, { style: 'percent' })
  return {
    word: (key, values = {}) =>
      fillPlaceholders(resolveInterpreterString(key, documentLang, app.languages), values),
    text: (value) => resolveText(value, app.languages, value, activeLang),
    number: (value) => decimals.format(value),
    percent: (share) => percents.format(share / 100),
  }
}

const answersLine = (words: ResultsWords, total: number): string =>
  words.word(total === 1 ? 'form.resultsAnswer' : 'form.resultsAnswers', {
    count: words.number(total),
  })

/**
 * A row of figures: its label, its count, and its share as text with a bar beside it.
 *
 * @cssPart form:results
 */
function FigureRow(props: {
  readonly label: string
  readonly count: number
  readonly share: number
  readonly words: ResultsWords
}): React.JSX.Element {
  const { label, count, share, words } = props
  return (
    <tr>
      <th
        scope="row"
        className="text-left"
      >
        {label}
      </th>
      <td>{words.number(count)}</td>
      <td>
        {words.percent(share)}
        <progress
          className="block w-full"
          max={100}
          value={share}
          aria-hidden="true"
        />
      </td>
    </tr>
  )
}

/**
 * A table of figures, headed by its columns' names.
 *
 * @cssPart form:results
 */
function FigureTable(props: {
  readonly name: string
  readonly rows: readonly {
    readonly label: string
    readonly count: number
    readonly share: number
  }[]
  readonly words: ResultsWords
}): React.JSX.Element {
  const { rows, words } = props
  return (
    <table
      className="w-full text-sm"
      aria-label={props.name}
    >
      <thead>
        <tr>
          <th className="text-left">{words.word('form.resultsChoice')}</th>
          <th>{words.word('form.resultsCount')}</th>
          <th>{words.word('form.resultsShare')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <FigureRow
            key={row.label}
            {...row}
            words={words}
          />
        ))}
      </tbody>
    </table>
  )
}

const awaitedLine = (words: ResultsWords, missing: number): string =>
  missing === 1
    ? words.word('form.resultsAwaitedOne')
    : words.word('form.resultsAwaited', { count: words.number(missing) })

/** Each mark of a rating or scale, and how many chose it, as a share of the answers. */
const markRows = (summary: Extract<QuestionSummary, { readonly kind: 'average' }>) =>
  summary.marks.map((entry) => ({
    label: String(entry.mark),
    count: entry.count,
    share: summary.total === 0 ? 0 : Math.round((entry.count * 100) / summary.total),
  }))

/** A choice question's rows, and its Other row (« Other », or the question's own label) when it offers one. */
const choiceRows = (
  summary: Extract<QuestionSummary, { readonly kind: 'choice' }>,
  words: ResultsWords
) => {
  const { other } = summary
  const otherLabel =
    other?.label === undefined ? words.word('form.otherChoice') : words.text(other.label)
  return [
    ...summary.options.map((option) => ({ ...option, label: words.text(option.label) })),
    ...(other === undefined ? [] : [{ ...other, label: otherLabel }]),
  ]
}

function QuestionFigures(props: {
  readonly summary: QuestionSummary
  readonly words: ResultsWords
}): React.JSX.Element {
  const { summary, words } = props
  if (summary.kind === 'awaited') {
    return <p role="status">{awaitedLine(words, summary.missing)}</p>
  }
  if (summary.kind === 'choice') {
    return (
      <FigureTable
        name={words.text(summary.label)}
        rows={choiceRows(summary, words)}
        words={words}
      />
    )
  }
  if (summary.kind === 'average') {
    return (
      <>
        {summary.average !== undefined && (
          <p>{words.word('form.resultsAverage', { value: words.number(summary.average) })}</p>
        )}
        {summary.marks.length > 0 && (
          <FigureTable
            name={words.word('form.resultsMarks')}
            rows={markRows(summary)}
            words={words}
          />
        )}
      </>
    )
  }
  return (
    <>
      <ul aria-label={words.word('form.resultsWords')}>
        {summary.words.map((entry) => (
          <li
            key={entry.word}
            data-word={entry.word}
          >
            {entry.word} <span>{words.number(entry.count)}</span>
          </li>
        ))}
      </ul>
      {summary.latest.length > 0 && (
        <ul aria-label={words.word('form.resultsLatest')}>
          {summary.latest.map((answer, index) => (
            // Two answers may read alike: their place in the list is their identity.
            <li key={`${index}:${answer.length}`}>{answer}</li>
          ))}
        </ul>
      )}
    </>
  )
}

/**
 * One question's summary, named by its label.
 *
 * @cssPart form:results
 */
function QuestionRegion(props: {
  readonly summary: QuestionSummary
  readonly index: number
  readonly words: ResultsWords
}): React.JSX.Element {
  const { summary, words } = props
  const headingId = `results-question-${props.index}`
  return (
    <section
      aria-labelledby={headingId}
      className="mt-6"
      data-results-question={summary.name}
    >
      <h2 id={headingId}>{words.text(summary.label)}</h2>
      {summary.kind !== 'awaited' && <p>{answersLine(words, summary.total)}</p>}
      {summary.kind !== 'awaited' && summary.correctShare !== undefined && (
        <p>{words.word('form.quizCorrectShare', { share: words.percent(summary.correctShare) })}</p>
      )}
      <QuestionFigures
        summary={summary}
        words={words}
      />
    </section>
  )
}

/**
 * Render a form's results page: the summary, or, below `minAnswers`, how many
 * answers are still awaited and no figure.
 *
 * @cssPart form:results
 */
export function renderFormResultsPage(
  app: Readonly<App>,
  form: Readonly<Form>,
  view: FormResultsView,
  request: { readonly activeLang?: string | undefined } & FormAccountReader
): string {
  const documentLang = resolveDocumentLang(app.languages, request.activeLang)
  const words = wordsFor(app, documentLang, request.activeLang)
  const formTitle = words.text(typeof form.title === 'string' ? form.title : form.name)
  const title = words.word('form.resultsTitle', { title: formTitle })
  const html = renderToString(
    <html
      lang={documentLang}
      dir={findDeclaredDirection(app.languages, documentLang)}
      data-density={resolveFormDensityStep(app, form)}
    >
      <FormHead
        title={title}
        description={title}
        cssHref={getVersionedCssPath(app)}
        app={app}
        {...(form.display?.favicon === undefined ? {} : { favicon: form.display.favicon })}
        robots={<FormRobotsTag noindex={true} />}
      />
      <body>
        <FormAccountBar
          app={app as App}
          form={form as Form}
          lang={documentLang}
          reader={request}
        />
        <main className="form-page form-results">
          <h1 className="form-title">{title}</h1>
          {view.kind === 'awaited' ? (
            <p role="status">{awaitedLine(words, view.missing)}</p>
          ) : (
            view.questions.map((summary, index) => (
              <QuestionRegion
                key={summary.name}
                summary={summary}
                index={index}
                words={words}
              />
            ))
          )}
        </main>
      </body>
    </html>
  )
  return `<!DOCTYPE html>\n${html}`
}
