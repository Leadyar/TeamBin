# Landing page plan

The page is ready in `site/`. **It is not published**, and only a maintainer can
publish it. Do that after a new version is out: `v0.1.0-beta.1` looks different
from the pictures.

## Decision

One static page in `site/`: `index.html`, one stylesheet, and images. No
framework, build step, backend, cookies, analytics, or outside fonts. GitHub
Pages hosts it for free at `https://leadyar.github.io/TeamBin/`.

| Option | Verdict |
| --- | --- |
| **Plain HTML and CSS on GitHub Pages** | Recommended: nothing to maintain |
| Astro or Docusaurus | Later, if the documentation needs its own site |
| No page, only the README | Fine for the first 30 days |

## Content

| Section | Text |
| --- | --- |
| Header | Logo, Documentation, GitHub |
| First screen | **An open-source operating system for engineering team leads.** Follow-ups, 1:1s, post-mortems, and reports you can explain. On your computer, not in someone's cloud. Buttons: *Download the beta*, *View on GitHub*. The Today screenshot. |
| Problem | Your tracker knows every ticket. It does not know what you promised. |
| Three features, each with a screenshot | Nothing you delegated gets lost · Walk into 1:1s prepared · Numbers you can explain |
| Next to your tracker | Not a Jira replacement. Works with Jira Data Center; Cloud is not supported. |
| Privacy | No account, server, or telemetry; and what the app does send, with a link |
| Download | macOS, Windows, and Linux, with a note about unsigned installers. All buttons go to the releases page. |
| Open source | MIT, how to contribute, prepared tasks |
| Footer | License, security, changelog |

## Requirements

- **Fast:** under 500 KB for the first view, and it works without JavaScript.
- **Accessible:** WCAG 2.2 AA contrast, headings in order, visible focus, alt
  text, and reduced motion respected.
- **Responsive:** from 360 px to wide screens, light and dark.
- **Search:** title "TeamBin: local-first app for engineering team leads", a
  description, a canonical link, Open Graph tags with the social preview, and
  `SoftwareApplication` data without invented ratings.
- **Honest:** every claim matches [Project positioning](PROJECT_POSITIONING.md).

## Look at it

The page uses the README's pictures, so copy them first. Git ignores the copies.

```bash
cp -R docs/assets/screenshots docs/assets/social-preview.png site/
open site/index.html
```

It was checked in Chrome in light and dark, at 360, 768, and 1360 pixels. Not yet
checked: Lighthouse, a screen reader, and a real phone.

## Publish it

1. Publish a new version of the app.
2. In the repository settings, open *Pages* and choose *GitHub Actions* as source.
3. Start the workflow *Pages* in the *Actions* tab. It never runs by itself.
4. Set *Website* in *About* to `https://leadyar.github.io/TeamBin/`.
