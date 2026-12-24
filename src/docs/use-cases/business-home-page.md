# Business home page

> A public home page with a heading, a short presentation and a button to get in touch.

Use when the person asks: "make a simple home page for my business", "a landing page for my shop", "a public page that presents us".

## What it means

The home page is the page whose `path` is `/`. It is public unless `access` says otherwise. `meta` sets the title search engines and browser tabs show.

## Config

```yaml
pages:
  - name: home
    path: /
    meta:
      title: Riverside Studio, design for small businesses
      description: Logos, websites and print for shops and cafés in Riverside.
    components:
      - type: container
        element: section
        props: { className: 'mx-auto max-w-3xl px-6 py-16 text-center' }
        children:
          - { type: text, element: h1, content: Riverside Studio }
          - type: text
            element: p
            content: We design logos, websites and print for shops and cafés.
          - { type: button, label: Contact us, props: { href: /contact } } # a path or a web address
```

## Engine features

- **Pages Overview**: `path` and `meta`.
- **Content Components**: `text` with an `element`.
- **Layout Components**: `container` with `element: section`.
- **Interactive Components**: `button` with `props.href`; a `mailto:` address is dropped.
- **SEO & Metadata**: `title` and `description`.

## Prove it live

`sovrium validate` passes. `/` shows the heading and the button, and the browser tab reads the `meta.title`.

## When they say it's wrong

- "Use my colours": see **Brand colours and font**.
- "The button goes nowhere": add the page it points to, such as **Contact form** at `/contact`.
