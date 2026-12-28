/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The interpreter strings of the connected apps page (`/oauth/connected-apps`):
 * the AI clients, such as Claude, that a person connected to her account on the
 * consent screen, what each reaches as her, and the button that disconnects
 * one. Part of {@link INTERPRETER_UI_STRINGS} through the components table; kept
 * apart only so no file outgrows its ceiling. An author renames any key under
 * `sovrium.<key>`.
 *
 * Like the consent screen, the page never says an application is verified.
 */
export const OAUTH_CONNECTED_APPS_UI_STRINGS: Readonly<
  Record<string, Readonly<Record<string, string>>>
> = {
  /** The page's heading. */
  'oauthConnectedApps.title': { en: 'Connected apps', fr: 'Applications connectées' },
  /** The browser tab's title; `{app}` is the app's name. */
  'oauthConnectedApps.pageTitle': {
    en: 'Connected apps — {app}',
    fr: 'Applications connectées — {app}',
  },
  /** Under the heading: what a connection is, and how long it lasts. */
  'oauthConnectedApps.intro': {
    en: 'These applications can act as your account through the AI tools offered here. Each stays connected, even when you sign out, until you disconnect it.',
    fr: 'Ces applications peuvent agir comme votre compte avec les outils IA proposés ici. Chacune reste connectée, même quand vous vous déconnectez, jusqu’à ce que vous la déconnectiez.',
  },
  /** When no application is connected. */
  'oauthConnectedApps.empty': {
    en: 'No application is connected to your account.',
    fr: 'Aucune application n’est connectée à votre compte.',
  },
  /** An application that gives itself no name. */
  'oauthConnectedApps.unnamed': { en: 'Unnamed application', fr: 'Application sans nom' },
  /** An application identified by a metadata document: `{host}` serves that document. */
  'oauthConnectedApps.identifiedBy': { en: 'Identified by {host}', fr: 'Identifiée par {host}' },
  /** A registered application: it chose its own name, and nobody checked. */
  'oauthConnectedApps.unverified': { en: 'Unverified', fr: 'Non vérifiée' },
  /** A registered application's address; `{origin}` is where it sends people back. */
  'oauthConnectedApps.returnsTo': {
    en: 'Sends you back to {origin}',
    fr: 'Vous renvoie vers {origin}',
  },
  /** When the person connected it; the date follows. */
  'oauthConnectedApps.connectedAt': { en: 'Connected', fr: 'Connectée le' },
  /** When it last obtained access for her; the date follows. */
  'oauthConnectedApps.lastActive': { en: 'Last access', fr: 'Dernier accès' },
  /** No access recorded since it was connected. */
  'oauthConnectedApps.lastActiveUnknown': { en: 'Not recorded', fr: 'Non enregistré' },
  /** The role it acts as; `{role}` is the account's role. */
  'oauthConnectedApps.role': {
    en: 'Acts with your role: {role}',
    fr: 'Agit avec votre rôle : {role}',
  },
  /** The organisations it works in, in an app serving several; `{organizations}` is their names. */
  'oauthConnectedApps.organization': {
    en: 'Works in: {organizations}',
    fr: 'Travaille dans : {organizations}',
  },
  /** Over the tables it reaches. */
  'oauthConnectedApps.reach': {
    en: 'Reaches these tables:',
    fr: 'Atteint ces tables :',
  },
  /** Over the manual automations it may start. */
  'oauthConnectedApps.reachAutomations': {
    en: 'Can start these automations:',
    fr: 'Peut lancer ces automatisations :',
  },
  /** When it reaches no table. */
  'oauthConnectedApps.reachNone': {
    en: 'Your account cannot reach any table through the AI tools yet.',
    fr: 'Votre compte n’a encore accès à aucune table par les outils IA.',
  },
  /** What the application may do, on its row. */
  'oauthConnectedApps.accessRead': { en: 'Read only', fr: 'Lecture seule' },
  'oauthConnectedApps.accessFull': { en: 'Read and change', fr: 'Lecture et modification' },
  /** The button that opens the two choices. */
  'oauthConnectedApps.changeAccess': { en: 'Change access', fr: 'Modifier l’accès' },
  /** The question before widening; `{name}` is the application's name. */
  'oauthConnectedApps.widenTitle': {
    en: 'Let {name} make changes?',
    fr: 'Autoriser {name} à faire des modifications ?',
  },
  'oauthConnectedApps.widenBody': {
    en: 'From its next request, it can add, change and delete what your account can.',
    fr: 'Dès sa prochaine requête, elle pourra ajouter, modifier et supprimer ce que votre compte peut modifier.',
  },
  'oauthConnectedApps.widenConfirm': { en: 'Allow changes', fr: 'Autoriser les modifications' },
  /** The change did not reach the server, or it refused. */
  'oauthConnectedApps.accessFailed': {
    en: 'Access could not be changed. Try again.',
    fr: 'L’accès n’a pas pu être modifié. Réessayez.',
  },
  /** The button that ends a connection, on its row and in the question. */
  'oauthConnectedApps.disconnect': { en: 'Disconnect', fr: 'Déconnecter' },
  /** The question before a disconnect; `{name}` is the application's name. */
  'oauthConnectedApps.confirmTitle': {
    en: 'Disconnect {name}?',
    fr: 'Déconnecter {name} ?',
  },
  'oauthConnectedApps.confirmBody': {
    en: 'It stops working at once and can no longer act as your account. To use it again, connect it again from the application.',
    fr: 'Elle cesse de fonctionner tout de suite et ne peut plus agir comme votre compte. Pour l’utiliser à nouveau, connectez-la de nouveau depuis l’application.',
  },
  'oauthConnectedApps.cancel': { en: 'Cancel', fr: 'Annuler' },
  /** The disconnect did not reach the server, or it refused. */
  'oauthConnectedApps.failed': {
    en: 'The application could not be disconnected. Try again.',
    fr: 'L’application n’a pas pu être déconnectée. Réessayez.',
  },
  'oauthConnectedApps.noScript': {
    en: 'Turn on JavaScript to disconnect an application.',
    fr: 'Activez JavaScript pour déconnecter une application.',
  },
}
