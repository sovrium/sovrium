# Internationalization — The Last Built-In Words of the Data Components and the Sign-In Form

> **Feature Area**: Internationalization - Localizing the strings the interpreter renders itself (not app content)
> **Parent story**: [Interpreter UI strings](./interpreter-ui-strings.md) (`US-I18N-INTERPRETER-UI-STRINGS`); this sub-story continues the spec family of [the islands' words](./interpreter-ui-strings-islands.md) (`US-I18N-INTERPRETER-UI-STRINGS-ISLANDS`), whose acceptance table is full, from `APP-I18N-UI-STRINGS-093`
> **Schema**: `src/domain/models/app/languages/interpreter-ui-strings.ts` (the built-in catalogue this story extends; no AppSchema change)
> **E2E Specs**: `specs/internationalization/interpreter-ui-strings-remaining-words.spec.ts`

---

## Overview

This story covers the engine's words in these places:

- **The kanban column of cards with no group value**.
- **The default « Load More » of a list and of a gallery**, the button that loads their next page when the author named none. The kanban board's own button is translated (`kanban.loadMore`).
- **The month names on a chart's date axis** (`xAxis.format: date`), which follow the page's locale like every other date the engine prints.
- **The built-in sign-in, sign-up and account forms' field messages.** The sentence around the field's label follows the page language as the label does, for an empty password as for a mistyped address.

The sign-in refusal, the grid's phone menu, the description list and the comments:

- **The sign-in form's refusal of a wrong address or password.** The form says it in the page language, from the catalogue.
- **The data grid's View menu on a phone**, the one button the bottom bar folds Group by, Hide fields and Row height into: its words are the key `datatable.viewOptions`.
- **A description list's checkbox entry**, drawn « Yes » or « No » in the page's language.
- **A comments thread**: a `$t:` key in its `placeholder` resolves, and its guest form's labels (« Name », « Email », « Comment »), its empty state (« No comments yet ») and its section's accessible name (« Comments ») follow the page language.

The refusals, names and placeholders around a record:

- **The guest comment form's own refusals**, « Name is required », « Email is required » and « Comment is required », drawn by the form's script.
- **A checkbox cell's accessible name in the data grid**, « Yes » or « No » in the page's language.
- **The empty Comments tab of a record drawer**, « No comments yet », which reads as the page component's thread does.
- **The sign-up form's refusal of an address that already holds an account**.
- **The placeholder a dialog and a record drawer draw before they mount**, « Loading... ».
- **A code block's copy button**, named « Copy » and confirming « Copied »; a `copyLabel` written inside `props` is read.
- **A data grid's column summary**, which joins its label and its value with the language's own colon: French writes a no-break space before it.
- **The empty row of a select in a crud form**, which reads `select.placeholder`, « Choisir… » in French.
- **A datetime value**, which reads one way in a data grid, a record field and a description list. The grid follows the field's `timeZone`, and `timeZone: local` reads in the reader's zone.

The words a person meets around her records ([DEC-2184](../../decisions.md)):

- **The calendar of a date box**, its month, weekdays, days and month buttons, and the empty box itself, « DD/MM/YYYY ».
- **The page of an address nobody claims**, and the page shown when the server fails.
- **A decimal**, in a grid and in a sentence.
- **Names a screen reader says**: an edit form, the button that takes away a linked record or a file, an empty people picker, an alert's close button, the hours of a calendar's week.
- **The bell of an app that writes no words for it.**

The month, the weekdays, the days and the decimal mark come from the page's locale, like the chart's months, so they follow every language. The letters of an empty date box are three words, « jour, mois, année », and come from the catalogue; their order comes from the locale. In French, the colon of « Modifier : » and « Retirer : » follows a no-break space.

Each follows the page language through the built-in strings catalogue, in French in « vous » like the rest of the app-facing catalogue, and an author can rename any of them under `sovrium.<key>`. The month names are the one exception to the catalogue: they come from the page's locale (the browser's `Intl` month names, the same source the chart's day and time axes already use), so they follow every language a page can declare, not only the two the engine ships, and they are not renamed one by one.

### Catalogue keys

| Key                        | English (exact)                         | French                                                    |
| -------------------------- | --------------------------------------- | --------------------------------------------------------- |
| `kanban.uncategorized`     | Uncategorized                           | Sans catégorie                                            |
| `list.loadMore`            | Load More                               | Charger plus                                              |
| `gallery.loadMore`         | Load More                               | Charger plus                                              |
| `auth.required`            | {label} is required                     | Le champ {label} est obligatoire                          |
| `auth.invalidEmail`        | {label} must be a valid email address   | Saisissez une adresse e-mail valide dans le champ {label} |
| `auth.invalidCredentials`  | Invalid email or password               | Adresse e-mail ou mot de passe incorrect                  |
| `datatable.viewOptions`    | View                                    | Affichage                                                 |
| `checkbox.yes`             | Yes                                     | Oui                                                       |
| `checkbox.no`              | No                                      | Non                                                       |
| `comments.guestName`       | Name                                    | Nom                                                       |
| `comments.guestEmail`      | Email                                   | E-mail                                                    |
| `comments.guestComment`    | Comment                                 | Commentaire                                               |
| `comments.noComments`      | No comments yet                         | Aucun commentaire pour le moment                          |
| `comments.sectionLabel`    | Comments                                | Commentaires                                              |
| `auth.userExists`          | User already exists. Use another email. | Un compte existe déjà avec cette adresse e-mail           |
| `overlay.loading`          | Loading...                              | Chargement…                                               |
| `code.copy`                | Copy                                    | Copier                                                    |
| `code.copied`              | Copied                                  | Copié                                                     |
| `page.notFound`            | Page not found                          | Page introuvable                                          |
| `page.notFoundTitle`       | 404 - Not Found                         | 404 - Page introuvable                                    |
| `page.serverError`         | Internal Server Error                   | Erreur interne du serveur                                 |
| `page.serverErrorTitle`    | 500 - Internal Server Error             | 500 - Erreur interne du serveur                           |
| `page.backHome`            | Go back home                            | Retour à l’accueil                                        |
| `form.editNamed`           | Edit {label}                            | Modifier : {label}                                        |
| `fileUpload.removeNamed`   | Remove {name}                           | Retirer : {name}                                          |
| `picker.nobody`            | {label}, nobody                         | {label}, personne                                         |
| `datePicker.previousMonth` | Go to the Previous Month                | Mois précédent                                            |
| `datePicker.nextMonth`     | Go to the Next Month                    | Mois suivant                                              |
| `datePicker.dayLetters`    | DD MM YYYY                              | JJ MM AAAA                                                |
| `bell.label`               | Notifications                           | Notifications                                             |
| `bell.empty`               | No notifications                        | Aucune notification                                       |
| `bell.markAllRead`         | Mark all read                           | Tout marquer comme lu                                     |

`{label}` is the field's label, already in the page language. The French of `auth.required` is the wording `form.requiredNamed` gives every other form, so a French app says one sentence for an empty required field wherever it is; it is a key of its own so an author can reword the account forms without rewording every form. `auth.invalidCredentials` replaces the server's sentence only when the server names the refusal `INVALID_EMAIL_OR_PASSWORD`; the API itself keeps answering its English `message`, as it does for a hosted form's refusals. `checkbox.yes` and `checkbox.no` are the words a description list draws for a checkbox field, and the accessible name of a checkbox cell in a data grid. The guest comment form's refusals reuse `form.requiredNamed`, filled with the guest form's own label, so they read « Le champ Nom est obligatoire » as any other form's would. `auth.userExists` replaces the server's sentence only when the server names the refusal `USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL`. `code.copy` and `code.copied` are a code block's default copy button name and confirmation; a `copyLabel` and a `copiedLabel` the author writes, at the component's top level or inside its `props`, still win. A column summary's colon follows the page's punctuation: French puts a no-break space (U+00A0) before it. A crud form's select reads `select.placeholder` for its empty row unless the field sets a `placeholder`. A datetime has one spelling per page language on every surface that draws it, in the field's `timeZone` (`local` meaning the reader's browser zone) — the date's spelling comes from the page's locale, like the chart's months, and is not a catalogue key. A comments thread's `emptyText`, when the author sets one, still wins over `comments.noComments`. The kanban column's `data-column` and a swimlane's `data-swimlane` keep `Uncategorized` as their value: they name the bucket, not the words drawn for it.

