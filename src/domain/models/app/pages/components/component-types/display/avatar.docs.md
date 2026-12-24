# Avatars

> The `avatar` component: a person or a record as a small round mark, alone or as a stack read from the config or from records.

Use when the person asks: "show the team's faces on the project page", "show who is speaking at each session", "show my profile picture in the header", "show three faces and +2".

## Operation

No operation ships for this yet: edit the config below.

## Config

It draws `src`, else `initials`, else the initials of `label` (`Ada Lovelace` reads `AL`). Reference: shadcn/ui Avatar.

```yaml
pages:
  - name: team
    path: /team
    components:
      - { type: avatar, label: Ada Lovelace, src: /uploads/ada.avif, size: lg, status: online }
      - type: avatar
        label: Maintainers # names the stack for a screen reader
        max: 3 # members hidden beyond three read +N
        items:
          - { label: Ada Lovelace }
          - { label: Grace Hopper }
          - { label: Alan Turing }
          - { label: Katherine Johnson }
```

<!-- sovrium:options type:avatar -->

## Constraints

- `size` is `sm`, `default` or `lg`. Refused: `size: md`, with a message naming `default`.
- `shape: square` suits a record or an organisation.
- `src: $session.image` draws the signed-in visitor (see **Profile Avatars**).
- A group can also read people from records: `dataSource` with `userField`, or `users: $record.speakers`.
- `items`, `dataSource` and `users` are one choice. Refused when the config loads: two of them, or `dataSource` without `userField`.

## Prove it live

Open `/team`: Ada's photo shows with an online status dot, and the stack shows three marks then +1.
