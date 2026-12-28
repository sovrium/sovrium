/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import { deriveInitials } from '@/presentation/design/avatar-initials'
import {
  joinPartButtonClasses,
  PART_BUTTON_OUTLINE,
  PART_BUTTON_SM,
} from '@/presentation/design/button-variant-classes'
import {
  computeDialogDescriptionClasses,
  computeDialogTitleClasses,
  NATIVE_ALERT_DIALOG_CONTENT,
  NATIVE_ALERT_DIALOG_FOOTER,
} from '@/presentation/design/dialog-default-classes'
import { loadDocumentAt } from './follow-address'
import { makeElement } from './make-element'
import { MUTATION_ID_HEADER, sendMutationId } from './write-sent'
import type { AccountDeletionHold } from '@/presentation/design/account-deletion-words'

/**
 * The dialog an account is held back with: it is the only owner of one or
 * several organisations, each named, with the way to the people of each where
 * another owner is named. Drawn without React, by the runtime of the buttons,
 * and loaded only once a deletion was refused for that. Every page downloads
 * what this module shares with that runtime, and every stylesheet holds its
 * classes: it draws with the parts and the classes they have already.
 */

/** An organisation the account is the only owner of. */
interface HeldOrganization {
  readonly id: string
  readonly name: string
}

/** The refusal of an account's deletion, naming the organisations it is the only owner of. */
export interface AccountRefusal {
  readonly reason?: string
  readonly organizations: readonly HeldOrganization[]
}

const makeButton = (label: string, classes: string, onPress: () => void): HTMLButtonElement => {
  const button = makeElement('button', { type: 'button', class: classes }, label)
  button.addEventListener('click', onPress)
  return button
}

/**
 * Work in this organisation, then open the page of its people at the address
 * the server answers. The page is about to load: nothing of it is read again.
 */
const goToPeople = async ({ id }: HeldOrganization, page: string): Promise<boolean> => {
  const response = await fetch('/api/organizations/active', {
    method: 'POST',
    credentials: 'include',
    headers: { [MUTATION_ID_HEADER]: sendMutationId(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ organization: id, page }),
  }).catch(() => undefined)
  if (response?.ok !== true) return false
  const { opens } = (await response.json().catch(() => ({}))) as { readonly opens?: unknown }
  return loadDocumentAt(opens ?? page)
}

/** One line per organisation: its initials, its name, and the way to its people. */
const makeLines = (
  organizations: readonly HeldOrganization[],
  goTo: (held: HeldOrganization) => readonly HTMLElement[]
): HTMLElement =>
  makeElement(
    'ul',
    { class: 'max-h-64 overflow-y-auto rounded-lg border' },
    ...organizations.map((held, index) =>
      makeElement(
        'li',
        { class: `flex items-center gap-2 px-3 py-2 text-sm ${index === 0 ? '' : 'border-t'}` },
        makeElement(
          'span',
          {
            'aria-hidden': 'true',
            class:
              'flex size-7 shrink-0 items-center justify-center rounded-md border text-xs font-medium',
          },
          deriveInitials(held.name)
        ),
        makeElement('span', { class: 'min-w-0 flex-1 truncate font-medium' }, held.name),
        ...goTo(held)
      )
    )
  )

/** The way to the people of an organisation, when a page of the app lists them. */
const makeGoTo =
  (words: AccountDeletionHold, several: boolean, onRefused: (refused: boolean) => void) =>
  (held: HeldOrganization): readonly HTMLElement[] => {
    const { page } = words
    if (page === undefined) return []
    const go = makeButton(
      words.go,
      several
        ? joinPartButtonClasses(PART_BUTTON_OUTLINE, PART_BUTTON_SM)
        : joinPartButtonClasses(words.primary, words.size),
      () => {
        if (go.ariaDisabled === 'true') return
        go.ariaDisabled = 'true'
        onRefused(false)
        void goToPeople(held, page).then((left) => {
          if (left) return
          go.ariaDisabled = 'false'
          onRefused(true)
        })
      }
    )
    // Told apart from the same words on another line.
    if (several) go.ariaDescription = held.name
    return [go]
  }

/** What the dialog says: its title, and what to do first. */
const makeText = (words: AccountDeletionHold, organizations: readonly HeldOrganization[]) => {
  const text = makeElement(
    'p',
    { id: 'account-hold-text', class: computeDialogDescriptionClasses() },
    fillPlaceholders(organizations.length > 1 ? words.bodyMany : words.body, {
      count: organizations.length,
      organization: organizations[0]?.name ?? '',
    })
  )
  // A long name goes to the next line; no class of every stylesheet says so.
  text.style.overflowWrap = 'anywhere'
  return makeElement(
    'div',
    { class: 'flex flex-col gap-2' },
    makeElement(
      'h2',
      { id: 'account-hold-title', class: `${computeDialogTitleClasses()} leading-snug` },
      words.title
    ),
    text
  )
}

/** Open the dialog over the page. Closing it gives the focus back to the button pressed. */
export function openAccountHoldDialog(raw: string, { organizations }: AccountRefusal): void {
  const words = JSON.parse(raw) as AccountDeletionHold
  const several = organizations.length > 1
  const refused = makeElement(
    'p',
    { role: 'alert', class: 'text-sm text-destructive', hidden: '' },
    words.failed
  )
  const goTo = makeGoTo(words, several, (is) => refused.toggleAttribute('hidden', !is))
  const close = makeButton(
    words.close,
    joinPartButtonClasses(PART_BUTTON_OUTLINE, words.size),
    () => dialog.close()
  )
  const dialog = makeElement(
    'dialog',
    {
      role: 'alertdialog',
      'aria-labelledby': 'account-hold-title',
      'aria-describedby': 'account-hold-text',
      class: NATIVE_ALERT_DIALOG_CONTENT,
    },
    makeText(words, organizations),
    ...(several ? [makeLines(organizations, goTo)] : []),
    refused,
    makeElement(
      'div',
      { class: NATIVE_ALERT_DIALOG_FOOTER },
      close,
      ...(several ? [] : organizations.flatMap((held) => goTo(held)))
    )
  )
  dialog.addEventListener('close', () => dialog.remove())
  document.body.append(dialog)
  dialog.showModal()
}
