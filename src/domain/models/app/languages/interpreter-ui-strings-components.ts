/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { AI_CHAT_UI_STRINGS } from './interpreter-ui-strings-ai-chat'
import { BUSY_PAGE_UI_STRINGS } from './interpreter-ui-strings-busy-page'
import { CONSOLE_UI_STRINGS } from './interpreter-ui-strings-console'
import { CONTROL_UI_STRINGS } from './interpreter-ui-strings-controls'
import { DEVICE_APPROVAL_UI_STRINGS } from './interpreter-ui-strings-device-approval'
import { FORM_SETTINGS_UI_STRINGS } from './interpreter-ui-strings-form-settings'
import { MCP_TOOL_UI_STRINGS } from './interpreter-ui-strings-mcp-tools'
import { OAUTH_CONNECTED_APPS_UI_STRINGS } from './interpreter-ui-strings-oauth-connected-apps'
import { OAUTH_CONSENT_UI_STRINGS } from './interpreter-ui-strings-oauth-consent'
import { OAUTH_ERROR_UI_STRINGS } from './interpreter-ui-strings-oauth-error'
import { ORGANIZATION_PAGES_UI_STRINGS } from './interpreter-ui-strings-organization-pages'
import { RECORD_SHEET_UI_STRINGS } from './interpreter-ui-strings-record-sheet'
import { SHARE_UI_STRINGS } from './interpreter-ui-strings-share'
import { SIGN_IN_PAGE_UI_STRINGS } from './interpreter-ui-strings-sign-in-page'
import { SIGNING_UI_STRINGS } from './interpreter-ui-strings-signing'
import { SPREADSHEET_UI_STRINGS } from './interpreter-ui-strings-spreadsheet'
import { SURFACE_UI_STRINGS } from './interpreter-ui-strings-surfaces'
import { WRITE_UI_STRINGS } from './interpreter-ui-strings-write'

/**
 * The interpreter strings of the page components that draw their own states —
 * empty, failed, unreadable — and of the controls that carry their own words:
 * the tree, the file upload, a button field's outcome, the
 * matrix and the graph, the `ai-chat` panel and the console's conversation
 * list. Part of {@link INTERPRETER_UI_STRINGS}, which spreads this table in;
 * kept apart only so neither file outgrows its ceiling. The contract is the
 * catalogue's: English and French are built in, and an author renames any key
 * under `sovrium.<key>`.
 */
