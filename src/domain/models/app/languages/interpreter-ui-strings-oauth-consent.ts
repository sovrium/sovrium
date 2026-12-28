/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The interpreter strings of the OAuth consent screen: the page a person sees
 * when an application, such as Claude, asks to act as her on the app. It says
 * who vouches for the application, who is connecting, and what the
 * application will reach, then asks Allow or Deny. Part of
 * {@link INTERPRETER_UI_STRINGS} through the components table; kept apart only
 * so no file outgrows its ceiling. An author renames any key under
 * `sovrium.<key>`.
 *
 * The page never says an application is verified: a metadata document proves
 * only that its host serves it, and a registered application named itself.
 */
export const OAUTH_CONSENT_UI_STRINGS: Readonly<Record<string, Readonly<Record<string, string>>>> =
  {
    /** The page's heading. */
    'oauthConsent.title': {
      en: 'Allow access to your account?',
      fr: 'Autoriser l’accès à votre compte ?',
    },
    /** The browser tab's title; `{app}` is the app's name. */
    'oauthConsent.pageTitle': {
      en: 'Allow access — {app}',
      fr: 'Autoriser l’accès — {app}',
    },
    /** An application identified by a metadata document: `{host}` serves that document. */
    'oauthConsent.identifiedBy': { en: 'Identified by {host}', fr: 'Identifiée par {host}' },
    'oauthConsent.identifiedNote': {
      en: '{host} publishes the description of this application. That tells you where it comes from, not who runs it. Continue only if you trust {host}.',
      fr: '{host} publie la description de cette application. Cela indique d’où elle vient, pas qui la gère. Ne continuez que si vous faites confiance à {host}.',
    },
    /** A registered application: it chose its own name, and nobody checked. */
    'oauthConsent.unverified': { en: 'Unverified', fr: 'Non vérifiée' },
    'oauthConsent.unverifiedNote': {
      en: 'This application chose its own name when it was registered, and nobody has checked it. Continue only if you recognise the address it sends you back to.',
      fr: 'Cette application a choisi son nom à son inscription, et personne ne l’a contrôlé. Ne continuez que si vous reconnaissez l’adresse où elle vous renvoie.',
    },
    /** Where the browser goes back to after the answer; each address is listed under it. */
    'oauthConsent.returnsTo': { en: 'Sends you back to', fr: 'Vous renvoie vers' },
    /** The name the application gives itself; `{name}` is that name. */
    'oauthConsent.callsItself': {
      en: 'Calls itself “{name}”.',
      fr: 'Se présente comme « {name} ».',
    },
    /** Every redirect of the application is on this computer. */
    'oauthConsent.localWarning': {
      en: 'This application runs on this computer, so any program on it can claim to be this application.',
      fr: 'Cette application fonctionne sur cet ordinateur : n’importe quel programme de cet ordinateur peut se faire passer pour elle.',
    },
    /** Who is connecting; `{email}` is the signed-in account, `{role}` its role. */
    'oauthConsent.account': {
      en: 'You are signed in as {email}, with the role {role}.',
      fr: 'Vous utilisez le compte {email}, avec le rôle {role}.',
    },
    /** What the application will reach, over the list of tables this account can use. */
    'oauthConsent.reach': {
      en: 'If you allow it, this application acts as your account in these tables:',
      fr: 'Si vous l’autorisez, cette application agira comme votre compte dans ces tables :',
    },
    /** Over the list of manual automations this account may start. */
    'oauthConsent.reachAutomations': {
      en: 'It can also start these automations:',
      fr: 'Elle pourra aussi lancer ces automatisations :',
    },
    /** The same, when this account can use no table. */
    'oauthConsent.reachNone': {
      en: 'If you allow it, this application can act as your account. Your account cannot reach any table yet.',
      fr: 'Si vous l’autorisez, cette application pourra agir comme votre compte. Votre compte n’a encore accès à aucune table.',
    },
    /** The one organisation it will work in, for a person of one; `{organization}` is its name. */
    'oauthConsent.organization': {
      en: 'It will work in {organization} only.',
      fr: 'Elle travaillera uniquement dans {organization}.',
    },
    /** The question over the organisations of a person of several; `{client}` is the application's name. */
    'oauthConsent.organizationQuestion': {
      en: 'Which organisation will {client} work in?',
      fr: 'Dans quelle organisation {client} travaillera-t-elle ?',
    },
    /** She pressed Allow without choosing one. */
    'oauthConsent.organizationMissing': {
      en: 'Choose the organisation it will work in.',
      fr: 'Choisissez l’organisation dans laquelle elle travaillera.',
    },
    /** In place of the choice and of Allow, for a person of no organisation. */
    'oauthConsent.noOrganization': {
      en: 'You do not belong to any organisation yet, so there is nothing for {client} to work in.',
      fr: 'Vous n’appartenez encore à aucune organisation : {client} n’a rien où travailler.',
    },
    /** The question over the two choices; `{client}` is the application's name. */
    'oauthConsent.accessQuestion': {
      en: 'What can {client} do?',
      fr: 'Que pourra faire {client} ?',
    },
    'oauthConsent.accessRead': { en: 'Read only', fr: 'Lecture seule' },
    'oauthConsent.accessReadHint': {
      en: 'It sees what your account can see, and changes nothing.',
      fr: 'Elle voit ce que votre compte peut voir, sans rien modifier.',
    },
    'oauthConsent.accessFull': { en: 'Read and change', fr: 'Lecture et modification' },
    'oauthConsent.accessFullHint': {
      en: 'It can also add, change and delete what your account can.',
      fr: 'Elle peut aussi ajouter, modifier et supprimer ce que votre compte peut modifier.',
    },
    /** Above the question when the person already connected the application; `{access}` is its choice's label. */
    'oauthConsent.currentAccess': {
      en: 'Already connected, with “{access}” access. What you choose below replaces it.',
      fr: 'Déjà connectée, avec l’accès « {access} ». Ce que vous choisissez ci-dessous le remplace.',
    },
    /** In place of the question, for an account the AI tools let change nothing. */
    'oauthConsent.accessReadOnly': {
      en: 'Your account cannot change anything, so {client} connects with read only access.',
      fr: 'Votre compte ne peut rien modifier : {client} se connecte en lecture seule.',
    },
    /** How the question names an application that gives itself no name. */
    'oauthConsent.unnamedClient': { en: 'this application', fr: 'cette application' },
    /** The heading over the scopes the application asked for, when it asked for any. */
    'oauthConsent.scopes': { en: 'It also asks to', fr: 'Elle demande aussi à' },
    'oauthConsent.scope.openid': { en: 'Confirm who you are', fr: 'Confirmer qui vous êtes' },
    'oauthConsent.scope.profile': {
      en: 'Read your name and profile details',
      fr: 'Lire votre nom et votre profil',
    },
    'oauthConsent.scope.email': { en: 'Read your email address', fr: 'Lire votre adresse e-mail' },
    'oauthConsent.scope.offline_access': {
      en: 'Stay connected when you are not using the app',
      fr: 'Rester connectée quand vous n’utilisez pas l’application',
    },
    /** The console scope, to an account the console tools are offered to. */
    'oauthConsent.scope.console.admin': {
      en: 'Use the operator console’s tools: people, sign-ins, activity and settings, read only',
      fr: 'Utiliser les outils de la console d’administration : personnes, connexions, activité et réglages, en lecture seule',
    },
    /** The console scope, to any other account: it adds nothing for her. */
    'oauthConsent.scope.console.member': {
      en: 'Use the operator console’s tools, which only administrators get. Your account gets nothing more.',
      fr: 'Utiliser les outils de la console d’administration, réservés aux administrateurs. Votre compte n’obtient rien de plus.',
    },
    /** Under the answer: where the person ends the connection later. */
    'oauthConsent.manageLater': {
      en: 'You can disconnect it at any time on your connected apps page.',
      fr: 'Vous pourrez la déconnecter à tout moment sur la page de vos applications connectées.',
    },
    'oauthConsent.deny': { en: 'Deny', fr: 'Refuser' },
    'oauthConsent.allow': { en: 'Allow', fr: 'Autoriser' },
    /** Allow or Deny did not reach the server, or its answer named no way back. */
    'oauthConsent.failed': {
      en: 'The authorization did not go through. Try again, or start over from the application.',
      fr: 'L’autorisation n’a pas abouti. Réessayez, ou recommencez depuis l’application.',
    },
    'oauthConsent.noScript': {
      en: 'Turn on JavaScript to answer this request.',
      fr: 'Activez JavaScript pour répondre à cette demande.',
    },
  }
