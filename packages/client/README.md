# `@spacepress/client`

Typed browser, Node, Bun, and Deno client SDK and React hooks for [SpacePress](https://spacepress.dev) apps.

The `spacepress` npm package re-exports this internal workspace package as `spacepress/client` and `spacepress/react`, and `spacepress build` / `spacepress generate` emit the zero-dependency client runtime directly into `sp/_generated/client/`.

- **`spacepress/client` / `@spacepress/client`** — `bind(SCHEMA)`, `createClient(SCHEMA, options?)`, `SpacePressError`, `watch`, `pageRead`, `registerRealtimeTransport`, and WordPress Abilities execution.
- **`spacepress/react` / `@spacepress/client/react`** — `useLive`, `useMutation`, `createHooks(React)`, `useMount`, `useEvent`, `sharedState`, and `uploadFile`.

## Documentation

- [Astro & Typed Clients](https://spacepress.dev/docs/integrations/astro-and-clients) ([`www/content/docs/integrations/astro-and-clients.md`](../../www/content/docs/integrations/astro-and-clients.md))
- Generated client reference: [`runtime/client/README.md`](../../runtime/client/README.md)
