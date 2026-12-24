# The Resizable Component

> `resizable` splits its first two children into panes with a handle the reader drags to share the space between them.

Use when the person asks: "let me drag the divider between the inbox and the message", "the list should take a third of the screen", "stack the two panels one above the other".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: inbox
    path: /inbox
    components:
      - type: resizable
        orientation: vertical # default horizontal, side by side
        defaultRatio: 0.3 # the first pane's share, default 0.5
        minSize: 200 # how far the first pane drags, in pixels
        children:
          - { type: text, content: Inbox }
          - { type: text, content: Message }
```

<!-- sovrium:options type:resizable -->

## Constraints

- It splits its first two `children` into panes with a draggable handle between them. Reference: shadcn/ui Resizable.
- `vertical` stacks the first pane above the second.
- The arrow keys move a focused handle.
- A page can hold several resizables; each keeps its own panes and handle.
- `type: split-pane` is refused with a message naming `resizable`. Rename the `type` and keep every key.

## Prove it live

`/inbox` shows Inbox above Message, the first pane at about 30% of the height; dragging the handle or pressing an arrow key on it moves the split.
