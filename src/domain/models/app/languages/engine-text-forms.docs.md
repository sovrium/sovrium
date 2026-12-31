# Engine Text Keys for Forms

> The `sovrium.form.*` keys that rename the words a form draws itself: its buttons, its error messages, its steps, its questions and its timers.

Use when the person asks: "rename the Submit button on every form", "change the required field message", "translate Next and Previous on the steps", "reword the file too large error".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
languages:
  default: en
  supported: [{ code: en, locale: en-GB, label: English }]
  translations:
    en:
      sovrium.form.submit: Send my request
      sovrium.form.required: Please answer this question
      sovrium.form.next: Continue
```

## Constraints

- Write each key under `sovrium.` in the language's `translations`; an override applies to that language only. Placeholders such as `{label}` or `{page}` are filled by the engine.
- How overrides fall back, and the notices `sovrium validate` prints: **Engine Interface Text**.

## Constraints on the keys

- Forms: `form.*`: submit labels, `form.required`, `form.requiredNamed`, `form.invalidEmailNamed`, `form.invalidUrlNamed`, `form.takenNamed`, `form.submissionFailed`, `form.clear`, `form.clearNamed`, `form.requiredLegend`, `form.submitted`, `form.discard`, `form.noUnsavedChanges`, `form.unsavedChange(s)`, `form.dropFiles`, `form.selectUser`, `form.upload*`, `form.confirmPrompt`, `form.confirmNamed`, `form.cancel`, `form.recordDeleted`, `form.editNamed` (names a record's edit form)
- Multi-step and one-question forms: `form.previous`, `form.next`, `form.stepOf`, `form.progress`, `form.questionOf`, `form.percentDone`, `form.welcomeStart`, `form.reviewAnswers`, `form.reviewAnswersButton`, `form.change`, `form.backToReview`, `form.notAnswered`, `form.signed`, `form.signedAs`, `form.stepUnavailable`, `form.formGone`
- Form questions: `form.npsMinLabel`, `form.npsMaxLabel`, `form.moveUp`, `form.moveDown`, `form.rankingMoved`, `form.rankingKeepOrder`, `form.rankingUnset`, `form.matrixUnanswered`, `form.maskFormat`, `form.maskRefused`, `form.calculationDisagrees`, `form.optionsChanged`, `form.mediaEmbedLoad`, `form.chooseFile`, `form.chooseFiles`, `form.noFile`, `form.fileCount`, `form.recordAudio`, `form.stopRecording`, `form.fileTypeNotAccepted`, `form.fileTooLarge`
- Form extras: `form.answerCopyOffer`, `form.answerCopyNoteSent`, `form.answerCopyNoteUnsent`, `form.answerCopySubject`, `form.qrTitle`, `form.timeToCompleteMinute`, `form.timeToCompleteMinutes`, `form.timeLimitMinute`, `form.timeLimitMinutes`, `form.timeLimitHour`, `form.timeLimitHours`, `form.timeLeft`, `form.timeLeftFive`, `form.timeLeftOne`, `form.timeUpSent`, `form.firstAnswerKept`, `form.firstAnswerCheck`, `form.sendMyAnswer`, `form.draftPreview`, `form.draftPreviewSent`, `forms.*` (server refusals)

## Prove it live

Open a form page: its button reads Send my request, and an empty required question shows Please answer this question.
