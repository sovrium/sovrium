/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The interpreter strings a page says about its own writes and reads: the word
 * beside a row, a card or an event while its save is unanswered, what a refused
 * or lost save says, the notice for a created record the list that opened it
 * does not show, the delete notice with its Undo, the landmark the notices sit
 * in, and the name of the bar an
 * element draws while it reads again for a filter, a sort or a page turn. Part of the interpreter catalogue
 * through the components table; an author renames any key under
 * `sovrium.<key>`.
 */
export const WRITE_UI_STRINGS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  /** Beside a row, a card or an event whose save the server has not answered yet. */
  'write.saving': { en: 'Saving…', fr: 'Enregistrement…' },
  /** A save the server refused, for any reason without words of its own. */
  'write.notSaved': {
    en: 'Your change was not saved.',
    fr: "Votre modification n'a pas été enregistrée.",
  },
  /** A save refused because the record no longer exists or may no longer be read. */
  'write.gone': {
    en: 'This record is no longer available.',
    fr: "Cet enregistrement n'est plus disponible.",
  },
  /** A save refused because someone changed the record meanwhile. */
  'write.conflict': {
    en: 'Someone changed this record meanwhile. Your change was not saved.',
    fr: "Quelqu'un a modifié cet enregistrement entre-temps. Votre modification n'a pas été enregistrée.",
  },
  /** Someone else changed the record whose editor is open; what is being typed is kept. */
  'write.remoteChanged': {
    en: 'Someone else changed this record.',
    fr: "Quelqu'un d'autre a modifié cet enregistrement.",
  },
  /** A save that never got an answer. */
  'write.offline': {
    en: 'Your change was not saved: the connection was lost.',
    fr: "Votre modification n'a pas été enregistrée : la connexion a été perdue.",
  },
  /** A created record the list it was created from does not show. */
  'write.hiddenByFilter': {
    en: 'Saved. This list does not show it.',
    fr: "Enregistré. Cette liste ne l'affiche pas.",
  },
  'write.deleted': { en: 'Deleted.', fr: 'Supprimé.' },
  'write.deletedCount': {
    en: '{count} records deleted.',
    fr: '{count} enregistrements supprimés.',
  },
  'write.undo': { en: 'Undo', fr: 'Annuler' },
  'write.restored': { en: 'Restored.', fr: 'Restauré.' },
  /** The landmark the page's notices sit in, with the shortcut that reaches the newest one. */
  'write.notifications': { en: 'Notifications (Alt+T)', fr: 'Notifications (Alt+T)' },
  /** The bar an element draws while it reads again, its previous rows still shown. */
  'read.updating': { en: 'Updating', fr: 'Mise à jour' },
}
