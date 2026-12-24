/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * "Quick actions": which of the open app's hand-started actions sit in
 * Sovrium's menu (the menu bar, or the system tray), in which order, and one
 * keyboard shortcut bound to one of them ([internal ref] W5).
 *
 * A desktop setting, never config: the shell keeps the choices in its own
 * store beside the app, and the actions themselves are the app's existing
 * manual automations, started as the person signed in to the app in the main
 * window. Nothing here composes or edits configuration, which keeps it inside
 * the settings window's scope (`settings-view.ts`).
 *
 * The list of actions comes from the running app, read as the signed-in
 * person: while the app is not running only the stored choices show, and
 * nothing can be added; signed out, the list is empty, and the shell says
 * whether someone is signed in, so a stored action missing from the list is
 * called gone only when the list is the person's. A menu change is
 * redrawn in place from the shell's answer, with a status line, so moving an
 * action down three places does not flash the whole window three times; a
 * saved or removed shortcut uses the settings window's notice, as the other
 * panels do. The shell announces a stored choice and every start, stop or
 * switch of the app (`onQuickActions`); the panel reads its view again then,
 * and redraws only when the answer differs from what it shows.
 *
 * A panel of its own, as `computer-folders.ts`, so it moves as one piece.
 */

import {
  errorText,
  onQuickActions,
  quickActionsRead,
  setQuickActionsShortcut,
  setQuickActionsTray,
  type QuickActions,
  type StartableAction,
  type StatePayload,
} from '../bridge'
import { common, quickActions as copy } from '../copy'
import { h, render } from '../dom'

interface QuickActionsProps {
  readonly payload: StatePayload
  /** Shows a sentence in the settings window's status line. */
  readonly setNotice: (message: string | null) => void
  /** Redraws the settings window, which is what shows a notice. */
  readonly refresh: () => void
}

/** The system's own words for the menu and the modifier keys. */
const isMac = (): boolean => /Mac/i.test(navigator.userAgent)

// ---------------------------------------------------------------------------
// Keys: from a key press to the shortcut parser's words, and to the screen
// ---------------------------------------------------------------------------

const MODIFIER_CODES = new Set([
  'MetaLeft',
  'MetaRight',
  'OSLeft',
  'OSRight',
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
  'ShiftLeft',
  'ShiftRight',
  'CapsLock',
  'Fn',
])

/**
 * The key's name as the shortcut parser reads it. The physical key (`code`)
 * rather than the character, so Option+I on a Mac reads `I` and not `ˆ`.
 */
const keyName = (code: string): string => {
  const letter = /^Key([A-Z])$/.exec(code)
  if (letter !== null) return letter[1] ?? code
  const digit = /^Digit(\d)$/.exec(code)
  if (digit !== null) return digit[1] ?? code
  const arrow = /^Arrow(Up|Down|Left|Right)$/.exec(code)
  if (arrow !== null) return arrow[1] ?? code
  return code
}

/**
 * The modifiers held, in the parser's words. Command on a Mac and Ctrl
 * elsewhere are both `CommandOrControl`, the parser's portable spelling.
 */
const modifierNames = (event: KeyboardEvent, mac: boolean): string[] => [
  ...((mac ? event.metaKey : event.ctrlKey) ? ['CommandOrControl'] : []),
  ...(mac && event.ctrlKey ? ['Control'] : []),
  ...(!mac && event.metaKey ? ['Super'] : []),
  ...(event.altKey ? ['Alt'] : []),
  ...(event.shiftKey ? ['Shift'] : []),
]

const MAC_SYMBOLS: Readonly<Record<string, string>> = {
  COMMANDORCONTROL: '⌘',
  COMMAND: '⌘',
  CMD: '⌘',
  SUPER: '⌘',
  CONTROL: '⌃',
  CTRL: '⌃',
  ALT: '⌥',
  OPTION: '⌥',
  SHIFT: '⇧',
  UP: '↑',
  DOWN: '↓',
  LEFT: '←',
  RIGHT: '→',
}

const OTHER_NAMES: Readonly<Record<string, string>> = {
  COMMANDORCONTROL: 'Ctrl',
  CONTROL: 'Ctrl',
  CTRL: 'Ctrl',
  SUPER: 'Win',
  COMMAND: 'Win',
  CMD: 'Win',
  OPTION: 'Alt',
}

