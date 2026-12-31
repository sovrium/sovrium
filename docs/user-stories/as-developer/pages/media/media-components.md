# Media Components

> **Feature Area**: Pages - Media Components (Image, Video, Audio, Iframe, QR Code)
> **Schema**: `src/domain/models/app/pages/components/index.ts`
> **E2E Specs**: `specs/pages/media/`

---

## Overview

Sovrium pages support media components for embedding images, videos, audio players, and iframes. These are standard page section components (`type: 'image'`, `type: 'video'`, `type: 'audio'`, `type: 'iframe'`) that render rich media content with accessibility, responsive sizing, and performance optimizations. All four take props-level configuration only.

---

## US-PAGES-MEDIA-MEDIA-COMPONENTS-001: Image Component

**As a** developer,
**I want to** add image components to pages with responsive sizing and accessibility attributes,
**so that** users see optimized, accessible images that adapt to screen size and handle errors gracefully.

### Configuration

```yaml
# Simple image
pages:
  - name: about
    path: /about
    components:
      - type: image
        props:
          src: /images/team-photo.jpg
          alt: Our team at the annual retreat
          width: 800
          height: 600
          loading: lazy
          objectFit: cover

# Responsive image with srcset
pages:
  - name: product
    path: /products/:slug
    components:
      - type: image
        props:
          src: /images/product-default.jpg
          alt: $record.name
          srcset:
            - src: /images/product-400w.jpg
              width: 400
            - src: /images/product-800w.jpg
              width: 800
            - src: /images/product-1200w.jpg
              width: 1200
          sizes: '(max-width: 600px) 400px, (max-width: 1024px) 800px, 1200px'
          objectFit: contain
          loading: lazy

# Clickable image (wrapped in link)
pages:
  - name: gallery
    path: /gallery
    components:
      - type: link
        props:
          href: /gallery/full-size
        children:
          - type: image
            props:
              src: /images/gallery-thumb.jpg
              alt: Gallery thumbnail - mountain landscape
              width: 400
              height: 300
              objectFit: cover
```

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                                                                                                         | Status |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-MEDIA-001                | `type: 'image'` is a valid component type in page components                                                                                                                                                                                                                                                      | ✅     |
| APP-PAGES-MEDIA-002                | `props.src` is required; `props.alt` is required for accessibility                                                                                                                                                                                                                                                | ✅     |
| APP-PAGES-MEDIA-003                | `loading: 'lazy'` defers image loading until near viewport                                                                                                                                                                                                                                                        | ✅     |
| APP-PAGES-MEDIA-004                | `srcset` and `sizes` enable responsive image selection                                                                                                                                                                                                                                                            | ✅     |
| APP-PAGES-MEDIA-005                | `width` and `height` dimension props set intrinsic size                                                                                                                                                                                                                                                           | ✅     |
| APP-PAGES-MEDIA-006                | `objectFit` (cover/contain/fill/none) controls image scaling                                                                                                                                                                                                                                                      | ✅     |
| APP-PAGES-MEDIA-007                | Fallback rendering displays placeholder on image load error                                                                                                                                                                                                                                                       | ✅     |
| APP-PAGES-MEDIA-008                | Image wrapped in a `link` component creates a clickable image                                                                                                                                                                                                                                                     | ✅     |
| APP-PAGES-MEDIA-IMAGE-REGRESSION   | User can complete full image component workflow                                                                                                                                                                                                                                                                   | ✅     |
| APP-PAGES-MEDIA-033                | An `image` with no `props.loading` renders `loading="lazy"`                                                                                                                                                                                                                                                       | ✅     |
| APP-PAGES-MEDIA-034                | An `image` with `variant: hero` and no `props.loading` renders `loading="eager"` and `fetchpriority="high"`, never `lazy`                                                                                                                                                                                         | ✅     |
| APP-PAGES-MEDIA-035                | An explicit `props.loading` wins over both defaults: `eager` on a plain image and `lazy` on a hero render as written                                                                                                                                                                                              | ✅     |
| APP-PAGES-MEDIA-IMAGE-REGRESSION-2 | Images default to lazy loading while the hero loads first                                                                                                                                                                                                                                                         | ✅     |
| APP-PAGES-MEDIA-038                | An `image` names itself `image` on `data-slot` in every variant, keeping its alternative text                                                                                                                                                                                                                     | ✅     |
| APP-PAGES-MEDIA-050                | An `image`'s `width` and `height` are written as attributes only, never an inline size, so its classes size it while its aspect ratio is still reserved before the file arrives                                                                                                                                   | ✅     |
| APP-PAGES-MEDIA-051                | An `image` given `width` and `height` and no size class keeps that box once a file of another ratio loads, the picture cropped to cover it                                                                                                                                                                        | ✅     |
| APP-PAGES-MEDIA-052                | An `image` with `props.srcDark` shows `src` in the light scheme and `srcDark` once the page turns dark, and writes no `srcDark` attribute into the page                                                                                                                                                           | ✅     |
| APP-PAGES-MEDIA-053                | In a row template, `props.srcDark` substitutes `$record` as `props.src` does, so each record shows its own dark variant                                                                                                                                                                                           | ✅     |
| APP-PAGES-MEDIA-060                | `inlineSvg` takes only a literal path to an `.svg` file under `public/`: a token, another origin, a bucket address, a path that climbs out and another format are refused at `sovrium validate`, naming the source                                                                                                | ✅     |
| APP-PAGES-MEDIA-061                | `inlineSvg` beside `props.src`, `props.srcDark` or `props.srcset` is refused, naming both keys                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-MEDIA-062                | A drawing painting `currentColor` takes the colour around it, in the light scheme and in the dark one                                                                                                                                                                                                             | ✅     |
| APP-PAGES-MEDIA-063                | A drawing painting `var(--color-<token>)`, on an attribute or in a `style` attribute, takes that token in both schemes                                                                                                                                                                                            | ✅     |
| APP-PAGES-MEDIA-064                | Nothing in a drawing can load or run anything once it reaches the page                                                                                                                                                                                                                                            | ✅     |
| APP-PAGES-MEDIA-065                | A gradient inside a drawing still paints, and the ids of a drawing cannot collide with those of the page                                                                                                                                                                                                          | ✅     |
| APP-PAGES-MEDIA-066                | A drawing keeps the anatomy of an image: named by `alt` alone, sized by its attributes and classes, with no image attribute on it                                                                                                                                                                                 | ✅     |
| APP-PAGES-MEDIA-067                | A drawing with no `alt` is decorative, and a screen reader does not meet it                                                                                                                                                                                                                                       | ✅     |
| APP-PAGES-MEDIA-068                | A drawing whose file is missing falls back to a plain image, and the page still answers                                                                                                                                                                                                                           | ✅     |
| APP-PAGES-MEDIA-069                | A file named `.svg` that is not a drawing never reaches the page, and falls back to a plain image                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-MEDIA-070                | A link under `public/` that leaves the directory is not read into the page                                                                                                                                                                                                                                        | ✅     |
| APP-PAGES-MEDIA-071                | `sovrium validate` warns of a drawing whose file is missing or is not a drawing, naming the page and the path, and still passes                                                                                                                                                                                   | ✅     |
| APP-PAGES-MEDIA-072                | `sovrium build` writes the sanitised drawing into the page it generates                                                                                                                                                                                                                                           | ✅     |
| APP-PAGES-MEDIA-073                | A drawing is drawn in a reusable template and in a row template, as an image is                                                                                                                                                                                                                                   | ✅     |
| APP-PAGES-MEDIA-074                | A record holding `<svg>` in its rich text still has it stripped: only a file the operator shipped is drawn                                                                                                                                                                                                        | ✅     |
| APP-PAGES-MEDIA-075                | An `image` with no `inlineSvg` stays an `<img>`, and no drawing reaches the page                                                                                                                                                                                                                                  | ✅     |
| APP-PAGES-MEDIA-076                | A record token naming a drawing in a slot the schema leaves open is refused, and a drawing key forged there writes no markup                                                                                                                                                                                      | ✅     |
| APP-PAGES-MEDIA-077                | With `props.srcDark`, only the copy the colour scheme shows is fetched up front: a hero keeps `fetchpriority="high"` on its light copy only, an explicit `loading: eager` applies to the light copy, and the dark copy is always `loading="lazy"` with no priority, so it downloads only once the page turns dark | ✅     |

