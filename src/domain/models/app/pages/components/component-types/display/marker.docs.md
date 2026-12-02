# Marker

> The `marker` component is a marker line inside a thread or a list: a status, a system note, a labelled break.

A `marker` is a quiet line inside a thread: a date break, someone joining, a reply being written. `content` is required. Reference: shadcn/ui Marker.

Use it between `message` turns in a `message-scroller`, where it reads as part of the conversation without being a turn of its own.

```yaml
components:
  - type: marker
    content: Yesterday
    variant: separator # centred between two rules
  - type: marker
    content: Léa Moreau joined the thread
    icon: user-plus # a decorative Lucide icon
  - type: marker
    content: Generating a reply
    live: true # announced when it changes
  - type: marker
    content: Opened from ticket 4821
    href: /tickets/4821 # the whole line is a link
    variant: border # a rule under the words
```

<!-- sovrium:options type:marker -->
