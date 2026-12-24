# Engine Interface Text

> Rename the words Sovrium draws itself, from a grid's pager to a form's error messages, per language, under the reserved `sovrium.` prefix.

Use when the person asks: "the form button should say Send, not Create", "rename Page 1 of 3", "change the words the app writes by itself", "translate the built-in messages".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
languages:
  default: en
  supported:
    - { code: en, locale: en-US, label: English }
    - { code: fr, locale: fr-FR, label: Français }
  translations:
    en:
      sovrium.datatable.columns: Fields
      sovrium.form.submit: Send
    fr:
      sovrium.datatable.columns: Champs
```

## Constraints

- Sovrium writes some words itself: a grid's **Page 1 of 3**, a form's **Create** and **This field is required**, a search box's placeholder. They follow the page's language; rename any of them under `sovrium.<key>`.
- English and French ship built in, and a form's own words ship in forty-two languages (**Forms Overview**). A value may hold placeholders such as `{label}` or `{page}`, which the engine fills in.
- An override applies only to its own language: above, a French page still reads « Envoyer », Sovrium's French. In a language Sovrium does not ship, your `fallback` and `default` come before its English.
- A key of your own without the prefix, such as `form.submit` for a landing-page button, is yours alone: it never renames the engine's button.
- The keys, by surface: **Engine Text Keys for Forms**, **Engine Text Keys for Grids and Sign-in**, **Engine Text Keys for Components and Controls**.

## Constraints on validation notices

`sovrium validate` prints a notice, and the app still starts:

- `engine-key-unprefixed`: one of ten keys written under its old bare name (`datatable.newRecord`, `datatable.save`, `datatable.cancel`, `confirmGate.confirm`, `confirmGate.cancel`, `confirmGate.message`, `recordDrawer.title`, `recordDrawer.save`, `recordDrawer.close`, `recordDrawer.relatedCreateFailed`). It still works; add the `sovrium.` prefix. When both are written, the prefixed one wins.
- `engine-key-retired`: `sovrium.filePreview.cannotShow`, `sovrium.dialog.label` or `sovrium.filterBar.apply`, which the engine no longer draws. Delete the override: a dialog is named by its `title`, and a filter bar's row applies by itself.

## Prove it live

Open a form page in English: its button reads Send; open it under `/fr/`: it reads Envoyer.
