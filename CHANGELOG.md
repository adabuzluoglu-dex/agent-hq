# Changelog

The notable changes of Agent HQ. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

The version numbers don't follow Semantic Versioning, and they were restarted: 1.0 and 1.1 came first, then 0.12 to 0.14, then 0.2.1 and on. **The dates tell the order.** The full notes of each version are on the [releases page](https://github.com/adabuzluoglu-dex/agent-hq/releases).

## [Unreleased]

## [0.2.4] - 2026-12-25

### Added

- **Agent HQ as a program for macOS** (a `.dmg` for Apple Silicon and one for Intel) **and Linux** (an `.AppImage` for x64 and one for ARM), with the same window as on Windows.
- **A Windows program with its own installer**, `AgentHQ-Setup-x64.exe`, next to the .zip: a setup wizard in English and Turkish without an administrator password, a window of its own with a start screen, an icon by the clock, updates over the old version, and an uninstaller that leaves your data. It offers to bring over the data of an Agent HQ you used from its unzipped folder.
- One logo everywhere, the gold diamond with its turquoise crystal: the interface, the sign-in page, phones' home screens, notifications, the Windows program, its installer, the console and the website.
- Settings end with the version and links to the website and the code.

### Changed

- The data of the installed program is in `%LOCALAPPDATA%\Agent HQ\data` (macOS: `~/Library/Application Support/Agent HQ/data`, Linux: `~/.local/share/agent-hq/data`). The packages keep it in `app/data`, as before.

### Fixed

- The words on the "Agent HQ has stopped" screen could be dark on a dark ground.
- Claude Code in the Chat is pointed at the full guide (`docs/guide.md`) when Agent HQ runs from source, not at the short README.
- Files sent at the same moment keep the order they were sent in.
- In the 3D headquarters, a thing's name label no longer sticks out from under its open card.
- In the 3D headquarters at night, people in lit rooms no longer turn almost black when seen from far away.

## [0.2.3] - 2026-12-24

### Added

- Revolut and Revolut Business on the Accounts page.
- Files for contributors: a short README, a contributing guide, a code of conduct, a security policy, this changelog, an `.env.example`, and issue and pull request templates.

### Changed

- The long README is now the guide, in `docs/guide.md`. The packages still have it as `app/README.md`.

### Security

- On a bank's page, every button, Enter, sent field and upload asks first, whatever the browser's setting is. The autonomous team can only read there.

## [0.2.2] - 2026-12-23

### Added

- The rail of places and the look chooser are in 3D while the headquarters is.
- `npm run lines` counts the lines of code.

## [0.2.1] - 2026-12-22

### Added

- A new 3D headquarters: real people, photographed materials, real furniture and light. Things and people can be clicked to give work, and you can walk about.
- The character studio.
- The autonomous team, with questions first and all its permissions in one card.
- The video studio, for Instagram, TikTok and YouTube Shorts.
- Gemini, next to Claude and the local AI, and both in the Chat with all its tools.
- Brain 1 in the Chat, with actions that ask first, a morning report and a choice of effort.
- Pictures in the Chat, and handing a failed local task to Claude or Gemini once.

### Changed

- The Money engine has an overview, and settings for each job.

### Fixed

- IDs that began with a dash couldn't be used with the `agent` command.
- The Accounts page got no live updates.

## [0.14.0] - 2026-12-17

### Added

- The first 3D headquarters.
- Chrome and signed-in accounts for the team, and API keys the AI never sees.
- Claude for each agent and each task, and Claude Code in the Chat.
- A server for other devices: people, roles, API keys, HTTPS and a model API.
- Power: other PCs run agents' steps.
- The `agent` command, any model from Hugging Face or a `.gguf` file, and files with tasks and chats.

### Fixed

- Restoring a backup without keys removed the saved ones.

## [0.13.0] - 2026-11-29

### Added

- The console window, and `/uninstall`.

### Changed

- The package went from about 1,430 files to about 140.

## [0.12.0] - 2026-11-29

### Added

- Packages for macOS and Linux.
- Graphics settings for PCs without a graphics card.

### Changed

- The version numbers start again at 0.12.

## [1.1.0] - 2026-11-28

### Added

- The Chat, the Terminal, Local Web, and the search for local AIs on the PC.
- Documents, voice and pictures.

## [1.0.0] - 2026-11-27

### Added

- The first public release: ten agents in a 2.5D guild hall on local models, missions, the Research Lab, bunker mode and eight looks.

[Unreleased]: https://github.com/adabuzluoglu-dex/agent-hq/compare/v0.2.4...main
[0.2.4]: https://github.com/adabuzluoglu-dex/agent-hq/releases/tag/v0.2.4
[0.2.3]: https://github.com/adabuzluoglu-dex/agent-hq/releases/tag/v0.2.3
[0.2.2]: https://github.com/adabuzluoglu-dex/agent-hq/releases/tag/v0.2.2
[0.2.1]: https://github.com/adabuzluoglu-dex/agent-hq/releases/tag/v0.2.1
[0.14.0]: https://github.com/adabuzluoglu-dex/agent-hq/releases/tag/v0.14.0
[0.13.0]: https://github.com/adabuzluoglu-dex/agent-hq/releases/tag/v0.13.0
[0.12.0]: https://github.com/adabuzluoglu-dex/agent-hq/releases/tag/v0.12.0
[1.1.0]: https://github.com/adabuzluoglu-dex/agent-hq/releases/tag/v1.1.0
[1.0.0]: https://github.com/adabuzluoglu-dex/agent-hq/releases/tag/v1.0.0
