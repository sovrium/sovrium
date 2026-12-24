/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Rename the app by hand (`rename-app.md`, [internal ref]): one box holding the
 * app's name, Save and Cancel. Save sends the name trimmed; the builder judges
 * it and writes it, and a refusal comes back as its one sentence, shown under
 * the box, which keeps what was typed. Save is held for an empty, blank or
 * unchanged box and while the name is being saved; Escape or Cancel closes the
 * form and sends nothing.
 */

import { useState } from 'react'
import { computeFieldGroupClasses } from '@/presentation/design/field-default-classes'
import { computeInputDefaultClasses } from '@/presentation/design/input-default-classes'
import { buttonClasses, Field, Problem } from '../ui'
import type { EditorCopy } from '../copy'
import type { FormEvent, ReactElement } from 'react'

export interface RenameFormProps {
  /** The name the app has now: what the box opens on. */
  readonly current: string
  readonly saving: boolean
  /** The builder's sentence when it refused the name. */
  readonly problem: string | undefined
  readonly copy: EditorCopy
  readonly onSave: (name: string) => void
  readonly onCancel: () => void
}

export function RenameForm(props: RenameFormProps): ReactElement {
  const { current, saving, problem, copy, onSave, onCancel } = props
  const words = copy.settings.rename
  const [typed, setTyped] = useState(current)
  const name = typed.trim()
  const savable = name !== '' && name !== current && !saving

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    if (savable) onSave(name)
  }

  return (
    <form
      data-testid="rename-form"
      onSubmit={submit}
      className={computeFieldGroupClasses()}
    >
      <Field
        id="rename-input"
        label={words.label}
        hint={words.hint}
      >
        <input
          id="rename-input"
          data-testid="rename-input"
          type="text"
          autoComplete="off"
          // The form opens on the person's choice to rename: the box is what they came for.
          autoFocus
          value={typed}
          aria-invalid={problem !== undefined || undefined}
          aria-describedby={problem === undefined ? undefined : 'rename-problem'}
          onChange={(event) => setTyped(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') onCancel()
          }}
          className={computeInputDefaultClasses()}
        />
      </Field>
      {problem !== undefined && (
        <Problem
          id="rename-problem"
          text={problem}
          testId="rename-error"
        />
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          data-testid="rename-save"
          disabled={!savable}
          className={buttonClasses()}
        >
          {saving ? words.saving : words.save}
        </button>
        <button
          type="button"
          data-testid="rename-cancel"
          onClick={onCancel}
          className={buttonClasses({ variant: 'outline' })}
        >
          {words.cancel}
        </button>
      </div>
    </form>
  )
}
