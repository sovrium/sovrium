# Form Display

> Change how a form looks, never what it stores, with `display`: button labels, cover and logo, welcome screen, progress, shuffling and media on questions.

Use when the person asks: "rename the Submit button", "add our logo and a cover photo", "a welcome screen before the questions", "say it takes about 6 minutes", "number the questions".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
forms:
  - id: 1
    name: onboarding
    title: Set up your workspace
    layout: multi-step
    submitTo: { storeSubmission: true }
    display:
      submitLabel: Complete registration
      pendingLabel: Sending...
      coverImage: { src: /brand/cover.avif, alt: '' } # cropped from its centre to 3:1
      logo: { src: /brand/logo.svg, alt: Riverside Studio }
      welcome: {} # a start screen on a first visit, with every default
      progress: { format: percent, bar: true }
      timeToComplete: 6m # "Takes about 6 minutes" under the title
      questionNumbers: true
    steps: [{ id: basics, fields: [workspace_name] }]
    fields: [{ kind: standalone, name: workspace_name, inputType: short-text, required: true }]
```

<!-- sovrium:options FormDisplaySchema -->

## Constraints

- `coverImage` and `logo` draw above the title on every step; `favicon` replaces the tab icon.
- `shuffle` reorders questions within their step, and the options of the fields named, at each visit.
- A `section` or a question takes `media`: an `image`, a `video`, an `audio`, a `pdf`, or an `embed` of a YouTube or Vimeo video. Nothing loads before it is wanted; an embed contacts YouTube or Vimeo only when pressed.
- Refused: an image, favicon or media address that is not a site path or an `https://` address; a `pdf` or a video's `captions` that is not a file of this site; an `embed` that is not a YouTube or Vimeo video page.
- Refused: `progress` on a single-page form; `timeToComplete` beside `availability.timeLimit`; a `{{name}}` in a welcome text; a `reset` success beside `availability.oneResponsePer`.
- An image or file read from another site shows that site the visitor's IP address; files in the app's public folder tell no one.
- A form placed with `formRef` draws no cover, logo, favicon or welcome.

## Prove it live

Open `/forms/onboarding` for the first time: the welcome screen shows the logo and cover, then a percentage bar on each step.
