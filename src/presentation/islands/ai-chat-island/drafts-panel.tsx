/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useState, type FormEvent, type ReactElement } from 'react'
import { refusalWords } from './page-ai-refusal'
import type { PageAiActionProps } from './types'

type Draft = Readonly<Record<string, unknown>>

/** What the dialog shows: her request, the agent at work, the drafts, or a failure. */
type DraftsState =
  | { readonly kind: 'asking'; readonly note?: string }
  | { readonly kind: 'working' }
  | { readonly kind: 'review'; readonly drafts: readonly Draft[]; readonly note?: string }

type Translate = (key: string, english: string) => string

/** Ask the route; only the table and the agent the button names, her words and the count. */
const askDrafts = async (
  action: PageAiActionProps,
  prompt: string,
  count: number,
  t: Translate
): Promise<DraftsState> => {
  try {
    const response = await fetch('/api/ai/drafts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ table: action.table, agent: action.agent, prompt, count }),
    })
    const refusal = response.ok ? undefined : await refusalWords(response, 'aiDrafts')
    if (refusal !== undefined) return { kind: 'asking', note: t(refusal.key, refusal.english) }
    const answer = (await response.json()) as { readonly drafts?: readonly { fields: Draft }[] }
    if (!response.ok || answer.drafts === undefined) throw new Error('refused')
    return { kind: 'review', drafts: answer.drafts.map((draft) => draft.fields) }
  } catch {
    return {
      kind: 'asking',
      note: t('aiDrafts.failed', 'No drafts could be written. Try again in a moment.'),
    }
  }
}

/** Create each draft through the table's ordinary create; answers those that were refused. */
const createDrafts = async (table: string, drafts: readonly Draft[]): Promise<readonly Draft[]> => {
  const outcomes = await Promise.all(
    drafts.map((fields) =>
      fetch(`/api/tables/${encodeURIComponent(table)}/records`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ fields }),
      }).then(
        (response) => response.ok,
        () => false
      )
    )
  )
  return drafts.filter((_, index) => outcomes[index] !== true)
}

/**
 * The dialog an `openAiDrafts` button opens: what to write and how many, then
 * the drafts for review, each removable, and "Create records", which creates
 * the ones left as she would create them by hand. Nothing is written before.
 * What the model wrote is drawn as text: React escapes it.
 */
export function DraftsPanel({
  action,
  pressed = false,
}: {
  readonly action: PageAiActionProps
  /** The button was pressed while the dialog was loading: open it at once. */
  readonly pressed?: boolean
}) {
  const words = action.uiStrings ?? {}
  const t: Translate = (key, english) => words[key] ?? english
  const [open, setOpen] = useState(pressed)
  return (
    <>
      <button
        type="button"
        {...action.buttonProps}
        onClick={() => setOpen(true)}
      >
        {action.label}
      </button>
      {open && (
        <DraftsDialog
          action={action}
          t={t}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  )
}

/** The open dialog: her request, then the drafts; closing it forgets both. */
function DraftsDialog(props: {
  readonly action: PageAiActionProps
  readonly t: Translate
  readonly onClose: () => void
}): ReactElement {
  const { action, t, onClose } = props
  const [state, setState] = useState<DraftsState>({ kind: 'asking' })
  const create = (drafts: readonly Draft[]) => {
    setState({ kind: 'working' })
    void createDrafts(action.table, drafts).then((left) => {
      if (left.length === 0) return onClose()
      const note = t('aiDrafts.createFailed', '{count} drafts could not be created.')
      return setState({
        kind: 'review',
        drafts: left,
        note: note.replace('{count}', `${left.length}`),
      })
    })
  }
  return (
    <div
      role="dialog"
      aria-label={t('aiDrafts.title', 'Draft with AI')}
      className={action.classes.panel}
    >
      {state.kind === 'review' ? (
        <DraftsReview
          action={action}
          t={t}
          state={state}
          onRemove={(index) =>
            setState({ ...state, drafts: state.drafts.filter((_, at) => at !== index) })
          }
          onCreate={() => create(state.drafts)}
        />
      ) : (
        <DraftsRequest
          action={action}
          t={t}
          busy={state.kind === 'working'}
          note={state.kind === 'asking' ? state.note : undefined}
          onDraft={(prompt, count) => {
            setState({ kind: 'working' })
            void askDrafts(action, prompt, count, t).then(setState)
          }}
        />
      )}
      <button
        type="button"
        className={action.classes.quiet}
        onClick={onClose}
      >
        {t('aiDrafts.cancel', 'Cancel')}
      </button>
    </div>
  )
}

/** What to write and how many. */
function DraftsRequest(props: {
  readonly action: PageAiActionProps
  readonly t: Translate
  readonly busy: boolean
  readonly note: string | undefined
  readonly onDraft: (prompt: string, count: number) => void
}): ReactElement {
  const { action, t } = props
  const [prompt, setPrompt] = useState('')
  const [count, setCount] = useState('1')
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const wanted = Math.min(Math.max(Number.parseInt(count, 10) || 1, 1), action.maxCount)
    if (prompt.trim() !== '') props.onDraft(prompt.trim().slice(0, 2000), wanted)
  }
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={submit}
    >
      <label className={action.classes.label}>
        {t('aiDrafts.prompt', 'What to write')}
        <textarea
          className={action.classes.textarea}
          maxLength={2000}
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
        />
      </label>
      <label className={action.classes.label}>
        {t('aiDrafts.count', 'How many')}
        <input
          type="number"
          min={1}
          max={action.maxCount}
          className={action.classes.input}
          value={count}
          onChange={(event) => setCount(event.target.value)}
        />
      </label>
      {props.note !== undefined && (
        <p
          role="alert"
          className={action.classes.note}
        >
          {props.note}
        </p>
      )}
      <button
        type="submit"
        disabled={props.busy}
        className={action.classes.button}
      >
        {props.busy ? t('aiDrafts.working', 'Drafting…') : t('aiDrafts.draft', 'Draft')}
      </button>
    </form>
  )
}

/** The drafts, each removable, and the button creating the ones left. */
function DraftsReview(props: {
  readonly action: PageAiActionProps
  readonly t: Translate
  readonly state: Extract<DraftsState, { kind: 'review' }>
  readonly onRemove: (index: number) => void
  readonly onCreate: () => void
}): ReactElement {
  const { action, t, state } = props
  return (
    <>
      <ol className="flex flex-col gap-2">
        {state.drafts.map((draft, index) => (
          <li
            key={index}
            className="border-border flex items-start justify-between gap-2 rounded-lg border p-2"
          >
            <dl className={action.classes.text}>
              {Object.entries(draft).map(([field, value]) => (
                <div key={field}>
                  <dt className={action.classes.note}>{field}</dt>
                  <dd>{String(value)}</dd>
                </div>
              ))}
            </dl>
            <button
              type="button"
              className={action.classes.quiet}
              onClick={() => props.onRemove(index)}
            >
              {t('aiDrafts.remove', 'Remove')}
            </button>
          </li>
        ))}
      </ol>
      {state.note !== undefined && (
        <p
          role="alert"
          className={action.classes.note}
        >
          {state.note}
        </p>
      )}
      <button
        type="button"
        disabled={state.drafts.length === 0}
        className={action.classes.button}
        onClick={props.onCreate}
      >
        {t('aiDrafts.create', 'Create records')}
      </button>
    </>
  )
}
