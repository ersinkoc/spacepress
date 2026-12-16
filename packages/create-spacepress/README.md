# `create-spacepress`

Scaffold a ready-to-run **SpacePress** (`spacepress.dev`) project with TypeScript schemas, sample Markdown content, server-rendered TSX pages, a form backed by a mutation, and coding-agent setup — running on local WordPress with zero Docker or Rust setup.

## Requirements

- **Node.js 22+** and npm

## Usage

```bash
npm create spacepress@latest my-app
cd my-app
npm run dev
```

Pass `-- --no-install` to create the directory without running `npm install`:

```bash
npm create spacepress@latest my-app -- --no-install
```

Existing destination directories are never overwritten.

## Documentation & License

- [Quick Start](https://spacepress.dev/quick-start) · [Installation & Setup](https://spacepress.dev/docs/getting-started/installation)
- License: MIT
