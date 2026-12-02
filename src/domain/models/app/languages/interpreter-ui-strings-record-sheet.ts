/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The interpreter strings of a record sheet's header and tabs: Previous and
 * Next through the list that opened it, the link to the record's own page, the
 * navigation's name, the record's place in the list, the tab names, the words
 * of the Permissions and Access tabs, and the words of an attachment's drop
 * zone. Part of {@link INTERPRETER_UI_STRINGS} through the components table;
 * kept apart only so no file outgrows its ceiling. An author renames any key under
 * `sovrium.<key>`.
 */
export const RECORD_SHEET_UI_STRINGS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  /** A sheet's navigation: the step back through the list that opened it. */
  'recordDrawer.previous': { en: 'Previous', fr: 'Précédent' },
  /** A sheet's navigation: the step forward. */
  'recordDrawer.next': { en: 'Next', fr: 'Suivant' },
  /** A sheet's navigation: the link to the record's own page. */
  'recordDrawer.openFullPage': { en: 'Open full page', fr: 'Ouvrir la page complète' },
  /** The name a sheet's navigation landmark is announced by. */
  'recordDrawer.navigation': {
    en: 'Record navigation',
    fr: 'Navigation entre les enregistrements',
  },
  /** A sheet's header: where its record stands in the list that opened it. */
  'recordDrawer.position': { en: '{position} of {count}', fr: '{position} sur {count}' },
  /** A sheet's tabs: the record's fields, its history, its thread and who holds it. */
  'recordDrawer.tabDetails': { en: 'Details', fr: 'Détails' },
  'recordDrawer.tabActivity': { en: 'Activity', fr: 'Activité' },
  'recordDrawer.tabComments': { en: 'Comments', fr: 'Commentaires' },
  'recordDrawer.tabAccess': { en: 'Access', fr: 'Accès' },
  'recordDrawer.tabPermissions': { en: 'Permissions', fr: 'Permissions' },
  /** The Permissions tab: what each role, and each person granted the record, may do with it. */
  'recordDrawer.permissionsBody': {
    en: 'Read-only. Permissions are set in your app config.',
    fr: 'Lecture seule. Les permissions se règlent dans la configuration de l’app.',
  },
  'recordDrawer.permissionsRead': { en: 'Read', fr: 'Lecture' },
  'recordDrawer.permissionsChange': { en: 'Change', fr: 'Modification' },
  'recordDrawer.permissionsDelete': { en: 'Delete', fr: 'Suppression' },
  'recordDrawer.permissionsFields': { en: 'Fields', fr: 'Champs' },
  /** A Fields cell's two lines: the fields the reader may read, then those she may set. */
  'recordDrawer.permissionsReads': { en: 'Reads: {fields}', fr: 'Lit : {fields}' },
  'recordDrawer.permissionsSets': { en: 'Sets: {fields}', fr: 'Modifie : {fields}' },
  'recordDrawer.permissionsYes': { en: 'Yes', fr: 'Oui' },
  'recordDrawer.permissionsNo': { en: 'No', fr: 'Non' },
  'recordDrawer.permissionsDepends': { en: 'Depends', fr: 'Selon le cas' },
  /** An attachment's drop zone; `{browse}` is the button that opens the file chooser. */
  'recordDrawer.dropFiles': {
    en: 'Drop files or {browse}',
    fr: 'Déposez des fichiers ou {browse}',
  },
  'recordDrawer.browse': { en: 'browse', fr: 'parcourez' },
  /** The families a drop zone names when its bucket takes every file of one. */
  'fileKind.image': { en: 'images', fr: 'images' },
  'fileKind.video': { en: 'videos', fr: 'vidéos' },
  'fileKind.audio': { en: 'audio', fr: 'audio' },
  'fileKind.text': { en: 'text files', fr: 'fichiers texte' },
  /** The button of a link picker that lists the linked table's records. */
  'recordDrawer.showOptions': { en: 'Show {label} options', fr: 'Afficher les options de {label}' },
  /** A save the records API refuses as not found or forbidden: the same words for both. */
  'recordDrawer.saveRefused': {
    en: 'You can’t change this record, or it no longer exists.',
    fr: 'Vous ne pouvez pas modifier cet enregistrement, ou il n’existe plus.',
  },
  /** The Access tab: the read-only list of the accounts granted the record. */
  'recordDrawer.accessRegion': { en: 'Who has access', fr: 'Qui a accès' },
  'recordDrawer.accessBody': {
    en: 'Read-only here. Grants change through the API, the seed and automations.',
    fr: 'En lecture seule ici. Les accès changent par l’API, le seed et les automatisations.',
  },
  'recordDrawer.accessEmpty': {
    en: 'Nobody has been granted access to this record',
    fr: 'Personne n’a reçu d’accès à cet enregistrement',
  },
  'recordDrawer.accessName': { en: 'Name', fr: 'Nom' },
  'recordDrawer.accessEmail': { en: 'Email', fr: 'E-mail' },
  'recordDrawer.accessRole': { en: 'Role', fr: 'Rôle' },
}
