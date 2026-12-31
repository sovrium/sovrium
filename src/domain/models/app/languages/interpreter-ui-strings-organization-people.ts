/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the people of an organisation, its invitations and their dialogs say on
 * a page, and why an account cannot be deleted while it is an organisation's
 * only owner. Part of the interpreter catalogue; an author renames any key
 * under `sovrium.<key>`. `{organization}`, `{name}`, `{email}` and the counts
 * are filled in by whoever draws the sentence.
 */
export const ORGANIZATION_PEOPLE_UI_STRINGS: Readonly<
  Record<string, Readonly<Record<string, string>>>
> = {
  'organizations.people.title': { en: 'People', fr: 'Personnes' },
  'organizations.people.intro': {
    en: 'Everyone who works in {organization}.',
    fr: 'Toutes les personnes qui travaillent dans {organization}.',
  },
  'organizations.people.introMember': {
    en: 'Everyone who works in {organization}. Its owners manage this list.',
    fr: 'Toutes les personnes qui travaillent dans {organization}. Ses propriétaires gèrent cette liste.',
  },
  'organizations.people.invite': { en: 'Invite', fr: 'Inviter' },
  'organizations.people.columns.name': { en: 'Name', fr: 'Nom' },
  'organizations.people.columns.email': { en: 'Email', fr: 'E-mail' },
  'organizations.people.columns.role': { en: 'Role', fr: 'Rôle' },
  'organizations.people.columns.joined': { en: 'Joined', fr: 'Depuis le' },
  'organizations.people.you': { en: '(you)', fr: '(vous)' },
  'organizations.people.actions': { en: 'Actions for {name}', fr: 'Actions pour {name}' },
  'organizations.people.makeOwner': { en: 'Make an owner', fr: 'Nommer propriétaire' },
  'organizations.people.makeMember': { en: 'Make a member', fr: 'Nommer membre' },
  'organizations.people.remove': { en: 'Remove', fr: 'Retirer' },
  'organizations.people.leave': { en: 'Leave', fr: 'Quitter' },
  'organizations.people.shown': {
    en: '{shown} of {total} people',
    fr: '{shown} personnes sur {total}',
  },
  'organizations.people.more': { en: 'Load more', fr: 'Charger plus' },
  'organizations.people.noLongerOwner': {
    en: 'You are no longer an owner of {organization}. Nothing was changed.',
    fr: 'Vous n’êtes plus propriétaire de {organization}. Rien n’a été modifié.',
  },
  'organizations.failed.title': { en: 'This did not go through', fr: 'L’action n’a pas abouti' },
  'organizations.failed.body': {
    en: 'Check your connection, then try again.',
    fr: 'Vérifiez votre connexion, puis réessayez.',
  },
  'organizations.invite.title': { en: 'Invite somebody', fr: 'Inviter quelqu’un' },
  'organizations.invite.intro': {
    en: 'They get an email with a link to join {organization}.',
    fr: 'Cette personne reçoit un e-mail avec un lien pour rejoindre {organization}.',
  },
  'organizations.invite.fields.email': { en: 'Email address', fr: 'Adresse e-mail' },
  'organizations.invite.fields.role': { en: 'Role', fr: 'Rôle' },
  'organizations.invite.send': { en: 'Send the invitation', fr: 'Envoyer l’invitation' },
  'organizations.invite.sent': {
    en: 'Invitation sent to {email}',
    fr: 'Invitation envoyée à {email}',
  },
  'organizations.invite.failed.title': {
    en: 'The invitation was not sent',
    fr: 'L’invitation n’a pas été envoyée',
  },
  'organizations.invite.addressInvalid': {
    en: 'Write a whole email address, like name@example.com.',
    fr: 'Écrivez une adresse e-mail complète, comme nom@example.com.',
  },
  /** The app takes the addresses of some domains only, and this is of another. */
  'organizations.invite.domain': {
    en: 'This app does not accept addresses at {domain}.',
    fr: 'Cette application n’accepte pas les adresses en @{domain}.',
  },
  /** The invitation exists, and the message about it did not leave. */
  'organizations.invite.unsent.title': {
    en: 'The invitation is waiting, but its email was not sent',
    fr: 'L’invitation est en attente, mais son e-mail n’est pas parti',
  },
  'organizations.invite.unsent.body': {
    en: 'Ask the person who runs this app to check its email, then press Resend.',
    fr: 'Demandez à la personne qui gère cette application de vérifier l’envoi des e-mails, puis appuyez sur Renvoyer.',
  },
  'organizations.invite.alreadyMember': {
    en: 'This person already belongs to {organization}.',
    fr: 'Cette personne fait déjà partie de {organization}.',
  },
  'organizations.invite.addressWait': {
    en: 'This address has had several emails already. Try again in {minutes} minutes.',
    fr: 'Cette adresse a déjà reçu plusieurs e-mails. Réessayez dans {minutes} minutes.',
  },
  'organizations.invite.addressWaitOne': {
    en: 'This address has had several emails already. Try again in 1 minute.',
    fr: 'Cette adresse a déjà reçu plusieurs e-mails. Réessayez dans 1 minute.',
  },
  'organizations.invite.inviterWait.title': {
    en: 'You have sent many invitations',
    fr: 'Vous avez envoyé beaucoup d’invitations',
  },
  'organizations.invite.inviterWait.body': {
    en: 'Wait {minutes} minutes before the next one. The ones already sent still work.',
    fr: 'Attendez {minutes} minutes avant la prochaine. Celles déjà envoyées restent valables.',
  },
  'organizations.invite.inviterWait.bodyOne': {
    en: 'Wait 1 minute before the next one. The ones already sent still work.',
    fr: 'Attendez 1 minute avant la prochaine. Celles déjà envoyées restent valables.',
  },
  'organizations.invite.full.title': {
    en: '{organization} is full',
    fr: '{organization} est complète',
  },
  'organizations.invite.full.body': {
    en: 'Remove somebody to make room, then invite again.',
    fr: 'Retirez quelqu’un pour libérer une place, puis invitez de nouveau.',
  },
  'organizations.invitations.tab': { en: 'Invitations · {count}', fr: 'Invitations · {count}' },
  'organizations.invitations.columns.email': { en: 'Email', fr: 'E-mail' },
  'organizations.invitations.columns.role': { en: 'Role', fr: 'Rôle' },
  'organizations.invitations.columns.left': { en: 'Runs out', fr: 'Expire' },
  'organizations.invitations.left.days': { en: 'In {count} days', fr: 'Dans {count} jours' },
  'organizations.invitations.left.tomorrow': { en: 'Tomorrow', fr: 'Demain' },
  'organizations.invitations.left.hours': { en: 'In {count} hours', fr: 'Dans {count} heures' },
  'organizations.invitations.left.hour': { en: 'In 1 hour', fr: 'Dans 1 heure' },
  'organizations.invitations.empty.title': {
    en: 'No invitation is waiting',
    fr: 'Aucune invitation en attente',
  },
  'organizations.invitations.empty.body': {
    en: 'Press Invite to send one, then follow it here.',
    fr: 'Appuyez sur Inviter pour en envoyer une, puis suivez-la ici.',
  },
  'organizations.invitations.shown': {
    en: '{shown} of {total} invitations',
    fr: '{shown} invitations sur {total}',
  },
  'organizations.invitations.resend': { en: 'Resend', fr: 'Renvoyer' },
  'organizations.invitations.resent.title': {
    en: 'Invitation sent again to {email}',
    fr: 'Invitation renvoyée à {email}',
  },
  'organizations.invitations.resent.body': {
    en: 'The link in the earlier email no longer works.',
    fr: 'Le lien de l’e-mail précédent ne fonctionne plus.',
  },
  'organizations.invitations.cancel': { en: 'Cancel', fr: 'Annuler' },
  'organizations.invitations.cancel.title': {
    en: 'Cancel this invitation?',
    fr: 'Annuler cette invitation ?',
  },
  'organizations.invitations.cancel.body': {
    en: 'The link sent to {email} stops working. No email is sent about it.',
    fr: 'Le lien envoyé à {email} ne fonctionnera plus. Aucun e-mail ne préviendra cette personne.',
  },
  'organizations.invitations.cancel.keep': { en: 'Keep it', fr: 'La garder' },
  'organizations.invitations.cancel.confirm': {
    en: 'Cancel the invitation',
    fr: 'Annuler l’invitation',
  },
  'organizations.people.makeOwnerAsk.title': {
    en: 'Make {name} an owner?',
    fr: 'Nommer {name} propriétaire ?',
  },
  'organizations.people.makeOwnerAsk.body': {
    en: 'They will be able to invite and remove people, end any key, export the data and close {organization}.',
    fr: 'Cette personne pourra inviter et retirer d’autres personnes, révoquer n’importe quelle clé, exporter les données et fermer {organization}.',
  },
  'organizations.people.makeOwnerAsk.confirm': {
    en: 'Make {firstName} an owner',
    fr: 'Nommer {firstName} propriétaire',
  },
  'organizations.people.makeMemberAsk.title': {
    en: 'Make {name} a member?',
    fr: 'Nommer {name} membre ?',
  },
  'organizations.people.makeMemberAsk.body': {
    en: 'They keep working here, but can no longer invite or remove people, end other people’s keys, export the data or close {organization}.',
    fr: 'Cette personne continue de travailler ici, mais ne pourra plus inviter ou retirer d’autres personnes, révoquer les clés des autres, exporter les données ou fermer {organization}.',
  },
  'organizations.people.makeMemberAsk.bodyYou': {
    en: 'You keep working here, but can no longer invite or remove people, end other people’s keys, export the data or close {organization}.',
    fr: 'Vous continuez de travailler ici, mais vous ne pourrez plus inviter ou retirer des personnes, révoquer les clés des autres, exporter les données ou fermer {organization}.',
  },
  'organizations.people.makeMemberAsk.confirm': {
    en: 'Make {firstName} a member',
    fr: 'Nommer {firstName} membre',
  },
  'organizations.people.removeAsk.title': { en: 'Remove {name}?', fr: 'Retirer {name} ?' },
  'organizations.people.removeAsk.body': {
    en: 'They lose access to {organization} at once, and their API keys for it stop working. You can invite them again.',
    fr: 'Cette personne perd aussitôt l’accès à {organization}, et ses clés d’API pour cette organisation cessent de fonctionner. Vous pourrez l’inviter de nouveau.',
  },
  'organizations.people.removeAsk.confirm': { en: 'Remove {firstName}', fr: 'Retirer {firstName}' },
  'organizations.people.leaveAsk.title': {
    en: 'Leave {organization}?',
    fr: 'Quitter {organization} ?',
  },
  'organizations.people.leaveAsk.body': {
    en: 'You lose access at once, and your API keys for it stop working. An owner has to invite you again to come back.',
    fr: 'Vous perdez aussitôt l’accès, et vos clés d’API pour cette organisation cessent de fonctionner. Pour revenir, il faudra qu’un propriétaire vous invite de nouveau.',
  },
  'organizations.people.lastOwner.title': {
    en: 'You are the only owner',
    fr: 'Vous êtes l’unique propriétaire',
  },
  'organizations.people.lastOwner.body': {
    en: 'An organisation keeps at least one owner. Name another one first, or close {organization}.',
    fr: 'Une organisation garde au moins un propriétaire. Nommez-en d’abord un autre, ou fermez {organization}.',
  },
  'organizations.people.lastOwner.field': { en: 'New owner', fr: 'Nouveau propriétaire' },
  'organizations.people.lastOwner.nobody': {
    en: 'Nobody else works here yet: invite somebody first.',
    fr: 'Personne d’autre ne travaille encore ici : invitez d’abord quelqu’un.',
  },
  'organizations.accountDeletion.title': {
    en: 'Your account cannot be deleted yet',
    fr: 'Votre compte ne peut pas encore être supprimé',
  },
  'organizations.accountDeletion.body': {
    en: 'You are the only owner of {organization}. Name another owner, or close it, then delete your account.',
    fr: 'Vous êtes l’unique propriétaire de {organization}. Nommez un autre propriétaire, ou fermez-la, puis supprimez votre compte.',
  },
  'organizations.accountDeletion.bodyMany': {
    en: 'You are the only owner of {count} organisations. Name another owner in each one, or close it, then delete your account.',
    fr: 'Vous êtes l’unique propriétaire de {count} organisations. Nommez un autre propriétaire dans chacune, ou fermez-la, puis supprimez votre compte.',
  },
  'organizations.accountDeletion.go': { en: 'Go to People', fr: 'Voir les personnes' },
}
