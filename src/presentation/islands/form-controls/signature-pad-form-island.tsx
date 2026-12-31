/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `signature-pad-form` island — the signature pad's well, in a form.
 *
 * The pad's own well, Clear and the drawn/typed switch, with no Sign: the
 * form's submit is the consent. Each stroke hands the drawing, as a PNG, to the
 * field's file input beside the island and enables its consent part; a typed
 * name goes to the field's typed-name part instead; Clear takes the mark back.
 * The form runtime reads that file input as any file question, so a required
 * signature with no mark is refused under the field before anything is sent.
 * Keyed apart from `signature-pad`, so the record pad pays nothing for it.
 */

import { useEffect, useId, useRef, useState, type ReactElement } from 'react'
import { computePartButtonClasses } from '@/presentation/design/button-variant-classes'
import { clearCanvas, wireSignatureCanvas } from './signature-canvas'
import { SignatureInput, type PadStrings } from './signature-pad-parts'

/** The mark in hand: a drawing, a typed name, or none. */
type Mark = { readonly drawing: File } | { readonly typedName: string } | { readonly none: true }

interface SignaturePadFormIslandProps {
  readonly height: number
  readonly penWidth: number
  /** The well's words in the page language (`signaturePad.*`): it carries no English. */
  readonly uiStrings: PadStrings
}

const CLEAR = computePartButtonClasses({ variant: 'ghost', size: 'sm' })
const TOGGLE = computePartButtonClasses({ variant: 'outline', size: 'sm' })

const word = (strings: PadStrings, key: string): string => strings[`signaturePad.${key}`] ?? key

/**
 * The drawing as a PNG file, made at once: the submit that may follow the
 * stroke must find it in place, so no asynchronous encoding stands between.
 */
function drawingOf(canvas: HTMLCanvasElement): File {
  const bytes = atob(canvas.toDataURL('image/png').split(',')[1] ?? '')
  return new File([Uint8Array.from(bytes, (char) => char.charCodeAt(0))], 'signature.png', {
    type: 'image/png',
  })
}

/** The field's parts the form sends, beside the island; none when the markup is not a form field's. */
function partsOf(within: Element) {
  const field = within.closest('[data-form-signature]')
  const input = field?.querySelector<HTMLInputElement>('input[type="file"]')
  const typedName = field?.querySelector<HTMLInputElement>('input[data-signature-typed]')
  const consent = field?.querySelector<HTMLInputElement>('input[data-signature-consent]')
  if (!field || !input || !typedName || !consent) return undefined
  return { required: field.hasAttribute('data-required'), input, typedName, consent }
}

/**
 * Hand the mark to the field's parts: the drawing to its file input, a typed
 * name to its typed-name part, and the consent beside either. The file input
 * stays required only while no name is typed, as the server takes either.
 */
function handOver(within: Element, mark: Mark): void {
  const parts = partsOf(within)
  if (parts === undefined) return
  const files = new DataTransfer()
  if ('drawing' in mark) files.items.add(mark.drawing)
  parts.input.files = files.files
  const typed = 'typedName' in mark ? mark.typedName : ''
  parts.typedName.value = typed
  parts.typedName.disabled = typed === ''
  parts.input.required = parts.required && typed === ''
  parts.consent.disabled = 'none' in mark
  parts.input.dispatchEvent(new Event('input', { bubbles: true }))
  parts.input.dispatchEvent(new Event('change', { bubbles: true }))
}

/** Clear (while drawing) and the drawn/typed switch. */
function WellActions(props: {
  readonly typed: boolean
  readonly inked: boolean
  readonly onClear: () => void
  readonly onToggle: () => void
  readonly toggleId: string
  readonly strings: PadStrings
}): ReactElement {
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {!props.typed && (
        <button
          type="button"
          data-slot="button"
          data-size="sm"
          className={CLEAR}
          disabled={!props.inked}
          onClick={props.onClear}
        >
          {word(props.strings, 'clear')}
        </button>
      )}
      <button
        type="button"
        id={props.toggleId}
        data-slot="button"
        data-size="sm"
        className={TOGGLE}
        onClick={props.onToggle}
      >
        {word(props.strings, props.typed ? 'drawInstead' : 'typeInstead')}
      </button>
    </div>
  )
}

/** Wire the well while drawing: each stroke's end hands the drawing over. */
function useDrawnMark(
  canvasRef: React.RefObject<HTMLCanvasElement | null>,
  typed: boolean,
  penWidth: number,
  setInked: (inked: boolean) => void
): void {
  useEffect(() => {
    const canvas = canvasRef.current
    if (typed || canvas === null) return undefined
    const unwire = wireSignatureCanvas(canvas, penWidth, () => setInked(true))
    const settle = (): void => handOver(canvas, { drawing: drawingOf(canvas) })
    canvas.addEventListener('pointerup', settle)
    return () => {
      unwire()
      canvas.removeEventListener('pointerup', settle)
    }
  }, [canvasRef, typed, penWidth, setInked])
}

export default function SignaturePadFormIsland(props: SignaturePadFormIslandProps): ReactElement {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const hostRef = useRef<HTMLDivElement | null>(null)
  const toggleId = useId()
  const [inked, setInked] = useState(false)
  const [typed, setTyped] = useState(false)
  const [name, setName] = useState('')
  useDrawnMark(canvasRef, typed, props.penWidth, setInked)

  const clear = (): void => {
    if (canvasRef.current !== null) clearCanvas(canvasRef.current)
    if (hostRef.current !== null) handOver(hostRef.current, { none: true })
    setInked(false)
  }
  const type = (next: string): void => {
    setName(next)
    const typedName = next.trim()
    if (hostRef.current === null) return
    handOver(hostRef.current, typedName === '' ? { none: true } : { typedName })
  }

  return (
    <div
      ref={hostRef}
      data-slot="signature-pad"
      className="flex flex-col gap-2"
    >
      <SignatureInput
        {...{ typed, name, canvasRef, toggleId }}
        setName={type}
        height={props.height}
        strings={props.uiStrings}
      />
      <WellActions
        toggleId={toggleId}
        typed={typed}
        inked={inked}
        onClear={clear}
        onToggle={() => {
          clear()
          setName('')
          setTyped(!typed)
        }}
        strings={props.uiStrings}
      />
    </div>
  )
}
