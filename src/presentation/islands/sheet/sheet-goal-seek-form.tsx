/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Goal seek's form, inside the clean-up dialog (`sheet-clean-up-dialog.tsx`)
 * and loaded with it, in its lazy chunk: `Set cell`, `To value`, `By changing
 * cell`, then Cancel and Solve. A box that does not read says so under it and
 * nothing is sent. Solve sends the request and waits for the server's answer
 * with the dialog open: stored, the dialog closes and the status line says the
 * value found; refused because no value or no fitting cell was found, or
 * because someone else changed the cells meanwhile, it stays open and says why
 * inside it, the boxes as typed; any other answer closes it.
 */

import { useState, type FormEvent, type ReactElement, type RefObject } from 'react'
import { Actions, BoxField, type Say } from './sheet-clean-up-fields'
import type { CleanUpRequest, DialogKey, GoalAnswer, GoalHeard } from './sheet-clean-up-dialog'

/** A number in plain decimals with a period. */
const NUMBER = /^-?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/

/** The refusals the dialog says itself, so the person can correct and solve again. */
const SAID_HERE = new Set(['sheet-goal-not-found', 'sheet-goal-set', 'sheet-goal-changing'])

/** What the three boxes hold, as typed. */
interface Boxes {
  readonly set: string
  readonly to: string
  readonly changing: string
}

/** Which boxes do not read: the cells as one address each, the value as a finite number. */
const badOf = (boxes: Boxes, readCell: (text: string) => string | undefined) => {
  const value = boxes.to.trim()
  return {
    set: readCell(boxes.set) === undefined,
    to: !NUMBER.test(value) || !Number.isFinite(Number(value)),
    changing: readCell(boxes.changing) === undefined,
  }
}

/** What the form receives from the dialog. */
interface GoalSeekFormProps {
  readonly id: string
  readonly say: Say
  readonly dialog: RefObject<HTMLDialogElement | null>
  readonly prefill: string
  readonly readCell: (text: string) => string | undefined
  readonly onSend: (request: CleanUpRequest, heard?: GoalHeard) => void
}

/** The form's state: the boxes as typed, which say they do not read, whether it waits, and the refusal said. */
function useGoalSeek(props: GoalSeekFormProps) {
  const { say, dialog } = props
  const [boxes, setBoxes] = useState<Boxes>({ set: props.prefill, to: '', changing: '' })
  const [shown, setShown] = useState<Partial<Record<keyof Boxes, boolean>>>({})
  const [busy, setBusy] = useState(false)
  // The refusal or conflict said inside the dialog, so the person corrects and solves again
  const [said, setSaid] = useState<string | undefined>(undefined)

  const heard = (answer: GoalAnswer, changing: string) => {
    setBusy(false)
    const saying =
      answer.kind === 'stored'
        ? say('spreadsheet.goal.done', { cell: changing, value: answer.value })
        : undefined
    // Closed while waiting: nobody would read the dialog, so the grid says what became of it
    if (dialog.current?.open !== true) return { told: false, saying }
    if (answer.kind === 'conflict') {
      setSaid(say('spreadsheet.goal.conflict', { cell: changing }))
      return { told: true }
    }
    if (answer.kind === 'refused' && SAID_HERE.has(answer.code ?? '')) {
      setSaid(say(`spreadsheet.refused.${answer.code}` as DialogKey))
      return { told: true }
    }
    dialog.current?.close()
    return { told: false, saying }
  }

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const bad = badOf(boxes, props.readCell)
    setShown(bad)
    const set = props.readCell(boxes.set)
    const changing = props.readCell(boxes.changing)
    if (set === undefined || changing === undefined || bad.to) return
    setBusy(true)
    setSaid(undefined)
    props.onSend({ tool: 'goal', set, to: Number(boxes.to.trim()), changing }, (answer) =>
      heard(answer, changing)
    )
  }

  const type = (name: keyof Boxes, value: string) =>
    setBoxes((current) => ({ ...current, [name]: value }))
  return { boxes, shown, busy, said, onSubmit, type }
}

export function GoalSeekForm(props: GoalSeekFormProps): ReactElement {
  const { id, say, dialog } = props
  const { boxes, shown, busy, said, onSubmit, type } = useGoalSeek(props)
  const box = (name: keyof Boxes, label: DialogKey, badWord: DialogKey) => (
    <BoxField
      {...{ say, label, badWord }}
      id={`${id}-${name}`}
      value={boxes[name]}
      bad={shown[name] === true}
      onChange={(value) => type(name, value)}
    />
  )
  return (
    <form
      className="grid gap-4"
      onSubmit={onSubmit}
    >
      <h2
        id={`${id}-title`}
        className="text-base leading-none font-medium"
      >
        {say('spreadsheet.goal.title')}
      </h2>
      {box('set', 'spreadsheet.goal.set', 'spreadsheet.goal.badCell')}
      {box('to', 'spreadsheet.goal.to', 'spreadsheet.goal.badValue')}
      {box('changing', 'spreadsheet.goal.changing', 'spreadsheet.goal.badCell')}
      {said !== undefined && (
        <p
          role="alert"
          className="text-destructive"
        >
          {said}
        </p>
      )}
      <Actions
        {...{ say, dialog, busy }}
        tool="goal"
      />
    </form>
  )
}
