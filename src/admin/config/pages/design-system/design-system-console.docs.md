# Design System Console

> The console section that draws your design system at its rendered values (foundations, your own components, brand, voice) and the revocable link that publishes it to someone with no login.

`/_admin/design-system` draws the design system your config declares, at the values it really renders with. It is read-only, admin-only, and answers `404` to anyone else.

| Route                                    | What it draws                                                                                                                                   | Shown when                                                           |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `/_admin/design-system`                  | A summary of what `design` declares against the default, a row per page with a preview, and **Share and export**.                               | always                                                               |
| `/_admin/design-system/foundations`      | Every token (colour, type, spacing, radius, breakpoints, durations) at its resolved value, the type ladder, and each code syntax role's colour. | always                                                               |
| `/_admin/design-system/components`       | Your reusable components, grouped by kind, each drawn with where it is used.                                                                    | `components`                                                         |
| `/_admin/design-system/components/:name` | One declared component.                                                                                                                         | `components`                                                         |
| `/_admin/design-system/brand`            | The logo and its rules, imagery, what each colour is for, and the zones.                                                                        | `design` declares a logo, colour roles, imagery, principles or zones |
| `/_admin/design-system/voice`            | The principles, how the app addresses a reader, the tone per moment, and per-zone overrides.                                                    | reads `design.voice`                                                 |

The engine's own component types are shadcn/ui's, and `sovrium docs components` lists them. The console documents only yours.

## Foundations

The colour theme in the account menu switches the specimens and the console together; `?scheme=dark` links straight to dark. The values printed beside each swatch follow the scheme.

Colours are listed under shadcn/ui's names, in shadcn's order. An older name shows under its twin (`background-raised` as `card`). An extension such as `success` shows only when you declare it. Each `*-foreground` is measured against the colour it sits on, every other colour against `background`.

:::details Why a dark swatch shows a value you did not write

- A brand colour (`primary`, `secondary`, `accent`, `ring`, a chart colour) declared for light only keeps its light value in dark, and so does its text. So does a colour of your own with no platform default.
- Any other colour declared for light only, such as a background or border, takes the platform's dark default, so it never draws dark text on a dark page. Declare it in `darkColors` to change it.
- `primary-hover` and `primary-active`, when you declare neither, are derived from `primary`: a step lighter and a step darker.

:::

## Your components

The Components page shows each template in your `components` list, drawn live under your theme, with how many pages use it and **Copy $ref** to copy the line that places it. Templates declared `render: transparent` are not listed.

A template is drawn on sample data. Each `$variable` takes the value the first page in `pages` passes it, or its own name. Its page also carries a **Props** table of every variable it reads.

Samples come from your config, never from your instance's records or people: a text field reads `Sample <field>`, an option field its first option. Forms in a frame can be filled and pressed, and send nothing.

## Seeing a component at three widths

A component's page draws it at 1280, 768 and 375 pixels. Each is a real render at that width, so its media queries apply. A frame wider than the column is scaled down, and its heading says by how much ("shown at 51 %").

Use the same frame in your own pages with `viewport` on a `specimen`:

```yaml
- type: specimen
  subject:
    component: site-header
  viewport:
    width: 375
```

`viewport` needs `subject.component`, a template you declared.

## Share and export

**Share and export**, at the foot of the overview, offers the full bundle first, then the markdown brief, the token document and the theme stylesheet, and the terminal commands. They read `design` and nothing else. See **The Portable Bundle** for what each holds and every endpoint.

Each download of the zip, read of the manifest or read of the stylesheet is recorded in the audit log as a design read naming you.

## The share link

The **Share link** panel mints an unlisted, revocable address, `/s/design-system/{token}`, so a designer or client can read the charter without an account.

| Operation | Endpoint                                      | Notes                                                                                     |
| --------- | --------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Mint      | `POST /api/admin/design-system/shares`        | `201` with the id, the creation time, the token and the URL.                              |
| List      | `GET /api/admin/design-system/shares`         | `{ items, total }`. Live shares, metadata only: id and creation time.                     |
| Revoke    | `DELETE /api/admin/design-system/shares/{id}` | `200` once; `404` for an unknown or already-revoked id.                                   |
| Read      | `GET /s/design-system/{token}`                | Anonymous. No login, no cookie, no account.                                               |
| Download  | `GET /s/design-system/{token}.zip`            | Anonymous. The same bundle an admin downloads, without your pages; it dies with the link. |

The token is shown once, in the mint response, and stored only as a digest. If you lose the link, revoke it and mint another. A revoked link answers the same `404` as an unknown one, at once.

The reader page is one self-contained document with nothing to fill in or upload. Mint and revoke are both logged, a mint at `warning` severity, and neither records the token.

:::details What the link publishes

Anyone holding the URL reads the whole design system, so treat minting one as publishing:

- your principles, logo and its clear-space, size and misuse rules;
- your voice, pronoun, preferences, avoidances and tone per moment;
- every colour token with its value, usage and pairing;
- the type scale and the spacing, radius, breakpoint, font and duration tokens;
- your imagery rules and icon set;
- the guidance for each of your components;
- as a download, the token files, stylesheets and component kit, which a reader keeps after you revoke. Your pages are never included, even with `?pages=true`.

It never contains an environment-variable value or record data.

:::

## Related reading

- **Design System**: the `design` key the console draws.
- **The Portable Bundle**: what the download holds, the facet endpoints and each design tool's folder.
- **Type Scale**: the ladder the Foundations page renders.
- **Admin Dashboard**: the rest of the console.
- **Console Customization**: how your `design` paints the chrome around these specimens, and the accessibility floor it cannot remove.
- **Activity Monitoring**: where a mint and a revoke are recorded.
