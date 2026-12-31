# Internationalization — Interpreter-Provided UI Strings

> **Feature Area**: Internationalization - Localizing the strings the interpreter renders itself (not app content)
> **Schema**: `src/domain/models/app/languages/translation-resolver.ts` (centralized `$t:` resolver) + `src/domain/models/app/languages/interpreter-ui-strings.ts` (the built-in catalog)
> **E2E Specs**: `specs/internationalization/interpreter-ui-strings.spec.ts`
> **Sub-story**: [The filter bar's vocabulary and the data components' error states](./interpreter-ui-strings-islands.md) (`US-I18N-INTERPRETER-UI-STRINGS-ISLANDS`) continues this family from `APP-I18N-UI-STRINGS-048`, this story's acceptance table being full

---

## Overview

> A grid draws no toolbar, no "New record" button and no create modal (DEC-610). The bare-key criteria (AC25–AC27, AC42) observe the record drawer's Save button.

Sovrium renders some UI chrome **itself**: strings the interpreter emits that are not part of the app author's page content, such as a dialog's Close, a drawer's Save or a loading state's name. Like every rendered string, they resolve against the active language ([`docs/architecture/patterns/i18n-centralized-translations.md`](../../../architecture/patterns/i18n-centralized-translations.md)).

### Intended behavior

Interpreter-provided UI strings resolve through the **centralized translation mechanism** with a **built-in default catalog**, keyed by the app's active language (`page.meta.lang` → app default). The built-in catalog ships the interpreter's own strings in **English (the default)** and **French**, so:

- an `en-US` / unset-language app shows English (`"Save"`),
- a `fr-FR` app shows French (`"Enregistrer"`),
- an app can **override or extend** any interpreter string by declaring its key under `languages.translations[<lang>]` (author translations win over the built-in catalog).

**Competitive context**: Retool, Airtable, and Baserow all localize their own UI chrome to the workspace/app locale and never leak one hard-coded language into another locale's UI. Sovrium's centralized-translation model localizes app content; the interpreter's own strings follow the same rule.

---

## US-I18N-INTERPRETER-UI-STRINGS: Interpreter UI strings localize to the app language

**As a** developer building an app in any language,
**I want to** have the interpreter's own UI chrome render in my app's language,
**so that** my users never see hard-coded French (or any single language) on a surface I built in another language.

### Configuration

```yaml
# An en-US app: the create affordance must read English, not French.
tables:
  - name: contacts
    permissions:
      read: [admin]
      create: [admin]
    fields:
      - name: email
        type: single-line-text
pages:
  - id: '1'
    name: contacts
    path: /contacts
    meta:
      lang: en-US
    components:
      - type: table
        dataSource:
          table: contacts
        columns:
          - field: email
```

