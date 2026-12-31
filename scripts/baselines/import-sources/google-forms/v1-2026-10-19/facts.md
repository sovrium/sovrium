# Google Forms API v1 as a forms import source, snapshot 2026-10-19

Retrieved 2026-10-19. Primary sources: the Forms API v1 REST reference
(https://developers.google.com/workspace/forms/api/reference/rest), its usage-limits page, Google's
API error model (AIP-193) and the Drive API v3 reference for downloading uploaded files. Google
publishes no full example of a `Form` or a `responses.list` body, so both samples are synthetic and
follow the reference field by field.

## a. Endpoints and auth

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| a1 | `GET https://forms.googleapis.com/v1/forms/{formId}` returns a `Form`; empty request body | VERIFIED | https://developers.google.com/workspace/forms/api/reference/rest/v1/forms/get |
| a2 | forms.get accepts any one of the scopes `drive`, `drive.file`, `drive.readonly`, `forms.body`, `forms.body.readonly` | VERIFIED | https://developers.google.com/workspace/forms/api/reference/rest/v1/forms/get |
| a3 | `GET https://forms.googleapis.com/v1/forms/{formId}/responses` lists responses; scopes `drive`, `drive.file` or `forms.responses.readonly` (`drive.readonly` is NOT listed) | VERIFIED | https://developers.google.com/workspace/forms/api/reference/rest/v1/forms.responses/list |
| a3b | A form with no response answers `forms.responses.list` with an EMPTY OBJECT `{}`: no `responses` key, no `nextPageToken` | VERIFIED | `samples/responses-empty.real.json` (captured 2026-10-20) |
| a4 | Auth is an OAuth 2.0 access token, `Authorization: Bearer <token>`; no other header is required | VERIFIED | https://developers.google.com/workspace/forms/api/reference/rest/v1/forms/get (OAuth scopes); standard Google REST |
| a5 | The least-privilege read set for the import is `forms.body.readonly` + `forms.responses.readonly`, plus `drive.readonly` only when file uploads must be downloaded (a6) | VERIFIED | computed from a2, a3, a6 (https://developers.google.com/workspace/forms/api/reference/rest/v1/forms.responses/list) |
| a6 | Uploaded files are Drive files: download with `GET https://www.googleapis.com/drive/v3/files/{fileId}?alt=media`, which needs a Drive scope (`drive.readonly` among others) | VERIFIED | https://developers.google.com/workspace/drive/api/reference/rest/v3/files/get |

## b. The Form resource

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| b1 | `Form` has `formId`, `info` (`title`, `documentTitle`, `description`), `settings`, `items[]`, `revisionId`, `responderUri`, `linkedSheetId`, `publishSettings.publishState` (`isPublished`, `isAcceptingResponses`) | VERIFIED | https://developers.google.com/workspace/forms/api/reference/rest/v1/forms |
| b1b | Live: an UNPUBLISHED form (2026 publishing model) reads `publishSettings: { publishState: {} }`; `info.documentTitle` is the Drive file name and can differ from `info.title`; an option with no branch omits `goToAction` | VERIFIED | `samples/form.real.json` (captured 2026-10-20) |
| b2 | `settings` holds `quizSettings.isQuiz` and `emailCollectionType` (`EMAIL_COLLECTION_TYPE_UNSPECIFIED`, `DO_NOT_COLLECT`, `VERIFIED`, `RESPONDER_INPUT`) | VERIFIED | https://developers.google.com/workspace/forms/api/reference/rest/v1/forms |
| b3 | `Item` has `itemId`, `title`, `description` and exactly one kind: `questionItem`, `questionGroupItem`, `pageBreakItem`, `textItem`, `imageItem`, `videoItem` | VERIFIED | https://developers.google.com/workspace/forms/api/reference/rest/v1/forms |
| b4 | `Question` has `questionId`, `required`, `grading` and one kind: `choiceQuestion`, `textQuestion`, `scaleQuestion`, `dateQuestion`, `timeQuestion`, `fileUploadQuestion`, `rowQuestion`, `ratingQuestion` | VERIFIED | https://developers.google.com/workspace/forms/api/reference/rest/v1/forms |
| b5 | `choiceQuestion.type` is `RADIO`, `CHECKBOX` or `DROP_DOWN`; `options[]` carry `value`, `image`, `isOther`; `shuffle` | VERIFIED | https://developers.google.com/workspace/forms/api/reference/rest/v1/forms |
| b6 | `textQuestion.paragraph` (bool); `scaleQuestion` `low`, `high`, `lowLabel`, `highLabel`; `dateQuestion` `includeTime`, `includeYear` (default month + day only); `timeQuestion.duration` (elapsed time vs time of day) | VERIFIED | https://developers.google.com/workspace/forms/api/reference/rest/v1/forms |
| b7 | `fileUploadQuestion` `folderId`, `types[]` (`ANY`, `DOCUMENT`, `PRESENTATION`, `SPREADSHEET`, `DRAWING`, `PDF`, `IMAGE`, `VIDEO`, `AUDIO`), `maxFiles`, `maxFileSize` (int64 as string); the API cannot create one | VERIFIED | https://developers.google.com/workspace/forms/api/reference/rest/v1/forms |
| b8 | `ratingQuestion` `ratingScaleLevel`, `iconType` (`STAR`, `HEART`, `THUMB_UP`) | VERIFIED | https://developers.google.com/workspace/forms/api/reference/rest/v1/forms |
| b9 | Grids are `questionGroupItem` with `questions[]` (each a `rowQuestion` with `title`) and `grid.columns` (a ChoiceQuestion) plus `shuffleQuestions` | VERIFIED | https://developers.google.com/workspace/forms/api/reference/rest/v1/forms |
| b10 | `pageBreakItem`, and `textItem`, have NO fields: a section is just the item's `title` and `description` | VERIFIED | https://developers.google.com/workspace/forms/api/reference/rest/v1/forms (PageBreakItem "This type has no fields") |

## c. Branching (the matrix row "go to section becomes visibleWhen")

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| c1 | Branching is per OPTION of a choice question: `goToSectionId` (the item id of the target section header) or `goToAction` (`NEXT_SECTION`, `RESTART_FORM`, `SUBMIT_FORM`) | VERIFIED | https://developers.google.com/workspace/forms/api/reference/rest/v1/forms (Option) |
| c1b | A real branched RADIO question carries `goToAction: "NEXT_SECTION"` on one option and `"SUBMIT_FORM"` on another; the section is a `pageBreakItem: {}` whose `title` is the section name | VERIFIED | `samples/form.real.json` |
| c2 | The reference says option navigation applies to `RADIO` and `SELECT`; the enum has `DROP_DOWN`, not `SELECT` (doc inconsistency; treat `DROP_DOWN` as allowed, `CHECKBOX` as not) | VERIFIED | https://developers.google.com/workspace/forms/api/reference/rest/v1/forms |
| c3 | Branching options and `isOther` are not allowed inside a `questionGroupItem` | VERIFIED | https://developers.google.com/workspace/forms/api/reference/rest/v1/forms |
| c4 | The section-level "After section N, go to section X" setting is readable through the API | DISPROVED | https://developers.google.com/workspace/forms/api/reference/rest/v1/forms : `pageBreakItem` has no fields (b10); no other field carries it. A form relying on it imports with sections in document order, and the report says so |
| c5 | Mapping: a section reached only via `goToSectionId` from options of question Q becomes `visibleWhen: Q in {those options}`; `SUBMIT_FORM` ends the form; `RESTART_FORM` has no Sovrium equivalent and is reported | VERIFIED | derived from c1 (https://developers.google.com/workspace/forms/api/reference/rest/v1/forms); Sovrium-side design, not a vendor fact |

## d. Quiz and grading

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| d1 | `grading` has `pointValue`, `correctAnswers.answers[].value`, `whenRight`, `whenWrong`, `generalFeedback`; `whenRight` and `whenWrong` only on choice questions with correct answers | VERIFIED | https://developers.google.com/workspace/forms/api/reference/rest/v1/forms |
| d2 | A response carries `totalScore` (graded quizzes) and per-answer `grade` (`score`, `correct`, `feedback`) | VERIFIED | https://developers.google.com/workspace/forms/api/reference/rest/v1/forms.responses |
| d3 | Sovrium has no quiz grading: grading is reported, scores import as plain number columns | VERIFIED | samples/form.synthetic.json (item 1a2b3c22); the plan source matrix says "quiz grading is reported" |

## e. Responses and pagination

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| e1 | `responses.list` query params: `filter`, `pageSize`, `pageToken`; response `responses[]` and `nextPageToken` ("If set, there are more responses"), absent on the last page | VERIFIED | https://developers.google.com/workspace/forms/api/reference/rest/v1/forms.responses/list |
| e2 | `pageSize` unspecified or 0 returns at most 5000 responses; no larger maximum is stated | VERIFIED | https://developers.google.com/workspace/forms/api/reference/rest/v1/forms.responses/list |
| e3 | `filter` supports only `timestamp > N` and `timestamp >= N`, N in RFC 3339 UTC "Zulu"; a `pageToken` request must repeat the same filter | VERIFIED | https://developers.google.com/workspace/forms/api/reference/rest/v1/forms.responses/list |
| e4 | `FormResponse`: `formId`, `responseId`, `createTime`, `lastSubmittedTime`, `respondentEmail`, `answers` (map keyed by questionId), `totalScore` | VERIFIED | https://developers.google.com/workspace/forms/api/reference/rest/v1/forms.responses |
| e5 | `Answer`: `questionId`, `grade`, and one of `textAnswers.answers[].value` or `fileUploadAnswers.answers[]` (`fileId`, `fileName`, `mimeType`) | VERIFIED | https://developers.google.com/workspace/forms/api/reference/rest/v1/forms.responses |
| e6 | Value formats: radio or dropdown one string; checkbox one entry per option; scale the number as a string; date `MM-DD`, `YYYY-MM-DD`, `MM-DD HH:MM` or `YYYY-MM-DD HH:MM`; time `HH:MM` (time or duration); each grid row is its own Answer | VERIFIED | https://developers.google.com/workspace/forms/api/reference/rest/v1/forms.responses |
| e7 | An "Other" checkbox or radio answer arrives as the free text in `textAnswers` (no marker that it was "Other") | UNVERIFIED | https://developers.google.com/workspace/forms/api/reference/rest/v1/forms.responses does not state it; the adapter treats a value outside the option list as Other |
| e8 | A rating answer is the selected level as a string | UNVERIFIED | https://developers.google.com/workspace/forms/api/reference/rest/v1/forms.responses (its value list does not mention rating questions) |

## f. Quotas and the 429

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| f1 | Read requests: 975 per minute per project, 390 per minute per user per project, unlimited per day | VERIFIED | https://developers.google.com/workspace/forms/api/limits |
| f2 | Expensive reads (`forms.responses.list`): 450 per minute per project, 180 per minute per user per project | VERIFIED | https://developers.google.com/workspace/forms/api/limits |
| f3 | Over quota the API returns HTTP 429 "Too many requests"; the client retries with truncated exponential backoff (min(2^n s + up to 1000 ms, max 32 or 64 s)) | VERIFIED | https://developers.google.com/workspace/forms/api/limits |
| f4 | The error body follows Google's model `{"error":{"code":429,"message":"...","status":"RESOURCE_EXHAUSTED"}}` | VERIFIED | https://google.aip.dev/193 |
| f5 | A `Retry-After` header on Forms 429s | UNVERIFIED | https://developers.google.com/workspace/forms/api/limits does not mention one; the fake sends none and the client backs off itself |

## g. Files

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| g1 | Uploaded files are referenced by Drive `fileId`, never by URL, so nothing expires; access depends on the token's Drive scope and the file's sharing | VERIFIED | https://developers.google.com/workspace/forms/api/reference/rest/v1/forms.responses; https://developers.google.com/workspace/drive/api/reference/rest/v3/files/get |
| g2 | File-upload questions require respondents to sign in to Google | UNVERIFIED | not stated in https://developers.google.com/workspace/forms/api/reference/rest/v1/forms ; known from the Forms UI only |

## Verdict for the plan

Feasible as planned. `forms.get` + `forms.responses.list` give the whole definition and every
response, with token pagination of up to 5000 per page and generous per-minute quotas (f1, f2).
Sections map to `steps`; per-option `goToSectionId` maps to `visibleWhen` (c5), but the
section-level "after this section go to" jump is not in the API at all (c4, DISPROVED) and must be
reported. `RESTART_FORM` and quiz grading are reported, not converted. Downloading file-upload
answers needs an extra Drive scope (a6); request it only when the form has a `fileUploadQuestion`,
so the default consent screen stays read-only on Forms. Nothing to cut.
