/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A record sheet's control for a field holding one person (`user`): the people
 * picker every people field opens (`record-drawer-people-picker.tsx`), its
 * button drawn as a select's trigger showing the person held by name. Whoever
 * the workspace holds can be found by name, however many accounts sort before
 * them; nothing is read until it opens. A pick closes it.
 *
 * The account id is the value written, carried by a named input laid over the
 * trigger as the design system's Select carries it; the name is the label. The
 * held person is named by the loaded record, a person picked meanwhile by the
 * picker's answer.
 */

import { useContext, useMemo, useState, type CSSProperties, type ReactElement } from 'react'
import { cn } from '@/presentation/design/class-merge'
import { ChevronDownGlyph } from '@/presentation/design/control-glyphs'
import {
  computeSelectIconClasses,
  computeSelectTriggerClasses,
  computeSelectValueClasses,
} from '@/presentation/design/select-default-classes'
import { RequiredMark } from '../parts/crud-form/field-label'
import { isPeopleField } from './record-drawer-choices'
import { useControlStateAttributes } from './record-drawer-control-state'
import { EntryHeading } from './record-drawer-form-parts'
import { heldNamesOf, LoadedRecordContext } from './record-drawer-held-names'
import { PeopleField } from './record-drawer-people-input'
import { PeoplePicker } from './record-drawer-people-picker'
import { RefusalLine } from './record-drawer-refusal-line'
import type { TypedFieldProps } from './record-drawer-typed-input'

/** The value input, clipped to nothing and out of reach, over the trigger's box. */
const HIDDEN_INPUT: CSSProperties = {
  position: 'absolute',
  inset: 0,
  width: '100%',
  height: '100%',
  margin: 0,
  padding: 0,
  border: 0,
  overflow: 'hidden',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
  pointerEvents: 'none',
}

const keepValue = (): void => undefined

const NO_ONE: readonly string[] = []

/** The person's name: the one just picked, else the loaded record's, else the id itself. */
function useHeldName(name: string, value: string, picked: Readonly<Record<string, string>>) {
  const held = heldNamesOf(useContext(LoadedRecordContext), name)
  return value === '' ? '' : (picked[value] ?? held.get(value) ?? value)
}

/** The named input carrying the account id, as the design system's Select carries its value. */
function ValueInput(props: {
  readonly name: string
  readonly value: string
  readonly required: boolean
  readonly disabled: boolean
}): ReactElement {
  return (
    <input
      name={props.name}
      value={props.value}
      onChange={keepValue}
      tabIndex={-1}
      aria-hidden="true"
      style={HIDDEN_INPUT}
      {...(props.required && { required: true })}
      {...(props.disabled && { disabled: true })}
    />
  )
}

/** The sheet's one-person control — see the module note. */
function UserField(props: TypedFieldProps): ReactElement {
  const { field, label, value, disabled, onChange, children } = props
  const [picked, setPicked] = useState<Readonly<Record<string, string>>>({})
  // The trigger takes no `required`: the named input carries it.
  const { required, ...state } = useControlStateAttributes(props)
  const shown = useHeldName(field.name, value, picked)
  const selected = useMemo(() => (value === '' ? NO_ONE : [value]), [value])
  const triggerAttributes = useMemo(
    () => ({
      'data-slot': 'select-trigger',
      'data-size': 'default',
      'data-component-type': 'select',
      'data-name': field.name,
      ...(shown === '' && { 'data-placeholder': '' }),
      ...state,
    }),
    [field.name, shown, state]
  )
  const pick = (id: string, name: string): void => {
    setPicked((was) => ({ ...was, [id]: name }))
    onChange(field.name, id)
  }
  return (
    <div className="flex flex-col gap-1 text-sm">
      <EntryHeading>
        {label}
        <RequiredMark marked={field.requiredMark} />
      </EntryHeading>
      <PeoplePicker
        label={label}
        held={shown === '' ? 0 : 1}
        selected={selected}
        multiple={false}
        nobodyName={field.nobodyName}
        disabled={disabled}
        onPick={pick}
        triggerClassName={cn(computeSelectTriggerClasses(), 'w-full')}
        triggerAttributes={triggerAttributes}
        shownClassName={computeSelectValueClasses()}
        shownSlot="select-value"
        shown={shown}
        after={<ChevronDownGlyph className={computeSelectIconClasses()} />}
      >
        <ValueInput
          name={field.name}
          value={value}
          required={required === true}
          disabled={disabled}
        />
      </PeoplePicker>
      <RefusalLine
        name={field.name}
        error={props.error}
      />
      {children}
    </div>
  )
}

/** A `user` entry of an editable sheet: several people, or one. */
export function PersonField(props: TypedFieldProps): ReactElement {
  return isPeopleField(props.field) ? <PeopleField {...props} /> : <UserField {...props} />
}