/** A combination as the person reads it: `⌘⇧I` on a Mac, `Ctrl+Shift+I` elsewhere. */
const keysText = (accelerator: string, mac: boolean): string => {
  const parts = accelerator
    .split('+')
    .map((part) => part.trim())
    .filter((part) => part !== '')
  return mac
    ? parts.map((part) => MAC_SYMBOLS[part.toUpperCase()] ?? part).join('')
    : parts.map((part) => OTHER_NAMES[part.toUpperCase()] ?? part).join('+')
}

/** shadcn's Kbd: the combination as a keycap. */
const kbd = (text: string): HTMLElement => h('kbd', { class: 'kbd' }, text)

// ---------------------------------------------------------------------------
// The panel
// ---------------------------------------------------------------------------

/**
 * The id of the control that takes focus once the panel is drawn again. A
 * menu change redraws the panel's body, and a saved shortcut the whole
 * window; either would drop keyboard focus on the page.
 */
let refocus: string | null = null

const slug = (name: string): string => name.replace(/[^A-Za-z0-9_-]/g, '-')

/**
 * The view's re-reader of the panel on screen. The settings window redraws
 * whole, so each render replaces it; one listener, registered once, calls
 * whichever is current, as `computer-folders.ts` does.
 */
let reread: (() => void) | null = null
let listening = false

/**
 * Whether `available` is the signed-in person's list, so a stored action
 * missing from it is really gone: the app answered, and either it listed
 * something or it said someone is signed in. Signed out, or with no answer on
 * the session and an empty list, a missing action cannot be told apart from
 * one that left.
 */
const listIsTheirs = (view: QuickActions): boolean =>
  view.listed && (view.available.length > 0 || view.signedIn === true)

