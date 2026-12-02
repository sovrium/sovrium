# Design System

> `design` holds the tokens plus what tokens cannot carry (principles, the mark, the voice, what each colour is for, the zone map), and exports the lot for designers and agents.

`design` holds your tokens and the rules behind them. `sovrium design-system` hands both over as a file, so a teammate or an agent adding a page later follows your rules instead of guessing.

```yaml
design:
  principles:
    - Restraint over ornament
    - The visitor is the hero, not the product
    - Colour is spent on error, and nowhere else
```

`principles` is an ordered list. It prints at the top of every export.

## One key per decision

Each token category is a direct key of `design`, named for the decision it makes. The token keys have their own articles: **Theme Overview & Colors**, **Baseline & Dark Mode**, **Typography**, **Type Scale**, **Spacing, Radius & Elevation**, **Responsive Design**, **Animations**, **Density** and **Component Styles**.

<!-- sovrium:options DesignSchema depth=1 -->

:::details When a `theme` key is refused

There is no `theme` key any more, nor `design.theme` or `design.scales`. `sovrium validate` refuses them as unknown properties. Move each member to the `design` key of the same name.

:::

## Logo

```yaml
design:
  logo:
    src: /logos/wordmark.svg # the dark-ink file, shown in light mode
    srcDark: /logos/wordmark-light.svg # the light-ink file, shown in dark mode
    alt: Acme # the app's name, not "logo"
    clearSpace: Leave clear space equal to the height of the mark on all four sides.
    minWidth: 96px
    misuse:
      - Never re-colour the mark.
      - Never stretch, rotate or add effects.
      - Never place it on a busy photograph without a plate.
```

`srcDark` is named for the mode, not the ink. Leave it out when one file reads on both backgrounds. `alt` is required with `src`. Write `clearSpace` relative to the mark, so it survives a resize. Put the rules you want enforced in `misuse`.

Prefer SVG. A logo is served as you uploaded it and never re-encoded.

<!-- sovrium:options LogoSchema -->

:::details When a logo `src` is refused

`src` and `srcDark` take a root-relative path (`/logos/wordmark.svg`, for a file in the public directory or a bucket URL) or an `https://` URL. `sovrium validate` refuses a bare relative path (it breaks on nested routes), `http://` (blocked as mixed content) and `data:` (inlined into every page).

:::

## Voice

How the app speaks. Every field is optional.

```yaml
design:
  voice:
    personality: [warm, direct, never condescending]
    pronoun: you
    prefer:
      - 'Lead a CTA with its verb: Deploy, Save, Delete.'
      - Every empty state carries a guidance line naming the next action.
    avoid:
      - No exclamation marks in product chrome.
      - No emoji.
    tone:
      empty: Say what this is, then the one next action.
      loading: Say how long, and that they can leave.
      error: State the constraint, then offer two ways forward. Never accuse.
      success: One line, ending in a period. No fireworks.
      destructive: Name what is deleted, how many, and whether it is reversible.
```

`pronoun` is free text (`tu` or `vous` in French) and speaks for the default language. With several languages, the exports print it beside that language, for example `tu (fr)`. Each `tone` value tells a writer how to write that moment. The literal strings live under `languages`. Leave out the moments you have not thought about.

<!-- sovrium:options VoiceSchema -->

## Colour roles

`design.colorRoles` says what each colour is for: `usage` (and what it is not for) and `pairsWith`, the token it sits against. The full option table is in **Component Styles**.

:::details When a colour role is refused

Every key must name a colour in `design.colors`. `sovrium validate` refuses any other and lists the colours you declared. `pairsWith` is not checked, so it can name a platform token you never redeclared.

:::

## Imagery

How the app looks where tokens cannot reach: photography, illustration and icons.

<!-- sovrium:options ImagerySchema -->

`iconSet` names one icon set (a name, not a URL or a package) so every author searches the same one. `imagery` names no file: images are declared where they are used, in pages, records and buckets.

## Zones

`design.zones` maps route patterns to zones, and lets a zone's voice depart from `design.voice`. A zone's `pronoun` replaces the app's in the same language.

```yaml
design:
  zones:
    - { pattern: '/app/*', zone: product }
    - { pattern: 'everything else', zone: marketing }
```

<!-- sovrium:options DesignZoneSchema -->

## Component guidance

Guidance for your own reusable components lives on the template, as `components[].guidance`: `usage` (what it is), `when` (what selects it over its neighbours) and `dont` (the misuse to refuse). All three are optional.

## Exporting it

```bash
sovrium design-system app.yaml                                  # the agent brief, on stdout
sovrium design-system app.yaml --format design-md --output DESIGN.md  # for design agents
sovrium design-system app.yaml --format json --output tokens.json
sovrium design-system app.yaml --format bundle --output design-system
sovrium design-system app.yaml --format bundle --pages --output design-system  # with your pages
```

The command runs offline, so it fits a pre-commit hook or a CI step.

- The brief (the default) lists each colour's light and dark value side by side.
- `--format json` writes a W3C DTCG document. Sovrium's own layer (principles, logo, voice, colour roles, imagery, guidance) sits in `$extensions` under `com.sovrium.design-system`.
- `--format bundle` writes the brief, the tokens for both modes, the theme CSS and a rendered component kit into a folder. `--pages` adds your pages, drawn as the app draws them.
- `--format design-md` writes the file design agents read. See **DESIGN.md for Design Agents**.

An admin reads the same content at runtime from `GET /api/admin/design-system.json` (`?mode=dark` for the dark palette), `GET /api/admin/design-system.md` and `GET /api/admin/design-system.zip`. Anyone else gets a `404`. The design-system console shows it as a page and can share it behind a revocable link.

:::details When the export is refused or leaves a value out

- An unknown `--format`, or `--mode` with any format but `json`, is refused.
- A config that fails validation is refused, so nothing is exported for an app that cannot boot.
- DTCG has no dark scheme inside one file. Export the dark palette as a second document with `--mode dark` (or `?mode=dark`). Its colours are your `darkColors`, then brand colours declared only in `colors`, then the platform's dark defaults.
- `design.elevation.*` and spacing values DTCG cannot express keep their raw CSS text under `$extensions`, not in the token tree.

:::

## Importing it back

`sovrium design-system import` reads tokens exported from a design tool back into `design`. See **Importing Design Tokens**. Reworked pages come back with `--pages`: see **Importing Designed Pages**.
