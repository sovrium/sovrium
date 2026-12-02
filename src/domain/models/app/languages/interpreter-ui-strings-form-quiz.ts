/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The words of a quiz (`forms[].quiz`): the score on the confirmation, the
 * respondent's own result page, and a practice quiz's check. Part of
 * {@link INTERPRETER_UI_STRINGS}. English is the default, French is built in,
 * and an app rewords any of them under `sovrium.<key>`.
 */
export const FORM_QUIZ_UI_STRINGS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  /** The score, on the confirmation and on her result page. */
  'form.quizScore': {
    en: 'Your score: {score} out of {max}',
    fr: 'Votre score : {score} sur {max}',
  },
  /** The link a confirmation offers to her result page. */
  'form.quizSeeAnswers': { en: 'See your answers', fr: 'Voir vos réponses' },
  /** The heading of her result page, after the form's title. */
  'form.quizResultTitle': { en: 'Your answers: {title}', fr: 'Vos réponses : {title}' },
  /** Her result page before a reviewer releases it (`release.when: review`). */
  'form.quizAwaitingReview': {
    en: 'Your result will appear once your answers are reviewed',
    fr: 'Votre résultat apparaîtra une fois vos réponses relues',
  },
  /** Whether one answer was right. */
  'form.quizRight': { en: 'Right', fr: 'Juste' },
  'form.quizWrong': { en: 'Wrong', fr: 'Faux' },
  /** The points one answer earned. */
  'form.quizPoints': { en: '{count} points', fr: '{count} points' },
  'form.quizPoint': { en: '{count} point', fr: '{count} point' },
  /** Her answer, and the right one of a question she missed. */
  'form.quizYourAnswer': { en: 'Your answer: {answer}', fr: 'Votre réponse : {answer}' },
  'form.quizNoAnswer': { en: 'No answer', fr: 'Pas de réponse' },
  'form.quizCorrectAnswer': { en: 'Right answer: {answer}', fr: 'Bonne réponse : {answer}' },
  /** The explanation a reviewer kept for a question (`quiz.explanations`), written as text. */
  'form.quizExplanation': { en: 'Explanation: {text}', fr: 'Explication : {text}' },
  /** A practice quiz's button, beside each graded question. */
  'form.quizCheck': { en: 'Check answer', fr: 'Vérifier la réponse' },
  /** A locked quiz (`lockdown`): its start, its return, the count of times she left it. */
  'form.quizStart': { en: 'Start the quiz', fr: 'Commencer le quiz' },
  'form.quizReturn': { en: 'Return to full screen', fr: 'Revenir en plein écran' },
  'form.quizLeftCount': {
    en: 'You left the quiz {count} times',
    fr: 'Vous avez quitté le quiz {count} fois',
  },
  'form.quizLeftCountOne': {
    en: 'You left the quiz 1 time',
    fr: 'Vous avez quitté le quiz 1 fois',
  },
  /** The link opening a locked quiz in the Windows Take a Test app. */
  'form.quizSecureAssessment': { en: 'Open in Take a Test', fr: 'Ouvrir dans Take a Test' },
  /** A reviewer's results summary: the share of right answers to a graded question. */
  'form.quizCorrectShare': { en: 'Answered correctly: {share}', fr: 'Réponses justes : {share}' },
  /** The note a reviewer wrote on her row (`feedbackColumn`). */
  'form.quizReviewerNote': { en: 'Note from the reviewer', fr: 'Note de la personne qui a relu' },
}
