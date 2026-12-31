# Form Display Options

> **Feature Area**: Forms — Cosmetic display options
> **Schema**: `src/domain/models/app/forms/display.ts`

## US-FORMS-DISPLAY: Per-Form Display and Theme Overrides

**As a** developer,
**I want to** customize a form's submit button label and per-form theme colors and border radius,
**so that** I can visually align each form with its host context (landing page, admin tool, embedded widget) without writing CSS or forking the renderer.

### Overview

Sovrium forms ship with sensible defaults — the literal "Submit" button and the app-level theme inherited from `app.design`. The `display` block lets a developer override either of these per form. None of these options affect submission semantics, validation, or persistence; they are strictly cosmetic. This split is intentional: a designer should be able to retitle a button or change a brand color without risking that the change alters which fields are required, where data is written, or who can submit. By contrast, Tally and Typeform conflate cosmetic theme with submission flow under a single "form settings" panel; Sovrium's split lets non-technical users edit `display` safely while gating submission-affecting changes behind tighter review.

`display.submitLabel` participates in i18n: when its value matches a `$t:keyName` reference, the renderer resolves it through `app.languages.translations` per [i18n.md](./i18n.md). `display.theme` overrides scope only to this form's renderer; other forms and pages on the same app keep the app-level theme.

A form's `description`, and each step's `description` on a multi-step form, accept the same inline
markdown subset as a field's `helpText` ([fields.md](./fields.md)): links that always open in a new
tab, bold, italic, inline code and line breaks, nothing block-level and nothing executable. So an
intro paragraph can link to the guide a submitter should read first instead of printing its URL. A
`$t:` key is translated first, then rendered.
The page's `<meta name="description">` keeps the same words **without** the markup,
because a search result or a link preview shows it verbatim.

While a submission is on its way, the submit button shows it: disabled, marked busy (`aria-busy`), a spinner in place of any icon, and a word naming what it does in the page language — "Sending…" by default, « Envoi… » in French — which `display.pendingLabel` replaces. A second press or Enter sends nothing more, so a visitor on a slow connection cannot file the same answer twice. A refusal gives the button back with its own label, shows the field errors the server named, moves focus to the first of those fields (or back to the button when none is named) so a keyboard or screen-reader user is not dropped at the top of the page, and only then shows the `onError` notice. Only the outcome is announced; the start is not, since the button already says it. The spinner stands still under a reduced-motion preference. There is no minimum display time: a fast answer simply ends the state.

