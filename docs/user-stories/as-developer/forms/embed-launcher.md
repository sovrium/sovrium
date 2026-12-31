# Embed Launcher

> **Feature Area**: Forms — Opening a form over another website
> **Schema**: `src/domain/models/app/forms/embed.ts`
> **E2E Specs**: `specs/forms/embed-launcher.spec.ts`

## US-FORMS-EMBED-LAUNCHER: Open a Form Over Another Website From a Script

**As a** developer whose marketing site is not the Sovrium app,
**I want to** let a form opt in to being opened over that site, by one script tag and one attribute, as a popup, a slider, a popover, a side tab or a full page, with a small script API to open and close it,
**so that** visitors answer the form without leaving the page they are reading, and I never have to relax the framing policy of the rest of the app to allow it.

### Overview

Two halves, each fail-closed:

- **The config says which forms may travel**: `forms[].embed: { enabled: true }`. A form without it is never framed by another site.
- **The deployment says where**: the operator names the sites in `SOVRIUM_FORM_EMBED_ORIGINS`, space-separated origins in the grammar of `SOVRIUM_FRAME_ANCESTORS` (`https://host`, `https://host:port`, `http://localhost` or `http://127.0.0.1` with an optional port). The same config runs on a staging site and a production site, so the origins are the hosting environment's. Unset, no site may frame any form. A malformed entry refuses the start, naming the variable.

Only the pages of an embeddable form are relaxed, at its canonical address and at its `path`: they answer `frame-ancestors 'self'` followed by the named origins, and no `X-Frame-Options`. Every other answer of the app keeps `frame-ancestors 'none'`.

### Configuration

The form, in the app's config:

```yaml
forms:
  - id: 1
    name: customer-survey
    title: Customer survey 2026
    submitTo: { table: survey_answers }
    embed:
      enabled: true
    fields:
      - { kind: table-field, column: email, required: true }
      - { kind: table-field, column: rating }
```

The operator's environment:

```bash
SOVRIUM_FORM_EMBED_ORIGINS=https://www.example.com https://shop.example.com
```

The host site's page, anywhere outside the app:

```html
<script
  src="https://forms.example.com/forms/embed.js"
  defer
></script>

<button
  data-sovrium-form="customer-survey"
  data-sovrium-mode="popup"
>
  Take the survey
</button>
<div
  data-sovrium-form="customer-survey"
  data-sovrium-mode="side-tab"
  data-sovrium-label="Feedback"
></div>

<script>
  window.addEventListener('sovrium:form-submitted', (event) => {
    console.log('answered', event.detail.form)
  })
  // or from code: Sovrium.forms.open('customer-survey', { mode: 'slider' }); Sovrium.forms.close()
</script>
```

### The Launcher

- **`GET /forms/embed.js`** is one JavaScript file the engine serves. On a host page it reads every element carrying `data-sovrium-form`: a button or link opens the form when pressed, and a `side-tab` or `popover` element draws its own trigger (`data-sovrium-label` names it).
- **Modes**: `popup` (the default, a centred dialog), `slider` (a panel along the right edge), `popover` (a small panel above a round button in the bottom-right corner), `side-tab` (a vertical tab on the right edge that opens the slider) and `full-page` (the whole window). Each opens a frame of the form's own page, marked `data-sovrium-embed-mode` with the mode. An unknown mode opens nothing.
- **Script API**: `window.Sovrium.forms.open(name, { mode })` opens a form, `window.Sovrium.forms.close()` closes the one that is open. Escape and the close button close it too.
- **Events**: `sovrium:form-ready` when the form inside the frame is drawn, `sovrium:form-submitted` when it is answered, `sovrium:form-closed` when the frame closes, each on `window` with `detail` `{ form }` and nothing else. The answers never reach the host page.
- **Messages are checked**: the launcher reads a message only when it comes from the frame it opened and from the engine's origin, so a script on the host page posting a look-alike message raises no event.

### What Is Refused

