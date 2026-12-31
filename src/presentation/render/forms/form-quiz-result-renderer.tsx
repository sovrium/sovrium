/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/* eslint-disable react-refresh/only-export-components -- SSR-only result page
   co-located with its `renderQuizResultPage` serialisation helper; never
   participates in client-side HMR. Mirrors form-results-renderer.tsx. */

import { renderToString } from 'react-dom/server'
import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import { findDeclaredDirection } from '@/domain/models/app/languages/language-detection'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { getVersionedCssPath } from '@/infrastructure/css/versioned-css-path'
import { resolveDocumentLang } from './form-document-lang'
import { resolveFormDensityStep } from './form-field-resolver'
import { resolveText } from './form-field-text'
import { FormHead } from './form-head'
import { FormRobotsTag } from './form-sharing-card'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type {
  QuizResultQuestion,
  QuizResultView,
} from '@/domain/models/app/forms/form-quiz-result-service'

/**
 * A quiz respondent's own result page (`quiz.release`): each graded question
 * as a group named by its label, her answer, right or wrong, its points, its
 * feedback, the explanation a reviewer kept and the right answer she missed;
 * then her score and the reviewer's note. A server-drawn page with no script, no tracker and no banner: her
 * answers, the feedback sentences and the note are written as text, never as
 * markup.
 */

type Word = (key: string, values?: Readonly<Record<string, string | number>>) => string

const pointsLine = (word: Word, points: number): string =>
  word(points === 1 ? 'form.quizPoint' : 'form.quizPoints', { count: points })

/**
 * One graded question, named by its label.
 *
 * @cssPart form:quiz
 */
function QuestionResult(props: {
  readonly question: QuizResultQuestion
  readonly word: Word
  readonly text: (value: string) => string
}): React.JSX.Element {
  const { question, word, text } = props
  const answer = question.answer.join(', ')
  return (
    <fieldset
      className="mt-6"
      data-quiz-result={question.name}
    >
      <legend className="font-semibold">{text(question.label)}</legend>
      <p>{answer === '' ? word('form.quizNoAnswer') : word('form.quizYourAnswer', { answer })}</p>
      <p>
        {word(question.right ? 'form.quizRight' : 'form.quizWrong')}
        {' · '}
        {pointsLine(word, question.points)}
      </p>
      {question.feedback !== undefined && <p>{text(question.feedback)}</p>}
      {question.explanation !== undefined && (
        <p>{word('form.quizExplanation', { text: question.explanation })}</p>
      )}
      {question.correct !== undefined && (
        <p>{word('form.quizCorrectAnswer', { answer: question.correct.join(', ') })}</p>
      )}
    </fieldset>
  )
}

/**
 * Her score, the reviewer's note and each graded question.
 *
 * @cssPart form:quiz
 */
function ReleasedResult(props: {
  readonly view: Extract<QuizResultView, { readonly kind: 'released' }>
  readonly word: Word
  readonly text: (value: string) => string
}): React.JSX.Element {
  const { view, word, text } = props
  return (
    <>
      <p role="status">{word('form.quizScore', { score: view.score, max: view.maxScore })}</p>
      {view.note !== undefined && (
        <section
          aria-label={word('form.quizReviewerNote')}
          className="mt-6"
        >
          <h2>{word('form.quizReviewerNote')}</h2>
          <p>{view.note}</p>
        </section>
      )}
      {view.questions.map((question) => (
        <QuestionResult
          key={question.name}
          question={question}
          word={word}
          text={text}
        />
      ))}
    </>
  )
}

/**
 * Render her result page: awaiting review, or released.
 *
 * @cssPart form:quiz
 */
export function renderQuizResultPage(
  app: Readonly<App>,
  form: Readonly<Form>,
  view: QuizResultView,
  request: { readonly activeLang?: string | undefined }
): string {
  const documentLang = resolveDocumentLang(app.languages, request.activeLang)
  const word: Word = (key, values = {}) =>
    fillPlaceholders(resolveInterpreterString(key, documentLang, app.languages), values)
  const text = (value: string): string =>
    resolveText(value, app.languages, value, request.activeLang)
  const formTitle = text(typeof form.title === 'string' ? form.title : form.name)
  const title = word('form.quizResultTitle', { title: formTitle })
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
        <main className="form-page form-quiz-result">
          <h1 className="form-title">{title}</h1>
          {view.kind === 'awaiting' ? (
            <p role="status">{word('form.quizAwaitingReview')}</p>
          ) : (
            <ReleasedResult
              view={view}
              word={word}
              text={text}
            />
          )}
        </main>
      </body>
    </html>
  )
  return `<!DOCTYPE html>\n${html}`
}
