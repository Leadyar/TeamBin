# Visual assets

What exists, what is missing, and how to make it.

## What exists

| File | Size | Use |
| --- | --- | --- |
| `src-tauri/icons/icon.png` | 512 × 512 | README, social preview, Product Hunt |
| `docs/design/assets/teambin-logo.svg` | Vector | The logo, for light backgrounds |
| `docs/design/assets/teambin-logo-dark.svg` | Vector | The logo, for dark backgrounds |
| `docs/design/assets/app-icon.svg` | Vector | Source of the app icons |

Missing: a logo with the name next to it, for light and dark backgrounds.

After a change to `app-icon.svg`, run `npx tauri icon docs/design/assets/app-icon.svg`
and keep only the files that `src-tauri/icons/` already has.

**Colors:** the logo is `#0f3b3a` with a `#ff9f1c` check; on dark backgrounds the
letter is `#e6f1ef`. The app takes its main colour from `src/styles/tokens.css`: `#0f3b3a` on the
light theme and Mist, `#d5e2dd`, on the dark one. Use the app's own light and dark themes as backgrounds.

## Rules

- Screenshots are real captures of the released app. A mockup or illustration
  is labeled as one.
- Only made-up names. Check the title bar, notifications, menu bar, and Jira
  address too.
- Write alt text that says what the screen shows.

## Screenshots

In `docs/assets/screenshots/`, 1800 × 1125 pixels, taken on macOS from a
development build of the code after `v0.1.0-beta.1`. They show the sample
workspace. The README and the landing page use the same files. The logo and the name
in their title bars were replaced after the change from TeamPulse to TeamBin.

| File | Screen | It shows |
| --- | --- | --- |
| `today-light.png`, `today-dark.png` | Today | Tasks, "Needs you today", and the meetings |
| `follow-ups.png` | Follow-ups | Two blockers, one overdue |
| `one-on-one.png` | A new 1:1 | The brief, with a carried-over action item |
| `post-mortem.png` | Post-mortem | The overview |
| `weekly-summary.png` | Weekly summary | Team output and output by team |
| `personal-report.png` | Personal report | KPIs for each person |

**Publish a new version before you promote these pictures.** The TeamPulse beta looks
a little different, and its sample workspace has no 1:1s or follow-ups.

To take them again without touching your own data, build the app with another
identifier. It then uses its own data folder:

```bash
npx tauri build --debug --no-bundle --config '{"identifier":"com.teambin.screenshots"}'
```

1. Put `src-tauri/target/debug/team_bin` into an `.app` whose `Info.plist` has
   the same identifier. Without this step, macOS shares the theme and other
   window settings with your installed app.
2. Start it, make the window 1200 × 750, and choose **Load Sample Workspace**.
3. On macOS press `⇧⌘4`, then Space, then click the window while holding `⌥`, which
   leaves out the shadow.
4. Delete the data folder `com.teambin.screenshots`.

## Checklist

| Asset | Size | Content | Status |
| --- | --- | --- | --- |
| README screenshots | 1800 × 1125 | See above | **Done** |
| GitHub social preview | 1280 × 640, under 1 MB | Icon, name, "For engineering team leads", and a real screenshot | **Done:** `docs/assets/social-preview.png`. The maintainer uploads it. |
| Demo video | 60 to 90 seconds, 1080p | See below | Missing |
| Feature pictures | 1200 × 800 | Cropped from real screenshots | Missing |
| Product Hunt gallery | 1270 × 760, 4 to 6 images | Screenshots with one short line each | Later |
| Product Hunt thumbnail | 240 × 240 | App icon | Later |
| Landing page | From the README set | [Plan](LANDING_PAGE_PLAN.md) | **Done** in `site/`, not published |

Check Product Hunt's current sizes in its upload form.

## Demo video

No music needed; use captions.

| Time | Show |
| --- | --- |
| 0–10 s | Today: "This is a team lead's day." |
| 10–25 s | Press `N`, capture a task, delegate it as a follow-up |
| 25–45 s | Open a 1:1: the brief is already there; turn a decision into a follow-up |
| 45–65 s | Open a personal report and follow a number to its source |
| 65–80 s | "Your data stays on your computer. Free, open source, in beta." |
