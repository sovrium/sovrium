/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The interpreter strings of the pages the engine draws for an app serving
 * customer organisations: the one where a person who works in none chooses one
 * of hers, the one where she opens her own, and the one an invitation to join
 * one opens (`organizations.join.*`). Part of
 * {@link INTERPRETER_UI_STRINGS} through the components table; kept apart only
 * so no file outgrows its ceiling. An author renames any key under
 * `sovrium.<key>`.
 */
export const ORGANIZATION_PAGES_UI_STRINGS: Readonly<
  Record<string, Readonly<Record<string, string>>>
> = {
  /** The choosing page's heading, and the browser tab's title. */
  'organizations.choose.title': { en: 'Choose where to work', fr: 'Choisissez où travailler' },
  /** Under it, for somebody working in none of hers. */
  'organizations.choose.intro': {
    en: 'You are not working in any organisation. Your other ones are still open to you.',
    fr: 'Vous ne travaillez dans aucune organisation. Vos autres organisations vous restent ouvertes.',
  },
  /** At the foot of both pages: the account she is signed in with. */
  'organizations.choose.signedInAs': {
    en: 'Signed in as {email}.',
    fr: 'Session ouverte avec l’adresse {email}.',
  },
  /** The button that signs her out. */
  'organizations.choose.signOut': { en: 'Sign out', fr: 'Se déconnecter' },
  /** The heading when the organisation she worked in has just been closed. */
  'organizations.choose.closed.title': {
    en: '{organization} is closed',
    fr: '{organization} est fermée',
  },
  /** Under it, while others are left to choose. */
  'organizations.choose.closed.intro': {
    en: 'Nobody can open it any more. Choose where to work, or sign out.',
    fr: 'Plus personne ne peut l’ouvrir. Choisissez où travailler, ou déconnectez-vous.',
  },
  /** Under it, with none left. */
  'organizations.choose.closed.none': {
    en: 'Nobody can open it any more, and you belong to no other organisation.',
    fr: 'Plus personne ne peut l’ouvrir, et vous n’appartenez à aucune autre organisation.',
  },
  /** Said when the one she chose closed, or no longer counts her, while she chose. */
  'organizations.choose.gone': {
    en: '{organization} is no longer open to you.',
    fr: '{organization} ne vous est plus ouverte.',
  },
  /** The way to the opening page, with none left. */
  'organizations.choose.open': { en: 'Open an organisation', fr: 'Ouvrir une organisation' },
  /** The opening page's heading. */
  'organizations.open.title': { en: 'Open your organisation', fr: 'Ouvrez votre organisation' },
  'organizations.open.intro': {
    en: 'Your colleagues join it later, when you invite them.',
    fr: 'Vos collègues la rejoindront plus tard, quand vous les inviterez.',
  },
  /** The label of the name asked first. */
  'organizations.open.name': { en: 'Organisation name', fr: 'Nom de l’organisation' },
  /** The help text under it. */
  'organizations.open.nameHelp': {
    en: 'Everyone you invite sees this name.',
    fr: 'Toutes les personnes que vous invitez voient ce nom.',
  },
  /** The button before a name is typed. */
  'organizations.open.submitEmpty': {
    en: 'Open your organisation',
    fr: 'Ouvrir votre organisation',
  },
  /** The button once a name is typed. */
  'organizations.open.submit': { en: 'Open {organization}', fr: 'Ouvrir {organization}' },
  /** Said when she already belongs to the most organisations one person may. */
  'organizations.open.limit': {
    en: 'You already belong to as many organisations as this app allows.',
    fr: 'Vous appartenez déjà à autant d’organisations que cette application le permet.',
  },
  /** Said above the button of values that only together are taken: no field is at fault alone. */
  'organizations.open.taken': {
    en: 'This combination of values is already in use. Change one of them, then try again.',
    fr: 'Cette combinaison de valeurs est déjà utilisée. Modifiez l’une d’elles, puis réessayez.',
  },
  /** Instead of the form, while her address is not confirmed. */
  'organizations.open.confirm.title': {
    en: 'Confirm your address first',
    fr: 'Confirmez d’abord votre adresse',
  },
  'organizations.open.confirm.intro': {
    en: 'Open the link we send to {email}, and you can open your organisation.',
    fr: 'Suivez le lien que nous envoyons à {email} pour pouvoir ouvrir votre organisation.',
  },
  /** The button that sends the link. */
  'organizations.open.confirm.again': { en: 'Send the link', fr: 'Envoyer le lien' },
  /** Said under it once it is sent. */
  'organizations.open.confirm.sent': {
    en: 'Sent. It can take a minute to arrive.',
    fr: 'Lien envoyé. Il peut mettre une minute à arriver.',
  },
  /** Instead of the form, where the app does not let her open one. */
  'organizations.open.ask.title': {
    en: 'You do not belong to an organisation yet',
    fr: 'Vous n’appartenez pas encore à une organisation',
  },
  'organizations.open.ask.intro': {
    en: 'Ask the owner of yours to invite {email}. The email they send lets you in.',
    fr: 'Demandez au propriétaire de la vôtre d’inviter {email}. L’e-mail qu’il envoie vous donne accès.',
  },
  'organizations.open.ask.newCompany': {
    en: 'Is your company new here? The team behind {app} opens its organisation for you.',
    fr: 'Votre entreprise est nouvelle ici ? L’équipe de {app} ouvre son organisation pour vous.',
  },
  /** Instead of whom to ask, for an administrator whose session was opened without her passkey. */
  'organizations.open.passkey.title': {
    en: 'Sign in with your passkey',
    fr: 'Connectez-vous avec votre clé d’accès',
  },
  'organizations.open.passkey.intro': {
    en: '{app} asks its administrators for a passkey, and this session was opened without one.',
    fr: '{app} demande une clé d’accès à ses administrateurs, et cette session a été ouverte sans elle.',
  },
  'organizations.open.passkey.none': {
    en: 'No passkey yet? Add one from your account first.',
    fr: 'Pas encore de clé d’accès ? Ajoutez-en une depuis votre compte.',
  },
  'organizations.open.passkey.how': {
    en: 'Sign out, then sign in as {email} with your passkey.',
    fr: 'Déconnectez-vous, puis reconnectez-vous en tant que {email} avec votre clé d’accès.',
  },
  /** Said to her beside the form, or the address to confirm, where she may open one. */
  'organizations.open.passkey.beside': {
    en: 'Are you here as an administrator? Sign out, then sign in with your passkey.',
    fr: 'Vous venez en tant qu’administrateur ? Déconnectez-vous, puis reconnectez-vous avec votre clé d’accès.',
  },
  /** The invitation page: who invites, and to which organisation. */
  'organizations.join.title': {
    en: '{inviter} invited you to {organization}',
    fr: '{inviter} vous invite à rejoindre {organization}',
  },
  /** Its two facts: the part before the value is the term, the value stands beside it. */
  'organizations.join.facts.role': { en: 'Your role: {role}', fr: 'Votre rôle : {role}' },
  'organizations.join.facts.until': {
    en: 'Works until: {date}',
    fr: 'Valable jusqu’au : {date}',
  },
  /** For an address with no account. */
  'organizations.join.newAccount': {
    en: 'Choose a password to open your account at {email}.',
    fr: 'Choisissez un mot de passe pour ouvrir votre compte à l’adresse {email}.',
  },
  'organizations.join.fields.name': { en: 'Your name', fr: 'Votre nom' },
  'organizations.join.fields.password': { en: 'Password', fr: 'Mot de passe' },
  'organizations.join.fields.confirmation': {
    en: 'Confirm password',
    fr: 'Confirmez le mot de passe',
  },
  /** Why a password typed there is not taken, when no other word of the engine says it. */
  'organizations.join.passwordTooLong': {
    en: 'At most {count} characters',
    fr: 'Au plus {count} caractères',
  },
  'organizations.join.passwordsDiffer': {
    en: 'The two passwords are not the same',
    fr: 'Les deux mots de passe ne sont pas identiques',
  },
  /** For somebody signed in with the address invited. */
  'organizations.join.signedIn': {
    en: 'You are signed in as {email}.',
    fr: 'Votre session est ouverte avec l’adresse {email}.',
  },
  /** For somebody signed out whose address has an account. */
  'organizations.join.signInAs': {
    en: 'Sign in as {email} to accept.',
    fr: 'Connectez-vous avec l’adresse {email} pour accepter.',
  },
  'organizations.join.accept': { en: 'Accept invitation', fr: 'Accepter l’invitation' },
  'organizations.join.signIn': { en: 'Sign in', fr: 'Se connecter' },
  'organizations.join.signOut': { en: 'Sign out', fr: 'Se déconnecter' },
  /** For somebody signed in with another address, and when no name says who invites. */
  'organizations.join.other.title': {
    en: 'Join {organization}',
    fr: 'Rejoindre {organization}',
  },
  'organizations.join.other': {
    en: 'This invitation is for {email}, and you are signed in with another address. Sign out, then open the link again from your email.',
    fr: 'Cette invitation est destinée à {email}, et votre session est ouverte avec une autre adresse. Déconnectez-vous, puis rouvrez le lien depuis votre e-mail.',
  },
  /** Every link that opens nothing, whatever the reason. */
  'organizations.join.gone.title': {
    en: 'This invitation is no longer available',
    fr: 'Cette invitation n’est plus disponible',
  },
  'organizations.join.gone': {
    en: 'This link has been used, withdrawn or has expired. Ask the person who invited you for a new one.',
    fr: 'Ce lien a déjà servi, a été annulé ou a expiré. Demandez-en un nouveau à la personne qui vous l’a envoyé.',
  },
  /** Under it, before the link to sign in. */
  'organizations.join.gone.joined': { en: 'Already joined?', fr: 'Déjà membre ?' },
}
