# Embedded Pages

> The `iframe` component: another page or site shown inside yours, with its title, sandbox, permissions and shape.

Use when the person asks: "embed our booking calendar in the page", "show the map from another site", "put the signup form from our other tool in the page".

## Operation

No operation ships for this yet: edit the config below.

## Config

`src` and `title` are required. Reference: no shadcn counterpart.

```yaml
pages:
  - name: contact
    path: /contact
    components:
      - type: iframe
        props:
          src: https://maps.example.org/embed/riverside-studio
          title: Map to Riverside Studio # required: a frame with no title is unannounceable
          sandbox: allow-scripts
          aspectRatio: '16:9'
```

## Constraints on `props`

- `iframe` declares no options: it reads these `props`. An unknown key there becomes an HTML attribute, with no error.
- `src`: the frame URL. Required.
- `title`: the accessible title. Required.
- `sandbox`: the sandbox attribute restricting what the frame may do.
- `allow`: permissions granted to the frame, such as camera or microphone.
- `width`, `height`: responsive sizing.
- `aspectRatio`: the shape the frame holds before it loads: `16:9`, `4:3`, or any `width:height`.
- An `aspect-*` class or a `props.style` aspect ratio wins over `aspectRatio`. A value that is not two positive numbers is ignored.

## Constraints on what may be framed

- Your app refuses to be framed. A `src` that is a path of the app (`/embeds/booking`) is allowed in its own frames; a full URL is treated as another site.
- In the desktop app, a page frames only itself, the YouTube and Vimeo players, the `https` sites its `iframe` components name, and the storage's own address.
- In the desktop app, a frame pointing at an `http` address, an IP address, this computer or a local network name (under `.local`, `.internal` or `.home.arpa`) stays empty. Names are judged as written, never looked up: a public name that leads to a private address is not caught.
- An app whose pages frame more than 64 sites frames only itself and the video players in the desktop app, and the engine logs one warning saying so.

## Prove it live

Open `/contact`: the map shows in a 16:9 frame, and a screen reader announces "Map to Riverside Studio".
