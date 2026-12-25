# Releasing

Releases are built by [`release.yml`](../../.github/workflows/release.yml) when
a `v*` tag is pushed. It creates a **draft** GitHub release with installers for
macOS (universal), Windows, and Linux. A tag with a `-` (`v0.1.0-beta.1`) is
marked as a pre-release. Android is not part of the workflow; see
[Android › Release signing](android.md#release-signing).

## Cutting a release

1. Set the version in `package.json` (and `package-lock.json`),
   `src-tauri/Cargo.toml`, and `src-tauri/tauri.conf.json`. A test fails when
   they differ.
2. Raise the last number of `bundle.windows.wix.version` in
   `tauri.conf.json`. Windows installers accept only numbers, so
   `0.1.0-beta.2` becomes `0.1.0.2`.
3. If the release adds migrations, move `RELEASED` in
   `released_migrations_never_change` (`src-tauri/src/tests/schema.rs`) to the
   last one and update the digest. From then on they are frozen.
4. Move the `Unreleased` entries in `CHANGELOG.md` under the new version.
5. Push `master` and wait until CI is green on all three systems.
6. Push the tag, try the installers from the draft release, then publish it.

## Compatibility between versions

- **Newer app, older data:** the app saves a copy under
  `backups/pre-migration-<time>/` and migrates.
- **Data from before the first beta:** only a database that already reached
  version 31 opens. An older one is refused without a change.
- **Older app, newer data:** the app says so and quits without changing
  anything. A backup is checked the same way, and migrated on a copy, before a
  restore replaces the live data.
- **Sync:** a device does not take changes from a newer version. They wait on
  the other device and arrive after the update. The newer device takes changes
  from the older one, but a long backlog may also wait. Nothing is lost.
- **Two apps, one data folder:** the second one says that TeamBin is already
  running and quits. This includes `npm run desktop` next to an installed app,
  because both use the same data folder.

## Installing a release

The guide for users is [Install TeamBin](../getting-started/install.md).
Release notes link to this heading, so keep it.
