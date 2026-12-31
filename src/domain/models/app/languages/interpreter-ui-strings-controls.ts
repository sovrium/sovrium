/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { AI_ACTION_UI_STRINGS } from './interpreter-ui-strings-ai-actions'
import { AI_REVIEW_UI_STRINGS } from './interpreter-ui-strings-ai-review'
import { CSV_IMPORT_UI_STRINGS } from './interpreter-ui-strings-csv-import'
import { EMAIL_EXPORT_UI_STRINGS } from './interpreter-ui-strings-email-export'
import { MEDIA_PLAYER_UI_STRINGS } from './interpreter-ui-strings-media-player'
import { PRINT_UI_STRINGS } from './interpreter-ui-strings-print'

/**
 * The interpreter strings of the controls that carry their own words: the
 * sign-in form's recovery link, the passkey, SSO and account-link forms, a hosted form's drop zone, user picker
 * and save bar, a record form's upload and delete states, the map, a kanban
 * column, the ⌘K palette, the date pickers, a typed confirmation, the split
 * pane, the record picker, the searchable select, the sidebar's empty list and
 * a chart's name when it has no title. Part of {@link INTERPRETER_UI_STRINGS}
 * through the components table; kept apart only so no file outgrows its
 * ceiling. English and French are built in, and an author renames any key under `sovrium.<key>`.
 */
