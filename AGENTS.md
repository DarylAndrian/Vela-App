# Vela App

Vela is a Windows desktop launcher for the Vela service family. It opens web services in the app and includes local tools such as Whiteboard, Media Converter, Sign PDF, and Macro Recorder. The Electron shell and launcher live in `src/`, the React and Vite tools in `features/`, and the Windows macro engine in `native/macro/`. See [README.md](README.md) for setup and verification commands.

## Next step

- The latest recorded release is `1.1.0`. It adds the GitHub repository viewer with encrypted sign-in, personal and shared repos, file previews, and file and ZIP downloads.
- The Windows GitHub smoke test covers the launcher, session restoration, repo browsing, and downloads with fixtures. The next GitHub action is to configure the Vela GitHub App and verify sign-in and downloads with a personal and an approved shared private repo. See [VELA-GITHUB-CHECKPOINT.md](VELA-GITHUB-CHECKPOINT.md).
- If the user asks to continue without naming a new task, resume Whiteboard verification. The next open check needs a physical Windows pen and touchscreen. Check pressure, palm rejection, and screenshot paste and region copy into another Windows app. Follow the remaining manual checks in [VELA-WHITEBOARD-CHECKPOINT.md](VELA-WHITEBOARD-CHECKPOINT.md).
- Before ending a work session, update this section with what was completed, what remains, and the next concrete action. Link to a checkpoint for detailed test results or reproduction steps.

## Versioning

- Use `RELEASE.MINOR.PATCH` for Vela App. The initial release line starts at `0.0.0`. This repository already records `1.0.0`, so continue from that baseline. Keep the release number fixed until the user explicitly authorizes advancing it.
- Start the minor number at `0` for each release line. Each time a feature-level update ships, increment the minor number and reset the patch number to `0`. For example, the next feature release after `1.0.0` is `1.1.0`.
- Increment the patch number for shipped bug fixes, small additions, and other maintenance changes. For example, the next patch after `1.0.0` is `1.0.1`. When a release ships feature and patch changes together, use the minor bump.
- For each change, apply these rules to determine the next bump. Keep pending entries under `[Unreleased]` until they ship. When preparing a release, update the app version in the root `package.json`, the root `package-lock.json`, and the linked Vela package entry in `features/package-lock.json`. Move the shipped entries into a dated version section in the same change.

## Changelog

- Record every change in [CHANGELOG.md](CHANGELOG.md) as part of the same work, including fixes, small additions, and documentation or maintenance changes.
- Add entries under `[Unreleased]` while changes are pending. Use the relevant category, such as Added, Changed, or Fixed, and describe the effect in plain language.
- Preserve historical release numbers and dates. Leave an empty `[Unreleased]` section above the latest release after moving shipped entries.
