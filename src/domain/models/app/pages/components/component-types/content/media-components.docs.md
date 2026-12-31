# Media Components

> Pictures and icons: the `image` component with responsive sizing, lazy loading and a dark copy, and Lucide icons with `icon`.

Use when the person asks: "add our office photo to the home page", "show each product's cover picture", "use a different logo in dark mode", "put a check icon next to each benefit".

## Operation

No operation ships for this yet: edit the config below.

## Config

Settings go in `props`, where `$record.*` references resolve. Reference: no shadcn counterpart (shadcn/ui uses Lucide icons too).

```yaml
pages:
  - name: home
    path: /
    components:
      - type: image
        variant: hero # loads first; other images load as the reader scrolls
        props:
          src: /images/office.avif
          srcDark: /images/office-dark.avif # shown while the page is dark
          alt: The team at work in the Lyon office
          width: 1200
          height: 600
          className: w-full h-auto
      - type: icon
        props: { name: check-circle, size: 20, color: 'var(--color-primary)' }
```

<!-- sovrium:options type:image -->

## Constraints on `image`

- `src` is required. Give `width` and `height` so nothing moves while it loads.
- Without `alt`, the image is decorative and hidden from a screen reader. Write one for every image that carries meaning.
- `srcset` and `sizes` pick a file by screen width, and `objectFit` (`cover`, `contain`, `fill`, `none`) scales it.
- `width` and `height` set the shape: a logo declared 160 × 58 stays that shape, cropped, unless `objectFit: contain`.
- Wrap an image in a `link` to make it clickable.
- Set `props.loading: eager` on a small logo that must paint at once, or `lazy` on a hero far down the page.
- The `srcDark` copy downloads only once the page turns dark.
- A file that fails to load shows a placeholder.
- To draw an SVG in the app's colours, use `inlineSvg` (**SVG Images in the App's Colours**).
- QR codes and file previews have their own page, **QR Codes & File Previews**.

## Constraints on `icon`

- `icon` declares no options: it reads these `props`. An unknown key there becomes an HTML attribute, with no error.
- `name`: the Lucide icon name, mapped to the matching SVG. Substitutes `$variable`.
- `size`: width and height in pixels. Without it the icon draws at 16 pixels.
- `color`: the SVG stroke colour. Defaults to `currentColor`, so it inherits the surrounding text.
- `strokeWidth`: the SVG stroke width. Defaults to 2.
- `className`: Tailwind classes, appended after the prestyle.
- `ariaLabel`: the accessible label; sets `role="img"` and `aria-label`. Without it the icon is `aria-hidden`.
- Icons are sized and stroked like the icons inside buttons and menus.

## Prove it live

Open `/`: the office photo fills the width and the check icon is drawn in the primary colour. Switch the page to dark: the dark copy of the photo replaces it.
