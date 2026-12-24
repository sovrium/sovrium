# Design System Console

> The console section at `/_admin/design-system` that draws the design system at its rendered values, and the frame that shows a component at three widths.

Use when the person asks: "show me our colours and fonts", "see how the header looks on a phone", "which pages use this block", "does our dark mode look right".

## Operation

No operation ships for this yet: edit the config below. The section draws whatever `design` and `components` declare.

## Config

```yaml
components:
  - name: site-header # listed on the Components page, with where it is used
    type: container
    element: header
    children: [{ type: text, element: h1, content: Riverside Studio }]
pages:
  - name: header-on-phone
    path: /header-on-phone
    components:
      - type: specimen
        subject: { component: site-header }
        viewport: { width: 375 } # a real render at that width
```

## Constraints on the pages

| Route                                    | What it draws                      |
| ---------------------------------------- | ---------------------------------- |
| `/_admin/design-system`                  | What `design` changes, page rows   |
| `/_admin/design-system/foundations`      | Every token at its resolved value  |
| `/_admin/design-system/components`       | Your templates, drawn live by kind |
| `/_admin/design-system/components/:name` | One template and its props         |
| `/_admin/design-system/brand`            | Logo, imagery, colour roles, zones |
| `/_admin/design-system/voice`            | Principles, address, tone per zone |

- Read-only and admin-only; anyone else gets `404`. The summary page carries **Share and export** (see **Design System Share Link**); foundations add the type ladder (see **Type Scale**) and each code syntax role's colour.
- Components appear with `components`, each with how many pages use it and **Copy $ref**; a template declared `render: transparent` is not listed. Brand appears when `design` declares a logo, colour roles, imagery, principles or zones; voice reads `design.voice`.
- The engine's own component types are shadcn/ui's, listed by `sovrium docs components`. The console documents only yours.

## Constraints on what is drawn

- A template is drawn on sample data: each `$variable` takes the value the first page in `pages` passes it, or its own name. Its page carries a **Props** table of every variable it reads.
- Samples come from your config, never your records or people: a text field reads `Sample <field>`, an option field its first option. Forms in a frame can be filled and pressed, and send nothing.
- A component's page draws it at 1280, 768 and 375 pixels, each a real render with its media queries. A frame wider than the column is scaled down, its heading saying by how much ("shown at 51 %").
- `viewport` on a `specimen` needs `subject.component`, a template you declared.

## Constraints on colours

- The colour theme in the account menu switches the specimens and the console together; `?scheme=dark` links straight to dark. Printed values follow the scheme.
- Colours are listed under shadcn/ui's names, in its order. An older name shows under its twin (`background-raised` as `card`). An extension such as `success` shows only when declared.
- Each `*-foreground` is measured against the colour it sits on, every other colour against `background`.
- A brand colour (`primary`, `secondary`, `accent`, `ring`, a chart colour) declared for light only keeps its light value in dark, and so does its text; so does a colour of your own with no platform default.
- Any other colour declared for light only takes the platform's dark default, so it never draws dark text on a dark page. Declare it in `darkColors` to change it.
- Undeclared `primary-hover` and `primary-active` derive from `primary`: a step lighter and a step darker.

## Prove it live

`/_admin/design-system/components/:name`, opened on the `site-header` template, draws the header at three widths and counts one page using it; `/header-on-phone` shows it at 375 pixels.