### A picture for each scheme (`-052`, `-053`)

```yaml
components:
  - type: image
    props:
      src: /plans/second-storey-ink.svg
      srcDark: /plans/second-storey-chalk.svg
      alt: Floor plan of the second storey
```

`props.srcDark` is the file the image shows when the page is dark, as `design.logo.srcDark` is for the app's logo. The image renders as two `<img>` elements sharing the one `alt`: the `src` one hidden under `.dark`, the `srcDark` one shown only under it. The switch follows the root's `.dark` class, which the theme toggle and the colour-scheme script set, so a reader who picks a scheme by hand sees its picture; a `<picture>` keyed on `prefers-color-scheme` would follow the operating system instead and is not used. Without `srcDark` the image renders as a single element. `srcDark` substitutes `$record.*` in a row template, as `src` does (`-053`).

There is no `altDark`: the two files picture the same thing, so one `alt` names both, as `design.logo` has one `alt` for its two files. Neither `srcDark` nor a `data-src-dark` copy is written into the page (`-052`).

### A drawing inside the page (`-060` .. `-075`)

```yaml
components:
  - type: image
    inlineSvg: /plans/first-floor.svg
    props:
      alt: Floor plan of the first floor
      className: text-primary
```

`src` points an `<img>` at a file, and a file behind an `<img>` is a sealed document: it cannot read `currentColor` or the design tokens, so its strokes stay at the hex values in the file whatever the theme. `inlineSvg` draws the file into the page instead, so `fill="currentColor"` and `fill="var(--color-primary)"` resolve against the page and follow the theme toggle. Without the key, nothing changes (`-075`).

