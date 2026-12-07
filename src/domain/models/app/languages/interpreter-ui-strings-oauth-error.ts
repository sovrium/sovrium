/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The interpreter strings of the OAuth failure page: what a person sees when
 * connecting an AI client to her account fails. Each reason has a title, a
 * sentence saying what happened, and one action. `{app}` is the app's name,
 * `{host}` the host serving a client's metadata document, `{email}` the
 * signed-in account and `{client}` the client's name. Part of
 * {@link INTERPRETER_UI_STRINGS} through the components table; an author
 * rewords any key under `sovrium.<key>`.
 *
 * The page shows only these words: never a description carried in the link.
 */
export const OAUTH_ERROR_UI_STRINGS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  /** The browser tab's title. */
  'oauthError.pageTitle': {
    en: 'Could not continue — {app}',
    fr: 'Impossible de continuer — {app}',
  },
  'oauthError.unknownClientTitle': {
    en: '{app} does not know this application',
    fr: '{app} ne connaît pas cette application',
  },
  'oauthError.unknownClientBody': {
    en: 'Nothing was shared with the application that sent you here.',
    fr: 'Rien n’a été transmis à l’application qui vous a envoyé ici.',
  },
  'oauthError.unknownClientAction': {
    en: 'Go back to the application and start connecting again from there.',
    fr: 'Revenez à l’application et relancez la connexion depuis celle-ci.',
  },
  'oauthError.metadataUnreadableTitle': {
    en: 'This application’s description could not be read',
    fr: 'La description de cette application n’a pas pu être lue',
  },
  'oauthError.metadataUnreadableBody': {
    en: '{host} publishes it, and {app} could not read it, so nothing was shared with the application.',
    fr: '{host} la publie, et {app} n’a pas pu la lire : rien n’a été transmis à l’application.',
  },
  'oauthError.metadataUnreadableAction': {
    en: 'Try again in a few minutes. If it keeps failing, tell the people who run {host}.',
    fr: 'Réessayez dans quelques minutes. Si cela échoue encore, prévenez les responsables de {host}.',
  },
  'oauthError.badRedirectTitle': {
    en: 'The connection was stopped',
    fr: 'La connexion a été arrêtée',
  },
  'oauthError.badRedirectBody': {
    en: 'The application asked to send you back to an address it never registered with {app}. The connection was stopped to protect your account.',
    fr: 'L’application a demandé à vous renvoyer vers une adresse qu’elle n’a jamais déclarée à {app}. La connexion a été arrêtée pour protéger votre compte.',
  },
  'oauthError.badRedirectAction': {
    en: 'Start again from the application. If this happens again, do not continue, and tell the people who run it.',
    fr: 'Recommencez depuis l’application. Si cela se reproduit, n’allez pas plus loin et prévenez ses responsables.',
  },
  'oauthError.requestExpiredTitle': {
    en: 'This request is no longer valid',
    fr: 'Cette demande n’est plus valable',
  },
  'oauthError.requestExpiredBody': {
    en: 'The request to connect has expired or was changed on the way, so it can no longer be accepted.',
    fr: 'La demande de connexion a expiré ou a été modifiée en chemin : elle ne peut plus être acceptée.',
  },
  'oauthError.requestExpiredAction': {
    en: 'Go back to the application and start connecting again from there.',
    fr: 'Revenez à l’application et relancez la connexion depuis celle-ci.',
  },
  'oauthError.mcpOffTitle': {
    en: 'AI connections are off on {app}',
    fr: 'Les connexions d’IA sont désactivées sur {app}',
  },
  'oauthError.mcpOffBody': {
    en: '{app} is not accepting AI applications at the moment.',
    fr: '{app} n’accepte pas d’application d’IA pour le moment.',
  },
  'oauthError.mcpOffAction': {
    en: 'Ask the administrator of {app} to turn AI connections on.',
    fr: 'Demandez à l’administrateur de {app} d’activer les connexions d’IA.',
  },
  /** Sent back to a registered client asking for the AI tools while they are off. */
  'oauthError.mcpOffDescription': {
    en: 'AI connections are turned off on {app}. Ask its administrator to turn them on.',
    fr: 'Les connexions d’IA sont désactivées sur {app}. Demandez à son administrateur de les activer.',
  },
  'oauthError.noAccessTitle': {
    en: 'Your account has no access to share',
    fr: 'Votre compte n’a aucun accès à partager',
  },
  'oauthError.noAccessBody': {
    en: 'You are signed in as {email}. This account has nothing on {app} that {client} could use.',
    fr: 'Vous utilisez le compte {email}, qui n’a rien sur {app} que {client} pourrait utiliser.',
  },
  'oauthError.noAccessAction': {
    en: 'Ask the administrator of {app} to give your account access, then connect again.',
    fr: 'Demandez à l’administrateur de {app} de donner un accès à votre compte, puis reconnectez-vous.',
  },
  /** The button that tells the client the person went back; `{client}` is its name. */
  'oauthError.backTo': { en: 'Back to {client}', fr: 'Retour à {client}' },
  'oauthError.unknownTitle': {
    en: 'The request could not be completed',
    fr: 'La demande n’a pas pu aboutir',
  },
  'oauthError.unknownBody': {
    en: 'Something stopped this request to connect an application to {app}.',
    fr: 'Un problème a interrompu cette demande de connexion d’une application à {app}.',
  },
  'oauthError.unknownAction': {
    en: 'Go back to the application and start again from there.',
    fr: 'Revenez à l’application et recommencez depuis celle-ci.',
  },
  /** A sign-in with no application behind it that did not finish, whatever stopped it. */
  'oauthError.signInTitle': {
    en: 'Sign-in failed',
    fr: 'La connexion à votre compte n’a pas abouti',
  },
  'oauthError.signInBody': {
    en: '{app} could not finish signing you in. Nothing was changed.',
    fr: '{app} n’a pas pu terminer votre connexion. Rien n’a été modifié.',
  },
  /** A link to the app's sign-in page. */
  'oauthError.signInAction': { en: 'Sign in again', fr: 'Se connecter à nouveau' },
  /** The sign-in refusal of a suspended account, shown only once the password is right. */
  'oauthError.accountSuspended': {
    en: 'Your account is suspended. Contact the administrator of {app} to restore it.',
    fr: 'Votre compte est suspendu. Contactez l’administrateur de {app} pour le rétablir.',
  },
}
