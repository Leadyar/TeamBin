//! Which GitHub release a TeamBin installation is offered. The updater plugin
//! then downloads it, checks its signature, and installs it.

use semver::Version;
use serde::Deserialize;

use crate::error::AppError;

const RELEASES_URL: &str = "https://api.github.com/repos/Leadyar/TeamBin/releases?per_page=100";
/// The file `tauri-action` adds to a release: signed installers by platform.
const MANIFEST: &str = "latest.json";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum UpdateChannel {
    /// Finished releases only.
    Stable,
    /// Betas too, and the finished release that follows them.
    Prerelease,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Release {
    pub tag_name: String,
    pub draft: bool,
    pub prerelease: bool,
    pub body: Option<String>,
    pub html_url: String,
    pub assets: Vec<ReleaseAsset>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ReleaseAsset {
    pub name: String,
    pub browser_download_url: String,
}

impl Release {
    fn version(&self) -> Option<Version> {
        Version::parse(self.tag_name.trim_start_matches('v')).ok()
    }

    pub fn manifest_url(&self) -> Option<&str> {
        self.assets
            .iter()
            .find(|asset| asset.name == MANIFEST)
            .map(|asset| asset.browser_download_url.as_str())
    }

    /// What changed, without the installation links under the last `---`.
    pub fn notes(&self) -> String {
        let body = self.body.as_deref().unwrap_or("").replace("\r\n", "\n");
        body.rsplit_once("\n---\n")
            .map_or(body.as_str(), |(notes, _)| notes)
            .trim()
            .to_owned()
    }
}

pub async fn fetch_releases(http: &reqwest::Client) -> Result<Vec<Release>, reqwest::Error> {
    http.get(RELEASES_URL)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await?
        .error_for_status()?
        .json()
        .await
}

/// The newest release of the channel that is newer than this app and can be
/// installed by it. Never an older one: it could not open the data.
pub fn newest_release(
    releases: Vec<Release>,
    channel: UpdateChannel,
    current: &Version,
) -> Option<Release> {
    releases
        .into_iter()
        .filter(|release| !release.draft && release.manifest_url().is_some())
        .filter_map(|release| Some((release.version()?, release)))
        .filter(|(version, release)| {
            channel == UpdateChannel::Prerelease || (!release.prerelease && version.pre.is_empty())
        })
        .filter(|(version, _)| version > current)
        .max_by(|(a, _), (b, _)| a.cmp(b))
        .map(|(_, release)| release)
}

/// Logs the technical reason and returns the message for the user.
pub fn failed(key: &'static str, reason: impl std::fmt::Display) -> AppError {
    eprintln!("[updates] {reason}");
    AppError::invalid(key)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn release(tag: &str, prerelease: bool) -> Release {
        Release {
            tag_name: tag.into(),
            draft: false,
            prerelease,
            body: None,
            html_url: String::new(),
            assets: vec![ReleaseAsset {
                name: MANIFEST.into(),
                browser_download_url: format!("https://example.com/{tag}/latest.json"),
            }],
        }
    }

    fn newest(releases: Vec<Release>, channel: UpdateChannel, current: &str) -> Option<String> {
        newest_release(releases, channel, &Version::parse(current).unwrap()).map(|r| r.tag_name)
    }

    #[test]
    fn stable_never_gets_a_prerelease() {
        let releases = vec![
            release("v0.3.0-beta.1", true),
            // Marked wrongly on GitHub: the version still says beta.
            release("v0.2.1-beta.1", false),
            // A finished number that GitHub marks as a pre-release.
            release("v0.2.2", true),
            release("v0.2.0", false),
        ];
        assert_eq!(
            newest(releases.clone(), UpdateChannel::Stable, "0.1.0").as_deref(),
            Some("v0.2.0")
        );
        assert_eq!(newest(releases, UpdateChannel::Stable, "0.2.0"), None);
    }

    #[test]
    fn prerelease_gets_betas_and_the_release_after_them() {
        let betas = vec![
            release("v0.2.0-beta.9", true),
            release("v0.2.0-beta.10", true),
        ];
        assert_eq!(
            newest(betas.clone(), UpdateChannel::Prerelease, "0.2.0-beta.2").as_deref(),
            Some("v0.2.0-beta.10")
        );
        let finished = [betas, vec![release("v0.2.0", false)]].concat();
        assert_eq!(
            newest(finished, UpdateChannel::Prerelease, "0.2.0-beta.10").as_deref(),
            Some("v0.2.0")
        );
    }

    #[test]
    fn drafts_older_versions_and_releases_without_a_manifest_are_not_offered() {
        let mut draft = release("v0.4.0", false);
        draft.draft = true;
        let mut bare = release("v0.3.0", false);
        bare.assets.clear();
        let releases = vec![
            draft,
            bare,
            release("v0.1.0", false),
            release("nightly", false),
        ];
        assert_eq!(
            newest(releases, UpdateChannel::Stable, "0.2.0-beta.1"),
            None
        );
    }

    #[test]
    fn notes_end_before_the_installation_links() {
        let mut with_links = release("v1.0.0", false);
        with_links.body = Some("### New\r\n\r\n- One\r\n\r\n---\r\n\r\nHow to install".into());
        assert_eq!(with_links.notes(), "### New\n\n- One");
        with_links.body = Some("- One".into());
        assert_eq!(with_links.notes(), "- One");
    }
}
