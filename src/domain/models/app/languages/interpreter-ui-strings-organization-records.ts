/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The words the console says whose each record is with, in an app serving
 * customer organisations: the column and the filter's name, the filter at
 * rest, one whose name was erased, and the search for one; why staff may not
 * open one for an address, or did not erase one; and the passkey asked again
 * before one is ended.
 */
export const ORGANIZATION_RECORDS_UI_STRINGS: Readonly<
  Record<string, Readonly<Record<string, string>>>
> = {
  /** The second column of a table of customers, and the name of its filter. */
  'organizations.records.organization': { en: 'Organisation', fr: 'Organisation' },
  /** The filter at rest, and the choice that puts it back there. */
  'organizations.records.all': { en: 'All organisations', fr: 'Toutes les organisations' },
  /** In place of the name of an erased organisation. */
  'organizations.records.nameErased': { en: 'Name erased', fr: 'Nom effacé' },
  /** The empty search box of the filter, once open. */
  'organizations.records.find': { en: 'Find an organisation', fr: 'Trouver une organisation' },
  /** Under the owner's address, when staff open an organisation for one nobody signs in with. */
  'organizations.ownerWithoutAccount': {
    en: 'This address has no account in the app',
    fr: 'Cette adresse n’a pas de compte dans l’app',
  },
  /**
   * Why an erasure asked for in the console did not finish, and what to do.
   * `{what}` is each `organizations.erasure.record(s)`, one after the other.
   */
  'organizations.erasure.open': {
    en: 'Not erased. It is still open. Close it, then erase it. Nothing was deleted.',
    fr: 'Rien n’a été effacé. Elle est encore ouverte. Ferme-la, puis efface-la.',
  },
  'organizations.erasure.record': {
    en: '{count} record of {table} ({fields})',
    fr: '{count} enregistrement de {table} ({fields})',
  },
  'organizations.erasure.records': {
    en: '{count} records of {table} ({fields})',
    fr: '{count} enregistrements de {table} ({fields})',
  },
  'organizations.erasure.linkedOne': {
    en: 'Not erased. {what} belongs to another organisation but is linked to records of this one. Link it to a record of its own organisation, then erase again. Nothing was deleted.',
    fr: 'Rien n’a été effacé. {what} appartient à une autre organisation mais est relié à un enregistrement de celle-ci. Relie-le à un enregistrement de sa propre organisation, puis efface à nouveau.',
  },
  'organizations.erasure.linked': {
    en: 'Not erased. {what} belong to other organisations but are linked to records of this one. Link them to a record of their own organisation, then erase again. Nothing was deleted.',
    fr: 'Rien n’a été effacé. {what} appartiennent à d’autres organisations mais sont reliés à des enregistrements de celle-ci. Relie-les à un enregistrement de leur propre organisation, puis efface à nouveau.',
  },
  'organizations.erasure.store': { en: '“{store}”', fr: '« {store} »' },
  'organizations.erasure.storeOutOfReach': {
    en: 'Not erased. Its files are kept in {stores}, which the storage settings in force do not reach. Use the settings those files were stored with, then erase again. Nothing was deleted.',
    fr: 'Rien n’a été effacé. Ses fichiers sont gardés dans {stores}, que les réglages de stockage en vigueur n’atteignent pas. Reprends les réglages avec lesquels ils ont été stockés, puis efface à nouveau.',
  },
  'organizations.erasure.fileLeft': {
    en: 'Almost done: {count} file is left. The storage did not delete it, or a server is still storing or replacing it. Its records are gone. Erase again later to finish.',
    fr: 'Presque fini : il reste {count} fichier. Le stockage ne l’a pas supprimé, ou un serveur est encore en train de l’enregistrer ou de le remplacer. Ses enregistrements sont effacés. Efface à nouveau plus tard pour finir.',
  },
  'organizations.erasure.filesLeft': {
    en: 'Almost done: {count} files are left. The storage did not delete them, or a server is still storing or replacing them. Its records are gone. Erase again later to finish.',
    fr: 'Presque fini : il reste {count} fichiers. Le stockage ne les a pas supprimés, ou un serveur est encore en train de les enregistrer ou de les remplacer. Ses enregistrements sont effacés. Efface à nouveau plus tard pour finir.',
  },
  /** Why neither act ran, over HTTP and in the console: another name, or her passkey first. */
  'organizations.ending.otherName': {
    en: 'That is not the name this organisation has now. Check it, then ask again.',
    fr: 'Ce n’est pas le nom actuel de cette organisation. Vérifie-le, puis recommence.',
  },
  'organizations.ending.passkeyNeeded': {
    en: 'Use your passkey, then ask again.',
    fr: 'Utilise ta clé d’accès, puis recommence.',
  },
  /** The dialog that asks for the passkey again, before such an act is sent a second time. */
  'organizations.passkey.title': { en: 'Confirm it is you', fr: 'Confirme que c’est toi' },
  'organizations.passkey.text': {
    en: 'This asks for your passkey.',
    fr: 'Cette action demande ta clé d’accès.',
  },
  'organizations.passkey.device': {
    en: 'Your computer will ask for your fingerprint or its password.',
    fr: 'Ton ordinateur te demandera ton empreinte ou son mot de passe.',
  },
  'organizations.passkey.use': { en: 'Use my passkey', fr: 'Utiliser ma clé d’accès' },
  'organizations.passkey.failed': {
    en: 'Your passkey was not confirmed. Nothing changed. Try again.',
    fr: 'Ta clé d’accès n’a pas été confirmée. Rien n’a changé. Réessaie.',
  },
}
