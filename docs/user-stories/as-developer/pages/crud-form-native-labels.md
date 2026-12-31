# CRUD Form Native Label Configuration and Localization

> **Feature Area**: Pages - CRUD Form Configurable + Localizable Labels
> **E2E Specs**: `specs/pages/crud-form-native-labels.spec.ts`

---

## Overview

Page edit forms (`{ type: 'form', dataSource: { table, mode: 'single', param }, action: { type: 'crud', operation: 'update', table } }`) render their submit-button text and field labels/placeholders from config , as auth forms do ([Auth Form Native Styling](./auth-form-native-styling.md)).

Two optional `CrudActionSchema` fields drive configurability:

- `submitLabel?: string` — overrides the submit-button text; defaults to the localized built-in label for the `operation` (`Update` on an edit form). Supports `$t:key`.
- `fields?: { name: string; label?: string; placeholder?: string }[]` — per-field label/placeholder overrides, targeting a field by its table-column `name`. Fields not listed keep their table-schema-derived label. Supports `$t:key`.

Built-in strings (the per-operation submit label and the table-derived field labels) localize through the page `meta.lang` + the app-level `languages` centralized translations, resolved server-side with English literals as the final fallback.

A page form does not create records: adding one is a `forms[]` entry placed with `formRef`, whose submit label is `forms[].display.submitLabel` ([forms/display.md](../forms/display.md)).

---

## US-PAGES-CRUD-FORM-NATIVE-LABELS: Configurable, localizable CRUD form labels

**As a** developer,
**I want to** override a page edit form's submit-button label and its field labels/placeholders from config (with `$t:key` localization),
**so that** my edit forms read correctly and speak the right language.

### Configuration

```yaml
languages:
  default: fr
  supported:
    - { code: fr, locale: fr-FR, label: Français }
  translations:
    fr:
      crud.name.label: Nom du client
      crud.email.label: Adresse e-mail
      crud.submit: Enregistrer
tables:
  - name: clients
    fields:
      - { name: name, type: single-line-text, required: true }
      - { name: email, type: single-line-text }
pages:
  - name: modifier-client
    path: /clients/:id/modifier
    meta:
      lang: fr
      title: Modifier le client
      description: Modifier un client
    components:
      - type: form
        props:
          id: new-client-form
        dataSource: { table: clients, mode: single, param: id }
        action:
          type: crud
          operation: update
          table: clients
          submitLabel: $t:crud.submit
          fields:
            - { name: name, label: $t:crud.name.label, placeholder: Acme SARL }
            - { name: email, label: $t:crud.email.label }
```

### Behavior

- A configured `submitLabel` overrides the built-in submit-button text (default `Update` on an edit form).
- Configured `fields[]` entries override the visible label and input placeholder per field, replacing the table-schema-derived humanized column label.
- When `submitLabel` / field labels reference `$t:key`, they resolve server-side from the app-level centralized translations (per the page `meta.lang`), with English literal fallback.
- Fields not listed in `fields[]` keep their table-derived label; omitting both fields entirely leaves the built-in labels.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                        | Status |
| ------------------------------- | -------------------------------------------------------------------------------- | ------ |
| APP-PAGES-CRUD-LABEL-001        | Action `submitLabel` overrides the built-in "Update" submit-button text          | ✅     |
| APP-PAGES-CRUD-LABEL-002        | Action `fields[]` override the table-derived field labels and placeholders       | ✅     |
| APP-PAGES-CRUD-LABEL-003        | `submitLabel` + field labels localize through page `meta.lang` + app `languages` | ✅     |
| APP-PAGES-CRUD-LABEL-REGRESSION | Full configurable + localized CRUD-form label workflow                           | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/action.ts` (`CrudActionSchema` — `submitLabel`, `fields`)
- **Renderer / island**: `src/presentation/render/elements/crud-form/crud-form-renderer.tsx` (`renderCrudUpdateForm`, `readSubmitButtonProps`, `buildCrudIslandProps`), `crud-field-shell.tsx`, `src/presentation/islands/parts/crud-form/`
- **Override + translation helpers (shared with the auth form)**: `auth-form-renderer.tsx` (`applyFieldOverrides`), `src/domain/models/app/languages/translation-resolver.ts` (`resolveTranslation` / `resolveTranslationPattern`)
- **E2E Spec**: `specs/pages/crud-form-native-labels.spec.ts`
