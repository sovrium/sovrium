/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The words of an appointment question: its slot picker, the form's ending,
 * the private link's page, the three booking mails and the event they carry.
 * Part of {@link INTERPRETER_UI_STRINGS}. English is the default, French is
 * built in and addresses the visitor as « vous », and an app rewords any of
 * them under `sovrium.<key>`.
 */
export const FORM_BOOKING_UI_STRINGS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  // ── The picker ──
  'booking.chooseDate': { en: 'Choose a date', fr: 'Choisissez une date' },
  'booking.previousMonth': { en: 'Previous month', fr: 'Mois précédent' },
  'booking.nextMonth': { en: 'Next month', fr: 'Mois suivant' },
  'booking.timesShownIn': {
    en: 'Times are shown in {zone} ({offset}).',
    fr: 'Les horaires sont affichés en {zone} ({offset}).',
  },
  'booking.changeZone': { en: 'Change time zone', fr: 'Changer de fuseau horaire' },
  'booking.timesOn': { en: 'Available times on {date}', fr: 'Créneaux disponibles le {date}' },
  /** A time button's accessible name, and its name on a day where two times read alike. */
  'booking.timeName': { en: '{date}, {time}', fr: '{date}, {time}' },
  'booking.timeNameWithOffset': {
    en: '{date}, {time} ({offset})',
    fr: '{date}, {time} ({offset})',
  },
  /** Announced, politely, once a time is picked. */
  'booking.picked': { en: '{date} at {time}, {duration}', fr: '{date} à {time}, {duration}' },
  'booking.loading': { en: 'Loading the free times…', fr: 'Chargement des créneaux libres…' },
  'booking.noTimeOnDay': {
    en: 'No time is free on this day.',
    fr: 'Aucun créneau n’est libre ce jour-là.',
  },
  'booking.noTimeInMonth': {
    en: 'No time is free in {month}.',
    fr: 'Aucun créneau n’est libre en {month}.',
  },
  /** The page found no free time in three windows of 31 dates from today. */
  'booking.noTimeSoon': {
    en: 'No time is free in the next three months.',
    fr: 'Aucun créneau n’est libre dans les trois prochains mois.',
  },
  'booking.nextFreeDay': { en: 'Go to the next free day', fr: 'Aller au prochain jour libre' },
  'booking.loadFailed': {
    en: 'The free times could not be loaded.',
    fr: 'Les créneaux libres n’ont pas pu être chargés.',
  },
  'booking.retry': { en: 'Try again', fr: 'Réessayer' },
  'booking.chooseTimeNamed': {
    en: '{label}: choose a time',
    fr: '{label} : choisissez un créneau',
  },
  'booking.slotTaken': {
    en: 'This time was just booked. Choose another one.',
    fr: 'Ce créneau vient d’être réservé. Choisissez-en un autre.',
  },
  // ── The ending ──
  'booking.bookedFor': {
    en: 'You are booked for {date} at {time}.',
    fr: 'Votre rendez-vous est réservé le {date} à {time}.',
  },
  'booking.manage': { en: 'Manage this booking', fr: 'Gérer ce rendez-vous' },
  // ── The private link's page ──
  'booking.yours': { en: 'Your booking', fr: 'Votre rendez-vous' },
  'booking.slotLine': {
    en: '{date} at {time} ({zone}), {duration}',
    fr: '{date} à {time} ({zone}), {duration}',
  },
  'booking.addToCalendar': {
    en: 'Add to my calendar (.ics)',
    fr: 'Ajouter à mon agenda (.ics)',
  },
  'booking.chooseAnother': { en: 'Choose another time', fr: 'Choisir un autre créneau' },
  'booking.move': { en: 'Move the booking', fr: 'Déplacer le rendez-vous' },
  'booking.cancel': { en: 'Cancel the booking', fr: 'Annuler le rendez-vous' },
  'booking.cancelTitle': { en: 'Cancel this booking?', fr: 'Annuler ce rendez-vous ?' },
  'booking.cancelBody': {
    en: 'The time is freed for someone else. This cannot be undone.',
    fr: 'Le créneau sera libéré pour quelqu’un d’autre. Cette action est définitive.',
  },
  'booking.keep': { en: 'Keep the booking', fr: 'Garder le rendez-vous' },
  'booking.cancelledPage': {
    en: 'Your booking is cancelled.',
    fr: 'Votre rendez-vous est annulé.',
  },
  'booking.bookAnother': { en: 'Book another time', fr: 'Réserver un autre créneau' },
  'booking.movedTo': {
    en: 'Your booking has moved to {date} at {time}.',
    fr: 'Votre rendez-vous a été déplacé au {date} à {time}.',
  },
  /** Said after the move: the new link mailed, or, on an instance sending no mail, this page's address. */
  'booking.newLinkSent': {
    en: 'A new link has been sent to you.',
    fr: 'Un nouveau lien vous a été envoyé.',
  },
  'booking.newLinkIsPage': {
    en: 'This page’s address is your new link: keep it.',
    fr: 'L’adresse de cette page est votre nouveau lien : conservez-la.',
  },
  'booking.movedTooOften': {
    en: 'This booking has been moved 5 times. Cancel it and book a new time.',
    fr: 'Ce rendez-vous a été déplacé 5 fois. Annulez-le et réservez un nouveau créneau.',
  },
  'booking.linkDead': { en: 'This link no longer works.', fr: 'Ce lien ne fonctionne plus.' },
  'booking.linkDeadReason': {
    en: 'It may have been used already, or the booking is over or cancelled.',
    fr: 'Il a peut-être déjà servi, ou le rendez-vous est passé ou annulé.',
  },
  'booking.linkDeadNext': {
    en: 'To book again, return to the booking form.',
    fr: 'Pour réserver à nouveau, retournez sur le formulaire de réservation.',
  },
  // ── The mails ──
  'booking.confirmedSubject': {
    en: 'Booked: {title}, {date} at {time}',
    fr: 'Rendez-vous réservé : {title}, le {date} à {time}',
  },
  'booking.confirmedHeading': {
    en: 'Your booking is confirmed.',
    fr: 'Votre rendez-vous est confirmé.',
  },
  'booking.when': {
    en: '{date} at {time} ({zone}), {duration}.',
    fr: 'Le {date} à {time} ({zone}), {duration}.',
  },
  'booking.linkLine': {
    en: 'To cancel it or choose another time, use this private link: {link}',
    fr: 'Pour l’annuler ou choisir un autre créneau, utilisez ce lien personnel : {link}',
  },
  'booking.keepMail': {
    en: 'Keep this email: the link is yours alone and stops working at the start of the booking.',
    fr: 'Conservez cet e-mail : ce lien n’est qu’à vous et cesse de fonctionner au début du rendez-vous.',
  },
  'booking.keepMailUntil': {
    en: 'Keep this email: the link is yours alone and stops working {until} before the start.',
    fr: 'Conservez cet e-mail : ce lien n’est qu’à vous et cesse de fonctionner {until} avant le début du rendez-vous.',
  },
  'booking.attached': {
    en: 'Open the attached event to add it to your calendar.',
    fr: 'Ouvrez l’événement joint pour l’ajouter à votre agenda.',
  },
  'booking.movedSubject': {
    en: 'Moved: {title}, now {date} at {time}',
    fr: 'Rendez-vous déplacé : {title}, désormais le {date} à {time}',
  },
  'booking.movedHeading': {
    en: 'Your booking has moved.',
    fr: 'Votre rendez-vous a été déplacé.',
  },
  'booking.movedWhen': {
    en: 'Now {date} at {time} ({zone}), {duration}. It was {oldDate} at {oldTime}.',
    fr: 'Désormais le {date} à {time} ({zone}), {duration}. Il était prévu le {oldDate} à {oldTime}.',
  },
  'booking.movedLink': {
    en: 'The link of your earlier email no longer works. To cancel or move it again: {link}',
    fr: 'Le lien de votre précédent e-mail ne fonctionne plus. Pour l’annuler ou le déplacer à nouveau : {link}',
  },
  'booking.cancelledSubject': {
    en: 'Cancelled: {title}, {date} at {time}',
    fr: 'Rendez-vous annulé : {title}, le {date} à {time}',
  },
  'booking.cancelledBody': {
    en: 'Your booking of {date} at {time} ({zone}) is cancelled. Nothing else is needed.',
    fr: 'Votre rendez-vous du {date} à {time} ({zone}) est annulé. Vous n’avez rien d’autre à faire.',
  },
  'booking.bookAgain': {
    en: 'To book another time: {formUrl}',
    fr: 'Pour réserver un autre créneau : {formUrl}',
  },
  'booking.icsDescription': {
    en: 'Manage this booking from the link in your confirmation email.',
    fr: 'Gérez ce rendez-vous depuis le lien de votre e-mail de confirmation.',
  },
  // ── A slot's length, in words ──
  'booking.minutes': { en: '{minutes} minutes', fr: '{minutes} minutes' },
  'booking.oneHour': { en: '1 hour', fr: '1 heure' },
  'booking.hours': { en: '{hours} hours', fr: '{hours} heures' },
  'booking.oneHourMinutes': { en: '1 hour {minutes} minutes', fr: '1 heure {minutes}' },
  'booking.hoursMinutes': {
    en: '{hours} hours {minutes} minutes',
    fr: '{hours} heures {minutes}',
  },
}
