# SVG Images in the App's Colours

> An `image` with `inlineSvg` writes an SVG from your public directory into the page, so its colours follow your design in both schemes.

Use when the person asks: "make the floor plan use our brand colour", "show our logo SVG in the theme colours", "the drawing should turn light in dark mode".

## Operation

No operation ships for this yet: edit the config below.

## Config

`fill="currentColor"` and `fill="var(--color-primary)"` in the file follow your design in both schemes.

```yaml
pages:
  - name: venue
    path: /venue
    components:
      - type: image
        inlineSvg: /plans/first-floor.svg # public/plans/first-floor.svg
        props:
          { alt: Floor plan of the first floor, width: 320, height: 200, className: text-primary }
```

## Constraints

- `alt`, `width`, `height`, `id` and `className` reach the drawing.
- Use `srcDark` instead when the dark scheme needs another picture. To show a file a record names or a person uploaded, use `props.src`.
- `sovrium validate` refuses a reference, another site's address, a bucket file or a path with `..`. A path holds letters, digits, `.`, `_` and `-`; rename other files.
- Refused: `inlineSvg` with `props.src`, `props.srcDark` or `props.srcset`. Choose one.
- A missing file, a file that is not an SVG, or an `inlineSvg` in a `kanban` or `gallery` card draws a plain image instead. `sovrium validate` prints a `Warning:` line and exits `0`.
- The drawing is cleaned first. Scripts, `on*` attributes, `<style>`, `<use>`, animations, embedded images, `<title>`, links and `url()` other than `#an-id` are removed, so export with paint on attributes and symbols flattened. Gradients and clip paths keep working.
- The public directory is `--publicDir`, then `SOVRIUM_PUBLIC_DIR`, then `public/` beside the config. With `--no-publicDir`, no drawing is found.

## Prove it live

`sovrium validate` prints no `Warning:` line for the file, and the page source of `/venue` holds an `<svg>` element where the image sits, not an `<img>`.
