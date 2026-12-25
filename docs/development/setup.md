# Development setup

## Prerequisites

- Node.js 22+ and npm
- Rust stable (`rustup`)
- Tauri 2 system dependencies:
  - **macOS:** Xcode Command Line Tools
  - **Windows:** WebView2 and Visual Studio C++ Build Tools
  - **Linux:** `libwebkit2gtk-4.1-dev`, `libappindicator3-dev`,
    `librsvg2-dev`, `patchelf`
- For Android, see [Android](android.md).

## First run

```sh
npm install
npm run desktop          # Vite dev server on 127.0.0.1:1420 + Tauri window
```

On the welcome screen choose **Load Sample Workspace** to explore realistic
data safely (`workspace_seed_sample`, `src-tauri/src/application/workspace/sample.rs`).

## npm scripts

| Script | What it does |
| --- | --- |
| `npm run desktop` | Run the desktop app in development mode (`tauri dev`). |
| `npm run android` | Run on an attached Android device or emulator (`tauri android dev`). |
| `npm run dev` | Vite dev server only (UI without the Rust backend; commands fail). |
| `npm run typecheck` | `tsc --noEmit`. |
| `npm run i18n:types` | Regenerate translation key types after editing `src/locales/en.json`. |
| `npm run i18n:check` | Verify generated types are current and lint for new hard-coded text. |
| `npm run test` | Vitest unit and component tests. |
| `npm run build` | Typecheck and build the frontend into `dist/` (secondary screens and widgets are code-split). |
| `npm run desktop:build` | Build desktop installers for the host OS. |
| `npm run android:build` | Build Android for `aarch64` and `armv7`. |
| `npm run android:build:arm64` | Build an `aarch64` APK. |

Rust is driven through Cargo:

```sh
cargo test --manifest-path src-tauri/Cargo.toml
cargo fmt  --manifest-path src-tauri/Cargo.toml --all -- --check
```

## Local data

The app stores everything in the Tauri app-local data directory for the
identifier `com.teambin.desktop` (for example
`~/Library/Application Support/com.teambin.desktop/` on macOS). See
[Architecture › Storage](../architecture/overview.md#storage) for its layout.
To start fresh, quit the app and move that directory aside. If a
`com.teampulse.desktop` directory from the former app is next to it, move that
one aside, too, or the next start copies its data again. Never point tests at
either.

## Where to make changes

- Engineering rules: [`AGENTS.md`](../../AGENTS.md),
  [`src/AGENTS.md`](../../src/AGENTS.md),
  [`src-tauri/AGENTS.md`](../../src-tauri/AGENTS.md).
- Module layout: [Architecture overview](../architecture/overview.md).
- UI rules: [UI guidelines](../design/ui-guidelines.md).
- Before opening a pull request: [Testing and CI](testing.md) and
  [`CONTRIBUTING.md`](../../CONTRIBUTING.md).
