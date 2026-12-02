# Media Components

> Media page components (image, icon, video, audio and iframe), with their responsive sizing, lazy loading, accessibility attributes and security sandboxing.

These components show pictures, icons, sound, video and embedded pages. Their settings go in `props`, where `$record.*` references resolve.

```yaml
components:
  - type: image
    props: { src: '$record.cover', alt: '$record.title', width: 640, height: 360, objectFit: cover }
  - type: icon
    props: { name: check-circle, size: 20, color: 'var(--color-primary)' }
```

`icon`, `video`, `audio` and `iframe` declare no options: the tables below list the `props` they read. An unknown key there becomes an HTML attribute, with no error. QR codes and file previews have their own page, **QR Codes & File Previews**.

## `image`

A picture. `src` is required. Give it `alt`, and `width` and `height` so nothing moves while it loads. Reference: no shadcn counterpart.

```yaml
- type: image
  variant: hero # loads first; other images load as the reader scrolls
  props:
    src: /images/office.avif
    srcDark: /images/office-dark.avif # shown while the page is dark
    alt: The team at work in the Lyon office
    width: 1200
    height: 600
    className: w-full h-auto
```

`srcset` and `sizes` pick a file by screen width, and `objectFit` (`cover`, `contain`, `fill`, `none`) scales it. `width` and `height` set the shape: a logo declared 160 × 58 stays that shape, cropped, unless `objectFit: contain`. Wrap an image in a `link` to make it clickable.

:::details Loading, alt text and dark copies

- Without `alt`, the image is decorative and hidden from a screen reader. Write one for every image that carries meaning.
- Set `props.loading: eager` on a small logo that must paint at once, or `lazy` on a hero far down the page.
- The `srcDark` copy downloads only once the page turns dark.
- A file that fails to load shows a placeholder.

:::

<!-- sovrium:options type:image -->

### An SVG in the app's colours

`inlineSvg` writes an SVG from your public directory into the page, so `fill="currentColor"` and `fill="var(--color-primary)"` follow your design in both schemes.

```yaml
components:
  - type: image
    inlineSvg: /plans/first-floor.svg # public/plans/first-floor.svg
    props: { alt: Floor plan of the first floor, width: 320, height: 200, className: text-primary }
```

`alt`, `width`, `height`, `id` and `className` reach the drawing. Use `srcDark` instead when the dark scheme needs another picture. To show a file a record names or a person uploaded, use `props.src`.

:::details When an inline SVG is refused or falls back

- `sovrium validate` refuses a reference, another site's address, a bucket file or a path with `..`. A path holds letters, digits, `.`, `_` and `-`; rename other files.
- `inlineSvg` with `props.src`, `props.srcDark` or `props.srcset` is refused. Choose one.
- A missing file, a file that is not an SVG, or an `inlineSvg` in a `kanban` or `gallery` card draws a plain image instead. `sovrium validate` prints a `Warning:` line and exits `0`.
- The drawing is cleaned first. Scripts, `on*` attributes, `<style>`, `<use>`, animations, embedded images, `<title>`, links and `url()` other than `#an-id` are removed, so export with paint on attributes and symbols flattened. Gradients and clip paths keep working.
- The public directory is `--publicDir`, then `SOVRIUM_PUBLIC_DIR`, then `public/` beside the config. With `--no-publicDir`, no drawing is found.

:::

## `icon`

An icon from the Lucide set, sized and stroked like the icons inside buttons and menus. Reference: no shadcn counterpart (shadcn/ui uses Lucide too).

| `props` key   | Description                                                                                 |
| ------------- | ------------------------------------------------------------------------------------------- |
| `name`        | Lucide icon name, mapped to the matching SVG. Substitutes `$variable`.                      |
| `size`        | Width and height in pixels. Without it the icon draws at 16 pixels.                         |
| `color`       | SVG stroke colour. Defaults to `currentColor`, so it inherits the surrounding text.         |
| `strokeWidth` | SVG stroke width. Defaults to 2.                                                            |
| `className`   | Tailwind classes, appended after the prestyle.                                              |
| `ariaLabel`   | Accessible label: sets `role="img"` and `aria-label`. Without it the icon is `aria-hidden`. |

