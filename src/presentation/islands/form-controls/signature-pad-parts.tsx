/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The pieces of the signature pad that hold no state: its reading, the way the
 * mark is made, and its actions. Apart from the island so its own file stays a
 * state machine.
 */

import { useMemo, type ReactElement } from 'react'
import { computePartButtonClasses } from '@/presentation/design/button-variant-classes'
import { computeInputDefaultClasses } from '@/presentation/design/input-default-classes'
import {
  computeInputGroupLabelClasses,
  computeInputGroupRootClasses,
} from '@/presentation/design/input-group-default-classes'
import { pendingControlProps } from '@/presentation/design/pending-state'
import {
  SignatureSignedItem,
  type SignedItemClasses,
} from '@/presentation/design/signature-signed-item'

/**
 * Every word the pad draws (`signaturePad.*`), resolved by the server in the
 * page language. All of them, not only those that differ from English: the
 * island carries no English of its own, its mount budget has no room for it.
 */
export type PadStrings = Readonly<Record<string, string>>

/** One of the pad's words, `signaturePad.<key>`. */
const padWord = (s: PadStrings, key: string): string => s[`signaturePad.${key}`] ?? key

/** Clear: base-nova's ghost button, small. */
const CLEAR = computePartButtonClasses({ variant: 'ghost', size: 'sm' })
/** The drawn/typed switch: base-nova's outline button, small. */
const TOGGLE = computePartButtonClasses({ variant: 'outline', size: 'sm' })
/** Sign, the one primary button of the pad. */
const SIGN = computePartButtonClasses({ variant: 'default', size: 'sm' })

export function SignedReading({
  signerName,
  signedAt,
  statement,
  lang,
  classes,
  strings,
}: {
  readonly signerName: string
  readonly signedAt: string
  readonly statement: string
  readonly lang?: string
  readonly classes: SignedItemClasses
  readonly strings: PadStrings
}): ReactElement {
  const day = new Intl.DateTimeFormat(lang ?? 'en-GB', { dateStyle: 'long' }).format(
    Date.parse(signedAt)
  )
  return (
    <SignatureSignedItem
      title={padWord(strings, 'signedBy')
        .replace('{name}', () => signerName)
        .replace('{date}', day)}
      statement={statement}
      classes={classes}
    />
  )
}

/** The words the signer agrees to, above the well. */
export function PadStatement({ statement }: { readonly statement: string }): ReactElement {
  return (
    <p
      data-slot="signature-pad-statement"
      className="text-muted-foreground text-sm"
    >
      {statement}
    </p>
  )
}

/**
 * The drawing well's classes. A pointer surface out of the tab order, so it
 * draws no focus ring: a keyboard reader signs through the typed name, which
 * the well's description names.
 */
const WELL_CLASS = 'bg-background text-foreground w-full touch-none rounded-lg border border-dashed'

/**
 * The way the signer makes the mark: a drawn well, or a typed full name. When
 * the typed name is offered, the well is described by its visible switch
 * (`toggleId`), so a screen reader reads the keyboard path from the control a
 * reader can press.
 */
export function SignatureInput({
  typed,
  toggleId,
  name,
  setName,
  canvasRef,
  height,
  strings,
}: {
  readonly typed: boolean
  readonly toggleId?: string
  readonly name: string
  readonly setName: (name: string) => void
  readonly canvasRef: React.RefObject<HTMLCanvasElement | null>
  readonly height: number
  readonly strings: PadStrings
}): ReactElement {
  const wellStyle = useMemo(() => ({ height }), [height])
  if (typed) {
    return (
      <div
        data-slot="field"
        className={computeInputGroupRootClasses()}
      >
        <label
          htmlFor="signature-pad-typed-name"
          data-slot="field-label"
          className={computeInputGroupLabelClasses()}
        >
          {padWord(strings, 'fullName')}
        </label>
        <input
          id="signature-pad-typed-name"
          type="text"
          autoComplete="name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          data-slot="input"
          className={computeInputDefaultClasses()}
        />
      </div>
    )
  }
  return (
    <canvas
      ref={canvasRef}
      role="img"
      data-signature-well=""
      data-slot="signature-pad-well"
      aria-label={padWord(strings, 'well')}
      aria-describedby={toggleId}
      className={WELL_CLASS}
      style={wellStyle}
    />
  )
}

/** Clear, the typed/drawn switch and Sign. */
export function PadActions(props: {
  readonly typed: boolean
  readonly inked: boolean
  readonly ready: boolean
  readonly saving: boolean
  readonly allowTyped: boolean
  /** The switch's id, which the well names as its description. */
  readonly toggleId: string
  readonly onClear: () => void
  readonly onToggle: () => void
  readonly onSign: () => void
  readonly strings: PadStrings
}): ReactElement {
  const s = props.strings
  return (
    <div
      data-slot="signature-pad-actions"
      className="flex flex-wrap items-center justify-end gap-2"
    >
      {!props.typed && (
        <button
          type="button"
          data-slot="button"
          data-size="sm"
          className={CLEAR}
          disabled={!props.inked}
          onClick={props.onClear}
        >
          {padWord(s, 'clear')}
        </button>
      )}
      {props.allowTyped && (
        <button
          type="button"
          id={props.toggleId}
          data-slot="button"
          data-size="sm"
          className={TOGGLE}
          onClick={props.onToggle}
        >
          {padWord(s, props.typed ? 'drawInstead' : 'typeInstead')}
        </button>
      )}
      <button
        type="button"
        data-slot="button"
        data-size="sm"
        className={SIGN}
        disabled={!props.ready}
        {...pendingControlProps(props.saving)}
        onClick={props.saving ? undefined : props.onSign}
      >
        {padWord(s, props.saving ? 'signing' : 'sign')}
      </button>
    </div>
  )
}

/** The one failure a signer can act on. */
export function SaveFailed({ strings }: { readonly strings: PadStrings }): ReactElement {
  return (
    <p
      role="alert"
      className="text-destructive text-sm"
    >
      {padWord(strings, 'saveFailed')}
    </p>
  )
}
