/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Adapted from shadcn/ui field, input, native-select and button (https://ui.shadcn.com), registry commit 3464245c4513b7998b1d11fa9c67b71cc1534dc7.
 * Copyright (c) 2023 shadcn. MIT License: licenses/MIT-shadcn-ui.txt
 */

/**
 * The Share dialog's form: who to share with (an address, or one of the
 * app's declared groups when it declares any), the access given, an optional
 * end date, and Share. Enter in the address box submits. A refusal is drawn
 * under the field it concerns.
 */

import {
  useId,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
} from 'react'
import { SELECT, type Levels, type Say } from './record-drawer-share-people'
import { endOfDay, type Recipient, type Refusals } from './record-drawer-share-requests'

const INPUT = `${SELECT} w-full`
const SUBMIT =
  'inline-flex h-8 shrink-0 items-center justify-center rounded-lg border border-transparent bg-primary px-2.5 text-sm font-medium whitespace-nowrap text-primary-foreground outline-none select-none hover:bg-primary/80 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50'

/** What the form asks the dialog to send. */
export type ShareRequest = Recipient & {
  readonly level: string
  readonly expiresAt?: string | undefined
}

/** Today and a year ahead, as a date input's bounds. */
const dateBounds = (): { readonly min: string; readonly max: string } => {
  const today = new Date()
  const ahead = new Date(today.getTime() + 366 * 24 * 60 * 60 * 1000)
  return { min: today.toISOString().slice(0, 10), max: ahead.toISOString().slice(0, 10) }
}

/** One labelled field, with its refusal under it. */
function Field({
  id,
  label,
  refusal,
  children,
}: {
  readonly id: string
  readonly label: string
  readonly refusal: string | undefined
  readonly children: ReactNode
}): ReactElement {
  return (
    <div className="grid gap-1.5">
      <label
        htmlFor={id}
        className="font-medium"
      >
        {label}
      </label>
      {children}
      {refusal === undefined ? null : (
        <p
          id={`${id}-refusal`}
          className="text-destructive"
        >
          {refusal}
        </p>
      )}
    </div>
  )
}

/** The props a control takes from its field's refusal. */
const invalid = (id: string, refusal: string | undefined) =>
  refusal === undefined ? {} : { 'aria-invalid': true, 'aria-describedby': `${id}-refusal` }

interface ControlProps {
  readonly id: string
  readonly label: string
  readonly refusal?: string | undefined
  readonly value: string
  readonly onChange: (value: string) => void
}

/** A labelled native select. */
function SelectField(
  props: ControlProps & { readonly options: ReadonlyArray<readonly [string, string]> }
): ReactElement {
  const { id, refusal } = props
  return (
    <Field {...{ id, refusal, label: props.label }}>
      <select
        id={id}
        className={INPUT}
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
        {...invalid(id, refusal)}
      >
        {props.options.map(([value, name]) => (
          <option
            key={value}
            value={value}
          >
            {name}
          </option>
        ))}
      </select>
    </Field>
  )
}

/** A labelled native input: the address, or the end date. */
function InputField(
  props: ControlProps & {
    readonly type: 'email' | 'date'
    readonly bounds?: { readonly min: string; readonly max: string }
  }
): ReactElement {
  const { id, refusal } = props
  return (
    <Field {...{ id, refusal, label: props.label }}>
      <input
        id={id}
        type={props.type}
        required={props.type === 'email'}
        autoComplete="off"
        className={INPUT}
        value={props.value}
        {...props.bounds}
        onChange={(event) => props.onChange(event.target.value)}
        onKeyDown={props.type === 'date' ? leaveAsOneStop : undefined}
        {...invalid(id, refusal)}
      />
    </Field>
  )
}

/**
 * Tab leaves the end date as one stop, as the dialog's order says: the
 * browser would otherwise step through its day, month and year parts. Those
 * stay reachable with the arrow keys, and typing moves through them.
 */
function leaveAsOneStop(event: KeyboardEvent<HTMLInputElement>): void {
  if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return
  const stops = [...(event.currentTarget.form?.elements ?? [])].filter(
    (element): element is HTMLElement =>
      element instanceof HTMLElement &&
      element.tabIndex >= 0 &&
      !(element as HTMLInputElement).disabled &&
      element.tagName !== 'FIELDSET'
  )
  const next = stops[stops.indexOf(event.currentTarget) + (event.shiftKey ? -1 : 1)]
  if (next === undefined) return
  event.preventDefault()
  next.focus()
}

/** Who to share with: an address, or a declared group when the app declares any. */
function RecipientFields(props: {
  readonly id: string
  readonly say: Say
  readonly groups: readonly string[]
  readonly refusal: string | undefined
  readonly recipient: Recipient
  readonly onChange: (recipient: Recipient) => void
}): ReactElement {
  const { id, say, groups, recipient, onChange } = props
  const kinds: ReadonlyArray<readonly [string, string]> = [
    ['user', say('person')],
    ['group', say('groupOption')],
  ]
  const toGroup = (kind: string) =>
    onChange(kind === 'group' ? { group: groups[0] ?? '' } : { email: '' })
  return (
    <>
      {groups.length === 0 ? null : (
        <SelectField
          {...{ id: `${id}-kind`, label: say('recipientKind'), options: kinds }}
          value={'group' in recipient ? 'group' : 'user'}
          onChange={toGroup}
        />
      )}
      {'group' in recipient ? (
        <SelectField
          {...{ id: `${id}-group`, label: say('groupWord'), refusal: props.refusal }}
          options={groups.map((name) => [name, name] as const)}
          value={recipient.group}
          onChange={(group) => onChange({ group })}
        />
      ) : (
        <InputField
          {...{ id: `${id}-email`, label: say('email'), refusal: props.refusal, type: 'email' }}
          value={recipient.email}
          onChange={(email) => onChange({ email })}
        />
      )}
    </>
  )
}

/** Share, and a refusal that concerns no one field under it. */
function SubmitRow(props: {
  readonly say: Say
  readonly busy: boolean
  readonly refusal: string | undefined
}): ReactElement {
  return (
    <>
      <div className="flex flex-wrap justify-end gap-2">
        <button
          type="submit"
          className={SUBMIT}
          disabled={props.busy}
        >
          {props.say('button')}
        </button>
      </div>
      {props.refusal === undefined ? null : (
        <p
          role="alert"
          className="text-destructive"
        >
          {props.refusal}
        </p>
      )}
    </>
  )
}

export function ShareForm(props: {
  readonly say: Say
  readonly levels: Levels
  readonly groups: readonly string[]
  readonly refusals: Refusals
  readonly disabled: boolean
  /** A request is in flight: Share waits, and the focus stays where it is. */
  readonly busy: boolean
  readonly onShare: (request: ShareRequest) => Promise<boolean>
}): ReactElement {
  const { say, refusals } = props
  const id = useId()
  const [recipient, setRecipient] = useState<Recipient>({ email: '' })
  const [level, setLevel] = useState(props.levels[0]?.[0] ?? 'view')
  const [until, setUntil] = useState('')

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const sent = 'email' in recipient ? { email: recipient.email.trim() } : recipient
    void props.onShare({ ...sent, level, expiresAt: endOfDay(until) }).then((done) => {
      if (done && 'email' in recipient) setRecipient({ email: '' })
    })
  }

  return (
    <form onSubmit={onSubmit}>
      <fieldset
        disabled={props.disabled}
        className="grid min-w-0 gap-3"
      >
        <RecipientFields
          {...{ id, say, recipient, groups: props.groups, refusal: refusals.recipient }}
          onChange={setRecipient}
        />
        <SelectField
          {...{ id: `${id}-level`, label: say('access'), refusal: refusals.level }}
          {...{ options: props.levels, value: level, onChange: setLevel }}
        />
        <InputField
          {...{ id: `${id}-until`, label: say('until'), refusal: refusals.until, type: 'date' }}
          {...{ value: until, onChange: setUntil, bounds: dateBounds() }}
        />
        <SubmitRow {...{ say, busy: props.busy, refusal: refusals.form }} />
      </fieldset>
    </form>
  )
}
