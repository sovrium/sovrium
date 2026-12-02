# Console Customization

> What you can change about the built-in admin console (whether it is served at all, and how your own design paints it), plus the accessibility floor no configuration can remove.

You choose whether the operator console is served, and your `design` paints it. Nothing else about it is configurable: its pages, navigation and words ship with the release.

```yaml
admin: false # serve no console at /_admin; omit it, or write true, to serve it
```

`SOVRIUM_ADMIN=off` removes the console for one deployment and wins over `admin: true`, without failing the boot. The path `/_admin` is fixed; put a reverse proxy in front to serve it elsewhere.

To change the console's words or structure, switch it off and build your own pages.

:::details When `admin` or a route is refused

- `admin` must be `true` or `false`. An object, a path or `null` is refused at boot.
- The console owns `/_admin` and every `/_admin/**` path. A page, form or redirect under it is refused at boot, naming both.

:::

## What your design changes

The console wears your colours, typefaces, radius, elevation, motion and component styling. Anything you did not declare keeps Sovrium's value, one token at a time: declaring `design.colors.primary` moves the console's primary and nothing else.

Its sizes stay its own, large so anyone can read and hit them: 48px controls, 17px body text, 15px secondary text, 32px page headings (28px on a phone).

| Key                   | Reaches                                                                                                                                                                                                                             |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `design`              | Your **colour roles** above all: the console's chrome paints from `background`, `foreground`, `primary` and their siblings in some 350 places. Radii and fonts follow wherever a step you named matches a utility the console uses. |
| `typeScale`           | Your `families` only: the console is set in your typefaces. Your steps do not reach it, and the console keeps its own text sizes.                                                                                                   |
| `components`          | Your classes on every engine component the console draws, without their size classes (heights, widths, padding, margin, gap, font sizes and leading). A `replace: true` is not carried.                                             |
| `ramps`, `colorRoles` | Carried, and read today by the design-system pages rather than by the stylesheet.                                                                                                                                                   |

| Not cascaded                     | Why                                                                                                                                               |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `spacing`, `density`             | Sizes. The console keeps its own spacing and control sizes, so your ladder never makes it denser or looser.                                       |
| `zones`                          | A map from _your_ route patterns to zones. Against console paths it matches nothing, so importing it would leave the console with no zone at all. |
| `logo`                           | Identity, not a token. The console is Sovrium's; putting your mark on it would credit our product to you.                                         |
| `voice`, `principles`, `imagery` | Writing and asset guidance for the surfaces _you_ author. The console's own words are ours.                                                       |

## The floor you cannot remove

Your classes are added to the console's own recipe, never put in its place, and the focus ring is applied after them. You can make a console button look like anything; you cannot make it unfocusable. Whatever you declare, the console still starts, renders and works with a keyboard.

## What is never yours

| Not configurable      | Why                                                                                                              |
| --------------------- | ---------------------------------------------------------------------------------------------------------------- |
| The console's pages   | Its structure ships in the binary, version-locked to the release. Upgrading Sovrium upgrades the console.        |
| Its navigation        | Same. A page you cannot reach is a page that is not there.                                                       |
| Its backend           | The `/api/admin/*` routes are admin-gated reads. No config key reaches them, and none adds a write path.         |
| Its identity          | Its logo, its voice, its zone map. You restyle the console; you do not rebrand it.                               |
| Configuration editing | There is none, here or anywhere in the self-hosted product. Config is code; you change an app by editing a file. |

Your config can only remove a page whose capability is off: the **API keys** page answers `404` while `auth.apiKeys` is off. It never adds one.

## Working on the console itself

The console lives in Sovrium's own repository, in `src/admin/`, so changing it is a contribution to Sovrium. Preview it there with hot reload:

```bash
bun run app:admin
```

This boots `src/admin/preview.ts`, which adds the `auth` block `app.ts` leaves out. Sign in at `/login` with the `AUTH_ADMIN_*` credentials from `src/admin/.env.example`.

## Related reading

- **Admin Dashboard**: the console itself, its surfaces and its read API.
- **Design System Console**: the console section that documents your system at its rendered values.
- **Design System**: the `design` key that governs your own pages.
- **Component Styles**: restyling an engine component type across your app.
- **Density**: the row, control, gap and text ladder.
- **Environment Variables**: `SOVRIUM_ADMIN` and its siblings.
