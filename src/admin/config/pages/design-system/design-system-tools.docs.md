# Loading the Bundle in a Design Tool

> Which folder of the design-system bundle each design tool reads (Claude Design, design agents, Figma, Tokens Studio, Penpot, Style Dictionary) and how to load it.

Use when the person asks: "put our colours into Figma", "load our tokens in Penpot", "set up Claude Design with our brand", "build our tokens with Style Dictionary".

## Operation

No operation ships for this yet: export the bundle, then load its adapter folder in the tool.

```bash
sovrium design-system app.yaml --format bundle --output design-system
```

## Constraints

- Every adapter sits under the bundle's `adapters/` folder and holds the same tokens as `tokens/`.
- Claude Design, `claude-design/project/`: publish the folder as a Design System (the 0.2.47 format). Light and Dark are two colour themes. Add your logo from `assets/` in the page, since the project holds no media.
- Design agents, `design-md/DESIGN.md` and `design-md/.impeccable/design.json`: copy the folder to the project root. See **DESIGN.md for Design Agents**.
- Figma, `figma/light.tokens.json` and `figma/dark.tokens.json`: import both into one Variables collection with Figma's DTCG import, one mode each. Lengths are in px. Typography composites and easings are left out.
- Tokens Studio and Penpot, `tokens-studio/tokens.json`: load the file, holding a `global` set, `light` and `dark` colour sets, and two themes.
- Style Dictionary, `style-dictionary/config.json` and `style-dictionary/config.dark.json`: run `style-dictionary build --config adapters/style-dictionary/config.json` from the bundle root, then the same with `config.dark.json` for `.dark`.
- What the bundle holds and leaves out: **The Portable Bundle**. Bringing a tool's changes back: `sovrium design-system import <file|folder>`.

## Prove it live

```bash
cd design-system && style-dictionary build --config adapters/style-dictionary/config.json
```

It writes the light tokens in the formats the config names, with your `primary` colour among them.
