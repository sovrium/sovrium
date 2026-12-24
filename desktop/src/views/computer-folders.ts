/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * "Folders": the open app's folder names and the folders of this computer the
 * person chose for them ([internal ref] D5).
 *
 * A config names a folder (`invoices`), never a path; the person binds each
 * name here, through the system's folder picker, and can remove the binding.
 * The shell keeps the bindings beside the app, never in the config, and sends
 * them to a running engine at once, without a restart. Nothing here composes
 * or edits configuration, which keeps it inside the settings window's scope
 * (`settings-view.ts`).
 *
 * The list is what the app's engine said its config uses, plus any folder
 * still bound that the config no longer uses (so it can be removed). Until the
 * engine has run once since the desktop app started, the names are not known.
 *
 * A panel of its own, as `computer-access.ts`, so it moves as one piece.
 */

import {
  computerAccessRead,
  computerFolderGrant,
  computerFolderRevoke,
  computerFoldersRead,
  errorText,
  onComputerFolders,
  type ComputerFolder,
  type StatePayload,
} from '../bridge'
import { common, folders as copy } from '../copy'
import { h } from '../dom'

interface ComputerFoldersProps {
  readonly payload: StatePayload
  /** Shows a sentence in the settings window's status line. */
  readonly setNotice: (message: string | null) => void
  /** Redraws the settings window, which is what shows a notice. */
  readonly refresh: () => void
}

/**
 * The loader of the panel on screen. The settings window redraws whole, so
 * each render replaces it; one listener, registered once, calls whichever is
 * current, and a panel no longer on screen is never reloaded.
 */
let reload: (() => void) | null = null
let listening = false

/**
 * The folder name whose first button takes focus once the list is read again.
 * Choosing or removing a folder ends in a redraw (to show the notice), which
 * would drop keyboard focus on the page; the row takes it back, as the switch
 * of `computer-access.ts` does. A row that is gone (a removed name the config
 * no longer uses) hands focus to the list's first button.
 */
let refocus: string | null = null

const primaryId = (name: string): string => `computer-folder-${name}-choose`

export const computerFoldersPanel = ({
  payload,
  setNotice,
  refresh,
}: ComputerFoldersProps): HTMLElement | null => {
  reload = null
  if (payload.project === null) return null

  // Shown above the list while the app's switch is off, and only then, so the
  // panel never carries an empty gap.
  const accessOff = h('p', { class: 'panel__note panel__note--strong' }, copy.accessOff)
  const list = h(
    'div',
    { class: 'folders', 'aria-busy': 'true' },
    h('p', { class: 'panel__note' }, common.loading)
  )
  const panel = h(
    'section',
    { class: 'panel', 'data-testid': 'computer-folders' },
    h('h2', { class: 'panel__title' }, copy.title),
    h('p', { class: 'panel__lead' }, copy.lead),
    list
  )

  const act = (name: string, work: () => Promise<string | null>): void => {
    for (const button of list.querySelectorAll('button')) button.disabled = true
    list.setAttribute('aria-busy', 'true')
    refocus = name
    void work()
      .then((notice) => {
        if (notice === null) {
          load()
          return
        }
        setNotice(notice)
        refresh()
      })
      .catch((error: unknown) => {
        setNotice(copy.failed(errorText(error)))
        refresh()
      })
  }

  const choose = (name: string): void =>
    act(name, async () => {
      const outcome = await computerFolderGrant(name, copy.pickerTitle(name))
      switch (outcome.outcome) {
        case 'granted':
          return copy.granted(name)
        case 'cancelled':
          return null
        case 'refused':
          return copy.refused[outcome.reason]
      }
    })

  const remove = (name: string): void =>
    act(name, async () => ((await computerFolderRevoke(name)) ? copy.removed(name) : null))

  const folderRow = (folder: ComputerFolder, known: boolean): HTMLElement => {
    const chosen = folder.path !== null
    // What the name points at, then at most one line on its state: a missing
    // folder outranks a name the config dropped, since it is the one to fix.
    const details = [
      chosen
        ? h('span', { class: 'panel__meta' }, folder.path)
        : h('span', { class: 'panel__note' }, copy.notChosen),
      chosen && !folder.available
        ? h('span', { class: 'panel__note panel__note--strong' }, copy.unavailable)
        : known && !folder.used
          ? h('span', { class: 'panel__note' }, copy.unused)
          : null,
    ]
    return h(
      'div',
      { class: 'row', 'data-testid': `computer-folder-${folder.name}` },
      h(
        'div',
        { class: 'row__label row__label--stack' },
        h('strong', { class: 'row__name' }, folder.name),
        ...details
      ),
      h(
        'div',
        { class: 'row__controls' },
        h(
          'button',
          {
            class: 'button',
            type: 'button',
            id: primaryId(folder.name),
            'aria-label': chosen ? copy.changeFor(folder.name) : copy.chooseFor(folder.name),
            onClick: () => choose(folder.name),
          },
          chosen ? copy.change : copy.choose
        ),
        chosen
          ? h(
              'button',
              {
                class: 'button button--quiet',
                type: 'button',
                'aria-label': copy.removeFor(folder.name),
                onClick: () => remove(folder.name),
              },
              copy.remove
            )
          : null
      )
    )
  }

  const takeFocus = (): void => {
    if (refocus === null) return
    const target =
      list.querySelector<HTMLButtonElement>(`#${primaryId(refocus)}`) ??
      list.querySelector<HTMLButtonElement>('button')
    refocus = null
    target?.focus()
  }

  const load = (): void => {
    // A switch that cannot be read shows no note: the switch's own panel
    // already says it could not be read.
    void Promise.all([computerFoldersRead(), computerAccessRead().catch(() => true)])
      .then(([read, on]) => {
        list.removeAttribute('aria-busy')
        if (on) accessOff.remove()
        else list.before(accessOff)
        const rows = read.folders.map((folder) => folderRow(folder, read.known))
        list.replaceChildren(
          ...(rows.length > 0
            ? rows
            : [h('p', { class: 'panel__note' }, read.known ? copy.none : copy.notKnown)]),
          ...(rows.length > 0 && !read.known
            ? [h('p', { class: 'panel__note' }, copy.notKnownMore)]
            : [])
        )
        takeFocus()
      })
      .catch((error: unknown) => {
        list.removeAttribute('aria-busy')
        list.replaceChildren(
          h(
            'div',
            { class: 'form__actions form__actions--aligned', role: 'status' },
            h('p', { class: 'panel__note panel__note--strong' }, copy.readFailed(errorText(error))),
            h('button', { class: 'button', type: 'button', onClick: load }, common.tryAgain)
          )
        )
        takeFocus()
      })
  }

  reload = load
  if (!listening) {
    listening = true
    void onComputerFolders(() => reload?.())
  }
  load()
  return panel
}
