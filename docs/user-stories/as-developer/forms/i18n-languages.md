# A Form's Own Words in Forty-Two Languages

> **Feature Area**: Forms - Internationalization
> **Schema**: none new: `src/domain/models/app/languages/form-words.ts` (the shipped words, data in the binary), `app.languages` (the page's language)
> **Decision**: DEC-1522 and its Amendment A1.

---

## US-FORMS-I18N-LANGUAGES: A Form Speaks Its Reader's Language Without the Author Rewording It

**As a** developer,
**I want to** serve a form in German, Arabic or Japanese and have its buttons, progress line and refusals read in that language,
**so that** I write only my own questions in each language, not the engine's words around them.

### Behaviour

[DEC-1522](../../decisions.md). A German studio, a Madrid clinic or a Cairo school writes its form's questions in its own language through `$t:` keys, as any app can. The engine's own words around them (Submit, Next, Step 1 of 2, a refusal, the closed page) ship in forty-two languages, so the author has none of them to write.

- **The form words** are every catalogue entry under `form.` and `forms.`, the date picker's, the signature pad's, `dialog.cancel` and `toast.dismiss`: everything a hosted form, a form placed with `formRef`, its closed page, its refusals and its mails draw.
- **Forty-two languages** (DEC-1522 A1): English, French and forty more, four of them right to left (Arabic, Hebrew, Persian, Urdu); the list is in DEC-1522 A1. Each word exists in each, with the placeholders of its English sentence (unit contract over the catalogue). Irish, Swahili, Filipino and Icelandic are **held for review**: their words stay in the repository marked `reviewed: false`, and a page in one of them reads the app's fallback words, the notice naming it (LANGUAGES-007).
- **Which words a tag reads**: the table of DEC-1522 A1 point 4. Traditional Chinese (`zh-TW`, `zh-HK`, `zh-Hant`) and Latin-script Serbian (`sr-Latn`) ship nothing and read the fallback; every Portuguese locale reads the shipped Portuguese, of Brazilian usage.
- **Every future form word ships in every shipped language** in the commit that adds it, never in English: a language whose word cannot be written and reviewed in that commit is marked `reviewed: false`, leaves the shipped set, and the count the manual states falls with it.
- **The page's language picks them**, as it picks the `$t:` keys; an override under `sovrium.<key>` in that language wins (LANGUAGES-005).
- **Another language** falls back to the app's fallback language word by word, and `sovrium validate` and `start` print one `form-words-fallback` notice per such language, naming the count of words the app has not written there (LANGUAGES-006). A notice, never a refusal.
- **Counts** are never given a wrong plural: a language with more plural forms than one and other gets a count-neutral wording.
- **Right to left**: an Arabic, Hebrew, Persian or Urdu page declared `direction: rtl` mirrors every form part (LANGUAGES-003).
- **One language per page**: a form page carries its own language's words only, so its script is no heavier (LANGUAGES-001).

**Doubts for native review** (shipped; a reviewer reads the whole file): Hebrew (`form-words-he.ts`), Romanian (`-ro`), Hindi (`-hi`), Bengali (`-bn`), Arabic (`-ar`), Estonian (`-et`), Hungarian (`-hu`), Latvian (`-lv`), Malay (`-ms`), Czech (`-cs`), Slovak (`-sk`). Held, reviewed throughout before they ship: Irish (`-ga`), Swahili (`-sw`), Filipino (`-tl`), Icelandic (`-is`).

**How a review turns a held language on** (DEC-1522 A1 point 1): once a native speaker has read the whole file and its words are corrected, one commit moves the language from `HELD_FORM_WORDS` (`reviewed: false`) into the shipped set in `form-words.ts` and raises the stated count everywhere it is printed (the forty-two of `forms-overview.docs.md`, `languages.docs.md` and the 0.48 bullet of `upgrade-rollback.md`, and this story's title), so the product never states a number it does not ship. A review of a doubt in a shipped language corrects the words and leaves the count alone.

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                                                                                                                       | Status |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-LANGUAGES-001        | On a German app, a two-step form reads « Weiter », « Zurück », « Schritt 1 von 2 » in a line named « Fortschritt », « Absenden » and « Mit * markierte Felder sind Pflichtfelder », no English form word is left, and the same form served in English loads no German form word | ✅     |
| APP-FORMS-LANGUAGES-002        | The server refuses an empty required field in German (« Vorname ist ein Pflichtfeld ») and in Spanish (« El campo Nombre es obligatorio »), in the language the form was served in, naming the field by its label                                                               | ✅     |
| APP-FORMS-LANGUAGES-003        | An Arabic form declared right to left reads « التالي », « السابق », « إرسال » and « الخطوة 1 من 2 », its way back at the right of its submit, and a Hebrew one reads « שליחה »                                                                                                  | ✅     |
| APP-FORMS-LANGUAGES-004        | Each of the forty languages shipped beside English and French draws a form whose submit is not « Submit » and whose server refusal of an empty required field is not English, the page carrying that language's code                                                            | ✅     |
| APP-FORMS-LANGUAGES-005        | An override under `sovrium.form.next` in German rewords the way on (« Fortfahren ») while the shipped German words stay for the rest                                                                                                                                            | ✅     |
| APP-FORMS-LANGUAGES-006        | A form served in a language the engine does not ship reads its words in the app's fallback language, and `sovrium validate` prints one `form-words-fallback` notice naming that language, the fallback and the count of words left, and none for a shipped language             | ✅     |
| APP-FORMS-LANGUAGES-007        | A language held for review (Irish) and a Traditional-Chinese locale (`zh` declared `zh-TW`) read the app's fallback words and are each named by a `form-words-fallback` notice, while a European-Portuguese locale (`pt-PT`) reads the shipped Portuguese and earns no notice   | ✅     |
| APP-FORMS-LANGUAGES-REGRESSION | A baking school serves its forms in German, Spanish, Arabic and Hebrew, and every shipped language words its submit and refusal                                                                                                                                                 | ✅     |

### Out of Scope

- Translating an app's own content for it.
- The console's words.
- Traditional Chinese, Serbian in Latin script, and the four languages held for review, until their words are written and reviewed.

### Implementation References

- **Words**: `src/domain/models/app/languages/form-words.ts` (`SHIPPED_FORM_WORDS`, `formWordLanguageOf`, `shipsFormWords`) and one `form-words-<code>.ts` per language
- **Resolution**: `src/domain/models/app/languages/translation-resolver.ts` (`builtInInLanguage`, `formWordInFallbackLanguages`)
- **Notice**: `src/domain/models/app/languages/engine-key-prefix-validation.ts` (`form-words-fallback`)
- **Decision**: [DEC-1522](../../decisions.md) and its Amendment A1
- **E2E Spec**: `specs/forms/i18n-languages.spec.ts`
- **Related**: [i18n.md](./i18n.md), the `$t:` resolution and every refusal keyed

---

## Coverage Summary

| User Story              | Title                                                               | Spec Count | Status   |
| ----------------------- | ------------------------------------------------------------------- | ---------- | -------- |
| US-FORMS-I18N-LANGUAGES | A Form Speaks Its Reader's Language Without the Author Rewording It | 7          | Complete |
| **Total**               |                                                                     | **7**      |          |
