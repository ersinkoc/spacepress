# `spacepress` (SpacePress CLI)

The official npm launcher for the **SpacePress** (`spacepress.dev`) compiler and local WordPress development environment — no Rust toolchain or Docker required.

## Requirements

- **Node.js 22+** (`engines.node >= 22`)

## Installation

Scaffold a new project or install as a dev dependency:

```bash
npm create spacepress@latest my-app
# or in an existing project:
npm install -D spacepress
```

npm installs the prebuilt native compiler for your OS and CPU as an optional dependency (`@spacepress/cli-<platform>`: macOS and Linux, arm64 and x64; the Linux build is static, so it runs on any glibc and on musl/Alpine) with no install script. If that package is omitted (for example via `--omit=optional`), the launcher downloads the matching release binary on first run. Set `SP_BIN=/absolute/path/to/spacepress` to use a locally compiled binary.

## Usage

```bash
npx spacepress dev      # Compile and start local WordPress + SQLite with watch rebuilds
npx spacepress check    # Type-check and lint schemas, actions, pages, and locks
npx spacepress build    # Emit WordPress plugins to sp/dist/wp-content/plugins/
npx spacepress sync     # Two-way sync between content/ Markdown/JSON and WordPress
npx spacepress --help   # Full command and flag list
```

## Documentation & License

- Documentation: [spacepress.dev/docs](https://spacepress.dev/docs) · [CLI & Deployment](https://spacepress.dev/docs/operations/cli-and-deploy) · [Handbook](https://spacepress.dev/handbook)
- License: MIT (both `spacepress` and `@spacepress/cli-<platform>` are MIT; the GPL-2.0-or-later WordPress PHP runtime plugins download separately on demand into `$SP_RUNTIME_CACHE_DIR`, `$XDG_CACHE_HOME/sp/runtime`, or `~/.cache/sp/runtime`. See [LICENSING.md](https://github.com/spacefast/spacepress/blob/main/LICENSING.md)).