**The source is a literal path, checked at decode (`-060`).** A drawing in the page is part of the page, so only a file the operator shipped may become one. The key lives at the top of the node rather than in the open `props` bag so the schema can hold it: a leading `/`, plain segments, `.svg`. A `$record.` token, any other token, a template input filled with one, another origin, a bucket address (`/api/buckets/…`, same-origin and full of what people upload), `..` and an encoded `..` are refused with a message quoting the source. Uploaded SVGs are out of scope, and `<svg>` in a record's rich text stays stripped (`-074`).

**Beside `srcDark`, not across it (`-061`).** `srcDark` is two files behind two `<img>`, and `inlineSvg` is one file that follows the scheme through its colours, so a node names one or the other: `inlineSvg` with `props.src`, `props.srcDark` or `props.srcset` is refused. `srcDark` keeps its meaning, its `$record` substitution and its rendering. A drawing that needs a different picture in the dark scheme, not just other colours, is two images with `srcDark`.

**A separate sanitiser profile, in the canonical module (`-064`).** Beside the rich-text and email profiles of `src/domain/kernel/sanitize/html-sanitization.ts`, an allowlist of SVG geometry and paint. What happens to each carrier:

| In the file                                                                                                                            | Decision                                                 | Why                                                                                                                                                                     |
| -------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `<script>`                                                                                                                             | Removed, with its content                                | It runs                                                                                                                                                                 |
| `on*` attributes                                                                                                                       | Removed                                                  | They run                                                                                                                                                                |
| `href` and `xlink:href`, on any element, `javascript:` included                                                                        | Removed                                                  | One allowlist answer for every address; nothing kept needs one                                                                                                          |
| `<a>`                                                                                                                                  | Unwrapped, its drawing kept                              | The link can go and the picture stay                                                                                                                                    |
| `<use>`                                                                                                                                | Removed                                                  | It can load another document, and even a same-document one resolves ids against the whole page once inlined. Expanding it would be a second renderer. Flatten on export |
| `<foreignObject>`                                                                                                                      | Removed, with its content                                | It holds HTML, which this profile does not read                                                                                                                         |
| `<style>`                                                                                                                              | Removed, with its content                                | Its rules would apply to the whole page, and its `url()` loads. Keep paint on attributes, or in a `style` attribute                                                     |
| `<animate>`, `<animateTransform>`, `<animateMotion>`, `<set>`                                                                          | Removed                                                  | They can write an attribute after the sanitiser has run, including an event handler or an address                                                                       |
| `<image>`, `<feImage>`, `<iframe>`, `<object>`, `<embed>`, `<link>`, `<base>`, `<meta>`                                                | Removed                                                  | They load                                                                                                                                                               |
| `url()` naming anything but `#fragment`, on a paint, `filter`, `mask`, `clip-path` or `marker-*` attribute or in a `style` declaration | That attribute or declaration removed                    | It loads. A backslash in the value counts as such, since CSS escapes can spell `url(`                                                                                   |
| `url(#fragment)` and `id`                                                                                                              | Rewritten, with a prefix per file on both sides (`-065`) | A gradient is a drawing, and it loads nothing; an `id` is unique on a page only if the file cannot pick one the page holds                                              |
| `style` attribute                                                                                                                      | Kept, for the paint properties only                      | Drawing tools export paint this way                                                                                                                                     |
| `<title>`                                                                                                                              | Removed                                                  | `alt` is the one name (`-066`), and a title would show as a tooltip the author never wrote                                                                              |
| Comments, the XML declaration, a doctype                                                                                               | Removed                                                  | Nothing in a page reads them, and a doctype can declare entities                                                                                                        |

**The name (`-066`, `-067`).** `alt` becomes `role="img"` and `aria-label`; with no `alt` the drawing takes `aria-hidden="true"`, which is how an `<img>` with an empty `alt` reads. `data-slot="image"`, `width`, `height`, `id` and `className` reach the `<svg>`; `src`, `alt`, `loading` and `fetchpriority` do not.

**A file that cannot be drawn (`-068`, `-069`, `-070`, `-071`).** Missing, not a drawing (no `<svg>` root, whatever its name says), or a link leaving `public/`: the node falls back to the plain `<img src alt>` it would have been, which cannot run what it points at, shows the placeholder any failed image shows, and never fails the page. `sovrium validate` says so on one `Warning:` line naming the page and the path and exits `0`, as it does for a missing `markdown.file`.