- **A form that does not opt in**: framed from a named origin, its page answers `frame-ancestors 'none'` and the frame shows nothing.
- **An origin not named**: the embeddable form's page names only the operator's origins, and a site not among them gets an empty frame.
- **A gated form**: `embed.enabled` beside an `access.require` other than everyone, or beside an `access.password`, is refused when the config is read. A frame on another site carries no session cookie and no unlock cookie, so the form could never open there.
- **A value that is no form name**: a `data-sovrium-form` value outside the grammar of a form's `name` (a path, an address, capitals) opens nothing, so the frame only ever shows `/forms/<name>` of the engine.

### On Another Site (AC009, AC010)

A real host page is another site than the app, and a browser keeps no `SameSite=Lax` cookie for a frame of another site: it neither stores one nor sends one. Two things a form keeps between requests are therefore carried another way when the form is embeddable.

- **A multi-step form carries its own progress.** The first step answer returns the step draft's identifier; the form's script sends it back, in a request header and never in an address, with every later step request and with the submission. The server reads it there before the draft cookie, which stays for a caller walking the steps without the form's script. A multi-step form therefore works in a frame on any site, in every browser.
- **The one-answer-per-browser mark is a partitioned cookie** on an embeddable form: HTTP-only, `SameSite=None; Secure; Partitioned`. A browser that keeps partitioned cookies keeps one mark per site showing the form, so the form reopened from that site shows the "already answered" notice. A browser that keeps nothing for frames of other sites keeps no mark there, and the form can be answered again in such a frame: the rule stays the courtesy DEC-1361 calls it.

