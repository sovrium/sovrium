# Pages in Figma, Penpot and Claude Design

> What each design tool receives from a page export: Figma boards and variables, one Penpot file, and a Claude Design canvas that mounts your design system.

Use when the person asks: "open our pages in Figma", "my designer uses Penpot", "put our screens on a Claude Design canvas", "why are the links dead on the canvas".

## Operation

No operation ships for this: run the command below from the project folder.

## Config

```bash
sovrium design-system app.yaml --format bundle --pages --output design-system
```

```text
design-system/adapters/
├── figma/pages/home.figma.json   # read by the Sovrium Figma plugin
├── penpot/riverside-studio.penpot # every page, imported with no plugin
└── claude-design/canvas/
    ├── canvas.json          # one canvas page per section: public, sign-in, signed-in, role pages
    ├── home/Home.dc.html    # one board per page, nodes marked with data-kit and data-sovrium-id
    ├── sovrium-export.json  # what each board drew, so a re-import tells a deletion from a config change
    ├── pages.css            # the stylesheet the boards are painted with
    └── ds/<app>/            # your design system: tokens.json, fonts/, components/bundle.js
```

## Constraints on Figma and Penpot

- Figma: one board per page at 375px, plus one per breakpoint your layout uses. Containers are auto-layout frames with spacing bound to the bundle's Figma variables (`spacing/4`).
- Figma: kit components are instances; templates and data-bound nodes are locked. Bound text reads as its value's name in brackets.
- Penpot: one Penpot page per page, each a 375px board of flex frames. Tokens come from `tokens-studio/tokens.json`.
- Penpot has no breakpoints, so only the base layout is drawn, and a breakpoint layout survives the round trip unchanged.
- Refused on import: a `.penpot` file in Penpot's older binary format. Open it in Penpot 2 and export it again.

## Constraints on Claude Design

- Buttons and badges on a board mount your design system's own components. Publish the Claude Design project first, then open the canvas and let it install that published project in place of the record the export wrote.
- A board loads nothing but the `https` images your config names. Links point at `#`, and bound text shows a placeholder such as `[name]`.
- Each component's rules travel as attributes: **Claude Design Canvas Rules**.
- A page drawn taller than 8000px, the canvas's board limit, stops at the limit with a note on the canvas. The output names it with its height.
- Bringing edits back from any of the three: **Importing Designed Pages**.

## Prove it live

The command exits 0, and `design-system/adapters/claude-design/canvas/canvas.json` lists one entry per page.