export const quickActionsPanel = ({
  payload,
  setNotice,
  refresh,
}: QuickActionsProps): HTMLElement | null => {
  reread = null
  if (payload.project === null) return null
  const mac = isMac()

  const body = h(
    'div',
    { class: 'panel__slot', 'aria-busy': 'true' },
    h('p', { class: 'panel__note' }, common.loading)
  )
  const panel = h(
    'section',
    { class: 'panel', 'data-testid': 'quick-actions' },
    h('h2', { class: 'panel__title' }, copy.title),
    h('p', { class: 'panel__lead' }, copy.lead(mac)),
    body
  )

  const takeFocus = (): void => {
    if (refocus === null) return
    // A control that is gone (the last "Add" of a full menu, a removed row
    // whose action left the app) hands focus to the panel's first button.
    const target =
      panel.querySelector<HTMLElement>(`#${refocus}:not([disabled])`) ??
      body.querySelector<HTMLElement>('button:not([disabled]), select')
    refocus = null
    target?.focus()
  }

  // -------------------------------------------------------------- the menu

  const menuSection = (view: QuickActions, status: string | null): (HTMLElement | null)[] => {
    const startable = new Map(view.available.map((action) => [action.name, action]))
    const inMenu = new Set(view.tray.map((item) => item.name))
    // The menu can be changed only against the person's own list: not while
    // the app is not running, and not while signed out, when no stored action
    // can be told apart from one that left. Signed in with nothing to start,
    // the stored actions are gone and can still be removed.
    const canEdit = listIsTheirs(view)
    // A change sends only what can still be started: the shell refuses the
    // whole list otherwise, and the note on such a row says it leaves.
    const kept = view.tray.map((item) => item.name).filter((name) => startable.has(name))
    const statusLine =
      status === null
        ? null
        : h('p', { class: 'panel__note panel__note--strong', role: 'status' }, status)

    const change = (names: readonly string[], focusId: string, said: () => string): void => {
      for (const button of body.querySelectorAll('button')) button.disabled = true
      body.setAttribute('aria-busy', 'true')
      void setQuickActionsTray(names)
        .then((next) => {
          refocus = focusId
          draw(next, said())
        })
        .catch((error: unknown) => {
          setNotice(copy.menuFailed(errorText(error)))
          refresh()
        })
    }

    const move = (name: string, label: string, by: -1 | 1): void => {
      const from = kept.indexOf(name)
      const to = from + by
      if (from < 0 || to < 0 || to >= kept.length) return
      const names = [...kept]
      names.splice(from, 1)
      names.splice(to, 0, name)
      // Focus follows the action; at the end of the list its other arrow.
      const edge = (by === -1 && to === 0) || (by === 1 && to === kept.length - 1)
      const focusId = `quick-${by === -1 ? (edge ? 'down' : 'up') : edge ? 'up' : 'down'}-${slug(name)}`
      change(names, focusId, () => copy.moved(label, to + 1))
    }

    const menuRow = (name: string, label: string): HTMLElement => {
      const action = startable.get(name)
      const listedAndGone = canEdit && action === undefined
      const position = kept.indexOf(name)
      const note = listedAndGone
        ? h('span', { class: 'panel__note panel__note--strong' }, copy.gone)
        : action?.needsInput === true
          ? h('span', { class: 'panel__note' }, copy.needsInput)
          : null
      return h(
        'div',
        { class: 'row', 'data-testid': `quick-menu-${name}` },
        h(
          'div',
          { class: 'row__label row__label--stack' },
          h('strong', { class: 'row__name' }, label),
          note
        ),
        canEdit
          ? h(
              'div',
              { class: 'row__controls' },
              listedAndGone
                ? null
                : h(
                    'button',
                    {
                      class: 'button button--quiet',
                      type: 'button',
                      id: `quick-up-${slug(name)}`,
                      'aria-label': copy.upFor(label),
                      title: copy.upFor(label),
                      disabled: position <= 0,
                      onClick: () => move(name, label, -1),
                    },
                    copy.up
                  ),
              listedAndGone
                ? null
                : h(
                    'button',
                    {
                      class: 'button button--quiet',
                      type: 'button',
                      id: `quick-down-${slug(name)}`,
                      'aria-label': copy.downFor(label),
                      title: copy.downFor(label),
                      disabled: position < 0 || position >= kept.length - 1,
                      onClick: () => move(name, label, 1),
                    },
                    copy.down
                  ),
              h(
                'button',
                {
                  class: 'button',
                  type: 'button',
                  id: `quick-remove-${slug(name)}`,
                  'aria-label': copy.removeFor(label),
                  onClick: () =>
                    change(
                      kept.filter((other) => other !== name),
                      // The row is gone: focus moves to the first "Add", the
                      // control that can put it back.
                      `quick-add-${slug(name)}`,
                      () => copy.removed(label)
                    ),
                },
                copy.remove
              )
            )
          : null
      )
    }

    const full = kept.length >= view.trayMax
    const others = view.available.filter((action) => !inMenu.has(action.name))
    const addRow = (action: StartableAction): HTMLElement =>
      h(
        'div',
        { class: 'row', 'data-testid': `quick-add-${action.name}` },
        h(
          'div',
          { class: 'row__label row__label--stack' },
          h('span', { class: 'row__name' }, action.label),
          action.needsInput ? h('span', { class: 'panel__note' }, copy.needsInput) : null
        ),
        h(
          'div',
          { class: 'row__controls' },
          h(
            'button',
            {
              class: 'button',
              type: 'button',
              id: `quick-add-${slug(action.name)}`,
              'aria-label': copy.addFor(action.label),
              disabled: full,
              onClick: () =>
                change([...kept, action.name], `quick-remove-${slug(action.name)}`, () =>
                  copy.added(action.label)
                ),
            },
            copy.add
          )
        )
      )

    const menuRows = view.tray.map((item) =>
      menuRow(item.name, startable.get(item.name)?.label ?? item.label)
    )
    return [
      h('h3', { class: 'panel__subtitle' }, copy.menuHeading),
      h('p', { class: 'panel__note' }, copy.menuNote(view.trayMax)),
      h(
        'div',
        { class: 'rows' },
        ...(menuRows.length > 0 ? menuRows : [h('p', { class: 'panel__note' }, copy.menuEmpty)])
      ),
      // Right under the list it reports on.
      statusLine,
      ...(others.length > 0
        ? [
            h('h3', { class: 'panel__subtitle' }, copy.othersHeading),
            full ? h('p', { class: 'panel__note' }, copy.full(view.trayMax)) : null,
            h('div', { class: 'rows' }, ...others.map(addRow)),
          ]
        : []),
    ]
  }

  // ---------------------------------------------------------- the shortcut

  const shortcutSection = (view: QuickActions, editing: boolean): HTMLElement[] => {
    const startable = new Map(view.available.map((action) => [action.name, action]))
    const current = view.shortcut
    const heading = [
      h('h3', { class: 'panel__subtitle' }, copy.shortcutHeading),
      h('p', { class: 'panel__note' }, copy.shortcutNote),
    ]

    const clear = (): void => {
      for (const button of body.querySelectorAll('button')) button.disabled = true
      void setQuickActionsShortcut(null)
        .then(() => {
          setNotice(copy.cleared)
          refocus = 'quick-shortcut-add'
          refresh()
        })
        .catch((error: unknown) => {
          setNotice(copy.shortcutFailed(errorText(error)))
          refresh()
        })
    }

    const summary = (): HTMLElement => {
      if (current === null) return h('p', { class: 'panel__note' }, copy.noShortcut)
      const action = startable.get(current.automation)
      const gone = listIsTheirs(view) && action === undefined
      return h(
        'div',
        { class: 'row', 'data-testid': 'quick-shortcut' },
        h(
          'div',
          { class: 'row__label row__label--stack' },
          h(
            'span',
            { class: 'row__name' },
            kbd(keysText(current.accelerator, mac)),
            ' ',
            copy.starts(
              // The app's own label, else the one stored when it was bound
              // (absent on a shortcut from before), else the menu's copy of
              // it, else the automation's name.
              action?.label ??
                current.label ??
                view.tray.find((item) => item.name === current.automation)?.label ??
                current.automation
            )
          ),
          gone ? h('span', { class: 'panel__note panel__note--strong' }, copy.shortcutGone) : null
        ),
        h(
          'div',
          { class: 'row__controls' },
          view.listed && view.available.length > 0 && !editing
            ? h(
                'button',
                {
                  class: 'button',
                  type: 'button',
                  id: 'quick-shortcut-change',
                  'aria-label': copy.changeShortcut,
                  onClick: () => draw(view, null, true),
                },
                copy.change
              )
            : null,
          h(
            'button',
            {
              class: 'button button--quiet',
              type: 'button',
              id: 'quick-shortcut-remove',
              'aria-label': copy.removeShortcut,
              onClick: clear,
            },
            copy.remove
          )
        )
      )
    }

    if (!view.listed || view.available.length === 0) return [...heading, summary()]
    if (!editing) {
      return [
        ...heading,
        summary(),
        ...(current === null
          ? [
              h(
                'div',
                { class: 'form__actions' },
                h(
                  'button',
                  {
                    class: 'button',
                    type: 'button',
                    id: 'quick-shortcut-add',
                    onClick: () => draw(view, null, true),
                  },
                  copy.addShortcut
                )
              ),
            ]
          : []),
      ]
    }

    // The editor: which action, which keys, then save. A refused shortcut is
    // answered here, beside the keys, and the editor stays open to try again.
    const select = h('select', { class: 'field__input', id: 'quick-shortcut-action' })
    for (const action of view.available) {
      const option = h('option', { value: action.name }, action.label)
      select.append(option)
    }
    select.value =
      current !== null && startable.has(current.automation)
        ? current.automation
        : (view.available[0]?.name ?? '')

    let accelerator: string | null = null
    let recording = false
    let captured = false
    const answer = h('p', { class: 'panel__note panel__note--strong', role: 'alert' })
    const hint = h('p', { class: 'panel__note', id: 'quick-shortcut-hint' }, copy.recordHint(mac))
    const capture = h(
      'button',
      {
        class: 'button capture',
        type: 'button',
        id: 'quick-shortcut-keys',
        'aria-describedby': 'quick-shortcut-hint',
      },
      copy.record
    )

    const showKeys = (): void => {
      capture.replaceChildren(
        ...(recording
          ? [copy.recording]
          : accelerator === null
            ? [copy.record]
            : [kbd(keysText(accelerator, mac)), ' ', copy.recordAgain])
      )
      capture.setAttribute('data-state', recording ? 'recording' : 'idle')
      capture.setAttribute('aria-pressed', recording ? 'true' : 'false')
    }

    const stop = (): void => {
      recording = false
      showKeys()
    }

    capture.addEventListener('click', () => {
      recording = !recording
      answer.textContent = ''
      showKeys()
    })
    capture.addEventListener('blur', stop)
    capture.addEventListener('keydown', (event) => {
      if (!recording) return
      const held = modifierNames(event, mac)
      // Tab with nothing held leaves the control, so the keyboard is never
      // trapped while recording.
      if (event.code === 'Tab' && held.length === 0) {
        stop()
        return
      }
      event.preventDefault()
      event.stopPropagation()
      if (event.code === 'Escape' && held.length === 0) {
        stop()
        return
      }
      if (MODIFIER_CODES.has(event.code)) {
        capture.replaceChildren(
          held.length > 0 ? kbd(keysText(held.join('+'), mac)) : copy.recording
        )
        return
      }
      accelerator = [...held, keyName(event.code)].join('+')
      captured = true
      stop()
    })
    // A combination ending on Space or Enter would otherwise press the button
    // on its way up, and start recording again.
    capture.addEventListener('keyup', (event) => {
      if (!captured) return
      captured = false
      event.preventDefault()
    })
    showKeys()

    const save = h(
      'button',
      {
        class: 'button button--primary',
        type: 'button',
        onClick: () => {
          if (accelerator === null) {
            answer.textContent = copy.noKeys
            capture.focus()
            return
          }
          const keys = keysText(accelerator, mac)
          const automation = select.value
          const label = startable.get(automation)?.label ?? automation
          save.disabled = true
          save.textContent = copy.saving
          void setQuickActionsShortcut({ accelerator, automation })
            .then((outcome) => {
              switch (outcome.outcome) {
                case 'set':
                  setNotice(copy.set(keys, label))
                  refocus = 'quick-shortcut-change'
                  refresh()
                  return
                case 'invalid':
                  answer.textContent = copy.invalid(mac)
                  break
                case 'taken':
                  answer.textContent = copy.taken(keys, current !== null)
                  break
                case 'notStartable':
                  answer.textContent = copy.notStartable
                  break
              }
              save.disabled = false
              save.textContent = copy.save
              capture.focus()
            })
            .catch((error: unknown) => {
              setNotice(copy.shortcutFailed(errorText(error)))
              refresh()
            })
        },
      },
      copy.save
    )

    const field = (label: string, forId: string, control: HTMLElement): HTMLElement =>
      h(
        'div',
        { class: 'field' },
        h('label', { class: 'field__label', for: forId }, label),
        control
      )

    refocus = refocus ?? 'quick-shortcut-action'
    return [
      ...heading,
      ...(current === null ? [] : [summary()]),
      h(
        'div',
        { class: 'shortcut-editor', 'data-testid': 'quick-shortcut-editor' },
        field(copy.actionLabel, 'quick-shortcut-action', select),
        field(copy.keysLabel, 'quick-shortcut-keys', capture),
        hint,
        answer,
        h(
          'div',
          { class: 'form__actions' },
          save,
          h(
            'button',
            {
              class: 'button button--quiet',
              type: 'button',
              onClick: () => {
                refocus = current === null ? 'quick-shortcut-add' : 'quick-shortcut-change'
                draw(view, null, false)
              },
            },
            copy.cancel
          )
        )
      ),
    ]
  }

  // -------------------------------------------------------------- drawing

  /** What is on screen, to tell an announced change from an echo of one's own. */
  let shown: string | null = null

  const draw = (view: QuickActions, status: string | null, editing = false): void => {
    shown = JSON.stringify(view)
    body.removeAttribute('aria-busy')
    // What stops the person changing anything comes first: the app is not
    // running, she is signed out, or it lists nothing for her.
    const blocker = !view.listed
      ? copy.notRunning
      : view.available.length > 0
        ? null
        : view.signedIn === false
          ? copy.signedOut
          : view.signedIn === true
            ? copy.noneAvailable
            : copy.noneAvailableUnsure
    render(
      body,
      blocker === null ? null : h('p', { class: 'panel__note panel__note--strong' }, blocker),
      ...menuSection(view, status),
      ...shortcutSection(view, editing)
    )
    takeFocus()
  }

  const load = (): void => {
    void quickActionsRead()
      .then((view) => draw(view, null))
      .catch((error: unknown) => {
        body.removeAttribute('aria-busy')
        body.replaceChildren(
          h(
            'div',
            { class: 'form__actions form__actions--aligned', role: 'status' },
            h('p', { class: 'panel__note panel__note--strong' }, copy.readFailed(errorText(error))),
            h('button', { class: 'button', type: 'button', onClick: load }, common.tryAgain)
          )
        )
      })
  }

  // An announced change: read again, and redraw only when the answer differs
  // from the screen, so the echo of the panel's own change keeps its status
  // line and focus. While a read or a change is in flight its own answer
  // draws the panel, so nothing is read twice. A failed read leaves the
  // screen as it is: the next announcement, or the person's next step, reads
  // it again.
  reread = () => {
    if (body.getAttribute('aria-busy') === 'true') return
    void quickActionsRead()
      .then((view) => {
        if (JSON.stringify(view) !== shown) draw(view, null)
      })
      .catch(() => undefined)
  }
  if (!listening) {
    listening = true
    void onQuickActions(() => reread?.())
  }
  load()
  return panel
}
