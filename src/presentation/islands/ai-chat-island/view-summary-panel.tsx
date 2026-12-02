/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useEffect, useState, type FormEvent, type ReactElement } from 'react'
import { refusalWords, type RefusalWords } from './page-ai-refusal'
import type { PageAiActionProps } from './types'

/** A word with its `{name}` placeholders filled; kept here so the chat shares no new chunk. */
const fill = (template: string, values: Readonly<Record<string, number>>): string =>
  template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in values ? String(values[name]) : whole
  )

/** What the panel shows: nothing yet, the agent at work, its words, or a failure. */
type SummaryState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'working' }
  | {
      readonly kind: 'done'
      readonly text: string
      readonly rowsRead: number
      readonly rowsInView: number
      readonly truncated: boolean
    }
  | { readonly kind: 'failed'; readonly refusal?: RefusalWords | undefined }

/** The answer of `POST /api/ai/summaries`, as far as the panel reads it. */
interface SummaryAnswer {
  readonly text?: unknown
  readonly rowsRead?: unknown
  readonly rowsInView?: unknown
  readonly truncated?: unknown
}

/** Ask the route; only the table, the view and the agent the button names, and her question. */
const askSummary = async (
  action: PageAiActionProps,
  question: string | undefined
): Promise<SummaryState> => {
  try {
    const response = await fetch('/api/ai/summaries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({
        table: action.table,
        ...(action.view === undefined ? {} : { view: action.view }),
        agent: action.agent,
        ...(question === undefined ? {} : { question }),
      }),
    })
    if (!response.ok) return { kind: 'failed', refusal: await refusalWords(response, 'aiSummary') }
    const answer = (await response.json()) as SummaryAnswer
    return {
      kind: 'done',
      text: typeof answer.text === 'string' ? answer.text : '',
      rowsRead: Number(answer.rowsRead ?? 0),
      rowsInView: Number(answer.rowsInView ?? 0),
      truncated: answer.truncated === true,
    }
  } catch {
    return { kind: 'failed' }
  }
}

/**
 * The panel an `openAiSummary` button opens: the agent's summary of the view,
 * drawn as plain text (React escapes it; no markup from the model is ever
 * drawn), how many rows it read when the view held more, and a box to ask a
 * question about the same rows.
 */
export function ViewSummaryPanel({
  action,
  pressed = false,
}: {
  readonly action: PageAiActionProps
  /** The button was pressed while the panel was loading: write the summary at once. */
  readonly pressed?: boolean
}) {
  const words = action.uiStrings ?? {}
  const t = (key: string, english: string, values?: Readonly<Record<string, number>>) =>
    fill(words[key] ?? english, values ?? {})
  const [state, setState] = useState<SummaryState>({ kind: 'idle' })
  const run = useCallback(
    (asked: string | undefined) => {
      setState({ kind: 'working' })
      void askSummary(action, asked).then(setState)
    },
    [action]
  )
  useEffect(() => {
    if (pressed) run(undefined)
  }, [pressed, run])
  return (
    <>
      <button
        type="button"
        {...action.buttonProps}
        disabled={state.kind === 'working'}
        onClick={() => run(undefined)}
      >
        {action.label}
      </button>
      {state.kind !== 'idle' && (
        <SummarySection
          state={state}
          action={action}
          t={t}
          onAsk={(asked) => run(asked)}
        />
      )}
    </>
  )
}

/** What the panel shows once pressed: the agent at work, its words and the question box, or why it was refused. */
function SummarySection({
  state,
  action,
  t,
  onAsk,
}: {
  readonly state: Exclude<SummaryState, { kind: 'idle' }>
  readonly action: PageAiActionProps
  readonly t: (key: string, english: string, values?: Readonly<Record<string, number>>) => string
  readonly onAsk: (question: string) => void
}): ReactElement {
  return (
    <section
      aria-label={t('aiSummary.title', 'Summary')}
      aria-live="polite"
      className={action.classes.panel}
    >
      {state.kind === 'working' && (
        <p className={action.classes.note}>{t('aiSummary.working', 'Writing the summary…')}</p>
      )}
      {state.kind === 'failed' && (
        <p
          role="alert"
          className={action.classes.note}
        >
          {state.refusal === undefined
            ? t('aiSummary.failed', 'The summary could not be written. Try again in a moment.')
            : t(state.refusal.key, state.refusal.english)}
        </p>
      )}
      {state.kind === 'done' && (
        <SummaryText
          state={state}
          action={action}
          t={t}
        />
      )}
      {state.kind === 'done' && action.questions && (
        <QuestionForm
          action={action}
          t={t}
          onAsk={onAsk}
        />
      )}
    </section>
  )
}

/** The agent's words, and how many rows it read when the view held more. */
function SummaryText({
  state,
  action,
  t,
}: {
  readonly state: Extract<SummaryState, { kind: 'done' }>
  readonly action: PageAiActionProps
  readonly t: (key: string, english: string, values?: Readonly<Record<string, number>>) => string
}): ReactElement {
  return (
    <>
      <p className={action.classes.text}>{state.text}</p>
      {state.truncated && (
        <p className={action.classes.note}>
          {t('aiSummary.truncated', 'Written from the first {read} of {total} rows.', {
            read: state.rowsRead,
            total: state.rowsInView,
          })}
        </p>
      )}
    </>
  )
}

/** The box asking a question about the same rows, at most 1,000 characters. */
function QuestionForm({
  action,
  t,
  onAsk,
}: {
  readonly action: PageAiActionProps
  readonly t: (key: string, english: string) => string
  readonly onAsk: (question: string) => void
}): ReactElement {
  const [question, setQuestion] = useState('')
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const asked = question.trim()
    if (asked !== '') onAsk(asked.slice(0, 1000))
  }
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={submit}
    >
      <label className={action.classes.label}>
        {t('aiSummary.question', 'Ask about these rows')}
        <textarea
          className={action.classes.textarea}
          maxLength={1000}
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
        />
      </label>
      <button
        type="submit"
        data-slot="button"
        data-size="sm"
        className={action.classes.button}
      >
        {t('aiSummary.ask', 'Ask')}
      </button>
    </form>
  )
}