```yaml
# App override: change the interpreter string via centralized translations,
# under the engine's reserved `sovrium.` prefix. `datatable.newRecord` shipped
# before the prefix, so its bare name is still read (with a deprecation notice).
languages:
  default: en-US
  translations:
    en-US:
      sovrium.datatable.newRecord: Add contact
```

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                                                                                              | Status |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-I18N-UI-STRINGS-005          | The record drawer's save button follows the app language (English on `en-US`, French on `fr-FR`), and a drawer declaring no title is named by its record rather than by a generic phrase in either language                                                            | ✅     |
| APP-I18N-UI-STRINGS-007          | The inline select-editor's commit and cancel buttons follow the app language when no `editSelect.saveLabel` is declared                                                                                                                                                | ✅     |
| APP-I18N-UI-STRINGS-008          | The destructive confirm gate's DISMISS button follows the app language on the vanilla-DOM path (text AND accessible name)                                                                                                                                              | ✅     |
| APP-I18N-UI-STRINGS-009          | An object-form gate overriding only `confirmLabel` does not render an English affirm beside a French dismiss                                                                                                                                                           | ✅     |
| APP-I18N-UI-STRINGS-010          | Declaring `languages.translations[<lang>]['confirmGate.cancel']` overrides the built-in dismissal (author translation wins)                                                                                                                                            | ✅     |
| APP-I18N-UI-STRINGS-REGRESSION   | The interpreter chrome localizes to the app language (English default, French built-in, author override)                                                                                                                                                               | ✅     |
| APP-I18N-UI-STRINGS-011          | The grid writes no English control caption at a /fr/ address, and counts its rows in French (`2 lignes`) when they fit on one page                                                                                                                                     | ✅     |
| APP-I18N-UI-STRINGS-012          | At a `/fr/` address, the pager of a grid of several pages reads French: its range summary, its page label and its Previous / Next buttons                                                                                                                              | ✅     |
| APP-I18N-UI-STRINGS-013          | At a `/fr/` address, an edit form's default submit button and its required-field message read French                                                                                                                                                                   | ✅     |
| APP-I18N-UI-STRINGS-014          | On a French app, a hosted form's default submit button, its missing-field message and its default failure message read French                                                                                                                                          | ✅     |
| APP-I18N-UI-STRINGS-015          | At a `/fr/` address, the comment composer (its label and submit button) reads French                                                                                                                                                                                   | ✅     |
| APP-I18N-UI-STRINGS-016          | At a `/fr/` address, a search box with no authored placeholder shows a French placeholder and accessible name                                                                                                                                                          | ✅     |
| APP-I18N-UI-STRINGS-017          | At a `/fr/` address, a list announces its loading and its failure in French                                                                                                                                                                                            | ✅     |
| APP-I18N-UI-STRINGS-018          | A `$t:` key in a table field's `label` heads that field's grid column in the active language, when the column declares no label of its own                                                                                                                             | ✅     |
| APP-I18N-UI-STRINGS-019          | A `$t:` key in a table field's `label` labels that field's control on an edit form in the active language                                                                                                                                                              | ✅     |
| APP-I18N-UI-STRINGS-020          | A `$t:` key in a table field's `label` names that field in a record drawer in the active language, when the drawer's record field declares no label of its own                                                                                                         | ✅     |
| APP-I18N-UI-STRINGS-021          | At the default-language address of the same bilingual app, the same engine chrome stays English                                                                                                                                                                        | ✅     |
| APP-I18N-UI-STRINGS-022          | A hosted form (`/forms/<name>`) labels each table-bound control by its column's `label`, not by the column's raw `name`                                                                                                                                                | ✅     |
| APP-I18N-UI-STRINGS-REGRESSION-3 | The engine chrome and `$t:` field labels follow the page language end-to-end                                                                                                                                                                                           | ✅     |
| APP-I18N-UI-STRINGS-023          | An author overrides an engine string by writing its key under the `sovrium.` prefix (`sovrium.form.submit` renames a hosted form's default submit)                                                                                                                     | ✅     |
| APP-I18N-UI-STRINGS-024          | An author key that shares an engine name (`form.submit`) stays the author's: it resolves in `$t:` content and does not rename the engine's button                                                                                                                      | ✅     |
| APP-I18N-UI-STRINGS-025          | A key that shipped under its bare name still renames the engine string, and sovrium validate says to prefix it                                                                                                                                                         | ✅     |
| APP-I18N-UI-STRINGS-026          | The server prints that deprecation notice exactly once when it starts                                                                                                                                                                                                  | ✅     |
| APP-I18N-UI-STRINGS-027          | A shipped key written under the sovrium. prefix wins over its bare name and earns no notice                                                                                                                                                                            | ✅     |
| APP-I18N-UI-STRINGS-028          | On a French edit form, the control that clears an optional link reads « Effacer » and is named « Effacer » followed by the field's label                                                                                                                               | ✅     |
| APP-I18N-UI-STRINGS-029          | In a French editable drawer, the control that clears an optional link reads « Effacer » and is named « Effacer » followed by the field's label                                                                                                                         | ✅     |
| APP-I18N-UI-STRINGS-030          | On a French page, the command palette's create dialog is titled, labelled and actioned in French, each control labelled by its column's label                                                                                                                          | ✅     |
| APP-I18N-UI-STRINGS-031          | On a French page, a form that runs an automation names its default submit « Envoyer »                                                                                                                                                                                  | ✅     |
| APP-I18N-UI-STRINGS-REGRESSION-4 | Engine strings are overridden under the `sovrium.` prefix, and the last English chrome follows a French page, end-to-end                                                                                                                                               | ✅     |
| APP-I18N-UI-STRINGS-032          | On a French page, the two-step enrolment screens (the scan screen's code field, key hint and Verify; the recovery codes, their confirmation and Done) are not English, and `sovrium.twoFactor.done` renames Done                                                       | ✅     |
| APP-I18N-UI-STRINGS-033          | On a French page, the passkey rename field and the add-a-passkey button are not English, and `sovrium.datatable.passkeyName` names the field                                                                                                                           | ✅     |
| APP-I18N-UI-STRINGS-REGRESSION-5 | The two-step enrolment and the passkey rename field follow a French page, end-to-end                                                                                                                                                                                   | ✅     |
| APP-I18N-UI-STRINGS-034          | On a French page, the message a password sign-in shows while a two-step code is still owed is not English, and `sovrium.twoFactor.pendingSignIn` renames it                                                                                                            | ✅     |
| APP-I18N-UI-STRINGS-035          | On a French code page with no sign-in waiting for its code, the expired notice and its link back to the sign-in page are French, and `sovrium.twoFactor.attemptExpired` renames the notice                                                                             | ✅     |
| APP-I18N-UI-STRINGS-REGRESSION-6 | The two-step sign-in message follows a French page and an author's translation, end-to-end                                                                                                                                                                             | ✅     |
| APP-I18N-UI-STRINGS-036          | On a French app, the recorder button of an attachment field reads « Enregistrer un audio » and a file of the wrong type is refused with « Type de fichier refusé : » and its type                                                                                      | ✅     |
| APP-I18N-UI-STRINGS-037          | On a French app, an empty grid bound to a table names it in French: « Aucun enregistrement dans Entrees pour l’instant »                                                                                                                                               | ✅     |
| APP-I18N-UI-STRINGS-038          | On a French app, a sign-in form labels its password « Mot de passe », submits with « Se connecter » and opens its error summary with « Corrigez les erreurs suivantes : », and `sovrium.auth.email` renames the email label                                            | ✅     |
| APP-I18N-UI-STRINGS-039          | On a French app, the file preview toolbar is named and labelled in French (« Télécharger », « Ouvrir »), and the item drawn for a file it cannot show offers its buttons in French                                                                                     | ✅     |
| APP-I18N-UI-STRINGS-040          | On a French page, a form posting to an endpoint with no `submitLabel` reads « Envoyer » at rest and « Envoi… » while it sends                                                                                                                                          | ✅     |
| APP-I18N-UI-STRINGS-041          | On an English page, the same form reads "Submit" at rest and "Sending…" while it sends, never « Envoyer »                                                                                                                                                              | ✅     |
| APP-I18N-UI-STRINGS-REGRESSION-7 | A French-only app shows no English engine word on its forms, grid, sign-in and file preview                                                                                                                                                                            | ✅     |
| APP-I18N-UI-STRINGS-042          | An override of the retired `sovrium.filePreview.cannotShow` key still validates, and both `sovrium validate` and the server, once at start, print a notice that names the key as retired and says it changes nothing                                                   | ✅     |
| APP-I18N-UI-STRINGS-REGRESSION-8 | An override of a retired engine key is reported, never refused, until the key is removed                                                                                                                                                                               | ✅     |
| APP-I18N-UI-STRINGS-043          | On a French page, the grid names its select-all and row checkboxes « Sélectionner toutes les lignes » and « Sélectionner la ligne N », and its sort control's title reads « Trier par ordre croissant », then « Trier par ordre décroissant », then « Retirer le tri » | ✅     |
| APP-I18N-UI-STRINGS-044          | On a French page, the filter bar's add button and its popover read « Ajouter un filtre », and the remove button of an applied condition is named « Retirer le filtre {field} »                                                                                         | ✅     |
| APP-I18N-UI-STRINGS-045          | On a French page, the breadcrumb is a navigation landmark named « Fil d’Ariane », and the theme toggle is named « Changer de thème »                                                                                                                                   | ✅     |
| APP-I18N-UI-STRINGS-046          | On a French page, a KPI still loading announces its status as « Chargement de l’indicateur… »                                                                                                                                                                          | ✅     |
| APP-I18N-UI-STRINGS-047          | On an English page, the grid's checkboxes and sort title, the filter bar's add button, the breadcrumb and the theme toggle keep their English names word for word                                                                                                      | ✅     |
| APP-I18N-UI-STRINGS-REGRESSION-9 | The grid, its filter bar, the breadcrumb, the theme toggle and a loading KPI follow the page language, French and English                                                                                                                                              | ✅     |

### The engine chrome the catalogue covers (AC11..AC17, AC21)

**One mechanism.** Every string below resolves through the server catalogue
(`INTERPRETER_UI_STRINGS`, resolved by `resolveInterpreterString`), so an author can override
any of them with `languages.translations[<lang>][<key>]` as AC3 and AC10 allow. Strings
rendered inside a hydrated island reach it pre-resolved, as island props or as a
resolved-strings map; strings built by a vanilla-DOM runtime (`form-runtime.tsx`) read them
from a server-stamped attribute (as AC8 does), and the command palette island reads them from
its server-stamped config block (`command-palette-component.tsx`).

The specs read the app at its `/fr/` address — the page pins nothing French,
the URL names the language — and AC21 is the English control on the same app.

#### Catalogue — the source of truth for the wording

`{…}` is an interpolated value. French follows the existing catalogue's voice
(« Enregistrer », « Annuler », « Nouvel enregistrement ») and `QUERY_CAPTIONS`:
infinitive verbs on controls, sentence case, typographic ellipsis, a
non-breaking space before `:` and `?`.

| Key                                  | English (default)                             | French                                                  | Site                                                                                                                                                                                                |
| ------------------------------------ | --------------------------------------------- | ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `datatable.import`                   | Import                                        | Importer                                                | `toolbar/query-controls.tsx`                                                                                                                                                                        |
| `datatable.filter`                   | Filter                                        | Filtrer                                                 | idem                                                                                                                                                                                                |
| `datatable.sort`                     | Sort                                          | Trier                                                   | idem                                                                                                                                                                                                |
| `datatable.columns`                  | Columns                                       | Colonnes                                                | `toolbar/display-controls.tsx`                                                                                                                                                                      |
| `datatable.export`                   | Export                                        | Exporter                                                | `toolbar/export-controls.tsx`                                                                                                                                                                       |
| `datatable.exportSelected`           | Export selected                               | Exporter la sélection                                   | idem                                                                                                                                                                                                |
| `datatable.refresh`                  | Refresh                                       | Actualiser                                              | `toolbar/display-controls.tsx`                                                                                                                                                                      |
| `datatable.density`                  | Density                                       | Densité                                                 | `density-menu.tsx`                                                                                                                                                                                  |
| `datatable.group`                    | Group                                         | Regrouper                                               | `group-menu.tsx`                                                                                                                                                                                    |
| `datatable.groupNone`                | None                                          | Aucun                                                   | idem                                                                                                                                                                                                |
| `datatable.settings`                 | Settings                                      | Paramètres                                              | `settings-dialog.tsx`                                                                                                                                                                               |
| `datatable.saveView`                 | Save view                                     | Enregistrer la vue                                      | `toolbar/views-controls.tsx`, `save-view-dialog.tsx`                                                                                                                                                |
| `datatable.views`                    | Views                                         | Vues                                                    | `toolbar/views-controls.tsx`                                                                                                                                                                        |
| `datatable.viewGrid`                 | Grid                                          | Grille                                                  | view switcher                                                                                                                                                                                       |
| `datatable.viewCalendar`             | Calendar                                      | Calendrier                                              | view switcher                                                                                                                                                                                       |
| `datatable.addRow`                   | New row                                       | Nouvelle ligne                                          | `data-table/add-row.tsx` (the `+ ` prefix stays)                                                                                                                                                    |
| `datatable.search`                   | Search...                                     | Rechercher…                                             | `toolbar/search-toolbar.tsx` (placeholder)                                                                                                                                                          |
| `datatable.searchLabel`              | Search                                        | Rechercher                                              | idem (accessible name)                                                                                                                                                                              |
| `datatable.rowEditNoOptions`         | No {label} to choose from                     | Aucun choix disponible pour {label}                     | `data-table/edit-select-editor.tsx` (a row action's inline select editor whose options resolved to none; `{label}` is the editor's own label)                                                       |
| `datatable.rowEditUnreadable`        | The current {label} could not be read         | Impossible de lire la valeur actuelle de {label}        | `data-table/edit-select-editor.tsx` (a `multiple` row editor on a row whose list the server could not read; no preset and no save)                                                                  |
| `datatable.pagination.range`         | {from}–{to} of {total}                        | {from}–{to} sur {total}                                 | `pagination.tsx`                                                                                                                                                                                    |
| `datatable.pagination.empty`         | No results                                    | Aucun résultat                                          | idem                                                                                                                                                                                                |
| `datatable.pagination.page`          | Page {page} of {count}                        | Page {page} sur {count}                                 | idem                                                                                                                                                                                                |
| `datatable.pagination.previous`      | Previous                                      | Précédent                                               | idem                                                                                                                                                                                                |
| `datatable.pagination.previousLabel` | Previous page                                 | Page précédente                                         | idem (accessible name)                                                                                                                                                                              |
| `datatable.pagination.next`          | Next                                          | Suivant                                                 | idem                                                                                                                                                                                                |
| `datatable.pagination.nextLabel`     | Next page                                     | Page suivante                                           | idem (accessible name)                                                                                                                                                                              |
| `datatable.pagination.pageSize`      | {size} / page                                 | {size} / page                                           | idem (the select's option)                                                                                                                                                                          |
| `datatable.pagination.pageSizeLabel` | Page size                                     | Lignes par page                                         | idem (accessible name)                                                                                                                                                                              |
| `form.create`                        | Create                                        | Créer                                                   | `crud-form-island/create-update-form.tsx`, `wizard-form.tsx`, `crud-form-renderer.tsx`, `command-create-dialog.tsx`                                                                                 |
| `form.update`                        | Update                                        | Mettre à jour                                           | `crud-form-island/create-update-form.tsx`                                                                                                                                                           |
| `form.submit`                        | Submit                                        | Envoyer                                                 | the hosted form (`/forms/<name>`) when `display.submitLabel` is not declared                                                                                                                        |
| `form.saving`                        | Saving…                                       | Enregistrement…                                         | `crud-form-island/wizard-form.tsx`, the edit form's submit and a `crud` update row action while in flight (one ellipsis character, never three dots)                                                |
| `form.sending`                       | Sending…                                      | Envoi…                                                  | a hosted form's submit, a multi-step form's Next, an endpoint form's submit and a standalone `fetch` button while in flight, when no `pendingLabel` is declared                                     |
| `form.deleting`                      | Deleting…                                     | Suppression…                                            | a `crud` delete button while in flight, when no `pendingLabel` is declared                                                                                                                          |
| `action.running`                     | Running…                                      | Exécution…                                              | an `automation` button while in flight, when no `pendingLabel` is declared                                                                                                                          |
| `form.required`                      | This field is required                        | Ce champ est obligatoire                                | `create-update-form.tsx`, `submit-pipeline.ts`, `wizard-form.tsx`                                                                                                                                   |
| `form.requiredNamed`                 | {label} is required                           | Le champ {label} est obligatoire                        | `render/forms/form-runtime-field-errors.ts`, `form-runtime-file-handlers.ts`                                                                                                                        |
| `form.submissionFailed`              | Submission failed.                            | L'envoi a échoué.                                       | `render/forms/form-runtime.tsx` (default `onError`)                                                                                                                                                 |
| `form.operationFailed`               | Operation failed                              | L'opération a échoué                                    | `crud-form-island/submit-pipeline.ts`                                                                                                                                                               |
| `comments.write`                     | Write a comment                               | Écrire un commentaire                                   | `comments/comment-thread-form.tsx` (label)                                                                                                                                                          |
| `comments.placeholder`               | Write a comment...                            | Écrire un commentaire…                                  | `render/registry/social-components-helpers.ts`                                                                                                                                                      |
| `comments.submit`                    | Submit comment                                | Publier le commentaire                                  | `comment-thread-form.tsx`, `render/registry/social-components.tsx`                                                                                                                                  |
| `comments.posting`                   | Posting…                                      | Publication…                                            | `comment-thread-form.tsx`                                                                                                                                                                           |
| `comments.empty`                     | Comment cannot be empty                       | Le commentaire ne peut pas être vide                    | idem                                                                                                                                                                                                |
| `comments.reply`                     | Reply                                         | Répondre                                                | `comment-thread-form.tsx`, `comment-thread-item.tsx`                                                                                                                                                |
| `comments.replyPlaceholder`          | Write a reply…                                | Écrire une réponse…                                     | `comment-thread-item.tsx`                                                                                                                                                                           |
| `comments.submitReply`               | Submit reply                                  | Publier la réponse                                      | `comment-thread-form.tsx`                                                                                                                                                                           |
| `comments.postingReply`              | Posting reply…                                | Publication de la réponse…                              | idem                                                                                                                                                                                                |
| `comments.replyEmpty`                | Reply cannot be empty                         | La réponse ne peut pas être vide                        | idem                                                                                                                                                                                                |
| `comments.sort`                      | Sort                                          | Trier                                                   | `comments/comment-thread-controls.tsx`                                                                                                                                                              |
| `comments.sortLabel`                 | Sort comments                                 | Trier les commentaires                                  | idem (accessible name)                                                                                                                                                                              |
| `comments.newest`                    | Newest first                                  | Plus récents d'abord                                    | idem                                                                                                                                                                                                |
| `comments.oldest`                    | Oldest first                                  | Plus anciens d'abord                                    | idem                                                                                                                                                                                                |
| `comments.mention.label`             | Mention someone                               | Mentionner quelqu'un                                    | `comments/comment-mention-listbox.tsx` (accessible name)                                                                                                                                            |
| `comments.mention.noMatches`         | No matches                                    | Aucun résultat                                          | idem                                                                                                                                                                                                |
| `comments.mention.loading`           | Searching…                                    | Recherche…                                              | idem                                                                                                                                                                                                |
| `comments.mention.loadFailed`        | Could not load people                         | Impossible de charger les personnes                     | idem                                                                                                                                                                                                |
| `comments.mention.unknownUser`       | @unknown user                                 | @utilisateur inconnu                                    | `comments/comment-mention-text.tsx`, `comment-thread-item.tsx` (edit box)                                                                                                                           |
| `search.placeholder`                 | Search...                                     | Rechercher…                                             | `search/page-search-island.tsx`, `search/search-list-island.tsx`, `render/registry/component-search-bar.tsx`, `render/elements/interactive-renderers.tsx`, `render/registry/special-components.tsx` |
| `list.loading`                       | Loading list...                               | Chargement de la liste…                                 | `list/list-island.tsx`, `render/registry/special-components.tsx` (SSR skeleton)                                                                                                                     |
| `list.loadFailed`                    | Failed to load list items: {error}            | Impossible de charger la liste : {error}                | `list/list-island.tsx`                                                                                                                                                                              |
| `rateLimit.message`                  | Too many requests. Wait a moment, then retry. | Trop de requêtes. Patientez un instant, puis réessayez. | `islands/runtime/read-failure.tsx` (the KPI, list and data-table rate-limited read notice)                                                                                                          |
| `rateLimit.retry`                    | Retry                                         | Réessayer                                               | idem                                                                                                                                                                                                |
| `recordDrawer.clearRelation`         | Clear {label}                                 | Effacer {label}                                         | the drawer's relationship picker                                                                                                                                                                    |
| `form.clear`                         | Clear                                         | Effacer                                                 | the Clear control's visible text: `parts/crud-form/layout.tsx` (edit form) and `overlays/record-drawer-link-input.tsx` (editable drawer)                                                            |
| `form.clearNamed`                    | Clear {label}                                 | Effacer {label}                                         | the edit form's Clear control, accessible name (the drawer's is `recordDrawer.clearRelation`)                                                                                                       |
| `commandPalette.createTitle`         | New {table} record                            | Nouvel enregistrement dans {table}                      | `islands/command/command-create-dialog.tsx` (the create dialog's heading and accessible name)                                                                                                       |
| `commandPalette.create`              | Create                                        | Créer                                                   | idem (submit)                                                                                                                                                                                       |
| `commandPalette.cancel`              | Cancel                                        | Annuler                                                 | idem (dismiss)                                                                                                                                                                                      |
| `commandPalette.hintNavigate`        | navigate                                      | naviguer                                                | `islands/command/command-island.tsx` (the footer hint beside ↑ ↓)                                                                                                                                   |
| `commandPalette.hintOpen`            | open                                          | ouvrir                                                  | idem (beside ↵)                                                                                                                                                                                     |
| `commandPalette.hintClose`           | close                                         | fermer                                                  | idem (beside Esc)                                                                                                                                                                                   |
| `sidebar.drawerClose`                | Close menu                                    | Fermer le menu                                          | the sidebar drawer's header close button (accessible name)                                                                                                                                          |
| `datatable.selectAll`                | Select all rows                               | Sélectionner toutes les lignes                          | `islands/data-table/island/columns.tsx` (the select-all checkbox)                                                                                                                                   |
| `datatable.selectRow`                | Select row {n}                                | Sélectionner la ligne {n}                               | idem (each row’s checkbox; `{n}` counts from 1)                                                                                                                                                     |
| `datatable.sortAscending`            | Sort ascending                                | Trier par ordre croissant                               | `islands/data-table/column-header/sort-state.ts` (the sort control’s `title`; the button’s name stays the column label)                                                                             |
| `datatable.sortDescending`           | Sort descending                               | Trier par ordre décroissant                             | idem                                                                                                                                                                                                |
| `datatable.clearSort`                | Clear sort                                    | Retirer le tri                                          | idem                                                                                                                                                                                                |
| `datatable.loadingTable`             | Loading data table...                         | Chargement du tableau…                                  | `render/registry/data-table-skeleton.tsx` (the `role="status"` name)                                                                                                                                |
| `filterBar.addFilter`                | Add filter                                    | Ajouter un filtre                                       | `islands/filter-bar/filter-bar-island.tsx` (the button and its popover’s name)                                                                                                                      |
| `filterBar.removeFilter`             | Remove {field} filter                         | Retirer le filtre {field}                               | `islands/filter-bar/filter-chip.tsx` (a condition’s remove button)                                                                                                                                  |
| `breadcrumb.label`                   | Breadcrumb                                    | Fil d’Ariane                                            | `render/registry/breadcrumb-component.tsx` (the `<nav>` landmark’s name, unless the author sets `aria-label`)                                                                                       |
| `breadcrumb.more`                    | More                                          | Plus                                                    | idem (the collapsed-trail ellipsis)                                                                                                                                                                 |
| `theme.toggle`                       | Toggle theme                                  | Changer de thème                                        | `render/registry/theme-toggle-component.tsx` (when no `label` is declared)                                                                                                                          |
| `kpi.loading`                        | Loading KPI...                                | Chargement de l’indicateur…                             | `render/registry/island-kpi-component.tsx` and `islands/kpi/kpi-skeleton.tsx`                                                                                                                       |
| `chart.loading`                      | Loading chart...                              | Chargement du graphique…                                | the chart’s server skeleton and its island loading state                                                                                                                                            |
| `calendar.loading`                   | Loading calendar...                           | Chargement du calendrier…                               | the calendar’s server skeleton and its island loading state                                                                                                                                         |
| `gallery.loading`                    | Loading gallery...                            | Chargement de la galerie…                               | the gallery’s server skeleton and its island loading state                                                                                                                                          |
| `kanban.loading`                     | Loading kanban board...                       | Chargement du tableau kanban…                           | the kanban board’s server skeleton and its island loading state                                                                                                                                     |
| `timeline.loading`                   | Loading timeline...                           | Chargement de la chronologie…                           | the timeline’s server skeleton and its island loading state                                                                                                                                         |
| `map.loading`                        | Loading map...                                | Chargement de la carte…                                 | `islands/graph/graph-island-host.tsx` and the map’s server skeleton                                                                                                                                 |
| `field.loading`                      | Loading field...                              | Chargement du champ…                                    | `render/registry/record-field-component.tsx`, `record-field-system-island.tsx`                                                                                                                      |

A `$t:` key in a table field's `label` is the other half of the same contract:
its criteria are APP-I18N-UI-STRINGS-018..020 above, and the rule is
stated with the translation system in `US-I18N-MULTI-LANGUAGE-APPS-003`.
hosted form (`/forms/<name>`) labels its controls by the field's `label`, translated or not,
as APP-I18N-UI-STRINGS-022 pins.

The table names the strings of these surfaces;
the specs assert a representative subset per surface. A
string added to one of these surfaces later belongs in this table first.

### The two-step sign-in message (AC34)

An empty grid (DEC-620) bound to a table names that table
(`datatable.noRecordsIn`, from its `labelPlural`, else its `label`, else its
name made readable), so AC37 observes « Aucun enregistrement dans Entrees pour
l’instant ». `datatable.noRecords` remains the empty message of a grid bound
to no table, such as a system source.

A password sign-in on an account with two-step on does not navigate: the form says a code is
still owed, and the page's `verifyTwoFactor` form finishes the sign-in. That sentence is
in the catalogue as **`twoFactor.pendingSignIn`**:

| Key                       | en                                                                 | fr                                                                                           |
| ------------------------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| `twoFactor.pendingSignIn` | Two-step verification is on — enter your code to finish signing in | La vérification en deux étapes est activée — saisissez votre code pour terminer la connexion |

It resolves like the enrolment's `twoFactor.*` keys: the page language picks the built-in, and
`languages.translations[<lang>]['sovrium.twoFactor.pendingSignIn']` wins over it. No key is added
to the auth action for it — the sentence is the engine's, and the translation map is how an app
renames engine words (see `docs/user-stories/decisions.md`, the two-step parity entry).

### Attachments, the empty grid, the auth form and the file preview (AC36..AC39)

The recorder button of an attachment field, the file checks under it, the empty grid, the
default labels, submit and in-flight words of an auth form, and the file preview toolbar
resolve like every engine string (the page language picks the built-in, `sovrium.<key>`
renames it). So does the navigation of a multi-step form (`US-FORMS-I18N`, APP-FORMS-322),
and the default auth emails follow the reader's language (`US-AUTH-EMAIL-TEMPLATES`,
APP-AUTH-EMAIL-016; `US-USER-MGMT-ADMIN-INVITATION-FLOW`, API-AUTH-ADMIN-INVITE-008).

| Key                              | English (default)                                                                       | French                                                             | Site                                                                                                                     |
| -------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| `form.previous` / `form.next`    | Previous / Next                                                                         | Précédent / Suivant                                                | `render/forms/form-renderer-multi-step.tsx`                                                                              |
| `form.stepOf`                    | Step {current} of {total}                                                               | Étape {current} sur {total}                                        | idem, and `form-runtime-multi-step.ts` (rewritten on each step)                                                          |
| `form.stepProgress`              | Step progress                                                                           | Progression                                                        | idem (the progress line's accessible name)                                                                               |
| `form.recordAudio`               | Record audio                                                                            | Enregistrer un audio                                               | `render/forms/form-audio-recorder.tsx`                                                                                   |
| `form.stopRecording`             | Stop recording                                                                          | Arrêter l’enregistrement                                           | `render/forms/form-runtime-audio-recorder.ts`                                                                            |
| `form.fileTypeNotAccepted`       | File type not accepted: {type}                                                          | Type de fichier refusé : {type}                                    | `render/forms/form-runtime-file-handlers.ts`                                                                             |
| `form.fileTooLarge`              | File size {size} exceeds maximum of {max}                                               | Le fichier pèse {size}, au-delà du maximum de {max}                | idem                                                                                                                     |
| `datatable.noRecordsIn`          | {table} has no records yet                                                              | Aucun enregistrement dans {table} pour l’instant                   | `islands/data-table/island/data-table-island.tsx` (a table-bound grid, no `emptyMessage`)                                |
| `datatable.noRecords`            | No records found                                                                        | Aucun enregistrement                                               | idem, for a grid bound to no table (no `emptyMessage`)                                                                   |
| `auth.email` / `auth.password`   | Email / Password                                                                        | E-mail / Mot de passe                                              | `design/auth-form-types.ts` (default fields)                                                                             |
| `auth.submit.<method>`           | Sign In, Sign Up, Log Out, Send Reset Link, …                                           | Se connecter, Créer un compte, Se déconnecter, …                   | idem (`SUBMIT_LABELS`)                                                                                                   |
| `auth.pending.<method>`          | Signing in…, Creating account…, Logging out…, …                                         | Connexion…, Création du compte…, Déconnexion…, …                   | idem (`PENDING_LABELS`; reset reads `form.sending`, new password `form.saving`)                                          |
| `auth.fixErrors`                 | Please fix the following errors:                                                        | Corrigez les erreurs suivantes :                                   | `islands/auth-form/auth-form-fields.tsx` (`AuthErrorSummary`)                                                            |
| `filePreview.toolbar`            | {name} tools                                                                            | Outils pour {name}                                                 | `render/registry/file-preview-component.tsx`                                                                             |
| `filePreview.download` / `.open` | Download / Open                                                                         | Télécharger / Ouvrir                                               | idem                                                                                                                     |
| `filePreview.zoom` / `.rotate`   | Zoom / Rotate                                                                           | Agrandir / Pivoter                                                 | idem                                                                                                                     |
| `filePreview.cannotShow`         | {name} cannot be shown here. Download it to open it.                                    | {name} ne peut pas être affiché ici. Téléchargez-le pour l’ouvrir. | **deprecated**: drawn nowhere; an override warns for one release (AC42), then the key and this row are removed           |
| `dialog.label`                   | Dialog                                                                                  | Boîte de dialogue                                                  | **retired**: drawn nowhere since every dialog is named by its `title`; an override earns the `engine-key-retired` notice |
| `email.*`                        | the default reset, verification, magic-link and invitation emails, sentence by sentence | idem, in French                                                    | `infrastructure/email/templates.ts`, `auth/better-auth/email-handlers.ts`                                                |

### The retired file-preview key (AC42)

`filePreview.cannotShow` is drawn nowhere, so an operator override of it
changes nothing. Removing a catalogue key is a user-facing removal (ADR-039 D1),
so it takes one release of deprecation:

- **In the deprecation release** the key stays in the catalogue. A config whose
  `languages.translations[<lang>]` names `sovrium.filePreview.cannotShow` is
  still valid, and the same notice channel that reports a bare legacy key
  (`engine-key-unprefixed`) reports it under the greppable token
  `engine-key-retired`: once on `sovrium validate`'s stderr (stdout keeps its
  one-line verdict), and once when the server starts. The notice names the
  language path and the key, and says the override changes nothing and can be
  deleted.
- **In the following release** the key and its catalogue row above are removed,
  and the upgrade guide gains a `Removed | Replace with` row (replace with:
  nothing; delete the override).
- The bare spelling `filePreview.cannotShow` was never a legacy bare key, so it
  stays the author's own vocabulary and earns no notice (AC24's rule).

The zero-JS dialog's close control reads the existing `dialog.close` instead of
its English "Close dialog". The copy `sovrium library add` writes into an app
(a block's heading, its links) is the author's config once written and is not in
this table.

### The grid, the filter bar, the breadcrumb, the theme toggle and the loading states (AC43..AC47)

The grid's selection checkboxes and the `title` of its sort control, the filter
bar's add button, its popover and each condition's remove button, the
breadcrumb's landmark name, the theme toggle's name, and the `role="status"`
name every data component wears while it loads (KPI, data table, chart,
calendar, gallery, kanban board, timeline, map, record field) are in the
catalogue above and resolve like every engine string: the page language picks
the built-in, `sovrium.<key>` renames it.

The specs assert one representative surface each — the grid's selection and
sort, the filter bar, the breadcrumb with the theme toggle, and the KPI's
loading status — each French criterion also asserting the English word is
gone, and AC47 holds an English page to the exact English words, so swapping
one hard-coded language for the other fails one half or the other. The sort
control's accessible name stays the column label (a name on a control inside a
column header renames the column); its action is a `title`, which is what the
spec reads.

### The engine's reserved prefix, and four more surfaces (AC23..AC31)

The engine's strings and the author's own `$t:` vocabulary are written in one map,
`languages.translations[<lang>]`. The engine's keys are short, natural names, so an author's
key for their own copy — `form.submit` for the call to action on a landing page — must not
rename the engine's default submit.

**The contract** (decision log: DEC-232):

- An author overrides an engine string under **`sovrium.<key>`** —
  `languages.translations.en['sovrium.form.submit']`. A bare key is the
  author's own and never renames engine chrome (AC23, AC24).
- **The ten keys that shipped in a release keep their bare name**, read only
  when the prefixed one is absent under the same language; the prefixed one wins
  when both are written (AC25, AC27). They are:
  `datatable.newRecord`, `datatable.save`, `datatable.cancel`,
  `confirmGate.confirm`, `confirmGate.cancel`, `confirmGate.message`,
  `recordDrawer.title`, `recordDrawer.save`, `recordDrawer.close`,
  `recordDrawer.relatedCreateFailed`. Every other key in the table above is read
  under the prefix only.
- **A bare legacy key earns a notice, never a refusal** — from `sovrium
validate` (stderr, or `notices` under `--json`, exit 0) and once at server
  start (AC25, AC26). One notice for the config, naming every occurrence, with
  the greppable token `engine-key-unprefixed`:

  > `engine-key-unprefixed: languages.translations.en['datatable.newRecord'] overrides engine interface text under its bare name, which is deprecated — write it as 'sovrium.datatable.newRecord'. The bare name still works for the ten keys that accepted it before the prefix.`

  A bare key that is not one of the ten earns nothing: it is the author's own.

**Clear, the palette's dialog and an automation form** (AC28..AC31):

- The **Clear** control of an optional link, on the edit form and in the editable drawer:
  `form.clear` (visible text, both surfaces) and `form.clearNamed` (the edit form's
  accessible name).
- The **command palette's create dialog**: `commandPalette.createTitle`, `.create`,
  `.cancel`, stamped into its inline runtime as the confirm gate's labels are; the
  controls take the column's `label` in the page language, as the hosted form's do (AC22).
- A **form whose action runs an automation** draws its default submit from `form.submit`.

### The destructive confirm gate (AC8..AC10)

The dismissal, the confirmation and the default prompt of a confirm dialog are the catalogue
keys `confirmGate.cancel`, `confirmGate.confirm` and `confirmGate.message`. They are a
separate namespace from `datatable.cancel`, so an author can rename "cancel the edit I was
making" without also renaming "do not delete this record". Each criterion asserts both
languages, so swapping one hard-coded language for the other fails one half.

The strings reach the three kinds of gate at the distance each sits from the server:

1. **React islands** (the inline confirm dialog of a grid action or a record drawer) receive
   server-resolved interpreter strings as island props.
2. **Vanilla-DOM gates** build their buttons in the browser, so the server stamps the
   resolved labels on the trigger it renders and the runtime reads them there.
3. **The last-resort constant**, for a trigger rendered by a path that stamps nothing, is the
   English catalog default, as `DEFAULT_INTERPRETER_LANG` is `'en'`.

### The record drawer and the inline editors (AC5..AC7)

The record drawer's default title, its Save and Close, and the commit and cancel buttons of an
inline select editor resolve through the same catalogue. An explicit `editSelect.saveLabel`
wins over it, as author config always does.

**Scope note — the operator console.** This story covers the strings the INTERPRETER emits into
an **app author's** surfaces. The console (`src/presentation/islands/admin/**`) writes its own
operator copy.

### Acceptance Criteria — AC5..AC7 assertion shape

Each of AC5..AC7 asserts **both** an `en-US` and a `fr-FR` app. The pair is the
point: asserting English alone would be satisfied by swapping one hard-coded
language for another.
Asserting both forces the string through the catalog.

The specs assert **rendered strings, not translation keys**, so key naming stays an
implementation decision and a later rename cannot break them.

### The read-failure strings of a page and a section (DEC-1651)

A page whose own record read fails answers 503 with an alert, and a server-drawn section whose read fails says so in place; both offer Retry. Their three strings are engine chrome, in the default catalog, overridable like any other key. `page.readFailed` and `page.retry` are also the words of the static 503 page served when a request is cut, so they name no component and no cause.

| Key                      | English                                  | French                                                   | Source                                                  |
| ------------------------ | ---------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------- |
| `page.readFailed`        | This page’s data could not be loaded.    | Les données de cette page n’ont pas pu être chargées.    | `src/presentation/render/resolve/read-failure-alert.ts` |
| `page.sectionReadFailed` | This section’s data could not be loaded. | Les données de cette section n’ont pas pu être chargées. | idem                                                    |
| `page.retry`             | Retry                                    | Réessayer                                                | idem                                                    |

### Implementation References

- **Built-in catalog**: `INTERPRETER_UI_STRINGS` in `src/domain/models/app/languages/interpreter-ui-strings.ts`, resolved through `resolveInterpreterString(key, currentLang, languages)` (built-in catalog as the fallback layer, `languages.translations` as the override layer). No second mechanism and no AppSchema option.
- **Handing a string to an island**: the resolved string is baked into the island payload; no island receives a language to resolve on its own.
- **Key names**: feature-scoped keys, never a shared `common.save`: a shared key would let an author's own `common.save` (say, "Submit payment") retitle the drawer's save button.
- **English defaults**: `Save`, `Cancel`, `Record details`. AC5 asserts the drawer's default accessible name.

---

## Coverage Summary

| User Story                     | Title                                               | Spec Count | Status |
| ------------------------------ | --------------------------------------------------- | ---------- | ------ |
| US-I18N-INTERPRETER-UI-STRINGS | Interpreter UI strings localize to the app language | 31         | ⏳     |
| **Total**                      |                                                     | **31**     |        |
