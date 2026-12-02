/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The interpreter strings of a hosted form's settings that change what the
 * respondent reads around the questions: the notice a draft's preview carries,
 * a time limit's countdown, its progress in percent and the time it takes, the
 * review page, and the answer kept from an email.
 * Part of {@link INTERPRETER_UI_STRINGS} through the components table. English
 * is the default, French is built in and says « vous » (the app is the one
 * speaking), and an author renames any key under `sovrium.<key>`.
 */
export const FORM_SETTINGS_UI_STRINGS: Readonly<Record<string, Readonly<Record<string, string>>>> =
  {
    /** Above a draft form an admin previews at its address. */
    'form.draftPreview': {
      en: 'Draft: only admins see this form. Answers sent from it are checked and not kept.',
      fr: 'Brouillon : seuls les administrateurs voient ce formulaire. Les réponses envoyées sont vérifiées, mais pas conservées.',
    },
    /** After a draft's preview is sent. */
    'form.draftPreviewSent': {
      en: "Preview: your answers passed the form's checks and were not kept.",
      fr: 'Aperçu : vos réponses ont passé les vérifications du formulaire et n’ont pas été conservées.',
    },
    /** Above a hosted form and its closing screens, for a signed-in reader: back to the app. */
    'form.backToApp': { en: 'Back to {app}', fr: 'Retour à {app}' },
    /** The name of that row, as a screen reader announces it. */
    'form.accountNavigation': { en: 'Account', fr: 'Compte' },
    /** Beside it: ends the reader's session. */
    'form.signOut': { en: 'Sign out', fr: 'Se déconnecter' },
    /** A success page's link when it declares `buttonHref` and no `buttonLabel`. */
    'form.successContinue': { en: 'Continue', fr: 'Continuer' },
    /** Under a timed form's title: how long the respondent has, in minutes or in hours. */
    'form.timeLimitMinute': {
      en: 'You have 1 minute to answer.',
      fr: 'Vous avez 1 minute pour répondre.',
    },
    'form.timeLimitMinutes': {
      en: 'You have {count} minutes to answer.',
      fr: 'Vous avez {count} minutes pour répondre.',
    },
    'form.timeLimitHour': {
      en: 'You have 1 hour to answer.',
      fr: 'Vous avez 1 heure pour répondre.',
    },
    'form.timeLimitHours': {
      en: 'You have {count} hours to answer.',
      fr: 'Vous avez {count} heures pour répondre.',
    },
    /** The name of a timed form's countdown. */
    'form.timeLeft': { en: 'Time left', fr: 'Temps restant' },
    /** Announced once, at five minutes and at one minute left. */
    'form.timeLeftFive': { en: '5 minutes left.', fr: 'Plus que 5 minutes.' },
    'form.timeLeftOne': { en: '1 minute left.', fr: 'Plus qu’une minute.' },
    /** Once the timer has sent what the form held. */
    'form.timeUpSent': {
      en: 'Time is up: your answers were sent.',
      fr: 'Le temps est écoulé : vos réponses ont été envoyées.',
    },
    /** A submission or step refused past the limit (the `time is up` refusal). */
    'forms.timeUp': {
      en: 'Time is up. Your answers could not be sent.',
      fr: 'Le temps est écoulé. Vos réponses n’ont pas pu être envoyées.',
    },
    /** A form opened from an answer link in an email: the answer it kept, on the next question. */
    'form.firstAnswerKept': {
      en: 'Your answer “{answer}” was kept.',
      fr: 'Votre réponse « {answer} » a été conservée.',
    },
    /** A one-question poll opened from an answer link: the answer is selected, waiting for a press. */
    'form.firstAnswerCheck': {
      en: 'Check your answer, then send it.',
      fr: 'Vérifiez votre réponse, puis envoyez-la.',
    },
    /** The send button of a one-question poll opened from an answer link, when the form names none. */
    'form.sendMyAnswer': { en: 'Send my answer', fr: 'Envoyer ma réponse' },
    /** A multi-step or one-question form counting its progress in percent (`{percent}` filled in). */
    'form.percentDone': { en: '{percent}% done', fr: '{percent} % effectué' },
    /** Under a form's title and on its welcome screen: the author's estimate of how long it takes. */
    'form.timeToCompleteMinute': { en: 'Takes about 1 minute', fr: 'Environ 1 minute' },
    'form.timeToCompleteMinutes': {
      en: 'Takes about {count} minutes',
      fr: 'Environ {count} minutes',
    },
    /** The box beside the submit of a form offering a copy of the answers by email (`answerCopy`). */
    'form.answerCopyOffer': {
      en: 'Email me a copy of my answers',
      fr: "M'envoyer une copie de mes réponses par e-mail",
    },
    /** On the success, once the copy was handed to the mail transport, or could not be. */
    'form.answerCopyNoteSent': {
      en: 'A copy of your answers is on its way to your email address.',
      fr: 'Une copie de vos réponses est en route vers votre adresse e-mail.',
    },
    'form.answerCopyNoteUnsent': {
      en: 'A copy of your answers could not be sent this time.',
      fr: 'La copie de vos réponses n’a pas pu être envoyée cette fois-ci.',
    },
    /** The name of a form's QR code image (`/forms/{name}/qr.svg`), the form's title filled in. */
    'form.qrTitle': { en: 'QR code for {title}', fr: 'Code QR du formulaire {title}' },
    /** The mailed copy's subject and heading, the form's title filled in. */
    'form.answerCopySubject': {
      en: 'Your answers to {title}',
      fr: 'Vos réponses au formulaire {title}',
    },
    /** A multi-step form ending on a review page: its last step's button, and the review's words. */
    'form.reviewAnswersButton': { en: 'Review answers', fr: 'Vérifier mes réponses' },
    'form.change': { en: 'Change', fr: 'Modifier' },
    'form.backToReview': { en: 'Back to review', fr: 'Revenir à la vérification' },
    'form.notAnswered': { en: 'Not answered', fr: 'Sans réponse' },
    /** A signature on the review: drawn, or typed under a name (`{name}` filled in). */
    'form.signed': { en: 'Signed', fr: 'Signé' },
    'form.signedAs': { en: 'Signed as {name}', fr: 'Signé par {name}' },
    /** Why the review could not reopen a step: the connection, or the form no longer there. */
    'form.stepUnavailable': {
      en: 'This step could not be opened. Check your connection, then try again.',
      fr: 'Cette étape n’a pas pu s’ouvrir. Vérifiez votre connexion, puis réessayez.',
    },
    'form.formGone': {
      en: 'This form is no longer available.',
      fr: 'Ce formulaire n’est plus disponible.',
    },
    /** The name of the region holding a form's classification label (`classification`). */
    'form.classificationRegion': { en: 'Classification', fr: 'Classification' },
  }