To make a host page another site in a spec, it is served on the other loopback name than the spawned app: the app answers on `127.0.0.1`, so the market is `http://localhost:4797`.

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                                                                                                                             | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-EMBED-LAUNCHER-001        | With one origin named in `SOVRIUM_FORM_EMBED_ORIGINS`, an embeddable form's page answers `frame-ancestors 'self'` and that origin, with no `X-Frame-Options`, at its canonical address and at its `path`, while a form that does not opt in and the app's home page keep `frame-ancestors 'none'` and `X-Frame-Options: DENY`         | ✅     |
| APP-FORMS-EMBED-LAUNCHER-002        | `GET /forms/embed.js` answers a JavaScript file; on a host page of a named origin, pressing an element with `data-sovrium-form` opens the form in a popup dialog, the visitor answers it there, the record is created, and the host page receives one `sovrium:form-submitted` event whose detail is `{ form }` alone                 | ✅     |
| APP-FORMS-EMBED-LAUNCHER-003        | `slider`, `popover`, `side-tab` and `full-page` each open the form in a frame marked with that mode: the slider and the side tab's panel sit along the right edge, the full page covers the window, the popover sits in the bottom-right corner above its round trigger, and the side tab draws its labelled tab before it is pressed | ✅     |
| APP-FORMS-EMBED-LAUNCHER-004        | `Sovrium.forms.open(name, { mode })` opens the form and raises `sovrium:form-ready` once it is drawn; `Sovrium.forms.close()`, Escape and the close button each remove the frame and raise `sovrium:form-closed`; an unknown mode opens nothing                                                                                       | ✅     |
| APP-FORMS-EMBED-LAUNCHER-005        | A host page of an origin the operator did not name gets a frame that shows no form, and a host page of a named origin opening a form that does not opt in gets the same; neither can file a submission                                                                                                                                | ✅     |
| APP-FORMS-EMBED-LAUNCHER-006        | A look-alike `sovrium:form-submitted` message posted by a script of the host page raises no event, while the real answer raises exactly one                                                                                                                                                                                           | ✅     |
| APP-FORMS-EMBED-LAUNCHER-007        | `embed.enabled` on a form that asks for a sign-in, or that has an `access.password`, is refused when the config is read, the message naming the form                                                                                                                                                                                  | ✅     |
| APP-FORMS-EMBED-LAUNCHER-008        | A `SOVRIUM_FORM_EMBED_ORIGINS` entry with a path, a wildcard or a keyword refuses the start, the message naming the variable and the entry                                                                                                                                                                                            | ✅     |
| APP-FORMS-EMBED-LAUNCHER-009        | On a host page of another site, a multi-step form opened by the launcher keeps its earlier steps: the respondent answers the first step, goes on, answers the second and submits, and the record holds every step's answer; the host page hears one `sovrium:form-submitted` event                                                    | ✅     |
| APP-FORMS-EMBED-LAUNCHER-010        | On a host page of another site, a form with `oneResponsePer: browser` marks the browser after an answer with an HTTP-only cookie sent from a frame of another site (`SameSite=None; Secure; Partitioned`) carrying no answer, and the same form reopened from that site shows the "already answered" notice with no field             | ✅     |
| APP-FORMS-EMBED-LAUNCHER-011        | A `data-sovrium-form` value that is not a form name (a parent path, an absolute address, capitals), pressed or passed to `Sovrium.forms.open`, opens nothing, while a form name opens a frame of `/forms/<name>` on the engine                                                                                                        | ✅     |
| APP-FORMS-EMBED-LAUNCHER-012        | The popup and its frame are named after the form's title; Tab and Shift+Tab keep the focus inside the dialog; the launcher's own words follow the host page's `lang`, and the host's events still carry only `{ form }`                                                                                                               | ✅     |
| APP-FORMS-EMBED-LAUNCHER-013        | The side tab and the popover trigger the launcher draws keep an edge contrasting at least 3:1 with the host page, on a dark page and on a light one                                                                                                                                                                                   | ✅     |
| APP-FORMS-EMBED-LAUNCHER-014        | The popup's focus sentinel is hidden from assistive technology, so the only controls a screen reader meets in the dialog are the close button and the frame, and the focus reaching it goes back to Close                                                                                                                             | ✅     |
| APP-FORMS-EMBED-LAUNCHER-015        | The frame the launcher opens delegates the microphone as it delegates the location, so the recorder of a voice note question records inside it on another site; the form page still grants the microphone to itself only when the form asks for a recording                                                                           | ✅     |
| APP-FORMS-EMBED-LAUNCHER-REGRESSION | A survey opts in, the operator names the shop's origin, and the shop's visitors answer it in a popup while every other site and form stays unframeable                                                                                                                                                                                | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/forms/embed.ts` — `FormEmbedSchema`, the form's `embed` key; the gated-form refusal is a check in `src/domain/models/app/forms/form.ts`
- **Environment**: `src/domain/models/process-env/preview.ts` and `src/domain/models/process-env/origin-list.ts` — the origin grammar and refusal sentences `SOVRIUM_FORM_EMBED_ORIGINS` reuses; the start check is `src/application/use-cases/server/validate-boot-environment.ts`
- **Headers**: `src/infrastructure/server/middleware/security-headers.ts` and `src/infrastructure/server/app-guard-chain.ts` — the framing policy, relaxed only on an embeddable form's routes
- **Routes**: `src/presentation/api/forms/routes.ts` — the form page at its two addresses, and the launcher file
- **Related**: [public-routes.md](./public-routes.md) — the two addresses a form answers on
- **Related**: [embedded-in-pages.md](./embedded-in-pages.md) — placing a form on a page of the same app with `formRef`
- **Related**: [../security/preview-token.md](../security/preview-token.md) — `SOVRIUM_FRAME_ANCESTORS`, the instance-wide framing switch this does not use

### Implementation Notes

- **Inspiration**: Typeform's embed SDK (popup, slider, popover, side tab, full page, `onSubmit`), Tally's popup script, Fillout's embed modes. Sovrium keeps the launcher one file served by the engine, and the event detail free of answers.
- **Security**: the framed page posts its messages to the embedding origin only when that origin is one the operator named; the launcher derives the engine's origin from its own script address and ignores every other sender.
