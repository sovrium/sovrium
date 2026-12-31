/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The interpreter strings of the page where a person approves the sign-in of
 * the command line (`auth.deviceAuthorization`), which the engine draws at
 * `/device`. Part of {@link INTERPRETER_UI_STRINGS} through the components
 * table; kept apart only so no file outgrows its ceiling. An author renames any
 * key under `sovrium.<key>`.
 */
export const DEVICE_APPROVAL_UI_STRINGS: Readonly<
  Record<string, Readonly<Record<string, string>>>
> = {
  /** The heading, naming the machine that asks when it gave a name. */
  'deviceApproval.title': {
    en: 'Sign in the command line on {device}?',
    fr: 'Ouvrir une session en ligne de commande sur {device} ?',
  },
  'deviceApproval.title.unnamed': {
    en: 'Sign in the command line?',
    fr: 'Ouvrir une session en ligne de commande ?',
  },
  /** Opened without a code: the page asks for it. */
  'deviceApproval.enter.title': { en: 'Enter the code', fr: 'Saisissez le code' },
  'deviceApproval.enter.body': {
    en: 'The command line shows it when it asks you to sign in.',
    fr: 'La ligne de commande l’affiche quand elle vous demande de vous connecter.',
  },
  'deviceApproval.enter.label': {
    en: 'Code shown on the computer',
    fr: 'Code affiché sur l’ordinateur',
  },
  'deviceApproval.enter.continue': { en: 'Continue', fr: 'Continuer' },
  /** Over the emptied field, for a code that opens nothing for her, whatever the reason. */
  'deviceApproval.gone': {
    en: 'This code no longer works. Start again on the computer.',
    fr: 'Ce code ne fonctionne plus. Recommencez sur l’ordinateur.',
  },
  /** In place of the field, once too many codes opened nothing. */
  'deviceApproval.tooMany': {
    en: 'Too many codes were tried. Wait half an hour, then start again on the computer.',
    fr: 'Trop de codes ont été essayés. Attendez une demi-heure, puis recommencez sur l’ordinateur.',
  },
  /** Under the heading, and the code she compares with the one on her screen. */
  'deviceApproval.warning': {
    en: 'Only approve if you just asked for it on that computer.',
    fr: 'N’approuvez que si vous venez de le demander sur cet ordinateur.',
  },
  'deviceApproval.code': { en: 'Code {code}', fr: 'Code {code}' },
  /** When it was asked: `{moment}` is a time gone by (3 minutes ago). */
  'deviceApproval.askedNow': { en: 'Asked just now', fr: 'Demandé à l’instant' },
  'deviceApproval.asked': { en: 'Asked {moment}', fr: 'Demandé {moment}' },
  /** The name the program gives its key, quoted: the program wrote it, not the app. */
  'deviceApproval.keyName': {
    en: 'Its key will be named “{name}”',
    fr: 'Sa clé s’appellera « {name} »',
  },
  /** Where it works: the name of the choices, or the one organisation she belongs to. */
  'deviceApproval.worksIn': { en: 'It will work in', fr: 'Elle fonctionnera dans' },
  'deviceApproval.worksInOne': {
    en: 'It will work in {organization} only.',
    fr: 'Elle fonctionnera dans {organization} uniquement.',
  },
  /** What its key may do: the name of the list, then its lines. */
  'deviceApproval.may': { en: 'It will be able to', fr: 'Elle pourra' },
  'deviceApproval.may.read': { en: 'Read {tables}', fr: 'Lire {tables}' },
  'deviceApproval.may.change': { en: 'Change {tables}', fr: 'Modifier {tables}' },
  'deviceApproval.may.all': {
    en: 'Do everything you can do yourself',
    fr: 'Faire tout ce que vous pouvez faire',
  },
  'deviceApproval.may.readAll': {
    en: 'Read everything you can read',
    fr: 'Lire tout ce que vous pouvez lire',
  },
  /** What fills `{tables}` for a key held to some records of a table. */
  'deviceApproval.may.records.one': {
    en: '1 record of {table} and what is linked to it',
    fr: '1 enregistrement de {table} et ce qui y est lié',
  },
  'deviceApproval.may.records.many': {
    en: '{count} records of {table} and what is linked to them',
    fr: '{count} enregistrements de {table} et ce qui y est lié',
  },
  /** The automations it may start, each name quoted. */
  'deviceApproval.may.start': { en: 'Start {automations}', fr: 'Lancer {automations}' },
  'deviceApproval.may.quoted': { en: '“{name}”', fr: '« {name} »' },
  'deviceApproval.may.startAny': {
    en: 'Start any automation you can start',
    fr: 'Lancer toute automatisation que vous pouvez lancer',
  },
  /** The one door it works through, and what closes the list of a key held to less than she can do. */
  'deviceApproval.may.onlyAssistant': {
    en: 'Only through an AI assistant',
    fr: 'Uniquement par un assistant IA',
  },
  'deviceApproval.may.onlyApi': {
    en: 'Never through an AI assistant',
    fr: 'Jamais par un assistant IA',
  },
  'deviceApproval.may.nothingElse': {
    en: 'Nothing else, whatever your role',
    fr: 'Rien d’autre, quel que soit votre rôle',
  },
  /** The two answers, and why an approval was refused. */
  'deviceApproval.approve': { en: 'Approve', fr: 'Approuver' },
  'deviceApproval.deny': { en: 'Deny', fr: 'Refuser' },
  'deviceApproval.unreachable': {
    en: 'It is limited to something you cannot open, so you cannot approve it.',
    fr: 'Elle est limitée à quelque chose que vous ne pouvez pas ouvrir : vous ne pouvez pas l’approuver.',
  },
  /** After each answer, and for a request answered before. */
  'deviceApproval.approved.title': {
    en: 'You can go back to the computer',
    fr: 'Vous pouvez revenir à l’ordinateur',
  },
  'deviceApproval.approved.body': {
    en: 'The command line finishes signing in by itself.',
    fr: 'La ligne de commande termine la connexion toute seule.',
  },
  'deviceApproval.denied.title': { en: 'Nothing was allowed', fr: 'Rien n’a été autorisé' },
  'deviceApproval.denied.body': {
    en: 'The command line gets no key. You can close this page.',
    fr: 'La ligne de commande ne reçoit aucune clé. Vous pouvez fermer cette page.',
  },
  'deviceApproval.answered.title': {
    en: 'This request has been answered already',
    fr: 'Cette demande a déjà reçu une réponse',
  },
  'deviceApproval.answered.body': {
    en: 'The first answer stands. To change it, start again on the computer.',
    fr: 'La première réponse reste valable. Pour la changer, recommencez sur l’ordinateur.',
  },
  /** For a person who belongs to no organisation. */
  'deviceApproval.none.title': {
    en: 'You do not belong to any organisation yet',
    fr: 'Vous n’appartenez pas encore à une organisation',
  },
  'deviceApproval.none.body': {
    en: 'There is nothing for it to work in. Ask the owner of yours to invite you, then start again on the computer.',
    fr: 'Elle n’a nulle part où fonctionner. Demandez au propriétaire de la vôtre de vous inviter, puis recommencez sur l’ordinateur.',
  },
  'deviceApproval.none.close': { en: 'Close', fr: 'Fermer' },
}
