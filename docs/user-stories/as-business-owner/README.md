# As a Business Owner

> The person Sovrium is built for (VISION §7; DEC-1856 and,
> for the desktop app's final shape, DEC-1882 in [decisions.md](../decisions.md); [ADR-092](../../architecture/decisions/092-desktop-ai-chat-editor.md) in `docs/architecture/decisions/`).

## Who this is

A non-technical owner or team lead: someone who runs a business, a department or a team, knows exactly
how the work goes, and has no wish to learn a tool's internals. They describe the business to an AI in
the desktop app; the AI builds and changes their apps; they use them every day on their own machine,
several at once if they like, each in its own Sovrium window. Putting an app online on Sovrium Cloud
starts with its waiting list, until Cloud opens; hosting it themselves is free.

They never write the configuration file, never see YAML or an option name, and are never asked to
choose between technical alternatives. The file is still there, in the app's folder: it is what
keeps the app theirs.

The technical generalist (the `as-developer/` role) is the secondary user. Every path they had stays.

## The design target

Every AI the owner can pick is **safe**: nothing that would lose, open or send out data is written
without the owner. How much it builds depends on the AI chosen: capable models, measured on Mistral
Medium 3.5, build an app end to end; a local model on a 16 GB machine is private and safe, best for
small changes, and its measured score is published (DEC-1983). The AI edits through the engine's typed edit operations, in business terms; the engine
resolves names, validates, repairs, plans any data change, asks consent before a loss, writes the file
and checks the result. A criterion here never depends on the AI being clever.

## Current choices

- French and English at launch.
- The assistant has no name and no persona.
- Sovrium Cloud AI shows that it is paid before any sign-in.
- Community templates are not in the first start step.

By DEC-1882: several apps run at once, one Sovrium window
each; technical details are never shown, and no setting reveals them; "Put online" joins the Sovrium
Cloud waiting list, with no price and no sign-in in the desktop app.

From the first release in which Sovrium Cloud can be bought (DEC-2119), the AI choice offers Sovrium
Cloud first, then the person's own key, then a local model. A person who has not paid uses their own key
or a local model, with the complete editor.

## Stories

Each story gives its own status. A criterion with no spec id yet takes one from `bun run ids:next` when
its spec is written.

| Folder                    | Stories                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`desktop/`](./desktop)   | First run, choose the AI for all apps, download a model, the three ways to start an app and a second app, switch apps, several windows, the app's name and logo, edit live, the Context tab, History and going back, explain a refusal, passwords and keys, use mode, Settings, join the Cloud waiting list, host it yourself, open an app I already have, connect an external AI client; and in `journeys/`, seven scenarios across those screens (the first app from a sentence, changing one's mind, two apps, coming back, being told what to do, changing the AI, never being stuck) |
| [`ai/`](./ai)             | Add what the business tracks, add a detail, choose who sees what, add a page, rename, find where something is: the typed edit operations, in the owner's terms                                                                                                                                                                                                                                                                                                                                                                                                                            |
| [`computer/`](./computer) | Tell me on my computer, keep it awake while the work runs, grant a folder, save documents into it, act when a file arrives, open something for me, let my assistant work on a folder, find a file, print it, copy it for me, a shortcut, turn computer access off                                                                                                                                                                                                                                                                                                                         |

## Not described here

No story here describes Sovrium Partner or Sovrium Builder, and none states a price.