---

## US-I18N-INTERPRETER-UI-STRINGS-REMAINING-WORDS: The last built-in words of the data components and the sign-in form follow the page language

**As a** developer building an app in French,
**I want to** have the kanban column of cards with no group value, the Load More of a list and of a gallery, the months on a chart's date axis and the messages of the built-in sign-in form read in the page's language,
**so that** a French reader never meets an English engine word on a page I built in French, starting with the sign-in page.

### Configuration

```yaml
# A French app: the board's unstaged column and the sign-in form's messages
# read French, and the author renames the column under the engine's prefix.
name: atelier-lumen
auth:
  strategies:
    - type: emailAndPassword
languages:
  default: fr
  supported:
    - { code: fr, locale: fr-FR, label: Français }
  translations:
    fr:
      sovrium.kanban.uncategorized: À trier
tables:
  - id: 1
    name: chantiers
    permissions:
      read: all
    fields:
      - { id: 1, name: titre, type: single-line-text }
      - {
          id: 2,
          name: etape,
          type: single-select,
          options: [{ value: a-faire }, { value: en-cours }],
        }
pages:
  - name: tableau
    path: /tableau
    components:
      - type: kanban
        dataSource: { table: chantiers }
        kanbanGroupBy: { field: etape }
        card:
          children:
            - { type: text, element: h3, content: $record.titre }
  - name: connexion
    path: /connexion
    components:
      - type: form
        props: { id: sign-in }
        action: { type: auth, method: login, strategy: email }
```

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                                                                                  | Status |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-I18N-UI-STRINGS-093           | On a French page, the kanban column of cards with no group value is headed « Sans catégorie », and the control a list and a gallery draw to load their next page (a list's link, a gallery's button) reads, and is named, « Charger plus » | ✅     |
| APP-I18N-UI-STRINGS-094           | On a French page, a chart's date axis names its months in French, « janv. 2026 », « févr. 2026 », « mars 2026 », and none of « Jan 2026 », « Feb 2026 », « Mar 2026 » is left                                                              | ✅     |
| APP-I18N-UI-STRINGS-095           | On a French page, the sign-in form says an empty field is required wholly in French, « Le champ Mot de passe est obligatoire », and a mistyped address « Saisissez une adresse e-mail valide dans le champ E-mail », never half in English | ✅     |
| APP-I18N-UI-STRINGS-096           | An author renames the kanban's unstaged column, a list's and a gallery's Load More and the sign-in form's required message under `sovrium.<key>`, the field's label filled into the message                                                | ✅     |
| APP-I18N-UI-STRINGS-097           | On an English page, the unstaged kanban column, a list's and a gallery's Load More, the chart's months and the sign-in form's messages keep their English words exactly                                                                    | ✅     |
| APP-I18N-UI-STRINGS-098           | On a French page, the sign-in form refuses an address no account holds, or a wrong password, in French, « Adresse e-mail ou mot de passe incorrect », and the server's English sentence is not printed                                     | ✅     |
| APP-I18N-UI-STRINGS-099           | On a French page read on a phone, the data grid's bottom bar names the one menu holding Group by, Hide fields and Row height « Affichage », and the menu it opens lists them in French                                                     | ✅     |
| APP-I18N-UI-STRINGS-100           | On a French page, a description list draws a checkbox field as « Oui » when it is ticked and « Non » when it is not, never « Yes » or « No »                                                                                               | ✅     |
| APP-I18N-UI-STRINGS-101           | On a French page, a comments thread resolves a `$t:` key in its placeholder to the author's French, and its guest form's labels, its empty state and its section's name read French                                                        | ✅     |
| APP-I18N-UI-STRINGS-102           | An author renames the sign-in refusal, the grid's View menu, a checkbox's two words, the guest form's labels and the empty thread under `sovrium.<key>`                                                                                    | ✅     |
| APP-I18N-UI-STRINGS-103           | On an English page, the sign-in refusal, the grid's View menu, a checkbox's Yes and No and the comments thread keep their English words exactly, and a `$t:` placeholder resolves to the English translation                               | ✅     |
| APP-I18N-UI-STRINGS-104           | On a French page, the guest comment form refuses an empty name, address and comment in French, « Le champ Nom est obligatoire », « Le champ E-mail est obligatoire », « Le champ Commentaire est obligatoire », never « Name is required » | ✅     |
| APP-I18N-UI-STRINGS-105           | On a French page, a data grid names a ticked checkbox cell « Oui » and an unticked one « Non », never « Yes » or « No »                                                                                                                    | ✅     |
| APP-I18N-UI-STRINGS-106           | On a French page, a record drawer's Comments tab on a record nobody has commented reads « Aucun commentaire pour le moment », never « No comments yet »                                                                                    | ✅     |
| APP-I18N-UI-STRINGS-107           | On a French page, the sign-up form refuses an address that already holds an account in French, « Un compte existe déjà avec cette adresse e-mail », and the server's English sentence is not printed                                       | ✅     |
| APP-I18N-UI-STRINGS-108           | On a French page, the placeholder a dialog and a record drawer serve before they mount reads « Chargement… », never « Loading... »                                                                                                         | ✅     |
| APP-I18N-UI-STRINGS-109           | On a French page, a code block's copy button is named « Copier » and confirms « Copié », and a `copyLabel` written inside `props` renames it                                                                                               | ✅     |
| APP-I18N-UI-STRINGS-110           | On a French page, a data grid's column summary puts a no-break space before its colon, « Total : 1 200,00 € », never « Total: »                                                                                                            | ✅     |
| APP-I18N-UI-STRINGS-111           | On a French page, a select in a crud form offers « Choisir… » as its empty row, never « Select... », and an author renames it under `sovrium.select.placeholder`                                                                           | ✅     |
| APP-I18N-UI-STRINGS-112           | On a French page, a datetime reads one spelling in a data grid, a record field and a description list, at the hour of the field's `timeZone` (18:00 in Paris for 17:00 UTC)                                                                | ✅     |
| APP-I18N-UI-STRINGS-113           | A datetime field with `timeZone: local` reads in the reader's browser zone on every surface, 18:00 for a reader in Paris, never the UTC hour                                                                                               | ✅     |
| APP-I18N-UI-STRINGS-114           | On an English page, the guest form's refusals, a grid's checkbox cell, the empty Comments tab, the sign-up refusal, the overlay placeholder, the copy button, the summary colon and the crud select keep their English words exactly       | ✅     |
| APP-I18N-UI-STRINGS-115           | A time-only reading of a datetime (`format: time`) prints the time alone in a data grid, a record field and a description list, on the clock the field's `timeFormat` names (18:00, or 6:00 PM) at its `timeZone`                          | ✅     |
| APP-I18N-UI-STRINGS-116           | On a French page, an awaited automation button whose run outlasts the request budget reads « Lancé. La suite se poursuit en arrière-plan. », never the English sentence, and an author renames it under its key                            | ✅     |
| APP-I18N-UI-STRINGS-118           | On a French page, the calendar a record panel’s date box opens reads « octobre 2025 » and « lun. », names a day « mardi 14 octobre 2025 », and names its two month buttons « Mois précédent » and « Mois suivant »                         | ✅     |
| APP-I18N-UI-STRINGS-119           | On a French page, an empty date box shows « JJ/MM/AAAA », in a record panel and in a form                                                                                                                                                  | ✅     |
| APP-I18N-UI-STRINGS-120           | An address nobody claims is answered in the reader’s language, « Page introuvable » and « Retour à l’accueil », its title and its declared language included; the page shown when the server fails follows the same rule                   | ✅     |
| APP-I18N-UI-STRINGS-121           | On a French page, a calendar’s week view names its row of hours « Horaires », never « Timed »                                                                                                                                              | ✅     |
| APP-I18N-UI-STRINGS-122           | On a French page, a decimal is written with a comma in a grid and in a sentence, its digits as stored and no thousands grouped                                                                                                             | ✅     |
| APP-I18N-UI-STRINGS-123           | On a French page, an edit form is named « Modifier : Publication », never « Edit Publication »                                                                                                                                             | ✅     |
| APP-I18N-UI-STRINGS-124           | On a French page, the button that takes away a linked record or a file is named « Retirer : … », in a record panel, in a form and on a form’s own page                                                                                     | ✅     |
| APP-I18N-UI-STRINGS-125           | On a French page, a people picker that names nobody is named « Relecture, personne », never « nobody »                                                                                                                                     | ✅     |
| APP-I18N-UI-STRINGS-126           | On a French page, an alert’s close button is named « Fermer », and a bell that declares no words reads « Aucune notification » and « Tout marquer comme lu »                                                                               | ✅     |
| APP-I18N-UI-STRINGS-127           | An author renames the not-found page’s words, an edit form’s name and an empty bell under `sovrium.<key>`                                                                                                                                  | ✅     |
| APP-I18N-UI-STRINGS-128           | On an English page, the not-found page, a decimal, an edit form’s name, an alert, a bell, a file’s button, an empty date box and an empty people picker keep their English words exactly                                                   | ✅     |
| APP-I18N-UI-STRINGS-REGRESSION-11 | The kanban's unstaged column, the list's and gallery's Load More, the chart's months and the sign-in form's messages follow the page language, French and English, and an author renames them                                              | ⏳     |