export const COMPONENT_UI_STRINGS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  // ---- A record sheet whose read failed — refused, or the server unreachable ----
  'recordDrawer.readFailed': {
    en: 'This record couldn’t be read.',
    fr: 'Cet enregistrement n’a pas pu être lu.',
  },
  /** The button that asks that read again. */
  'recordDrawer.retry': { en: 'Retry', fr: 'Réessayer' },
  // ---- A page answered 503: the read of the record or rows it is drawn from failed ----
  'page.readFailed': {
    en: 'This page’s data could not be loaded.',
    fr: 'Les données de cette page n’ont pas pu être chargées.',
  },
  /** A section drawn on the server whose own read failed, while the rest of the page is drawn. */
  'page.sectionReadFailed': {
    en: 'This section’s data could not be loaded.',
    fr: 'Les données de cette section n’ont pas pu être chargées.',
  },
  /** The link, under either alert, that opens the same address again. */
  'page.retry': { en: 'Retry', fr: 'Réessayer' },
  /** The line after the last part received of a page sent in parts, while the rest is on its way. */
  'page.loadingRest': {
    en: 'Loading the rest of this page…',
    fr: 'Chargement de la suite de la page…',
  },
  // ---- The pages of an address nobody claims and of a failed server, when the app writes none ----
  'page.notFound': { en: 'Page not found', fr: 'Page introuvable' },
  'page.notFoundTitle': { en: '404 - Not Found', fr: '404 - Page introuvable' },
  'page.serverError': { en: 'Internal Server Error', fr: 'Erreur interne du serveur' },
  'page.serverErrorTitle': {
    en: '500 - Internal Server Error',
    fr: '500 - Erreur interne du serveur',
  },
  /** The line under the failure a reader quotes to whoever runs the app. */
  'page.requestId': { en: 'Request id: {id}', fr: 'Identifiant de la requête : {id}' },
  /** The link out of either page. */
  'page.backHome': { en: 'Go back home', fr: 'Retour à l’accueil' },
  // ---- A data component with no record to draw and no authored `emptyMessage` ----
  'chart.empty': { en: 'No data to chart yet.', fr: 'Aucune donnée à afficher pour l’instant.' },
  'chart.emptyHint': {
    en: "Records matching this chart's data source will appear here.",
    fr: 'Les enregistrements correspondant à la source de données de ce graphique s’afficheront ici.',
  },
  'gallery.empty': { en: 'No records yet.', fr: 'Aucun enregistrement pour l’instant.' },
  'gallery.emptyHint': {
    en: 'Records added to this table will appear here.',
    fr: 'Les enregistrements ajoutés à cette table s’afficheront ici.',
  },
  'timeline.empty': {
    en: 'No records on the timeline yet.',
    fr: 'Aucun enregistrement sur la frise pour l’instant.',
  },
  'timeline.emptyHint': {
    en: 'Records with a value in the configured date field will appear here.',
    fr: 'Les enregistrements ayant une valeur dans le champ de date configuré s’afficheront ici.',
  },
  // ---- A timeline past the engine's bound: `{shown}` and `{total}` are numbers ----
  'timeline.showing': {
    en: 'Showing {shown} of {total} items',
    fr: '{shown} éléments affichés sur {total}',
  },
  /** Added to the line when the page offers a filter or a search. */
  'timeline.narrow': {
    en: 'Narrow the filter to see the rest.',
    fr: 'Affinez le filtre pour voir les autres.',
  },
  // ---- A Gantt timeline's words for a screen reader: `{lane}` names a swimlane ----
  'timeline.summary': { en: 'Summary', fr: 'Synthèse' },
  'timeline.summaryOf': { en: 'Summary, {lane}', fr: 'Synthèse, {lane}' },
  /** Read before a milestone's label; the space after it is the island's. */
  'timeline.milestone': { en: 'Milestone:', fr: 'Jalon :' },
  /** Read after the label of a record on the critical path; the space before it is the island's. */
  'timeline.criticalPath': { en: '(critical path)', fr: '(chemin critique)' },

  // ---- Tree: `{label}` is the tree's accessible name (lowercased in the filter's name) ----
  'tree.label': { en: 'Tree', fr: 'Arborescence' },
  /** The default name where a sentence carries it mid-way, as a common noun. */
  'tree.labelInSentence': { en: 'Tree', fr: 'l’arborescence' },
  'tree.loading': { en: 'Loading…', fr: 'Chargement…' },
  'tree.empty': { en: 'Nothing here yet.', fr: 'Rien à afficher pour l’instant.' },
  'tree.loadFailed': {
    en: '{label} could not be loaded. Refresh to try again.',
    fr: 'Impossible de charger {label}. Actualisez la page pour réessayer.',
  },
  'tree.filter': { en: 'Filter', fr: 'Filtrer' },
  'tree.filterLabel': { en: 'Filter {label}', fr: 'Filtrer {label}' },

  // ---- Matrix and graph: a read that failed, or failed in part, and nothing to draw ----
  'matrix.unavailable': {
    en: 'This grid could not be read.',
    fr: 'Impossible de lire cette grille.',
  },
  'matrix.degraded': {
    en: 'Some sources could not be read: {sources}',
    fr: 'Certaines sources n’ont pas pu être lues : {sources}',
  },
  'matrix.empty': { en: 'Nothing to show.', fr: 'Rien à afficher.' },
  'matrix.truncated': {
    en: 'This grid is larger than the renderer draws whole; some rows or columns are not shown.',
    fr: 'Cette grille est trop grande pour être affichée en entier ; certaines lignes ou colonnes sont masquées.',
  },
  /** The accessible twin's column headings. */
  'matrix.resource': { en: 'Resource', fr: 'Ressource' },
  'matrix.grantSource': { en: 'Grant source', fr: 'Origine de l’accès' },
  'matrix.operations': { en: 'Operations', fr: 'Opérations' },
  'matrix.note': { en: 'Note', fr: 'Remarque' },
  'graph.unavailable': { en: 'This map could not be read.', fr: 'Impossible de lire cette carte.' },
  'graph.degraded': {
    en: 'Some sources could not be read: {sources}',
    fr: 'Certaines sources n’ont pas pu être lues : {sources}',
  },
  'graph.empty': { en: 'Nothing to show.', fr: 'Rien à afficher.' },
  /** The accessible twin's column headings. */
  'graph.node': { en: 'Node', fr: 'Élément' },
  'graph.kind': { en: 'Kind', fr: 'Type' },
  'graph.column': { en: 'Column', fr: 'Colonne' },
  'graph.group': { en: 'Group', fr: 'Groupe' },
  'graph.detail': { en: 'Detail', fr: 'Détail' },
  'graph.reaches': { en: 'Reaches', fr: 'Atteint' },

  // ---- A destructive bulk action with no question of its own: `{action}` is its label ----
  'datatable.bulkConfirm': {
    en: '{action} on {count} records?',
    fr: '{action} sur {count} enregistrements ?',
  },

  // ---- A two-thumb slider: each thumb named by the slider's `{label}` and its end ----
  'slider.minimum': { en: '{label}, minimum', fr: '{label}, minimum' },
  'slider.maximum': { en: '{label}, maximum', fr: '{label}, maximum' },

  // ---- A popover whose first child is not a button: its trigger's word ----
  'popover.open': { en: 'Open', fr: 'Ouvrir' },

  // ---- File upload: the button with no `label`, the drop zone, its limits and refusals ----
  'fileUpload.button': { en: 'Upload file', fr: 'Envoyer un fichier' },
  'fileUpload.noFile': { en: 'No file chosen', fr: 'Aucun fichier' },
  'fileUpload.fileCount': { en: '{count} files', fr: '{count} fichiers' },
  'fileUpload.uploading': { en: 'Uploading…', fr: 'Envoi en cours…' },
  'fileUpload.dropPrompt': { en: 'Drop files here', fr: 'Déposez des fichiers ici' },
  'fileUpload.browse': { en: 'Browse files', fr: 'Parcourir les fichiers' },
  'fileUpload.maxOneFile': { en: 'up to 1 file', fr: 'jusqu’à 1 fichier' },
  'fileUpload.maxFiles': { en: 'up to {count} files', fr: 'jusqu’à {count} fichiers' },
  'fileUpload.sizeEach': { en: '{size} each', fr: '{size} chacun' },
  'fileUpload.tooMany': {
    en: 'Too many files (max {count})',
    fr: 'Trop de fichiers (maximum {count})',
  },
  'fileUpload.tooLarge': {
    en: 'File "{name}" is too large — size limit is {limit}MB',
    fr: 'Le fichier « {name} » est trop volumineux — la limite est de {limit} Mo',
  },

  // ---- A list drawn on the server holding more rows than the engine draws ----
  'rows.firstOf': {
    en: 'Showing the first {shown} of {total}',
    fr: 'Affichage des {shown} premiers sur {total}',
  },

  // ---- A password field that sets a password: its rule, and a refusal about it ----
  'password.minLength': { en: 'At least {count} characters', fr: 'Au moins {count} caractères' },
  'password.incorrect': {
    en: 'The current password is incorrect',
    fr: 'Le mot de passe actuel est incorrect',
  },

  // ---- A button field's automation run, told in a toast ----
  'action.completed': { en: 'Action completed.', fr: 'Action terminée.' },
  /** A run accepted and still going: waiting for a slot, or running past the request. */
  'action.accepted': { en: 'The action is under way.', fr: 'L’action est en cours.' },
  /** An awaited page `automation` button whose run outlasts the request: it goes on in the background. */
  'action.startedInBackground': {
    en: 'Started. It finishes in the background.',
    fr: 'Lancé. La suite se poursuit en arrière-plan.',
  },
  /** A denial or an absent record: the same words for both, as the API answers. */
  'action.unavailable': {
    en: 'This action is not available on this record.',
    fr: 'Cette action n’est pas disponible sur cet enregistrement.',
  },
  'action.unfinished': {
    en: 'The action ran but did not complete.',
    fr: 'L’action a été lancée mais ne s’est pas terminée.',
  },
  'action.unreachable': {
    en: 'The action could not be run. Try again.',
    fr: 'L’action n’a pas pu être exécutée. Réessayez.',
  },

  // ---- The console's conversation list: loading, a failed read, none yet, no match ----
  'agentConversations.loading': { en: 'Loading conversations', fr: 'Chargement des conversations' },
  'agentConversations.loadFailedLabel': { en: 'Couldn’t load', fr: 'Échec du chargement' },
  'agentConversations.loadFailed': {
    en: 'Couldn’t load conversations',
    fr: 'Impossible de charger les conversations',
  },
  'agentConversations.loadFailedBody': {
    en: 'The list could not be loaded. Try again.',
    fr: 'La liste n’a pas pu être chargée. Réessayez.',
  },
  'agentConversations.retry': { en: 'Retry', fr: 'Réessayer' },
  'agentConversations.empty': {
    en: 'No conversations yet',
    fr: 'Aucune conversation pour l’instant',
  },
  'agentConversations.emptyBody': {
    en: 'Conversations appear here once a user talks to this agent.',
    fr: 'Les conversations apparaissent ici dès qu’un utilisateur parle à cet agent.',
  },
  'agentConversations.noMatchLabel': { en: 'No results', fr: 'Aucun résultat' },
  'agentConversations.noMatch': {
    en: 'No conversation matches',
    fr: 'Aucune conversation ne correspond',
  },
  'agentConversations.noMatchBody': {
    en: 'No conversation matches “{query}”.',
    fr: 'Aucune conversation ne correspond à « {query} ».',
  },
  'agentConversations.reset': { en: 'Reset', fr: 'Réinitialiser' },
  /** The thread beside the list: nothing picked yet, loading, a failed read. */
  'agentConversations.idleLabel': {
    en: 'No conversation selected',
    fr: 'Aucune conversation choisie',
  },
  'agentConversations.idle': { en: 'Select a conversation', fr: 'Choisissez une conversation' },
  'agentConversations.idleBody': {
    en: 'Pick one from the list to read its messages.',
    fr: 'Choisissez-en une dans la liste pour lire ses messages.',
  },
  'agentConversations.threadLoading': {
    en: 'Loading conversation',
    fr: 'Chargement de la conversation',
  },
  'agentConversations.threadFailed': {
    en: 'Couldn’t load the conversation',
    fr: 'Impossible de charger la conversation',
  },
  'agentConversations.threadFailedBody': {
    en: 'The messages could not be loaded. Try again.',
    fr: 'Les messages n’ont pas pu être chargés. Réessayez.',
  },
  /** A composer's button opening the form's other fields (a voice note, a file). */
  'composer.attach': { en: 'Attach', fr: 'Joindre' },
  /** A composer's button opening its GIF picker. */
  'composer.gif': { en: 'GIF', fr: 'GIF' },
  /** The GIF picker's search box: its accessible name. */
  'composer.gifSearch': { en: 'Search GIFs', fr: 'Rechercher des GIF' },
  /** The GIF picker when the provider did not answer: nothing was posted. */
  'composer.gifFailed': {
    en: 'The GIF search did not work. Try again.',
    fr: 'La recherche de GIF n’a pas abouti. Réessayez.',
  },
  /** A conversation turn's reply summary, for one reply and for more. */
  'conversation.reply': { en: '1 reply', fr: '1 réponse' },
  'conversation.replies': { en: '{count} replies', fr: '{count} réponses' },
  /** The sheet a reply summary opens: its title. */
  'conversation.thread': { en: 'Thread', fr: 'Fil de discussion' },
  /** A conversation's marker above the first message the reader has not read. */
  'conversation.new': { en: 'New', fr: 'Nouveau' },
  /** A conversation's line naming someone writing in it, until they send or stop. */
  'conversation.typing': { en: '{name} is typing', fr: '{name} est en train d’écrire' },
  ...AI_CHAT_UI_STRINGS,
  ...BUSY_PAGE_UI_STRINGS,
  ...CONTROL_UI_STRINGS,
  ...CONSOLE_UI_STRINGS,
  ...FORM_SETTINGS_UI_STRINGS,
  ...MCP_TOOL_UI_STRINGS,
  ...OAUTH_CONNECTED_APPS_UI_STRINGS,
  ...OAUTH_CONSENT_UI_STRINGS,
  ...OAUTH_ERROR_UI_STRINGS,
  ...ORGANIZATION_PAGES_UI_STRINGS,
  ...DEVICE_APPROVAL_UI_STRINGS,
  ...SIGN_IN_PAGE_UI_STRINGS,
  ...RECORD_SHEET_UI_STRINGS,
  ...SHARE_UI_STRINGS,
  ...SIGNING_UI_STRINGS,
  ...SPREADSHEET_UI_STRINGS,
  ...SURFACE_UI_STRINGS,
  ...WRITE_UI_STRINGS,
}
