# Built-in Overlay Labels

> **Feature Area**: Pages - Overlay Components
> **Schema**: `src/domain/models/app/pages/components/component-types/overlays/record-drawer.ts`, `src/domain/models/app/pages/components/component-types/overlays/alert-dialog.ts`
> **E2E Specs**: `specs/pages/overlays/built-in-labels.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

An overlay draws words nobody authored: the Cancel of a confirmation, the Previous and Next of a record sheet, the name of its navigation, the name of the banner that refuses a save. Those words come from the page's language, as the Close of every overlay does. A French page that shows "Cancel" under a French question reads as broken, and a screen reader announces an English landmark in the middle of a French page.

What an author writes always wins: a `cancelLabel`, a `confirmLabel` or a confirm object's labels are drawn as written. Only the words the author left out follow the page language.

---

## US-PAGES-OVERLAYS-BUILT-IN-LABELS: Built-in Overlay Labels

**As a** developer building a page in French,
**I want to** have every label an overlay draws on its own — in a record sheet, its confirmations, a dialog and an alert dialog — in the page's language,
**so that** a reader never meets an English word I did not write in the middle of a French page.

### Configuration

The labels follow `meta.lang`; nothing is configured. A fragment of a French page whose overlays leave their built-in labels out:

```yaml
pages:
  - name: revue
    path: /revue
    meta: { lang: fr-FR, title: Revue des articles, description: Les articles à relire }
    components:
      - type: table
        dataSource: { table: posts, sort: [{ field: title, direction: asc }] }
        columns: [{ field: title, label: Titre }]
        onRowClick: { action: openSheet, component: fiche-article }
      - type: sheet
        id: fiche-article
        role: region
        props: { title: Fiche de l'article }
        dataSource: { table: posts }
        navigation: { siblings: true, fullPage: /articles/$record.id }
        actions:
          - label: Supprimer
            action:
              type: crud
              operation: delete
              table: posts
              confirm: true
              confirmMessage: Supprimer cet article ? Cette action est définitive.
      - type: alert-dialog
        props: { id: confirmer-envoi, title: Envoyer la lettre d'information ? }
        content: Elle part tout de suite à tous les abonnés.
```

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                     | Status |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-OVERLAY-LABELS-001        | On a French page, the question a record sheet's footer action asks names its cancel button "Annuler", whether the question is the action's own or a confirm object; pressing it sends nothing | ✅     |
| APP-PAGES-OVERLAY-LABELS-002        | On a French page, a record sheet's navigation reads "Précédent", "Suivant" and "Ouvrir la page complète", and is announced as "Navigation entre les enregistrements"                          | ✅     |
| APP-PAGES-OVERLAY-LABELS-003        | On a French page, the banner an editable record sheet shows when it refuses a save is announced as "Erreur de validation"                                                                     | ✅     |
| APP-PAGES-OVERLAY-LABELS-004        | On a French page, a dialog that sets `confirmLabel` and no `cancelLabel` names its cancel button "Annuler"                                                                                    | ✅     |
| APP-PAGES-OVERLAY-LABELS-005        | On a French page, an alert dialog that sets neither `cancelLabel` nor `confirmLabel` names its buttons "Annuler" and "Continuer"; labels it does set are drawn as written                     | ✅     |
| APP-PAGES-OVERLAY-LABELS-REGRESSION | An editor reviewing articles on a French page meets no English word in a record sheet, its confirmations, a dialog or an alert dialog                                                         | ✅     |

### Implementation Notes

- The close control of every overlay follows the page language (`APP-PAGES-DIALOG-020`, `dialog.close`), and a record sheet's Save, its pending word and its not-found message do too. These criteria cover the other built-in words: the cancel of a record sheet's confirmation (both the lifted `crud` question and a confirm object without `cancelLabel`), the navigation's three controls and its name, the refusal banner's name, a dialog's cancel when only `confirmLabel` is set, and both buttons of an alert dialog that sets neither label.
- A sheet's own `cancelLabel` for its related-record create form, the grid's create dialog and the confirmation gate of a standalone button resolve through the page language too and are not repeated here.
- The labels are resolved on the server from `meta.lang` and the app's `languages`, as `closeLabel` is, and reach the record sheet, the dialog and the alert dialog as props.

### Implementation References

- **Record sheet footer gate**: `src/presentation/islands/overlays/record-drawer-actions.tsx` (passes the resolved cancel label to `InlineConfirmDialog` / `ObjectConfirmDialog`)
- **Record sheet words**: `src/presentation/islands/overlays/record-drawer-labels.ts`
- **Record sheet navigation**: `src/presentation/islands/overlays/record-drawer-navigation.tsx`
- **Refusal banner**: `src/presentation/islands/overlays/record-drawer-content.tsx` → `DrawerError`
- **Record sheet labels from the server**: `src/presentation/render/registry/record-bound-drawer.tsx` → `drawerControlLabels`
- **Dialog and alert dialog defaults**: `src/presentation/render/registry/island-overlay-props-builders.ts` → `buildDialogProps`, `buildAlertDialogProps`
- **Strings**: `src/domain/models/app/languages/interpreter-ui-strings.ts`
- **E2E Spec**: `specs/pages/overlays/built-in-labels.spec.ts`

## Regression Tests

| Spec ID                               | Workflow                                                                                                                              | Status |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `APP-PAGES-OVERLAY-LABELS-REGRESSION` | An editor reviewing articles on a French page meets no English word in a record sheet, its confirmations, a dialog or an alert dialog | `[x]`  |

---

## Coverage Summary

| User Story                        | Title                   | Spec Count       | Status   |
| --------------------------------- | ----------------------- | ---------------- | -------- |
| US-PAGES-OVERLAYS-BUILT-IN-LABELS | Built-in Overlay Labels | 5 + 1 regression | Complete |