**Where the file is found.** On the render path, against the public directory the server resolved (`--publicDir`, then `SOVRIUM_PUBLIC_DIR`, then `public/` beside the config file), through the same containment the public route applies: real path resolved first, so a link cannot leave the directory, and the secret blocklist still answers. That directory is on disk in every distribution, so nothing here goes through the compiled binary's embedded file system, and `sovrium build` reads the same way (`-072`). `sovrium bundle` carries `public/` whole. `--no-publicDir` means no drawing is found, so every one falls back.

**Competitive note.** [Svigent Tools](https://wordpress.org/plugins/?p=363897) for WordPress sanitises on upload and can turn an `<img>` into an inline `<svg>` so `currentColor` works; [Statamic's `svg` tag](https://v6.statamic.dev/tags/svg) sanitises on upload and on output. Both draw the line at the upload. Here there is no upload: the trust line is "the operator shipped the file", stated in the schema, with the sanitiser behind it.

### The image on the shadcn/ui anatomy

Reference: no shadcn counterpart (the `<img>` of shadcn/ui's blocks)

shadcn/ui draws a picture as a plain `<img>` with its corners rounded and its content cropped to cover. `image` does the same (`-038`): every variant names its `<img>` `image` on `data-slot` and keeps its alternative text. The default variant has rounded-lg corners and covers its box; `avatar` stays round, `thumbnail` rounded-md and `hero` rounded-xl. No variant draws a border. The radii follow shadcn's radius scale.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts` → `ComponentTypeSchema` (type `image`)
- **Props**: `src/domain/models/app/components/props.ts` → `ComponentPropsSchema`
- **Dark-scheme source (MEDIA-052..053)**: `renderImage` in `src/presentation/render/registry/media-components.ts` reads `props.srcDark`, drops it and its `data-src-dark` copy, and draws the variant twice with the scheme classes merged last.
- **Loading defaults (MEDIA-033..035)**: `withLoadingDefaults` in `src/presentation/render/elements/media-renderers.tsx` adds `loading="lazy"` to every image whose author wrote no `props.loading`, except the one most likely to be the page's Largest Contentful Paint element, which a lazy default would delay: `variant: hero` renders `loading="eager"` and `fetchpriority="high"`. An explicit `props.loading` is kept as written. `width` and `height` reach the element when the author writes them (MEDIA-005); no dimension is invented when they are absent.

---

## US-PAGES-MEDIA-MEDIA-COMPONENTS-002: Video Component

**As a** developer,
**I want to** embed video content with playback controls and embed URL auto-detection,
**so that** users can watch self-hosted or third-party video content with a consistent player experience.

### Configuration

```yaml
# Self-hosted video
pages:
  - name: tutorial
    path: /tutorials/:slug
    components:
      - type: video
        props:
          src: /videos/getting-started.mp4
          poster: /images/video-poster.jpg
          controls: true
          autoplay: false
          muted: false
          loop: false
          aspectRatio: '16:9'
          tracks:
            - src: /captions/en.vtt
              kind: subtitles
              srclang: en
              label: English

# YouTube embed (auto-detected from URL)
pages:
  - name: showcase
    path: /showcase
    components:
      - type: video
        props:
          src: https://www.youtube.com/watch?v=dQw4w9WgXcQ
          aspectRatio: '16:9'
          controls: true

# Vimeo embed
pages:
  - name: demo
    path: /demo
    components:
      - type: video
        props:
          src: https://vimeo.com/123456789
          aspectRatio: '4:3'
          autoplay: true
          muted: true
```

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                                              | Status |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-MEDIA-009              | `type: 'video'` is a valid component type in page components                                                                                                                                                           | ✅     |
| APP-PAGES-MEDIA-010              | `props.src` accepts direct video URL or embed URL (YouTube/Vimeo)                                                                                                                                                      | ✅     |
| APP-PAGES-MEDIA-011              | `poster` displays a preview image before playback                                                                                                                                                                      | ✅     |
| APP-PAGES-MEDIA-012              | `controls`, `autoplay`, `muted`, `loop` boolean props control playback                                                                                                                                                 | ✅     |
| APP-PAGES-MEDIA-013              | `aspectRatio` (16:9, 4:3, custom) controls responsive sizing                                                                                                                                                           | ✅     |
| APP-PAGES-MEDIA-014              | YouTube/Vimeo URLs auto-convert to iframe embed with correct parameters                                                                                                                                                | ✅     |
| APP-PAGES-MEDIA-015              | `tracks` array supports subtitle/caption tracks (VTT format)                                                                                                                                                           | ✅     |
| APP-PAGES-MEDIA-VIDEO-REGRESSION | User can complete full video component workflow                                                                                                                                                                        | ✅     |
| APP-PAGES-MEDIA-039              | A self-hosted `video` names itself `video` on `data-slot` and sits on the muted ground, in the light and the dark scheme                                                                                               | ✅     |
| APP-PAGES-MEDIA-046              | `props.start` cues a self-hosted `video` at that second before playback, and `start` is not written onto the element                                                                                                   | ✅     |
| APP-PAGES-MEDIA-047              | `props.start` reads a `$record.<field>`, so each video drawn from a row starts at its own second                                                                                                                       | ✅     |
| APP-PAGES-MEDIA-048              | `props.start` on a YouTube or Vimeo address starts the embed at that second through the embed's own address                                                                                                            | ✅     |
| APP-PAGES-MEDIA-054              | A track entry with `default: true` is the player's default track, and an entry without the key is not                                                                                                                  | ✅     |
| APP-PAGES-MEDIA-055              | `aspectRatio` holds the player at that ratio before anything has loaded, and a player without the key is left as it was                                                                                                | ✅     |
| APP-PAGES-MEDIA-056              | `aspectRatio` holds a YouTube or Vimeo embed at that ratio too                                                                                                                                                         | ✅     |
| APP-PAGES-MEDIA-057              | A player's own `aspect-*` class or `aspect-ratio` style wins over `aspectRatio`                                                                                                                                        | ✅     |
| APP-PAGES-MEDIA-086              | A self-hosted `video` with `controls: true` draws Sovrium's player under the picture, never over it, with Play, Mute, a position slider, the time and Full screen, while a YouTube or Vimeo embed keeps its own player | ✅     |
| APP-PAGES-MEDIA-087              | Full screen shows the picture and the player's controls together, turns into Exit full screen, and pressing it again leaves full screen                                                                                | ✅     |
| APP-PAGES-MEDIA-088              | A video declaring a subtitles or captions track draws a Captions toggle that shows and hides them, and a video declaring none draws no toggle                                                                          | ✅     |
| APP-PAGES-MEDIA-089              | A video with `autoplay` waits on its Play button for a reader whose system asks for reduced motion, and plays on its own for any other reader                                                                          | ✅     |
| APP-PAGES-MEDIA-090              | Classes under `design.components.video` reach the player's parts, `player`, `controls`, `button`, `bar` and `time`, while `root` stays on the picture                                                                  | ✅     |

### The video on the shadcn/ui anatomy

Reference: no shadcn counterpart

A self-hosted `video` is named `video` on `data-slot` (`-039`) and spans its column with rounded-lg corners on the muted ground (`--muted`), which shows while the poster or the first frame loads. It draws no border. A YouTube or Vimeo address becomes an embedded frame.

### Starting at a moment (APP-PAGES-MEDIA-046 .. -048)

Decision: DEC-691.

```yaml
components:
  - type: video
    props: { id: call-player, src: /media/kickoff-call.mp4, controls: true, start: 90 }
```

`props.start` is the second the player opens on: a number, or a `$record.<field>` in a row template or on a record page. A self-hosted player is cued there before the reader presses play; a YouTube or Vimeo address starts there through its own address (`start=` for YouTube, `#t=…s` for Vimeo). The key is read by the renderer, never passed through to the element as an HTML attribute. `props.id` names the player for a `seek` action (`US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-SEEK`).

### Default track and a held shape (APP-PAGES-MEDIA-054 .. -059)

A `tracks` entry takes `src`, `kind`, `srclang`, `label` and `default`. `default: true` reaches the `<track>`, so captions are on without the viewer asking (`-054`). The attribute is the contract, not `textTracks[].mode`: the browser still decides from the user's own preferences.

`aspectRatio` on a `video` or an `iframe`, written `width:height`, sets the element's own `aspect-ratio`, so the box holds its shape before the poster or the metadata arrives and the page does not shift when they do: a `video` file (`-055`), a YouTube or Vimeo address on a `video` (`-056`), an `iframe` (`-058`). An author's own `aspect-*` class, a breakpoint-prefixed one included, or an `aspect-ratio` in `props.style` wins (`-057`, `-059`), as it does for the ratio an `image` derives from its `width` and `height`.

### A player Sovrium draws (APP-PAGES-MEDIA-086 .. -090)

Decision: DEC-1853.

A self-hosted `video` with `controls: true` draws the same player as an `audio` (see US-PAGES-MEDIA-MEDIA-COMPONENTS-003), under the picture rather than over it, plus Full screen (`-086`, `-087`). Full screen takes the picture and the bar together, so the controls stay with the picture. A video declaring a `subtitles` or `captions` track draws a Captions toggle (`-088`); a track with `default: true` starts it pressed. A video with `autoplay` waits on Play for a reader whose system asks for reduced motion (`-089`).

The picture is the `root` of `design.components.video`; `player` is the box holding the picture and the bar, and `controls`, `button`, `bar` and `time` name the rest (`-090`). A YouTube or Vimeo address keeps its embed and its own player.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts` → `ComponentTypeSchema` (type `video`)
- **Props**: `src/domain/models/app/components/props.ts` → `ComponentPropsSchema`

---

## US-PAGES-MEDIA-MEDIA-COMPONENTS-003: Audio Component

**As a** developer,
**I want to** embed audio players in pages,
**so that** users can listen to audio content with standard playback controls.

### Configuration

```yaml
# Simple audio player
pages:
  - name: podcast
    path: /podcast/:episode
    components:
      - type: audio
        props:
          src: /audio/episode-42.mp3
          controls: true
          autoplay: false
          loop: false

# Audio with multiple source formats
pages:
  - name: music
    path: /music/:track
    components:
      - type: audio
        props:
          sources:
            - src: /audio/track.opus
              type: audio/opus
            - src: /audio/track.ogg
              type: audio/ogg
            - src: /audio/track.mp3
              type: audio/mpeg
          controls: true
          loop: true
```

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                                                  | Status |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-MEDIA-016              | `type: 'audio'` is a valid component type in page components                                                                                                                                                               | ✅     |
| APP-PAGES-MEDIA-017              | `props.src` is required for single-source audio                                                                                                                                                                            | ✅     |
| APP-PAGES-MEDIA-018              | `controls`, `autoplay`, `loop` boolean props control playback                                                                                                                                                              | ✅     |
| APP-PAGES-MEDIA-019              | `sources` array supports multiple formats with MIME types                                                                                                                                                                  | ✅     |
| APP-PAGES-MEDIA-AUDIO-REGRESSION | User can complete full audio component workflow                                                                                                                                                                            | ✅     |
| APP-PAGES-MEDIA-040              | An `audio` player names itself `audio` on `data-slot` and spans its column, with no muted box of its own                                                                                                                   | ✅     |
| APP-PAGES-MEDIA-049              | `props.start` cues an `audio` player at that second before playback, and `start` is not written onto the element                                                                                                           | ✅     |
| APP-PAGES-MEDIA-078              | An `audio` with `controls: true` draws Sovrium's player, a group named Audio player holding Play, Mute, a position slider and the elapsed and total time, and the browser's own controls are gone                          | ✅     |
| APP-PAGES-MEDIA-079              | Play starts the sound and turns into Pause, Pause stops it, Mute silences it and turns into Unmute, and the elapsed time follows playback                                                                                  | ✅     |
| APP-PAGES-MEDIA-080              | From the keyboard, Tab goes from Play to the slider, then to Mute, Space on Play plays, and on the slider each arrow moves 5 seconds, Home goes to the start and End to the end, the slider reading its position as a time | ✅     |
| APP-PAGES-MEDIA-081              | On a page in French, the player and every control in it are named in French                                                                                                                                                | ✅     |
| APP-PAGES-MEDIA-082              | Classes under `design.components.audio`, on `root` and on the `controls`, `button`, `bar` and `time` parts, reach the player's box and each of its parts                                                                   | ✅     |
| APP-PAGES-MEDIA-083              | A `seek` action moves a drawn player to its moment, and the slider and the time show that moment                                                                                                                           | ✅     |
| APP-PAGES-MEDIA-084              | An `audio` without `controls` draws no controls of either kind, while a player beside it that asks for them is drawn                                                                                                       | ✅     |
| APP-PAGES-MEDIA-085              | With scripts turned off, an `audio` with `controls: true` still shows the browser's own controls, so the page still plays                                                                                                  | ✅     |

### The audio player on the shadcn/ui anatomy

Reference: no shadcn counterpart

An `audio` player is named `audio` on `data-slot` (`-040`) and spans its column. The browser draws its own transport controls; Sovrium draws no box of its own around them.

### A player Sovrium draws (APP-PAGES-MEDIA-078 .. -085)

Decision: DEC-1853.

```yaml
components:
  - type: audio
    props: { id: episode-43, src: /media/episode-43.mp3, controls: true }
design:
  components:
    audio:
      parts: { button: rounded-none, bar: h-1, time: font-mono }
```

`controls: true` draws Sovrium's own player instead of the browser's (`-078`), the same in every browser: Play and Pause, Mute and Unmute, a position slider, and the elapsed and total time (`-079`). The controls form one group named for assistive technology; each control has a name in the page language (`-081`), renamable under `sovrium.<key>`. Tab goes from Play to the slider, then to Mute (the time takes no stop), and the slider moves 5 seconds per arrow key, to the start on Home and to the end on End (`-080`). A `seek` action drives the drawn player (`-083`): the element stays a real `<audio>`, and keeps the `id` and the other attributes the author wrote.

An `audio` element draws nothing of its own, so the player's box is the `root` of `design.components.audio` and takes `props.className`; `controls`, `button`, `bar` and `time` name its parts (`-082`). Its `data-slot` names are `audio`, `audio-controls`, `audio-button`, `audio-bar` and `audio-time`.

A player without `controls` draws none (`-084`), and loads no player code. With scripts off, the page keeps the browser's own controls (`-085`): the drawn player replaces them once its code has loaded. Volume, position and speed are the reader's, never config.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts` → `ComponentTypeSchema` (type `audio`)
- **Props**: `src/domain/models/app/components/props.ts` → `ComponentPropsSchema`

---

## US-PAGES-MEDIA-MEDIA-COMPONENTS-004: Iframe Embed

**As a** developer,
**I want to** embed external content via iframes with security and accessibility controls,
**so that** users can view third-party widgets, maps, or documents within the page.

### Configuration

```yaml
# Simple iframe embed
pages:
  - name: map
    path: /contact
    components:
      - type: iframe
        props:
          src: https://www.openstreetmap.org/export/embed.html?bbox=-0.004017,51.4768,-0.0012,51.4786
          title: Office Location Map
          width: '100%'
          height: 450
          sandbox: allow-scripts allow-same-origin

# Embedded document with permissions
pages:
  - name: video-call
    path: /meeting
    components:
      - type: iframe
        props:
          src: https://meet.example.com/room-123
          title: Video Conference
          aspectRatio: '16:9'
          allow: camera; microphone; fullscreen
          sandbox: allow-scripts allow-same-origin allow-popups
```

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                       | Status |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-MEDIA-020               | `type: 'iframe'` is a valid component type in page components                                                                                   | ✅     |
| APP-PAGES-MEDIA-021               | `props.src` is required; `props.title` is required for accessibility                                                                            | ✅     |
| APP-PAGES-MEDIA-022               | `sandbox` attribute restricts iframe capabilities for security                                                                                  | ✅     |
| APP-PAGES-MEDIA-023               | Responsive sizing via `width`/`height` or `aspectRatio`                                                                                         | ✅     |
| APP-PAGES-MEDIA-024               | `allow` attribute grants specific permissions (camera, mic, etc.)                                                                               | ✅     |
| APP-PAGES-MEDIA-IFRAME-REGRESSION | User can complete full iframe component workflow                                                                                                | ✅     |
| APP-PAGES-MEDIA-041               | An `iframe` names itself `iframe` on `data-slot`, keeps its title, and is framed by a border on the page background rather than on a muted fill | ✅     |
| APP-PAGES-MEDIA-043               | An iframe of a page from the same app loads, and that page answers with a same-origin framing policy                                            | ✅     |
| APP-PAGES-MEDIA-044               | The page hosting the iframe, and every page no iframe names, keeps refusing to be framed                                                        | ✅     |
| APP-PAGES-MEDIA-045               | An iframe of a public file from the same app loads                                                                                              | ✅     |
| APP-PAGES-MEDIA-058               | `aspectRatio` holds an `iframe` at that ratio, and an `iframe` without the key is left as it was                                                | ✅     |
| APP-PAGES-MEDIA-059               | An `iframe`'s own `aspect-*` class or `aspect-ratio` style wins over `aspectRatio`                                                              | ✅     |

### The iframe on the shadcn/ui anatomy

Reference: no shadcn counterpart

An `iframe` is named `iframe` on `data-slot` (`-041`) and keeps its `title`, `sandbox` and `allow`. It spans its column with rounded-lg corners and a border (`--border`) on the page background (`--background`), so an embed that loads with a transparent page shows no grey slab behind its content.

### Embedding a page of the same app

Every response refuses to be framed (`Content-Security-Policy: frame-ancestors 'none'`, `X-Frame-Options: DENY`), with one exception: a response whose path is the same-origin `src` of an `iframe` declared in the app's own pages — a path starting with `/`, its query ignored — answers `frame-ancestors 'self'` and `X-Frame-Options: SAMEORIGIN` instead, so only the app itself can frame it. Every other response keeps refusing, the hosting page included.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts` → `ComponentTypeSchema` (type `iframe`)
- **Props**: `src/domain/models/app/components/props.ts` → `ComponentPropsSchema`

---

## US-PAGES-MEDIA-MEDIA-COMPONENTS-005: QR Code Component

**As a** developer building something that gets printed or shown on a screen someone photographs,
**I want to** render a QR code for a link or an arbitrary URL directly in a page,
**so that** a ticket, a receipt, an event page or a table card carries a scannable code without my
generating images out of band and uploading them.

### Configuration

```yaml
pages:
  - name: ticket
    path: /ticket/:id
    components:
      # Encode a tracked short link — scans are attributed to it
      - type: qr-code
        link: event-checkin

      # Or an arbitrary value, including one from the record
      - type: qr-code
        value: $record.checkinUrl
        size: 240
        ecc: H
        props:
          aria-label: Check-in code
```

### It renders server-side, with no island

A QR is a deterministic function of its payload, so the SVG is emitted during SSR and the component
ships **no client JavaScript at all**. That is unusual among the interactive components and worth
stating: it costs nothing in the island payload budget, works with JS disabled, and prints correctly
from the browser's own print dialog.

Which is also why it belongs beside `image` and `iframe` rather than in the data components: it is a
static rendering of a value, not a live view of anything.

### `link` versus `value`

| Prop    | Encodes                                                                                               |
| ------- | ----------------------------------------------------------------------------------------------------- |
| `link`  | A declared or runtime link's short URL, carrying the QR marker so scans are counted apart from clicks |
| `value` | Any string — a URL, a record field, a template result                                                 |

Exactly one is required. `link` is the one worth reaching for: a QR encoding a _destination_ can never
be re-pointed and its scans can never be measured, which defeats most of the reason to print one.

**A `link` reference is NOT validated at decode time**, and the asymmetry with `formRef` is
deliberate. A form is config-only, so a dangling `formRef` is always an authoring error. A link may
legitimately be minted at runtime — and a poster is designed before the campaign is set up more often
than the reverse — so rejecting the config would refuse a valid workflow.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                       | Status |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-MEDIA-025             | A `qr-code` component renders an inline `<svg>` in the server response                                                                                          | ✅     |
| APP-PAGES-MEDIA-026             | The page ships no additional client JavaScript for it                                                                                                           | ✅     |
| APP-PAGES-MEDIA-027             | `link` encodes that link's short URL, carrying the QR marker                                                                                                    | ✅     |
| APP-PAGES-MEDIA-028             | `value` encodes an arbitrary string, including a resolved record field                                                                                          | ✅     |
| APP-PAGES-MEDIA-029             | Declaring both `link` and `value`, or neither, fails validation                                                                                                 | ✅     |
| APP-PAGES-MEDIA-030             | Honours `size` and the `ecc` error-correction level, and the symbol scales without pixelation                                                                   | ✅     |
| APP-PAGES-MEDIA-031             | The SVG carries an accessible name and a painted quiet zone                                                                                                     | ✅     |
| APP-PAGES-MEDIA-032             | A `link` naming a slug that does not exist yet still renders: it is not a decode-time error                                                                     | ✅     |
| APP-PAGES-MEDIA-REGRESSION-QR   | Render a ticket page, scan its code, and see the scan attributed to the link                                                                                    | ⏳     |
| APP-PAGES-MEDIA-036             | A `qr-code` carries `data-component-type="qr-code"`, as every rendered component does                                                                           | ✅     |
| APP-PAGES-MEDIA-037             | A `qr-code` in a record drawer's `children` encodes the opened record's value, never the literal `$record` token, and follows the record when another one opens | ✅     |
| APP-PAGES-MEDIA-QR-REGRESSION-2 | A stock clerk opens two products and scans each one's label                                                                                                     | [ ]    |
| APP-PAGES-MEDIA-042             | A `qr-code` names itself `qr-code` on `data-slot` and shrinks to its symbol, on a white quiet zone that stays white in the dark scheme, ringed faintly          | ✅     |

### A QR beside a record (`-036`, `-037`)

A QR bound to a record encodes that record's value wherever it is placed: in a drawer (`-037`), and in a gallery or kanban card, where each card encodes its own record (pinned with the card slots, `APP-PAGES-GALLERY-018` and `APP-PAGES-KANBAN-028`). A page-level QR keeps its server-rendered, script-free rendering (`-026`); how a record-bound one is drawn once the record is known is the implementation's choice, as long as the markup carries the encoded value in `data-qr-value`.

### The QR code on the shadcn/ui anatomy

Reference: no shadcn counterpart

A `qr-code` is named `qr-code` on `data-slot` (`-042`), beside `data-component-type` and `data-qr-value`. It shrinks to its symbol instead of spanning its column, and sits on a white quiet zone eight pixels deep with rounded-lg corners and a faint ring in the foreground colour at a tenth of its strength. The quiet zone stays white in the dark scheme: a scanner needs dark modules on a light ground, and a symbol drawn on the dark page background would not scan.

`qr-code` has no key for a caption, so none is drawn under the symbol.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/content/qr-code.ts` — beside
  `image` and `iframe`, since a QR is a static rendering of a value rather than a live view of
  anything
- **Payload rule**: `src/domain/models/app/links/qr-code-validation.ts` — the `link`/`value`
  exclusion. Two independent optional fields cannot state "exactly one of" at the field level, and
  the per-branch struct has no refinement hook, so the rule sits beside the identically-shaped
  `select` `options`/`dataSource` exclusion and is bundled into the same final `Schema.filter`
- **Renderer**: the `COMPONENT_REGISTRY` entry — SSR only, no island
- **Encoder**: `src/domain/models/app/links/qr-code-service.ts`

## Coverage Summary

| User Story         | Title        | Spec Count | Status |
| ------------------ | ------------ | ---------- | ------ |
| US-PAGES-MEDIA-001 | Image        | 34         | ✅     |
| US-PAGES-MEDIA-002 | Video        | 20         | ✅     |
| US-PAGES-MEDIA-003 | Audio        | 14         | ✅     |
| US-PAGES-MEDIA-004 | Iframe Embed | 11         | ✅     |
| US-PAGES-MEDIA-005 | QR Code      | 11         | ✅     |
| **Total**          |              | **90**     |        |
