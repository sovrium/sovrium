# Logo and app name

> Show the business's name and logo instead of the technical app name.

Use when the person asks: "put my logo and business name on the app", "rename the app", "use our logo".

## What it means

`name` is the technical identifier and stays lowercase. `displayName` is the name people read: sign-in card, console, emails. `design.logo` is the logo file, placed in the project's `public/` folder and served from `/`.

In the Sovrium desktop app, the person renames the app from the menu on its name, **Rename this app…**: no tool there changes the name, so point them to it.

## Config

```yaml
name: riverside-studio
displayName: Riverside Studio
design:
  logo:
    src: /logo.svg # public/logo.svg
    srcDark: /logo-light.svg # optional, for dark mode
    alt: Riverside Studio
pages:
  - name: home
    path: /
    meta: { title: Riverside Studio, favicon: ./favicon.svg }
    components:
      - { type: image, props: { src: /logo.svg, alt: Riverside Studio, className: h-10 } }
```

## Engine features

- **App Metadata**: `name` and `displayName`.
- **Design System**: `design.logo`, drawn in the operator console's app tile.
- **Media Components** (`components-presentation/media-components`): an `image` on a page.
- **SEO & Metadata**: `meta.title` and `favicon`.

## Prove it live

`sovrium validate` passes. The sign-in card reads Riverside Studio, and `/` shows the logo.

## When they say it's wrong

- "The name has a capital or an accent and is refused": put it in `displayName`; `name` stays like `riverside-studio`.
- "The logo is a broken image": the file must be in `public/` under that name.