### How the specs hold the line

Each French criterion also asserts that the English word is gone, and APP-I18N-UI-STRINGS-097 holds an English page to the exact English words, so swapping one hard-coded language for the other fails one half or the other. The chart's months are read from the axis labels the chart draws; the sign-in form's messages from the form after it is submitted empty, then with an address that has no domain, and its refusal after an address no account holds; the View menu from the grid's bottom bar on a 390 px phone; the checkbox words from two job sheets, one quote signed and one not; the thread's words from the guest form and the empty thread.

### Implementation References

- **Catalogue**: `INTERPRETER_UI_STRINGS` in `src/domain/models/app/languages/interpreter-ui-strings.ts` and its siblings (`interpreter-ui-strings-controls.ts` holds the kanban's words), resolved on the server for the page language and handed to each island pre-resolved.
- **Sites**: the kanban's unstaged bucket (`kanban/group-records.ts`, and the swimlane bucket beside it); the shared Load More default (`parts/load-more-button.tsx`), the gallery (`gallery/gallery-island.tsx`), the list island (`list/list-continuation.tsx`) and the list's server-rendered button (`src/presentation/render/registry/special-components.tsx`); the chart's date axis (`chart/chart-format.ts`, `formatAxisLabel` and its `MONTH_NAMES`, through `Intl` in the page's locale as `dayKeyLabeller` already does); and the account forms' field messages (`auth-form/auth-form-validation.ts`, `validateField`, which every built-in account form calls). Paths are under `src/presentation/islands/` unless they say otherwise.
- **Sign-in refusal, phone menu, description list, comments**: the sign-in refusal (`auth-form/auth-form-submit.ts`, and the server-resolved words the auth form island receives); the phone View menu (`data-table/view-options/session-controls.tsx`, which reads `datatable.viewOptions`); the checkbox words (`TEXT_BY_TYPE.checkbox` in `src/presentation/render/registry/description-list-field-detail.tsx`); and the comments thread (`src/presentation/render/registry/social-components.tsx`, the guest form's labels and the section's `aria-label`, and `social-components-helpers.ts`, whose `resolveCommentsFields` reads the placeholder and the empty text).
- **Refusals, names and placeholders around a record**: the guest form's refusals (`src/presentation/render/registry/guest-comment-runtime.ts`, handed the resolved words like the form's labels); the grid's checkbox cell (`data-table/scalar-cell-renderers.tsx`); the drawer's Comments tab (`src/presentation/render/props/resolve-record-drawer-generic.ts`, `commentsTab`); the sign-up refusal (`auth-form/auth-form-submit.ts`, beside the sign-in one); the overlay placeholders (`src/presentation/render/registry/island-overlay-components.tsx`, `record-bound-drawer.tsx`, `row-expand-drawer-host.tsx`); the copy button (`src/presentation/render/registry/code-block-component.tsx`, its `DEFAULT_COPY_LABEL` and `DEFAULT_COPIED_LABEL`, and `topLevelString`); the summary (`data-table/summary-format.ts`, `formatSummaryText`); the crud select (`src/presentation/render/elements/crud-form/crud-form-choice-skeletons.tsx` and `parts/crud-form/select-field.tsx`); and the datetime (`data-table/date-cells.tsx` against the record field's and description list's formatter, with `src/domain/kernel/time/zoned-datetime.ts`'s `local`). The role a signed-in reader holds has a translated reading, `$session.roleLabel`, so `$session.role` stays the role's name, which a condition compares. A time-only reading (APP-I18N-UI-STRINGS-115) is a `time` value of the shared column format, read by the grid, the record field and the description list alike; its clock is the field's own `timeFormat`, so no option of its own is added. A field on `timeZone: local` (-113) is drawn by the server with the instant and a zone marker, and re-drawn in the reader's zone when the page's scripts run.
- **Around a person's records**: the date box's calendar (`parts/date-text-calendar.tsx`, `parts/calendar-locale-text.ts`); the letters of a date box (`src/domain/kernel/format/page-date-text.ts`, `pageDatePattern`, computed in the browser by `overlays/record-drawer-date-input.tsx`); the two default pages (`src/presentation/render/page/default-page-configs.ts`); the week view (`calendar/calendar-options.ts`); decimals (`data-table/cells/typed-value-cells.tsx`, `src/domain/models/app/tables/record-text-service.ts`); the form's name (`crud-form-renderer.tsx`, `create-update-form.tsx`); the chips (`combobox-chips.tsx`, `record-picker-chrome.tsx`, `file-field.tsx`, `record-drawer-attachment-input.tsx`, `form-runtime-file-handlers.ts`); the people picker (`record-drawer-people-picker.tsx`); the alert (`alert-component.tsx`); the bell (`notification-bell-component.tsx`). No word rides in the code every page loads: the server sends it with the page.

---

## Coverage Summary

| User Story                                     | Title                                                                                        | Spec Count | Status |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------- | ---------- | ------ |
| US-I18N-INTERPRETER-UI-STRINGS-REMAINING-WORDS | The last built-in words of the data components and the sign-in form follow the page language | 35         | 🚧     |
| **Total**                                      |                                                                                              | **35**     |        |
