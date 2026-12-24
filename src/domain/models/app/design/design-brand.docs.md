# Logo & Voice

> `design.logo` and `design.voice`: the mark with its dark-mode file and misuse rules, and how the app speaks in each moment.

Use when the person asks: "add our logo", "use the white logo in dark mode", "we say tu, not vous", "no exclamation marks in the app", "how should error messages sound".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
design:
  logo:
    src: /logos/wordmark.svg # the dark-ink file, shown in light mode
    srcDark: /logos/wordmark-light.svg # the light-ink file, shown in dark mode
    alt: Riverside Studio # the app's name, not "logo"
    clearSpace: Leave clear space equal to the height of the mark on all four sides.
    minWidth: 96px
    misuse: [Never re-colour the mark., 'Never stretch, rotate or add effects.']
  voice:
    personality: [warm, direct, never condescending]
    pronoun: you
    prefer: ['Lead a call to action with its verb: Save, Delete.']
    avoid: [No exclamation marks in product chrome., No emoji.]
    tone:
      empty: Say what this is, then the one next action.
      error: State the constraint, then offer two ways forward. Never accuse.
      destructive: Name what is deleted, how many, and whether it is reversible.
```

<!-- sovrium:options LogoSchema -->

<!-- sovrium:options VoiceSchema -->

## Constraints on the logo

- `alt` is required with `src`.
- `srcDark` is named for the mode, not the ink. Leave it out when one file reads on both backgrounds.
- `src` and `srcDark` take a root-relative path (`/logos/wordmark.svg`, a file in the public directory or a bucket URL) or an `https://` URL.
- Refused: a bare relative path (it breaks on nested routes), `http://` (blocked as mixed content) and `data:` (inlined into every page).
- Write `clearSpace` relative to the mark, so it survives a resize. Put the rules you want enforced in `misuse`.
- Prefer SVG. A logo is served as uploaded and never re-encoded.

## Constraints on the voice

- Every field of `voice` is optional. Leave out the moments you have not thought about.
- `tone` takes the moments `empty`, `loading`, `error`, `success` and `destructive`. Each value tells a writer how to write that moment; the literal strings live under `languages`.
- `pronoun` is free text (`tu` or `vous` in French) and speaks for the default language. With several languages, the exports print it beside that language, for example `tu (fr)`.
- A zone of `design.zones` can depart from this voice, and its `pronoun` replaces the app's in the same language.

## Prove it live

`sovrium validate app.yaml` passes, then `sovrium design-system app.yaml` prints the logo's misuse rules and the voice's tone per moment.
