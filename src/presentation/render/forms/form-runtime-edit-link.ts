/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The private edit link a submission to an `editAfterSubmit` form answers
 * with, drawn after the success feedback as a plain link beside the form —
 * it stays where the submitter can bookmark it, whatever `onSuccess` shows.
 * The link to a form's results summary is drawn the same way.
 * Assumes the surrounding IIFE provides `form`, `formName`, `S` (the
 * page-language strings) and `removeIfPresent`.
 */
export const FORM_RUNTIME_EDIT_LINK_SCRIPT = `
  // A same-origin path the server answered with, drawn as a plain link after the form.
  function renderAfterLink(url, marker, text) {
    if (typeof url !== 'string' || url.charAt(0) !== '/' || url.charAt(1) === '/') return
    removeIfPresent(document.querySelector('[' + marker + '="' + formName + '"]'))
    var box = document.createElement('p')
    box.setAttribute(marker, formName)
    box.className = 'form-edit-link'
    var link = document.createElement('a')
    link.href = url
    link.textContent = text
    box.appendChild(link)
    form.parentNode.insertBefore(box, form.nextSibling)
  }
  function renderEditLink(url) {
    renderAfterLink(url, 'data-form-edit-link', S['form.editAnswers'] || 'Edit your answers')
  }
  // The results summary, for a respondent its audience admits.
  function renderResultsLink(url) {
    renderAfterLink(url, 'data-form-results-link', S['form.seeResults'] || 'See the results')
  }
  // A quiz's score, as the server computed it, and the link to her own result page.
  function renderQuizResult(body) {
    renderAfterLink(body.resultUrl, 'data-form-quiz-result-link', S['form.quizSeeAnswers'] || 'See your answers')
    removeIfPresent(document.querySelector('[data-form-quiz-score="' + formName + '"]'))
    var quiz = body.quizScore
    if (!quiz || typeof quiz.score !== 'number') return
    var line = document.createElement('p')
    line.setAttribute('data-form-quiz-score', formName)
    line.setAttribute('role', 'status')
    line.textContent = (S['form.quizScore'] || 'Your score: {score} out of {max}')
      .replace('{score}', String(quiz.score))
      .replace('{max}', String(quiz.maxScore))
    form.parentNode.insertBefore(line, form.nextSibling)
  }
`
