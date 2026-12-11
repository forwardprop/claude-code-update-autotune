# Changelog

## 3.0.2

- Added `quietMode` setting: hides the startup banner
- Added a startup warning when `maxWidth` is not a number
- Added `adminOnly` to managed settings: only admins can change it
- Added `permissions.blockNetwork`: refuses web requests in every mode
- Fixed `maxWidth` being ignored in settings.json when set to 0
- Changed the `sandbox.enabled` default on Linux

## 3.0.1

- Removed the `oldBanner` setting: settings files that still hold the key load as before
- Added `fancyDiffs`, a setting that colors diffs
  with a second line that continues the entry
- Fixed `model` in a hook's frontmatter being ignored

## 3.0.0

- Added `ancientSetting` setting