## `video`

A player for a video file, or a YouTube or Vimeo address, which becomes an embed. Reference: no shadcn counterpart.

```yaml
- type: video
  props:
    src: /media/onboarding.mp4
    poster: /media/onboarding.avif
    controls: true
    aspectRatio: '16:9' # holds the shape before the file loads
    tracks:
      - { src: /media/onboarding.fr.vtt, kind: subtitles, srclang: fr, label: Français }
```

| `props` key   | Description                                                                                  |
| ------------- | -------------------------------------------------------------------------------------------- |
| `src`         | Direct video URL, or an embed URL. YouTube and Vimeo auto-convert to an iframe.              |
| `poster`      | Preview image shown before playback.                                                         |
| `controls`    | Show playback controls.                                                                      |
| `autoplay`    | Autoplay on load.                                                                            |
| `muted`       | Start muted.                                                                                 |
| `loop`        | Loop playback.                                                                               |
| `aspectRatio` | The shape the player holds before anything has loaded: `16:9`, `4:3`, or any `width:height`. |
| `tracks`      | Caption tracks in VTT: `src`, `kind`, `srclang`, `label`, and `default: true` on one track.  |
| `start`       | The second playback starts from: a number, or a `$record.<field>`.                           |
| `id`          | Names the player for a `seek` action.                                                        |

## `audio`

An audio player with the browser's own controls. Reference: no shadcn counterpart.

| `props` key | Description                                                        |
| ----------- | ------------------------------------------------------------------ |
| `src`       | Audio URL. Required for single-source audio.                       |
| `controls`  | Show playback controls.                                            |
| `autoplay`  | Autoplay on load.                                                  |
| `loop`      | Loop playback.                                                     |
| `sources`   | Several formats with their MIME types, for cross-browser fallback. |
| `start`     | The second playback starts from: a number, or a `$record.<field>`. |
| `id`        | Names the player for a `seek` action.                              |

### Playing from a moment

A `seek` action moves a player to a moment, so a transcript plays the call from the line the reader clicks. `target` is the player's `props.id`, `time` is in seconds, and `play: false` moves without playing.

```yaml
components:
  - type: video
    props: { id: call-player, src: /media/kickoff-call.mp4, controls: true }
  - type: list
    dataSource: { table: segments }
    listDisplay: { itemTemplate: { title: $record.line } }
    onRowClick: { type: seek, target: call-player, time: $record.start }
```

A button, a list or table row click, and a card's `onClick` can all run it.

:::details When a seek does nothing or is refused

- A `target` naming no `video` or `audio` on the page is refused at startup, unless it is built from the record (`clip-$record.id`).
- A YouTube or Vimeo embed cannot be moved. `start` still works on it.
- A player not on screen, such as one in a closed dialog, is left alone.

:::

## `iframe`

Another page, embedded. `src` and `title` are required. Reference: no shadcn counterpart.

| `props` key       | Description                                                                      |
| ----------------- | -------------------------------------------------------------------------------- |
| `src`             | Frame URL. Required.                                                             |
| `title`           | Accessible title. Required: a frame with no title is unannounceable.             |
| `sandbox`         | Sandbox attribute restricting what the frame may do.                             |
| `allow`           | Permissions granted to the frame, such as camera or microphone.                  |
| `width`, `height` | Responsive sizing.                                                               |
| `aspectRatio`     | The shape the frame holds before it loads: `16:9`, `4:3`, or any `width:height`. |

:::details Framing your own app, and ratios that are ignored

- Your app refuses to be framed. A `src` that is a path of the app (`/embeds/booking`) is allowed in its own frames; a full URL is treated as another site.
- An `aspect-*` class or a `props.style` aspect ratio wins over `aspectRatio`. A value that is not two positive numbers is ignored.

:::
