/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { ORGANIZATION_API_KEYS_UI_STRINGS } from './interpreter-ui-strings-organization-api-keys'
import { ORGANIZATION_PEOPLE_UI_STRINGS } from './interpreter-ui-strings-organization-people'
import { ORGANIZATION_SETTINGS_UI_STRINGS } from './interpreter-ui-strings-organization-settings'

/**
 * What the organisation blocks of a page say: the menu a person chooses the
 * organisation she works in from, the notices of a choice that did not go
 * through, and the name of each role. Part of the interpreter catalogue; an
 * author renames any key under `sovrium.<key>`.
 */
export const ORGANIZATION_UI_STRINGS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  /** Above the organisations she may work in. */
  'organizations.switcher.menu': { en: 'Work in', fr: 'Travailler dans' },
  /** The menu's last line, for a person who may open one. */
  'organizations.switcher.open': { en: 'Open an organisation', fr: 'Ouvrir une organisation' },
  /** In place of a name, for a person of one or more who works in none. */
  'organizations.switcher.choose': { en: 'Choose where to work', fr: 'Choisir où travailler' },
  /** The one she chose closed meanwhile, and she still works in another. */
  'organizations.switcher.gone': {
    en: '{organization} is closed. You still work in {current}.',
    fr: '{organization} est fermée. Vous travaillez toujours dans {current}.',
  },
  /** The one she chose closed meanwhile, and she works in none. */
  'organizations.switcher.goneChoose': {
    en: '{organization} is closed. Choose another one.',
    fr: '{organization} est fermée. Choisissez-en une autre.',
  },
  /** The one she chose has let her go meanwhile, and she still works in another. */
  'organizations.switcher.removed': {
    en: 'You can no longer work in {organization}. You still work in {current}.',
    fr: 'Vous ne pouvez plus travailler dans {organization}. Vous travaillez toujours dans {current}.',
  },
  /** The one she chose has let her go meanwhile, and she works in none. */
  'organizations.switcher.removedChoose': {
    en: 'You can no longer work in {organization}. Choose another one.',
    fr: 'Vous ne pouvez plus travailler dans {organization}. Choisissez-en une autre.',
  },
  /** A choice that never got an answer, or a failed one. */
  'organizations.switcher.failed': {
    en: 'Could not switch to {organization}. Check your connection, then try again.',
    fr: 'Impossible de passer à {organization}. Vérifiez votre connexion, puis réessayez.',
  },
  /** Above a form sent from a page drawn in another organisation: where she works now. */
  'organizations.stale.title': {
    en: 'You now work in {organization}',
    fr: 'Vous travaillez maintenant dans {organization}',
  },
  /** The same, for a person who works in none any more. */
  'organizations.stale.none': {
    en: 'You work in no organisation at the moment',
    fr: 'Vous ne travaillez dans aucune organisation pour le moment',
  },
  'organizations.stale.body': {
    en: 'Nothing was saved. What you typed is still here.',
    fr: 'Rien n’a été enregistré. Ce que vous avez saisi est toujours là.',
  },
  /** The button that works in the organisation of the page again, and keeps the form. */
  'organizations.stale.back': {
    en: 'Go back to {organization}',
    fr: 'Revenir à {organization}',
  },
  /** The button that opens the page again, empty, in the organisation she works in now. */
  'organizations.stale.again': {
    en: 'Start again in {organization}',
    fr: 'Recommencer dans {organization}',
  },
  /** The link for a person who works in none. */
  'organizations.stale.choose': {
    en: 'Choose an organisation',
    fr: 'Choisir une organisation',
  },
  /** Said when the one she goes back to closed, or no longer counts her, meanwhile. */
  'organizations.stale.gone': {
    en: 'You can no longer go back there.',
    fr: 'Vous ne pouvez plus y revenir.',
  },
  'organizations.role.owner': { en: 'Owner', fr: 'Propriétaire' },
  'organizations.role.member': { en: 'Member', fr: 'Membre' },
  ...ORGANIZATION_PEOPLE_UI_STRINGS,
  ...ORGANIZATION_SETTINGS_UI_STRINGS,
  ...ORGANIZATION_API_KEYS_UI_STRINGS,
}