A form's own page can carry its brand: `display.coverImage` draws an image across the top of the page, above the title, `display.logo` draws a logo above the title, and `display.favicon` is the icon the browser tab shows for that page in place of the app's. The cover and the logo stay at the top of every step of a multi-step form. Both take a `src` and an `alt`: the alt text is what a screen reader reads and what shows when the image cannot load, accepts a `$t:` key, and may be an empty string for an image that only decorates. Each address is a path on this site (a file of the app's public folder, `/brand/cover.avif`) or an `https://` address; anything else (`javascript:`, `data:`, `http://`, an address opening with `//`, a relative path) is refused when the config is read, since the browser fetches it for every visitor. The cover is drawn in a frame three times as wide as it is tall, the image cropped from its centre to fill it, so its place is known before the file arrives and the title under it never moves as it loads; it is the first thing the page asks for (`fetchpriority="high"`). The logo keeps a fixed height. The config gives neither image a size: an author rarely knows one, and a frame of the page's own keeps every cover in line ([DEC-1377](../../decisions.md)). An image at an `https://` address on another site is fetched from that site by each visitor's browser, which tells it the visitor's IP address and the site the form is on; an image in the app's public folder stays on this site. A form placed in a page with `formRef` draws neither the cover nor the logo, and leaves the page's icon alone: the host page has its own header.

`display.shuffle` presents a form in a random order, drawn anew at each visit. With `questions: true` the questions are shuffled; they move only among themselves, inside their own step and under their own section heading, so the questions a section groups stay under it, and a section heading, a hidden field, a calculation and every field named in `keepInPlace` (a name asked first, a consent asked last) keep the place they are written in. `options` names the choice fields whose options are listed in a random order. Nothing about the submission changes: answers are stored by field name and by value, so the order a respondent saw is never part of the answer. A name in `keepInPlace` or `options` that is not a field of the form, or a field named in `options` that offers no choices, is refused when the config is read.

`display.welcome` opens a hosted form on a welcome screen instead of its first question: the form's cover and logo, a heading, a short text and a start button. Its `title` and `description` default to the form's own, `description` takes the same inline markdown as a form description, and `startLabel` names the button ("Start" by default, « Commencer » in French); each accepts a `$t:` key. The questions are not shown until the respondent presses the button; the first question then appears and takes the focus, so a keyboard or screen-reader user starts where the form starts. A multi-step form shows the welcome before its first step only, and a one-question form shows it as the screen before its first question. The welcome is a first visit's screen, never a respondent's way back: an edit link, a resumed draft (from the mailed link or restored by autosave) and the page drawn again after a refused post without JavaScript open on the questions. Nothing about having started is kept in a cookie or in the browser's storage, so the welcome works the same in a frame on another site, and a reload shows it again. Without JavaScript the welcome is drawn above the questions and its button is a link to them. A form placed in a page with `formRef` draws no welcome, as it draws no cover. A shared password is asked before the welcome, and a form already answered under `oneResponsePer` says so instead of welcoming the respondent to a form they cannot send. The welcome's texts are printed as text, and cannot recall an answer: a `{{name}}` in them is refused when the config is read, since nothing has been answered yet ([DEC-1380](../../decisions.md)).

A form can show a picture, a video, a sound, a PDF or a video from YouTube or Vimeo between its questions, and on a question. `media` on a `section` field draws it at the section's place, under its heading and description; `media` on a question draws it between the question's label and its control. Each takes a `type` and a `src`, read by the same rules as the cover image (a path on this site or an `https://` address): an `image` names its `alt` (an empty string for one that only decorates) and is loaded only as the respondent scrolls to it; a `video` (an `.mp4` or `.webm` file) and an `audio` (an `.mp3`, `.m4a`, `.ogg` or `.wav` file) name a `title`, which is their accessible name, are drawn with the browser's own controls, never start by themselves, and fetch nothing but their size until played; a video may name a `captions` file (`.vtt`). A `pdf` is a file of this site only, drawn in a frame named by its `title` with a link that opens it in a new tab. An `embed` names the page of a YouTube or Vimeo video; the engine reads the video's id from it and builds the player's address itself (on `youtube-nocookie.com`, or Vimeo with its do-not-track switch), and draws a button first: nothing is asked of YouTube or Vimeo until the respondent presses it, and the player then opens in a frame that cannot reach the form or leave the page. Without JavaScript the button is a link to the video's page. Any other site, an address that only looks like YouTube, a file of the wrong kind or an address outside the rules is refused when the config is read, the message quoting it. `alt`, `title` and the optional `caption` are printed as text. Media moves with its question when the questions are shuffled, a section's media keeps its place, `visibleWhen` on a section hides its media with it, a one-question form draws a section's media on the screen of the question after it, and a form placed in a page with `formRef` draws its media like its questions ([DEC-1381](../../decisions.md)).

Field layout is **not** configurable: fields always render in a single column. The progress line is a property of the layout (`multi-step` and `one-question` show one, `single-page` never does); its format, a bar on a multi-step form, a duration and question numbers are set in `display` and described in [progress-and-numbering.md](./progress-and-numbering.md). A question declared once and placed in several forms is described in [question-references.md](./question-references.md).

### Configuration

```yaml
forms:
  - id: 1
    name: contact
    title: Contact Sales
    submitTo: { table: leads }
    fields:
      - { kind: table-field, column: email, required: true }
      - { kind: table-field, column: company, required: true }
    display:
      submitLabel: Send to Sales
      theme:
        primaryColor: '#0ea5e9'
        backgroundColor: '#f8fafc'
        borderRadius: '0.5rem'
```

A volunteer sign-up with its brand, and a survey whose questions and options are shuffled:

```yaml
forms:
  - id: 2
    name: volunteer
    title: Volunteer at the spring fair
    submitTo: { table: volunteers }
    fields:
      - { kind: table-field, column: full_name, required: true }
      - { kind: table-field, column: email, required: true }
    display:
      coverImage:
        { src: /brand/spring-fair.avif, alt: Volunteers sorting crates at the spring fair }
      logo: { src: /brand/food-bank-logo.svg, alt: Example Food Bank }
      favicon: /brand/food-bank.png
  - id: 3
    name: menu-survey
    title: Our new menu
    submitTo: { table: survey_responses }
    fields:
      - { kind: table-field, column: email, required: true }
      - {
          kind: standalone,
          name: favourite_dish,
          inputType: radio,
          options: [{ value: risotto }, { value: curry }, { value: tagine }],
        }
      - {
          kind: standalone,
          name: portion,
          inputType: radio,
          options: [{ value: small }, { value: right }, { value: large }],
        }
      - { kind: standalone, name: comments, inputType: long-text }
    display:
      shuffle:
        questions: true
        keepInPlace: [email]
        options: [favourite_dish]
```

A welcome and media hold in every drawing of the page ([DEC-1397](../../decisions.md)):

- Without JavaScript the welcome's title is the page's one level-1 heading and the form's title a level-2 heading under it; with it, one level-1 heading is on screen before the start and after it.
- An embed on a step fetched later is a button like any other, and loads its player in place.
- A page drawn again for a refused post without JavaScript keeps the form page's own framing and media policy, so an embeddable form still shows inside its host site, and draws its media again.
- A video's captions are a file of this site: a browser drops captions from another site unless that site allows it.
- A media file on another `https://` site lets that site see the visitor's IP address and the page's origin; pressing an embed's button contacts YouTube or Vimeo, and nothing does before it.
- An embed address with a port, and a Vimeo private link (`vimeo.com/<id>/<hash>`), are refused. A host written in capitals (`WWW.YOUTUBE.COM`) is refused too.

A tasting survey that opens on a welcome screen and shows the dishes it asks about:

```yaml
forms:
  - id: 4
    name: tasting
    title: Taste the new menu
    description: Five questions, two minutes.
    submitTo: { table: survey_responses }
    display:
      coverImage: { src: /brand/kitchen.avif, alt: '' }
      welcome:
        description: 'Thank you for joining the tasting. [How we use your answers](/privacy)'
        startLabel: Begin the tasting
    fields:
      - { kind: table-field, column: email, required: true }
      - kind: section
        heading: The tagine
        media: { type: image, src: /menu/tagine.avif, alt: A lamb tagine with apricots and almonds }
      - kind: standalone
        name: tagine_taste
        inputType: radio
        label: How did the tagine taste?
        options: [{ value: bland }, { value: right }, { value: too-spicy }]
      - kind: section
        heading: How we cook it
        media:
          {
            type: embed,
            src: 'https://www.youtube.com/watch?v=M7lc1UVf-VE',
            title: Our chef cooks the tagine,
          }
      - kind: standalone
        name: menu_card
        inputType: long-text
        label: Anything on the printed menu we should change?
        media: { type: pdf, src: /menu/spring-menu.pdf, title: The spring menu }
```

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                                                                                     | Status |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-128                        | When `display` is omitted, a `single-page` form renders with defaults: no progress bar, submit button labeled "Submit", inherited app theme tokens                                                                                                            | ✅     |
| APP-FORMS-131                        | `display.submitLabel` overrides the submit button text; setting it to a `$t:` reference (e.g. `$t:submitLabel`) resolves through `app.languages.translations` per the form i18n resolution contract                                                           | ✅     |
| APP-FORMS-132                        | `display.theme.primaryColor`, `display.theme.backgroundColor`, and `display.theme.borderRadius` are accepted as arbitrary strings (CSS values); they replace the app-level theme tokens for this form's renderer only and do not leak to other forms or pages | ✅     |
| APP-FORMS-133                        | All `display` properties are independently optional; setting only `display.theme.primaryColor` (with no other keys, no other `theme` keys) is valid and overrides only that one token, leaving every other default in place                                   | ✅     |
| APP-FORMS-206                        | A form's `description` and a step's `description` render inline markdown after their `$t:` key is translated, and the page's meta description carries the same text with no markup                                                                            | ✅     |
| APP-FORMS-248                        | A form draws its text inputs and selects at the height of an `input` component on the same page (32 px by default), under labels drawn on a 19 px line                                                                                                        | ✅     |
| APP-FORMS-250                        | A page form editing a table record, a page form posting to an endpoint and a sign-in form draw their single-line inputs and dropdowns at the height of an `input` component, as a hosted form does                                                            | ✅     |
| APP-FORMS-285                        | A hosted form takes the page form's `labelPlacement` and `stickyActions` with the same meaning: labels beside their controls, and a submit bar that stays in view and counts the changed fields                                                               | ✅     |
| APP-FORMS-DISPLAY-REGRESSION-5       | A visitor fills a long hosted form laid out as a settings page                                                                                                                                                                                                | ✅     |
| APP-FORMS-298                        | While a hosted form's submission is on its way, its submit button is disabled, marked busy, draws a spinner and reads "Sending…"; once the answer is in, it is enabled again and reads its own label                                                          | ✅     |
| APP-FORMS-299                        | The same form placed on an app page with `formRef` (the way a record is created from a page) shows the same in-flight state                                                                                                                                   | ✅     |
| APP-FORMS-300                        | A second press of the submit button, or Enter in a field, while the submission is on its way sends nothing more: the server receives exactly one submission                                                                                                   | ✅     |
| APP-FORMS-301                        | `display.pendingLabel` replaces the in-flight word, through a `$t:` key in the page language, and a French page that declares none reads « Envoi… »                                                                                                           | ✅     |
| APP-FORMS-302                        | When the server refuses a submission, the submit button is enabled again with its own label, each field the answer names shows its error, focus moves to the first of those fields, and the `onError` notice follows the field errors                         | ✅     |
| APP-FORMS-303                        | A refusal naming no field gives the submit button back with the focus on it, and shows the `onError` notice                                                                                                                                                   | ✅     |
| APP-FORMS-304                        | Under a reduced-motion preference the in-flight spinner stands still, and the button still reads its in-flight word                                                                                                                                           | ✅     |
| APP-FORMS-307                        | A hosted form whose `onSuccess` redirects to another page keeps its submit in flight from the accepted submission until the page leaves, through the redirect's delay; a redirect to an anchor on the same page gives the submit back once the answer is in   | ✅     |
| APP-FORMS-308                        | A page shown again from the browser's back-forward cache shows a submit that was left in flight at rest, with its own label                                                                                                                                   | ✅     |
| APP-FORMS-309                        | After a submission that leaves the visitor on the page, the focus is back on the submit button, never on the page's main region                                                                                                                               | ✅     |
| APP-FORMS-381                        | A form's required legend (« Fields marked * are required ») and the reason drawn under a refused field are set at the same body-small size as the field labels, never smaller                                                                                 | ✅     |
| APP-FORMS-422                        | A hosted form with `display.coverImage` draws the image across the top of its page, above the title, with its alt text, and `display.logo` draws the logo above the title with its own                                                                        | ✅     |
| APP-FORMS-423                        | On a multi-step form the cover image and the logo stay at the top of the page on every step                                                                                                                                                                   | ✅     |
| APP-FORMS-424                        | `display.favicon` is the icon the hosted form's page links in place of the app's, and the app's own pages keep theirs                                                                                                                                         | ✅     |
| APP-FORMS-425                        | A cover image, logo or favicon read from `javascript:`, `data:`, `http://`, an address opening with `//` or a relative path is refused when the config is read, the message quoting the address                                                               | ✅     |
| APP-FORMS-426                        | The same form placed in a page with `formRef` draws neither its cover image nor its logo, and the page keeps its own icon                                                                                                                                     | ✅     |
| APP-FORMS-427                        | With `display.shuffle.questions`, a respondent meets the questions in an order drawn anew at each visit: over several visits the order changes, and each visit shows every question once                                                                      | ✅     |
| APP-FORMS-428                        | While the questions are shuffled, a field named in `keepInPlace` and a section heading keep the place they are written in at every visit, and each question stays under its own section heading                                                               | ✅     |
| APP-FORMS-429                        | On a multi-step form, shuffled questions move only inside their own step, and the answers given on every step are stored                                                                                                                                      | ✅     |
| APP-FORMS-430                        | A choice field named in `display.shuffle.options` lists its options in an order drawn anew at each visit, and the stored answer is the chosen option's value                                                                                                  | ✅     |
| APP-FORMS-431                        | A name in `display.shuffle.keepInPlace` or `display.shuffle.options` that is not a field of the form, or an `options` entry naming a field without choices, is refused when the config is read, naming it                                                     | ✅     |
| APP-FORMS-492                        | The cover image takes its place as a 3:1 frame, cropped to fill it, before its file arrives and is requested with `fetchpriority="high"`, so the title under it does not move as it loads                                                                     | ✅     |
| APP-FORMS-575                        | A form with `display.welcome` opens on a welcome screen with its cover, a heading, its text and a start button, its questions not shown; pressing the button shows the first question with the focus on it, and the answers are stored                        | ✅     |
| APP-FORMS-576                        | The welcome takes the form's title and description when it names none, its text links open in a new tab, and its button reads "Start" on an English page, « Commencer » on a French one, or the `startLabel` given, through a `$t:` key                       | ✅     |
| APP-FORMS-506                        | A multi-step form shows the welcome before its first step only, and a one-question form shows it as the screen before its first question                                                                                                                      | ✅     |
| APP-FORMS-507                        | An edit link, a draft resumed from the mailed link and a draft restored by autosave open on the questions with their answers, never on the welcome                                                                                                            | ✅     |
| APP-FORMS-508                        | Without JavaScript the welcome is drawn above the questions with a start link to them, the form is sent and stored, and a refused post draws the page again on the questions with the answers posted                                                          | ✅     |
| APP-FORMS-509                        | A form placed in a page with `formRef` draws no welcome; on its own page, a `$query` prefill is kept behind the welcome, a reload shows the welcome again, and nothing about having started is stored in a cookie or in the browser's storage                 | ✅     |
| APP-FORMS-510                        | Markup written in the welcome's title is printed as the characters written, a `{{name}}` in the welcome is refused when the config is read, a shared password is asked before the welcome, and a form already answered says so instead of welcoming           | ✅     |
| APP-FORMS-511                        | An image section between questions draws its picture at its place with its alt text, loaded only as it is scrolled to, a question's image is drawn between its label and its control, a caption is printed under it, and the submission is unchanged          | ✅     |
| APP-FORMS-512                        | A video file is drawn with the browser's controls, named by its title, never playing by itself and fetching only its size until played, with its captions track; an audio file is drawn the same way and fetches nothing until played                         | ✅     |
| APP-FORMS-513                        | A PDF of this site is drawn in a frame named by its title, with a link that opens the file in a new tab                                                                                                                                                       | ✅     |
| APP-FORMS-514                        | A YouTube or Vimeo embed is a button that asks nothing of the provider until pressed; pressed, it opens the provider's player at the address the engine builds, in a sandboxed frame named by the title; without JavaScript it is a link to the video's page  | ✅     |
| APP-FORMS-515                        | A media address outside this site and https, a PDF on another site, a file of the wrong kind, a site other than YouTube or Vimeo, or an address that only looks like YouTube is refused when the config is read, the message quoting it                       | ✅     |
| APP-FORMS-516                        | Markup written in a media's alt text, title or caption is printed as the characters written, and nothing it holds runs                                                                                                                                        | ✅     |
| APP-FORMS-517                        | A question's media moves with it when questions are shuffled while a section's keeps its place, a section hidden by `visibleWhen` hides its media, a one-question form shows a section's media with the next question, and a `formRef` placement draws media  | ✅     |
| APP-FORMS-545                        | Without JavaScript a form with a welcome holds one level-1 heading, the welcome's, and the form's title is a level-2 heading under it; with JavaScript one level-1 heading is on screen before the start and after it                                         | ✅     |
| APP-FORMS-546                        | An embed on a question of a step that is fetched later is a button like any other, and pressing it loads the player in place on that step                                                                                                                     | ✅     |
| APP-FORMS-549                        | A page drawn again for a refused post without JavaScript keeps the form page's own framing and media policy, so an embeddable form still shows inside its host site, and it draws its media again                                                             | ✅     |
| APP-FORMS-550                        | A video's captions read from another site are refused when the config is read, the message quoting the address, while captions on this site are accepted                                                                                                      | ✅     |
| APP-FORMS-DISPLAY-PENDING-REGRESSION | A visitor sends a hosted form on a slow connection, presses twice, and is told once                                                                                                                                                                           | [ ]    |

### Implementation References

- **Schema**: `src/domain/models/app/forms/display.ts` — `FormDisplaySchema` with `submitLabel`, `pendingLabel`, per-form `theme` overrides, `coverImage`, `logo`, `favicon`, `shuffle` (`FormShuffleSchema`) and `welcome` (`FormWelcomeSchema`)
- **Schema (media)**: `src/domain/models/app/forms/fields/media.ts` — `FormMediaSchema`, the `media` key of a section (`fields/section.ts`) and of a question (`fields/standalone.ts`, `fields/table-bound.ts`)
- **Renderer (brand)**: `src/presentation/render/forms/form-head.tsx` (the page head) and `form-body.tsx` (the form title, drawn as the page `<h1>` on a hosted form and as a lower heading when embedded, where the cover and logo go above it)
- **Runtime (in-flight state)**: `src/presentation/render/forms/form-runtime.tsx` (submit handler), through the shared pending-control helper
- **E2E spec**: `specs/forms/display.spec.ts`
- **Renderer**: `src/presentation/render/forms/form-body.tsx` (form description) and `form-renderer-multi-step.tsx` (step description)
- **Related**: [multi-step.md](./multi-step.md) — the layouts that render a progress bar
- **Related**: [i18n.md](./i18n.md) — `$t:` resolution for `submitLabel`
- **Related**: `docs/architecture/patterns/theming-architecture.md` — per-form theme token layering
