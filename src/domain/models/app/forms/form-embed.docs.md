# Embedding a Form on Another Website

> Open a form over another website, as a popup, a slider, a popover, a side tab or a full page, from one script.

Use when the person asks: "put the survey on our shop website", "a Feedback tab on the side of our site", "open the form in a popup from our homepage".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: survey_answers
    fields: [{ id: 1, name: email, type: email }]
forms:
  - id: 1
    name: customer-survey
    title: Customer survey 2026
    submitTo: { table: survey_answers }
    embed: { enabled: true } # opt in; the operator names the sites
    fields: [{ kind: table-field, column: email, required: true }]
```

<!-- sovrium:options FormEmbedSchema -->

On the host page: `<button data-sovrium-form="customer-survey" data-sovrium-mode="popup">Take the survey</button>` and `<script src="https://forms.example.com/forms/embed.js"></script>`.

## Constraints

- The operator names allowed sites in `SOVRIUM_FORM_EMBED_ORIGINS`, each as `https://shop.example.com`. Until one is named, no site may frame any form. An entry with a path, a wildcard or a keyword refuses the start.
- `data-sovrium-mode`: `popup` (default), `slider`, `popover`, `side-tab`, `full-page`. `data-sovrium-label` names the side tab or the popover button. A mode or name the script does not know opens nothing.
- From code: `Sovrium.forms.open(name, { mode })` and `Sovrium.forms.close()`.
- The host page hears `sovrium:form-ready`, `sovrium:form-submitted` and `sovrium:form-closed` on `window`, each with `{ form }`, never the answers. A submission answered by one of the form's `endings` also carries `ending`, its position.
- A form without `embed.enabled` is never framed.
- Refused at load: `embed.enabled` on a form asking for a sign-in or with `access.password`; a frame on another site carries no sign-in.
- A one-answer-per-browser form cannot keep its mark in a browser blocking storage for cross-site frames, so it can be answered again there.
- One question inside a mail: **Form Question in an Email**.

## Prove it live

Open the shop page and press Take the survey: the form opens in a popup, and the page hears `sovrium:form-submitted` once it is sent.
