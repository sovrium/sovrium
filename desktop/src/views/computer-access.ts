/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * "Your computer": the open app's switch over what it does on this computer
 * ([internal ref] D1).
 *
 * One switch per app, on unless the person turned it off. The value lives in
 * the shell's own store beside the app, never in the config file, and reaches
 * the engine as an environment variable when it starts; flipping it restarts
 * that app's engine, so its window reloads. Nothing here composes or edits
 * configuration, which is what keeps this inside the settings window's scope
 * (`settings-view.ts`).
 *
 * A panel of its own, taking what it needs as arguments rather than the
 * settings window's context, so it moves as one piece when the settings
 * surface does.
 */

import { computerAccessRead, errorText, setComputerAccess, type StatePayload } from '../bridge'
import { common, computer as copy } from '../copy'
import { h } from '../dom'

interface ComputerAccessProps {
  readonly payload: StatePayload
  /** Shows a sentence in the settings window's status line. */
  readonly setNotice: (message: string | null) => void
  readonly refresh: () => void
}

const TOGGLE_ID = 'computer-access'
const NOTE_ID = 'computer-access-note'

/** Whether a flip restarts the engine now, which is what reloads the window. */
const isRunning = (payload: StatePayload): boolean =>
  payload.state.kind === 'starting' ||
  payload.state.kind === 'serving' ||
  payload.state.kind === 'restarting'

/**
 * Set by a flip and read by the next render. The settings window redraws
 * whole after a flip (to show the notice), which would drop keyboard focus on
 * the page; the switch takes it back once its value is read again.
 */
let refocus = false

export const computerAccessPanel = ({
  payload,
  setNotice,
  refresh,
}: ComputerAccessProps): HTMLElement => {
  const title = h('h2', { class: 'panel__title' }, copy.title)

  if (payload.project === null) {
    return h(
      'section',
      { class: 'panel', 'data-testid': 'computer-access' },
      title,
      h('p', { class: 'panel__lead' }, copy.noProject)
    )
  }

  const name = payload.project.name.trim() === '' ? copy.thisApp : payload.project.name

  // A checkbox with the switch role: the native control keeps its keyboard
  // handling (Space flips it), and a screen reader announces "switch, on" or
  // "off" with the sentence of its label and the note as its description.
  // Disabled until the stored value is read, so it never shows a guess.
  const toggle = h('input', {
    type: 'checkbox',
    role: 'switch',
    id: TOGGLE_ID,
    'data-testid': 'computer-access-switch',
    'aria-describedby': NOTE_ID,
    'aria-busy': 'true',
    disabled: true,
  })
  // Holds a read failure and its retry. In the panel only while it has
  // something to say, so the panel ends on its note rather than on a gap.
  const slot = h('div', { class: 'panel__slot' })

  const label = h('label', { class: 'row__label', for: TOGGLE_ID }, copy.toggle)
  const row = h('div', { class: 'row' }, label, h('div', { class: 'row__controls' }, toggle))
  const note = h('p', { class: 'panel__note', id: NOTE_ID }, copy.note)
  const panel = h('section', { class: 'panel', 'data-testid': 'computer-access' }, title, row, note)

  const load = (): void => {
    slot.remove()
    void computerAccessRead()
      .then((on) => {
        toggle.checked = on
        toggle.disabled = false
        toggle.removeAttribute('aria-busy')
        if (refocus) {
          refocus = false
          toggle.focus()
        }
      })
      .catch((error: unknown) => {
        toggle.removeAttribute('aria-busy')
        panel.append(slot)
        slot.replaceChildren(
          h(
            'div',
            { class: 'form__actions form__actions--aligned', role: 'status' },
            h('p', { class: 'panel__note panel__note--strong' }, copy.readFailed(errorText(error))),
            h('button', { class: 'button', type: 'button', onClick: load }, common.tryAgain)
          )
        )
      })
  }

  toggle.addEventListener('change', () => {
    const wanted = toggle.checked
    const reloading = isRunning(payload)
    toggle.disabled = true
    void setComputerAccess(wanted)
      .then((stored) => {
        toggle.checked = stored
        setNotice(stored ? copy.turnedOn(name, reloading) : copy.turnedOff(name, reloading))
      })
      .catch((error: unknown) => {
        toggle.checked = !wanted
        setNotice(copy.notChanged(errorText(error)))
      })
      .finally(() => {
        toggle.disabled = false
        refocus = true
        refresh()
      })
  })

  load()
  return panel
}
