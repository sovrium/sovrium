# Favicons and Head Tags

> Declare the browser and phone icons with `meta.favicons`, add any other head tag with `customElements`, and see which resource hints the engine writes itself.

Use when the person asks: "put our logo in the browser tab", "an icon for when people add the site to their phone", "colour the phone's address bar", "connect early to our API".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: home
    path: /
    meta:
      title: Home
      favicons:
        icon: ./favicon.svg # ./ reads from public/
        appleTouchIcon: ./apple-touch-icon.png
        sizes:
          [{ size: '32x32', href: ./favicon-32.png }, { size: '16x16', href: ./favicon-16.png }]
      customElements: # any other head tag
        - { type: link, attrs: { rel: preconnect, href: 'https://api.example.com' } }
        - { type: meta, attrs: { name: theme-color, content: '#0f172a' } }
    components: [{ type: text, element: h1, content: Home }]
```

<!-- sovrium:options FaviconsConfigSchema depth=2 -->

<!-- sovrium:options FaviconItemSchema depth=2 -->

<!-- sovrium:options CustomElementSchema depth=2 -->

## Constraints

- `favicons` takes an object (`icon`, `appleTouchIcon`, `sizes`) or a list of link tags. Without any favicon, `/favicon.ico` answers a neutral default.
- Safari's pinned-tab icon needs the list form: `[{ rel: icon, href: ./favicon.svg, type: image/svg+xml }, { rel: mask-icon, href: ./mask.svg, color: '#6366f1' }]`. `meta.favicon` takes a single bare path.
- The `content` of a `script` or `style` in `customElements` is sent as written: `$record` and other references are not filled, so no visitor value becomes code. Put a per-page value in an attribute or the page's text.

## Constraints on resource hints

- The engine writes hints itself; `customElements` is for a host it cannot know, such as one a script calls once it runs.
- Font: when body text uses the built-in face, its font file is preloaded once.
- First image: the `hero` image, otherwise the first image whose `loading` is not set. Every other image waits until it nears the viewport.
- Other sites: each site the page loads a script, stylesheet or fonts from, at most four, in page order. An analytics provider or a script waiting for consent is not contacted before consent.
- Low-data mode writes none of these hints.

## Prove it live

The browser tab shows the icon from `public/favicon.svg`; `curl /` holds the `preconnect` link and the `theme-color` meta tag.
