/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The interpreter strings of record sharing: the line a recipient reads under
 * a record sheet's title, the names of the four levels a share gives, what
 * a save answered not found says to her, and the words of the sheet's Share
 * dialog and of the refusals it shows. Part
 * of {@link INTERPRETER_UI_STRINGS} through the components table; kept apart
 * only so no file outgrows its ceiling. An author renames any key under
 * `sovrium.<key>`.
 */
export const SHARE_UI_STRINGS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  /** Under a record sheet's title, for a reader who reads the record through a share. */
  'share.sharedWithYou': { en: 'Shared with you · {level}', fr: 'Partagé avec vous · {level}' },
  /** The four levels a share gives, as the sheet and the Share dialog name them. */
  'share.level.view': { en: 'Can view', fr: 'Peut consulter' },
  'share.level.comment': { en: 'Can comment', fr: 'Peut commenter' },
  'share.level.edit': { en: 'Can edit', fr: 'Peut modifier' },
  'share.level.full': { en: 'Full access', fr: 'Accès complet' },
  /** A save answered not found for a reader a share names: her access ended. */
  'share.lostAccess': {
    en: 'You no longer have access to this record.',
    fr: 'Vous n’avez plus accès à cet enregistrement.',
  },
  /** The sheet header's button, and the dialog's own submit button. */
  'share.button': { en: 'Share', fr: 'Partager' },
  /** The dialog's title; `{label}` is the record's label. */
  'share.title': { en: 'Share “{label}”', fr: 'Partager « {label} »' },
  'share.intro': {
    en: 'People you add can open this record with the access you choose, never more than yours.',
    fr: 'Les personnes ajoutées peuvent ouvrir cet enregistrement avec l’accès choisi, jamais plus que le vôtre.',
  },
  /** The choice between a person, named by address, and a declared group. */
  'share.recipientKind': { en: 'Share with', fr: 'Partager avec' },
  'share.person': { en: 'A person', fr: 'Une personne' },
  'share.groupOption': { en: 'A group', fr: 'Un groupe' },
  'share.email': { en: 'Email address', fr: 'Adresse e-mail' },
  'share.access': { en: 'Access', fr: 'Accès' },
  'share.until': { en: 'Until (optional)', fr: 'Jusqu’au (facultatif)' },
  /** The heading over the list of the record's shares, drawn only inside the dialog. */
  'share.people': { en: 'People with access', fr: 'Personnes ayant accès' },
  /** The group select's label, and what a share to a group says in place of an address. */
  'share.groupWord': { en: 'Group', fr: 'Groupe' },
  /** A listed share's level select; `{name}` is the person's or the group's name. */
  'share.accessFor': { en: 'Access for {name}', fr: 'Accès pour {name}' },
  'share.untilDate': { en: 'Until {date}', fr: 'Jusqu’au {date}' },
  'share.remove': { en: 'Remove', fr: 'Retirer' },
  'share.none': { en: 'Not shared with anyone yet.', fr: 'Partagé avec personne pour l’instant.' },
  /** The toasts after a share is made, and after one is removed. */
  'share.done': { en: 'Shared with {name}.', fr: 'Partagé avec {name}.' },
  'share.removed': { en: 'Access removed.', fr: 'Accès retiré.' },
  /** The refusals of a share, each shown under the field it concerns. */
  'share.error.share_recipient_unknown': {
    en: 'No one in this app has that address.',
    fr: 'Personne dans cette application n’a cette adresse.',
  },
  'share.error.share_group_unknown': {
    en: 'No group in this app has that name.',
    fr: 'Aucun groupe de cette application ne porte ce nom.',
  },
  'share.error.share_recipient_self': {
    en: 'You already have access to this record.',
    fr: 'Vous avez déjà accès à cet enregistrement.',
  },
  'share.error.share_level_too_high': {
    en: 'You can only give the access you have.',
    fr: 'Vous ne pouvez donner que l’accès dont vous disposez.',
  },
  'share.error.share_expiry_invalid': {
    en: 'Choose an end date after today and within a year.',
    fr: 'Choisissez une date de fin après aujourd’hui et dans moins d’un an.',
  },
  'share.error.share_limit_reached': {
    en: 'This record is shared with 25 people or groups already. Remove one to add another.',
    fr: 'Cet enregistrement est déjà partagé avec 25 personnes ou groupes. Retirez-en un pour en ajouter un autre.',
  },
  'share.error.share_chain_too_long': {
    en: 'This record has been passed on too many times to share it further.',
    fr: 'Cet enregistrement a déjà été transmis trop de fois pour être partagé à nouveau.',
  },
  'share.error.share_exists': {
    en: 'This person already has access to this record.',
    fr: 'Cette personne a déjà accès à cet enregistrement.',
  },
  /** Past either hourly ceiling of a sharer. */
  'share.error.tooMany': {
    en: 'You have shared too often in the last hour. Try again later.',
    fr: 'Vous avez partagé trop souvent dans la dernière heure. Réessayez plus tard.',
  },
}
