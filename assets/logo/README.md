# Sovrium logo files

The marks of Sovrium and its three offerings that this repository uses. Every file here is an
unmodified copy from the Sovrium brand kit, **version 0.5.0**. The kit is the source; this folder is
never edited by hand.

The license of the code grants no right in the name or the logo: see
[`TRADEMARK.md`](../../TRADEMARK.md).

## The mark

The name is set in Jost SemiBold, fixed as outlines, and cut out of a full block of ink with a raised
dot at the top left of the S. What shows through the letters is the surface behind.

- **`Sv`**, a square, where the space is square.
- **`Sovrium`**, a 5:2 rectangle, where there is room for the whole name.

The square mark of an offering carries its own letter in its own colour: `Sp` Partner (#1f7d38),
`Sb` Builder (#c2410c), `Sc` Cloud (#7d52d0). The ink is #1b1614 on a light surface and #ffffff on a
dark one.

## What is here

| File                                    | Use                                                                          |
| --------------------------------------- | ---------------------------------------------------------------------------- |
| `sovrium/mark.svg`                      | The square mark on a light surface                                           |
| `sovrium/mark-dark.svg`                 | The square mark on a dark surface                                            |
| `sovrium/lockup-light.svg`              | The full name on a light surface                                             |
| `sovrium/lockup-dark.svg`               | The full name on a dark surface                                              |
| `sovrium/avatar.svg`                    | A profile picture that a platform crops to a circle, and the app icon        |
| `sovrium/favicons/`                     | Browser icons: `favicon.svg` (follows the system theme), `.ico` and the PNGs |
| `{partner,builder,cloud}/mark.svg`      | The offering's square mark on a light surface                                |
| `{partner,builder,cloud}/mark-dark.svg` | The offering's square mark on a dark surface                                 |

Every SVG carries its own colours and needs no font, so it works as a plain image. Take a file as it
is: never redraw, recolour, outline or crop it.

## What reads these files

- The engine embeds `mark.svg` and `mark-dark.svg` of every folder here and serves them at
  `/assets/brand/<folder>/mark-light-outline.svg` and `mark-dark-outline.svg`. Those two addresses
  are fixed; `scripts/build/generate-embedded-static-assets.ts` maps them to the files. That is why
  the partner, builder and cloud folders hold those two files and nothing else. Without the
  `sovrium` pair, the build stops.
- The desktop app's icons are generated from `sovrium/`: see
  [`desktop/README.md`](../../desktop/README.md).

After adding, renaming or removing a mark, run
`bun run scripts/build/generate-embedded-static-assets.ts` and commit the manifest it writes. After
changing `sovrium/`, regenerate the desktop icons too.

## A new version of the kit

The kit is not in this repository: the maintainer copies the files above from it under the same
names, runs the command above, and updates the version at the top of this page.
