# claude-code-update-autotune

[![test](https://github.com/forwardprop/claude-code-update-autotune/actions/workflows/test.yml/badge.svg)](https://github.com/forwardprop/claude-code-update-autotune/actions/workflows/test.yml) ![license: MIT](https://img.shields.io/badge/license-MIT-blue) ![node >= 18.17](https://img.shields.io/badge/node-%3E%3D18.17-brightgreen) ![dependencies: 0](https://img.shields.io/badge/dependencies-0-brightgreen) [![Claude Code update watch](https://github.com/forwardprop/claude-code-update-autotune/actions/workflows/claude-code-watch.yml/badge.svg)](https://github.com/forwardprop/claude-code-update-autotune/actions/workflows/claude-code-watch.yml)

**Auto-detect Claude Code updates and apply the settings changes they call for, with one-command undo.**

The command is `cc-tune`. When Claude Code has a new version, it reads the changelog, compares it with your `settings.json` files, and shows what is worth changing, quoting the changelog line behind each suggestion. You approve once, it writes the changes with a backup, and `cc-tune undo` puts everything back. `cc-tune audit` checks the settings you have now for loosened security.

## Try it in one line

No install, no clone (needs Node.js 18.17+ and git):

```sh
npx -y github:forwardprop/claude-code-update-autotune audit   # read-only security check of your current settings
npx -y github:forwardprop/claude-code-update-autotune demo    # a made-up settings file to try the whole flow safely
```

To keep using it this way, `alias cc-tune='npx -y github:forwardprop/claude-code-update-autotune'` (bash/zsh) makes every command below work as written, for example `cc-tune --demo` after the demo is set up.

![cc-tune in demo mode: detect an update, apply one change with a backup, install the hook with a typed yes, then undo both](docs/demo.gif)

<sub>Recorded with `cc-tune demo` and `--demo`: a made-up settings file in a throwaway folder, never your real settings. See [Record a demo](#record-a-demo).</sub>

> cc-tune is an independent community tool. It is not made, endorsed or supported by Anthropic. "Claude" and "Claude Code" are trademarks of Anthropic, used here only to say what this tool works with.

```
$ cc-tune
Claude Code 2.1.250 → 2.1.345 (78 releases read)

Changes you can apply
[15157b] - subagentStatusLine: {"type":"command","command":"x"}  (user settings)
    The changelog says this setting was removed, and your file still has it.
    changelog 2.1.323: "Removed the `subagentStatusLine` setting: subagent rows always use the default look, ..."

New settings to look at (cc-tune does not pick a value for you)
[02e5e3] maxProseWidth  (user)
    New setting in this release. You have not set it.
    changelog 2.1.282: "Added a `maxProseWidth` setting that caps the width of Claude's prose in wide terminals ..."
    https://code.claude.com/docs/en/settings-reference#maxprosewidth

Release notes about settings you use
[697642] cleanupPeriodDays  (user)
    changelog 2.1.323: "Improved the `cleanupPeriodDays` cleanup to count folders it can't read as errors"

Run cc-tune apply to preview and apply.

$ cc-tune apply
These changes will be written:
  - subagentStatusLine: {"type":"command","command":"x"}  ~/.claude/settings.json
Apply 1 change? A backup is saved first. [y/N] y
Applied 1 change. Backup: 20261211-055834-wxwp
Undo with: cc-tune undo
```

## Why

Claude Code ships often, and many releases add, rename or remove settings. Reading every changelog to find the three lines that matter to *your* setup is tedious, and editing `settings.json` by hand is easy to get wrong. `cc-tune` does the reading and the editing, and makes every edit reversible.

## It can't make things up

Every suggestion is tied to a line in the official changelog, and is shown with that line.

- A key is only suggested if it appears in backticks in a changelog entry **and** exists in the official [settings reference](https://code.claude.com/docs/en/settings-reference). Keys that only managed (organization) settings or `~/.claude.json` accept are never written.
- Without `--ai`, cc-tune never picks a value. The only changes it proposes by itself are deleting keys the changelog says were removed. New settings are listed with a link to their docs, for you to decide.
- If a file names an exact model (`model`, `advisorModel`, or `env` variables such as `ANTHROPIC_DEFAULT_OPUS_MODEL`), cc-tune tells you when the changelog announces a newer model of that family. It never changes the model. It cannot see a model chosen with `/model` and saved to your account, set in your shell, or given with `--model`, nor one named in a skill, agent or managed settings.
- With `--ai`, cc-tune asks **your own** Claude Code (`claude -p`, no tools, no hooks, no MCP) for value suggestions. Each one must quote a changelog line word for word, name the key in that line, use a key from the reference, fit that key's type and allowed files, and differ from what you already have. Anything that fails is dropped, and cc-tune tells you how many.

## Security changes are never automatic

Changes to permissions, the sandbox, hooks, MCP, authentication, `env`, helper commands and similar keys are **security-sensitive**:

- They are listed separately and asked about one at a time. You have to type `yes`; `y` is not enough.
- `--yes` and the hook's auto-apply never apply them. There is no flag that does.
- If a change loosens security (allows more commands, turns the sandbox off, removes a deny rule, adds a hook or helper command, ...), it says so in red before you answer.
- Installing cc-tune's own hook is a hooks change, so it goes through the same typed `yes`.

## Check what is loose right now

Updates are not the only way settings drift. `cc-tune audit` reads your user, project and local settings and lists anything that switches a protection off or lets Claude Code do more without asking. It changes nothing.

```
$ cc-tune audit
Security check of your Claude Code settings (2 files read, nothing changed)

HIGH   permissions.allow: "Bash"  (user settings)
       Lets Claude Code run any shell command without asking.
HIGH   env.OPENAI_API_KEY: <value hidden>  (project settings)
       Looks like a secret in a file that is usually committed to git. Move it to settings.local.json or your shell.
MEDIUM skipDangerousModePermissionPrompt: true  (user settings)
       Skips the warning before bypass-permissions mode.
LOW    hooks: 1 command  (project settings)
       This shared project file runs commands on your machine. Read them before you trust the project.
```

It looks for bypass-permissions mode, allow rules that cover a whole tool (`Bash`, `Edit`, `WebFetch`), the same loosening keys that `apply` warns about, secret-looking `env` names in the shared `.claude/settings.json` (the value is never printed), and hook commands in that file. Every run also lists which files it read and each check it made, so a clean result still shows what was looked at. It does not see options given when Claude Code starts (such as `--dangerously-skip-permissions`), permission modes switched inside a session, or managed (organization) settings. These are cc-tune's own rules, not an official list. `--json` prints the findings, the checks and the files for scripts.

## Undo

Every apply is one change set. Before writing, cc-tune saves the files it will touch in `~/.cc-tune/backups/<id>/`.

- `cc-tune undo` restores the files exactly as they were, byte for byte (a file that didn't exist before is removed).
- If you edited a file after cc-tune wrote it, `undo` refuses rather than throw your edit away. `--force` undoes anyway.
- `cc-tune history` lists change sets; `cc-tune undo <id>` undoes a specific one.
- Writes go through a temp file and a rename, and a settings file that isn't valid JSON is never touched.

## Install

Requires Node.js 18.17 or later. No dependencies.

The tests run in CI on Linux, macOS and Windows with Node 18, 20 and 22, and cc-tune has been used on Linux. On Windows, the demo flow and `cc-tune check` have been run once, with Claude Code installed by `winget` (its `claude.exe` was found). Not checked there yet:

- an npm-installed `claude.cmd` is probably not found
- whether Claude Code runs the SessionStart hook command that `cc-tune install-hook` adds
- backups in `~/.cc-tune/backups/` are written owner-only (mode 600) on Linux and macOS; Windows ignores that mode, so they get the folder's default permissions

Reports from Windows users are welcome.

```sh
# from a clone; installs the `cc-tune` command
git clone https://github.com/forwardprop/claude-code-update-autotune && cd claude-code-update-autotune && npm install -g .
```

## Use

```sh
cc-tune                     # what changed since the last check (first run: the current release only)
cc-tune --since 2.1.300     # look further back
cc-tune audit               # read-only check of your current settings for loosened security
cc-tune status              # list what is still waiting (new settings and notes stay here: apply only writes changes)
cc-tune apply               # preview, then one approval; security items one by one
cc-tune apply 15157b        # only these suggestion ids
cc-tune undo                # revert the last apply
cc-tune --ai                # also ask your Claude Code for values (each one verified)
cc-tune --scope project     # suggest for .claude/settings.json instead of ~/.claude/settings.json
```

### Run it at every session start

```sh
cc-tune install-hook        # adds a SessionStart hook to ~/.claude/settings.json (asks for a typed yes)
```

When a session starts after an update, Claude Code shows a one-line message such as
`cc-tune: Claude Code 2.1.345: 1 change to review, 3 new settings. Run cc-tune status to see them, cc-tune apply to apply them.`
The hook changes nothing unless you turn auto-apply on, and reminds you at most once a day. If the changelog has no entry for your version yet, the hook looks again about once an hour, when a session starts, until it does.

```sh
cc-tune config autoApply safe   # the hook applies non-sensitive changes itself, with a backup, and tells you how to undo
cc-tune config ai true          # the hook runs the --ai check in the background (claude -p is too slow for startup)
cc-tune uninstall-hook
```

Even with `autoApply safe`, security-sensitive changes wait for you.

### All commands

| Command | What it does |
| :- | :- |
| `cc-tune [check]` | Detect the version, read the changelog since the last check, list suggestions |
| `cc-tune apply [id...]` | Preview and apply (`--yes`: non-sensitive only, no prompt) |
| `cc-tune undo [id]` | Revert a change set (`--force` if the files changed since) |
| `cc-tune history` | List change sets |
| `cc-tune status` | Last seen version, options, and every suggestion still waiting |
| `cc-tune audit` | Read-only check of your current settings for loosened security (`--json` for scripts) |
| `cc-tune install-hook` / `uninstall-hook` | Add or remove the SessionStart hook |
| `cc-tune config [key value]` | `autoApply`: `off` or `safe`; `ai`: `true` or `false` |
| `cc-tune hook` | What the hook runs; prints `{"systemMessage": ...}` for Claude Code |
| `cc-tune demo` | Set up a made-up settings file for a demo (`--clean` removes it) |

Options: `--since <ver>`, `--to <ver>` (treat this as the installed version), `--scope user|project|local`, `--project <dir>`, `--changelog <file>`, `--reference <file>`, `--json`, `--no-color`.

### Record a demo

You don't need a fresh Claude Code release to show the whole flow. `cc-tune demo` builds a throwaway folder with a made-up settings file and pretends you last saw an older version: it picks the newest release note that removes a setting and puts that setting in the demo file. Add `--demo` to any command to use that folder instead of your real settings.

```sh
cc-tune demo                  # set up (reads the real changelog)
cc-tune --demo                # detect the update, list suggestions
cc-tune --demo apply          # preview, one yes, backup, apply
cc-tune --demo install-hook   # a security-sensitive change: you type "yes"
cc-tune --demo undo           # put it back (again for the change before)
cc-tune demo --clean          # remove the demo folder
```

In demo mode your real settings and `~/.cc-tune` are never read or written, the demo folder shows as `[demo]`, and your home folder shows as `~`. `CC_TUNE_DEMO_DIR` moves the demo folder.

The GIF at the top is made from [`docs/demo.tape`](docs/demo.tape) with [VHS](https://github.com/charmbracelet/vhs) v2, which needs `cc-tune` and `ffmpeg` on your `PATH`:

```sh
vhs docs/demo.tape            # rewrites docs/demo.gif
```

## Where things live

| Path | What |
| :- | :- |
| `~/.cc-tune/state.json` | The last Claude Code version whose notes were read |
| `~/.cc-tune/pending.json` | Suggestions waiting for you |
| `~/.cc-tune/backups/` | One folder per change set, with the original files |
| `~/.cc-tune/cache/` | Changelog and settings reference, downloaded again after a day, or sooner when the saved changelog is older than your Claude Code |

`CC_TUNE_HOME` moves `~/.cc-tune`; `CLAUDE_CONFIG_DIR` is respected for `~/.claude`. If the settings reference can't be downloaded, a snapshot shipped in `data/settings-index.json` is used (`npm run update-index` refreshes it).

## Privacy

cc-tune downloads the public changelog and settings reference. Nothing else leaves your machine, except with `--ai`: then your settings go to your own Claude Code, with values under `env`, helper commands and anything named like a token, secret, password or key replaced by `<redacted>`.

## How it compares

There are good tools nearby, and cc-tune tries to do one narrow thing well:

- **Release-note summary hooks** tell you what is new at startup. cc-tune also compares with your settings and applies changes.
- **Setup-optimizer skills** ask Claude to review your configuration against the changelog. cc-tune is a plain CLI whose suggestions are mechanically checked against the changelog and the settings reference, with one-command undo and a hook trigger.
- **Security scanners** audit what you already have, in more depth. cc-tune's `audit` is a quick first look; its focus is what an update changes, with security changes opt-in, one at a time.

If you know a tool that should be listed here, please open an issue.

## Development

```sh
npm test            # node:test, no dependencies; uses sample settings files, never your own
```

Tests run against fixtures in `test/fixtures/` and a fake `claude` command, so they never read or write your real `~/.claude`.

### Checked against every Claude Code release

A scheduled workflow ([claude-code-watch.yml](.github/workflows/claude-code-watch.yml)) looks for a new Claude Code version on npm every 30 minutes. When one appears, it installs that version and runs `npm test` plus `scripts/compat-check.js`, which checks that cc-tune still reads `claude --version`, still parses the live changelog and settings reference, and that `check`, `status`, `audit` and the demo commands work end to end in a throwaway folder. If anything breaks, it opens one issue titled `Claude Code <version> breaks cc-tune`. Versions already checked are remembered in the Actions cache.

When everything works, a second job downloads the settings reference again, runs `npm test` with the refreshed list, and commits `data/settings-index.json` if a setting was added, removed or changed. These commits are made by `github-actions[bot]`, touch only that file, and use no AI; a release that needs new code still needs a person. A download that is empty, cut off or in a new format is refused, the old list stays, and the run fails. If that happens, the list is tried again with the next Claude Code version, or by hand:

```sh
npm run update-index               # refresh the list (refuses a damaged one)
npm run update-index -- --force    # accept a very large change after looking at it
```

```sh
npm install -g @anthropic-ai/claude-code@<version>
node scripts/compat-check.js <version>   # the same check, by hand
```

GitHub often starts scheduled runs late (gaps of 3 to 10 hours have been normal here), and turns them off after 60 days without activity in the repository; they can be turned back on from the Actions tab.

## License

MIT. Not affiliated with Anthropic.
