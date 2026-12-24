# Marker

> The `marker` component is a marker line inside a thread or a list: a status, a system note, a labelled break.

Use when the person asks: "show Yesterday between the messages", "say when someone joined the thread", "show that a reply is being written", "link back to the ticket from the thread".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: thread
    path: /thread
    components:
      - type: message-scroller
        height: 320px
        children:
          - { type: marker, content: Yesterday, variant: separator } # centred between two rules
          - { type: marker, content: Léa Moreau joined the thread, icon: user-plus } # decorative Lucide icon
          - { type: marker, content: Generating a reply, live: true } # announced when it changes
          - type: marker
            content: Opened from ticket 4821
            href: /tickets/4821 # the whole line is a link
            variant: border # a rule under the words
```

<!-- sovrium:options type:marker -->

## Constraints

- A `marker` is a quiet line inside a thread: a date break, someone joining, a reply being written. Reference: shadcn/ui Marker.
- `content` is required.
- Use it between `message` turns in a `message-scroller`, where it reads as part of the conversation without being a turn of its own.

## Prove it live

`/thread` shows "Yesterday" between two rules, and "Opened from ticket 4821" opens `/tickets/4821`.