export const CONTROL_UI_STRINGS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  // ---- A data grid's failed read: the table it names, and a read answered 404 ----
  /** A failed read of a grid bound to a table, naming it; `{table}` is its plural label. */
  'datatable.loadFailedIn': {
    en: 'Couldn’t load {table}.',
    fr: 'Impossible de charger {table}.',
  },
  /** A read answered 404 — the reader may not read the table, or it is gone; `{table}` is its plural label. */
  'datatable.notFoundIn': {
    en: '{table} isn’t available.',
    fr: '{table} : non disponible.',
  },
  /** A read answered 404 on a grid bound to no table. */
  'datatable.notFound': {
    en: 'These records aren’t available.',
    fr: 'Ces enregistrements ne sont pas disponibles.',
  },
  // ---- A press refused because its control is disabled on the record, with no reason of its own ----
  'action.disabled': {
    en: 'This action is not available for this record.',
    fr: 'Cette action n’est pas disponible pour cet enregistrement.',
  },
  // ---- A sign-in form's link to the password-reset request page, in its Password label row ----
  'auth.forgotPassword': { en: 'Forgot your password?', fr: 'Mot de passe oublié ?' },
  // ---- Passkey, SSO and account-link forms: what each one reports ----
  'passkey.added': { en: 'Passkey added', fr: 'Clé d’accès ajoutée' },
  'passkey.addFailed': {
    en: 'The passkey was not added. Please try again.',
    fr: 'La clé d’accès n’a pas été ajoutée. Veuillez réessayer.',
  },
  'passkey.sessionRequired': {
    en: 'Sign in with your passkey to add another one.',
    fr: 'Connectez-vous avec votre clé d’accès pour en ajouter une autre.',
  },
  'passkey.signInFailed': {
    en: 'Sign in with a passkey failed. Please try again.',
    fr: 'La connexion avec une clé d’accès a échoué. Veuillez réessayer.',
  },
  'passkey.unsupported': {
    en: 'This browser cannot use passkeys.',
    fr: 'Ce navigateur ne prend pas en charge les clés d’accès.',
  },
  'sso.workEmail': { en: 'Work email', fr: 'E-mail professionnel' },
  'sso.continue': { en: 'Continue', fr: 'Continuer' },
  'sso.enterWorkEmail': {
    en: 'Enter your work email address.',
    fr: 'Saisissez votre adresse e-mail professionnelle.',
  },
  /** `{domain}` is the part of the address after the `@`. */
  'sso.noProvider': {
    en: 'No sign-in provider is set up for {domain}.',
    fr: 'Aucun fournisseur de connexion n’est configuré pour {domain}.',
  },
  'sso.signInFailed': {
    en: 'Sign in failed. Please try again.',
    fr: 'La connexion a échoué. Veuillez réessayer.',
  },
  'accountLink.failed': { en: 'Request failed', fr: 'La demande a échoué' },

  // ---- Hosted and record forms: drop zone, user picker, save bar, uploads, delete ----
  'form.dropFiles': {
    en: 'Drop files here or click to browse',
    fr: 'Déposez des fichiers ici ou cliquez pour parcourir',
  },
  /** An attachment field's picker button: one file, then several. */
  'form.chooseFile': { en: 'Choose file', fr: 'Choisir un fichier' },
  'form.chooseFiles': { en: 'Choose files', fr: 'Choisir des fichiers' },
  /** The status line beside the picker before a file is picked. */
  'form.noFile': { en: 'No file chosen', fr: 'Aucun fichier' },
  /** `{count}` is the number of files picked, two or more. */
  'form.fileCount': { en: '{count} files', fr: '{count} fichiers' },
  'form.selectUser': { en: 'Select a user...', fr: 'Choisissez un utilisateur…' },
  'form.noUnsavedChanges': { en: 'No unsaved changes', fr: 'Aucune modification non enregistrée' },
  /** `{count}` is the number of fields changed: one, then several. */
  'form.unsavedChange': {
    en: '{count} unsaved change',
    fr: '{count} modification non enregistrée',
  },
  'form.unsavedChanges': {
    en: '{count} unsaved changes',
    fr: '{count} modifications non enregistrées',
  },
  'form.discard': { en: 'Discard', fr: 'Annuler les modifications' },
  /** A hosted form's default success toast. */
  'form.submitted': { en: 'Submitted.', fr: 'Envoyé.' },
  'form.uploading': { en: 'Uploading…', fr: 'Envoi en cours…' },
  'form.uploadComplete': { en: 'Upload complete', fr: 'Envoi terminé' },
  'form.uploadFailed': {
    en: 'File upload failed. Please try again.',
    fr: 'L’envoi du fichier a échoué. Veuillez réessayer.',
  },
  /** A record form's file field refusing a pick: `{size}` in megabytes, `{count}` files. */
  'form.uploadTypeRefused': {
    en: 'File type not allowed. Please choose a valid file.',
    fr: 'Ce type de fichier n’est pas autorisé. Choisissez un fichier valide.',
  },
  'form.uploadTooLarge': {
    en: 'File size exceeds the maximum of {size} MB.',
    fr: 'Le fichier dépasse la taille maximale de {size} Mo.',
  },
  'form.uploadTooMany': {
    en: 'Too many files — the maximum allowed is {count}.',
    fr: 'Trop de fichiers : le maximum autorisé est de {count}.',
  },
  'form.recordDeleted': {
    en: 'This record has been deleted.',
    fr: 'Cet enregistrement a été supprimé.',
  },
  'form.confirmPrompt': { en: 'Are you sure?', fr: 'Voulez-vous vraiment continuer ?' },
  /** `{label}` is the action's own label, as its button reads. */
  'form.confirmNamed': { en: 'Confirm {label}', fr: 'Confirmer : {label}' },
  'form.cancel': { en: 'Cancel', fr: 'Annuler' },

  // ---- Map: the tiles' corner line, the zoom controls and the list twin ----
  'map.label': { en: 'Map', fr: 'Carte' },
  'map.empty': { en: 'No locations to show.', fr: 'Aucun lieu à afficher.' },
  'map.noTiles': { en: 'No map tiles configured', fr: 'Aucun fond de carte configuré' },
  'map.tiles': { en: 'Map tiles', fr: 'Fond de carte' },
  'map.zoomIn': { en: 'Zoom in', fr: 'Zoom avant' },
  'map.zoomOut': { en: 'Zoom out', fr: 'Zoom arrière' },
  'map.locations': { en: 'Locations', fr: 'Lieux' },
  'map.open': { en: 'Open', fr: 'Ouvrir' },
  'map.close': { en: 'Close', fr: 'Fermer' },

  // ---- Kanban: a column with no card ----
  'kanban.empty': { en: 'No records', fr: 'Aucun enregistrement' },
  'kanban.loadMore': { en: 'Load More', fr: 'Charger plus' },
  'kanban.loaded': { en: '{loaded} of {total} loaded', fr: '{loaded} sur {total} chargés' },
  /** The heading of the column (and lane) of cards with no group value. */
  'kanban.uncategorized': { en: 'Uncategorized', fr: 'Sans catégorie' },
  /** A board past its column bound: `{shown}` and `{total}` are numbers. */
  'kanban.columnsShown': {
    en: 'Showing {shown} of {total} columns',
    fr: '{shown} colonnes affichées sur {total}',
  },

  // ---- List and gallery: the button loading the next page, and an infinite one's count ----
  'list.loadMore': { en: 'Load More', fr: 'Charger plus' },
  'list.loaded': { en: '{loaded} of {total} loaded', fr: '{loaded} sur {total} chargés' },
  /** The page numbers of a list drawn from `children`: its name, its status and its edges. */
  'list.pagination': { en: 'Pagination', fr: 'Pagination' },
  'list.page': { en: 'Page {page} of {pages}', fr: 'Page {page} sur {pages}' },
  'list.previousPage': { en: 'Previous', fr: 'Précédent' },
  'list.nextPage': { en: 'Next', fr: 'Suivant' },
  'gallery.loadMore': { en: 'Load More', fr: 'Charger plus' },
  'gallery.loaded': { en: '{loaded} of {total} loaded', fr: '{loaded} sur {total} chargés' },
  /** The heading of a group whose records leave the view's grouping field empty. */
  'list.noGroupValue': { en: 'No value', fr: 'Sans valeur' },
  'gallery.noGroupValue': { en: 'No value', fr: 'Sans valeur' },

  // ---- The built-in account forms' field messages: `{label}` is the field's label ----
  'auth.required': { en: '{label} is required', fr: 'Le champ {label} est obligatoire' },
  'auth.invalidEmail': {
    en: '{label} must be a valid email address',
    fr: 'Saisissez une adresse e-mail valide dans le champ {label}',
  },
  /** The sign-in form's refusal of a wrong address or password (the server's `INVALID_EMAIL_OR_PASSWORD`). */
  'auth.invalidCredentials': {
    en: 'Invalid email or password',
    fr: 'Adresse e-mail ou mot de passe incorrect',
  },
  /**
   * The sign-up form's refusal of an address an app signing people in at once
   * will not take (`USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL`): it never says the
   * address has an account.
   */
  'auth.userExists': {
    en: 'We could not create an account with this address. If it already has one, sign in or reset your password.',
    fr: 'Nous n’avons pas pu créer de compte avec cette adresse. Si elle en a déjà un, connectez-vous ou réinitialisez votre mot de passe.',
  },
  /** The sign-up form's refusal by an app closed to new accounts (`EMAIL_PASSWORD_SIGN_UP_DISABLED`). */
  'auth.signUpClosed': {
    en: 'This app is not open to new accounts. If you already have one, sign in.',
    fr: 'Cette application n’accepte pas de nouveaux comptes. Si vous en avez déjà un, connectez-vous.',
  },
  /** What a form setting a new password gives way to, and its link to the sign-in page. */
  'auth.passwordSet': {
    en: 'Your password is set. Use it to sign in.',
    fr: 'Votre mot de passe est enregistré. Utilisez-le pour vous connecter.',
  },
  'auth.signInLink': { en: 'Sign in', fr: 'Se connecter' },
  /** A new password the operator's breach list holds (the server's `PASSWORD_BREACHED`). */
  'auth.passwordBreached': {
    en: 'This password has appeared in a data breach. Choose another one.',
    fr: 'Ce mot de passe figure dans une fuite de données. Choisissez-en un autre.',
  },
  /** A new password the breach list could not be read for (`PASSWORD_CHECK_UNAVAILABLE`). */
  'auth.passwordCheckUnavailable': {
    en: 'We could not check this password right now. Try again in a moment.',
    fr: 'Nous n’avons pas pu vérifier ce mot de passe pour le moment. Réessayez dans un instant.',
  },
  /** The sign-up form's refusal for any other reason: never the server's own sentence. */
  'auth.signUpFailed': {
    en: 'We could not create your account. Try again in a moment.',
    fr: 'Votre compte n’a pas pu être créé. Réessayez dans un instant.',
  },

  // ---- The grid's phone View menu, folding Group by, Hide fields and Row height ----
  'datatable.viewOptions': { en: 'View', fr: 'Affichage' },

  // ---- A checkbox drawn as words (a description list's entry) ----
  'checkbox.yes': { en: 'Yes', fr: 'Oui' },
  'checkbox.no': { en: 'No', fr: 'Non' },

  // ---- The ⌘K palette: its name, its search fields, its groups and its own actions ----
  'commandPalette.title': { en: 'Command palette', fr: 'Palette de commandes' },
  'commandPalette.search': { en: 'Search', fr: 'Rechercher' },
  'commandPalette.searchPlaceholder': { en: 'Search…', fr: 'Rechercher…' },
  'commandPalette.searchAll': {
    en: 'Search all your data',
    fr: 'Rechercher dans toutes vos données',
  },
  'commandPalette.commandPlaceholder': {
    en: 'Type a command or search…',
    fr: 'Saisissez une commande ou recherchez…',
  },
  'commandPalette.commandLabel': { en: 'Search commands', fr: 'Rechercher des commandes' },
  'commandPalette.empty': { en: 'No results found.', fr: 'Aucun résultat.' },
  'commandPalette.quickActions': { en: 'Quick actions', fr: 'Actions rapides' },
  'commandPalette.pages': { en: 'Pages', fr: 'Pages' },
  /** `{table}` is the table's plural label; `{page}` the page's title. */
  'commandPalette.createIn': {
    en: 'Create new record in {table}',
    fr: 'Créer un enregistrement dans {table}',
  },
  'commandPalette.goTo': { en: 'Go to {page}', fr: 'Aller à {page}' },
  'commandPalette.toggleDarkMode': { en: 'Toggle dark mode', fr: 'Basculer le mode sombre' },
  'commandPalette.darkModeOn': { en: 'Dark mode enabled', fr: 'Mode sombre activé' },
  'commandPalette.lightModeOn': { en: 'Light mode enabled', fr: 'Mode clair activé' },
  /** `{kinds}` lists the kinds of data the app declares (`commandPalette.kindNoun.*`). */
  'commandPalette.startTyping': {
    en: 'Type to search {kinds}.',
    fr: 'Tapez pour rechercher dans {kinds}.',
  },
  'commandPalette.searchData': { en: 'Search data', fr: 'Rechercher dans les données' },
  /** `{query}` is what the reader typed; `{kinds}` as in `startTyping`. */
  'commandPalette.searchIn': {
    en: 'Search “{query}” in {kinds}',
    fr: 'Rechercher « {query} » dans {kinds}',
  },
  /** The word before the last kind of a list (`records, runs and users`). */
  'commandPalette.kindsAnd': { en: 'and', fr: 'et' },
  'commandPalette.searching': { en: 'Searching…', fr: 'Recherche en cours…' },
  /** `{query}` is what the reader typed. */
  'commandPalette.noResultsFor': {
    en: 'No results for “{query}”',
    fr: 'Aucun résultat pour « {query} »',
  },

  // ---- Date pickers: the trigger with no label and the panel's name ----
  'datePicker.pick': { en: 'Pick a date', fr: 'Choisir une date' },
  'datePicker.choose': { en: 'Choose date', fr: 'Choisir la date' },
  /** A calendar's two month buttons, by their accessible names. */
  'datePicker.previousMonth': { en: 'Go to the Previous Month', fr: 'Mois précédent' },
  'datePicker.nextMonth': { en: 'Go to the Next Month', fr: 'Mois suivant' },
  /**
   * The letters an empty date box asks a day in: the day's, the month's and the
   * year's, in that order. The page's locale decides the order they are shown in.
   */
  'datePicker.dayLetters': { en: 'DD MM YYYY', fr: 'JJ MM AAAA' },
  'dateRangePicker.pick': { en: 'Pick a period', fr: 'Choisir une période' },
  'dateRangePicker.choose': { en: 'Choose a period', fr: 'Choisir la période' },
  /** The named periods down the left of the open panel. */
  'dateRangePicker.preset.today': { en: 'Today', fr: 'Aujourd’hui' },
  'dateRangePicker.preset.yesterday': { en: 'Yesterday', fr: 'Hier' },
  'dateRangePicker.preset.last-7-days': { en: 'Last 7 days', fr: '7 derniers jours' },
  'dateRangePicker.preset.last-30-days': { en: 'Last 30 days', fr: '30 derniers jours' },
  'dateRangePicker.preset.this-month': { en: 'This month', fr: 'Ce mois-ci' },
  'dateRangePicker.preset.last-month': { en: 'Last month', fr: 'Le mois dernier' },
  'dateRangePicker.preset.this-quarter': { en: 'This quarter', fr: 'Ce trimestre' },
  'dateRangePicker.preset.last-quarter': { en: 'Last quarter', fr: 'Le trimestre dernier' },
  'dateRangePicker.preset.this-year': { en: 'This year', fr: 'Cette année' },
  'dateRangePicker.preset.last-year': { en: 'Last year', fr: 'L’année dernière' },

  // ---- Small controls: typed confirmation, split pane, pickers, sidebar ----
  /** `{text}` is the text the reader must type. */
  'dialog.typeToConfirm': {
    en: 'To confirm, type “{text}”',
    fr: 'Pour confirmer, saisissez « {text} »',
  },
  'dialog.typeToConfirmAsked': {
    en: 'To confirm, type the text asked for',
    fr: 'Pour confirmer, saisissez le texte demandé',
  },
  'splitPane.label': { en: 'Split pane', fr: 'Panneaux' },
  'splitPane.resize': { en: 'Resize panels', fr: 'Redimensionner les panneaux' },
  'recordPicker.search': { en: 'Search records', fr: 'Rechercher des enregistrements' },
  'recordPicker.searchById': { en: 'Search by id', fr: 'Rechercher par identifiant' },
  'select.open': { en: 'Open options', fr: 'Ouvrir les options' },
  /** `{label}` is the select's own label. */
  'select.openNamed': { en: 'Open {label}', fr: 'Ouvrir {label}' },
  'select.placeholder': { en: 'Select...', fr: 'Choisir…' },
  'select.clear': { en: 'Clear', fr: 'Effacer' },
  /** The progress bar of an in-page navigation still waiting on its page. */
  'navigation.loading': { en: 'Loading page', fr: 'Chargement de la page' },
  'sidebar.empty': { en: 'No items.', fr: 'Aucun élément.' },
  'sidebar.loading': { en: 'Loading…', fr: 'Chargement…' },
  'sidebar.loadFailed': { en: "Couldn't load the list.", fr: 'Impossible de charger la liste.' },
  /** `{label}` is the entry's own label. */
  'sidebar.expand': { en: 'Expand {label}', fr: 'Déplier {label}' },
  'sidebar.collapse': { en: 'Collapse {label}', fr: 'Replier {label}' },

  // ---- A chart with no title, named by what it draws ----
  'chartName.bar': { en: 'Bar chart', fr: 'Graphique en barres' },
  'chartName.line': { en: 'Line chart', fr: 'Graphique en courbes' },
  'chartName.area': { en: 'Area chart', fr: 'Graphique en aires' },
  'chartName.scatter': { en: 'Scatter chart', fr: 'Nuage de points' },
  'chartName.pie': { en: 'Pie chart', fr: 'Graphique en secteurs' },
  'chartName.donut': { en: 'Donut chart', fr: 'Graphique en anneau' },
  'chartName.radar': { en: 'Radar chart', fr: 'Graphique radar' },
  'chartName.radial': { en: 'Radial chart', fr: 'Graphique radial' },
  ...CSV_IMPORT_UI_STRINGS,
  ...EMAIL_EXPORT_UI_STRINGS,
  ...PRINT_UI_STRINGS,
  ...MEDIA_PLAYER_UI_STRINGS,
  ...AI_ACTION_UI_STRINGS,
  ...AI_REVIEW_UI_STRINGS,
}
