/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The interpreter strings of the dialog an `openEmailExport` button opens: the
 * addresses, the format, the message, and what became of the send. Part of
 * the interpreter catalogue through the controls table; English is the
 * dialog's own literal word for word, and an author renames any key under
 * `sovrium.<key>`.
 */
export const EMAIL_EXPORT_UI_STRINGS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'emailExport.title': { en: 'Email as a file', fr: 'Envoyer en pièce jointe' },
  'emailExport.to': { en: 'To', fr: 'À' },
  'emailExport.toHint': {
    en: 'Up to ten addresses, separated by commas',
    fr: 'Jusqu’à dix adresses, séparées par des virgules',
  },
  'emailExport.format': { en: 'Format', fr: 'Format' },
  'emailExport.csv': { en: 'CSV', fr: 'CSV' },
  'emailExport.xlsx': { en: 'Excel', fr: 'Excel' },
  'emailExport.message': { en: 'Message', fr: 'Message' },
  'emailExport.replyTo': {
    en: 'Recipients see your address as the one to reply to.',
    fr: 'Les destinataires voient votre adresse comme adresse de réponse.',
  },
  'emailExport.send': { en: 'Send', fr: 'Envoyer' },
  'emailExport.cancel': { en: 'Cancel', fr: 'Annuler' },
  'emailExport.sent': { en: 'Sent to {count} addresses', fr: 'Envoyé à {count} adresses' },
  'emailExport.invalid': {
    en: 'Check the addresses: one to ten, separated by commas',
    fr: 'Vérifiez les adresses : une à dix, séparées par des virgules',
  },
  'emailExport.tooLarge': {
    en: 'This list is too large to email. Narrow it or download it.',
    fr: 'Cette liste est trop grande pour être envoyée. Réduisez-la ou téléchargez-la.',
  },
  'emailExport.tooMany': {
    en: 'You have emailed too many addresses this hour. Try again later.',
    fr: 'Vous avez écrit à trop d’adresses cette heure-ci. Réessayez plus tard.',
  },
  'emailExport.failed': {
    en: 'The file could not be sent.',
    fr: 'Le fichier n’a pas pu être envoyé.',
  },
}
