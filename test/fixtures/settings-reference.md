# All settings

## Settings index

| Key | Description | Topic | Scope |
| :- | :- | :- | :- |
| [`quietMode`](#quietmode) | Hide the banner | Interface and terminal | Any file |
| [`maxWidth`](#maxwidth) | Cap prose width | Interface and terminal | Any file |
| [`adminOnly`](#adminonly) | Org only | Enterprise and managed settings | Managed |
| [`permissions.blockNetwork`](#permissions-blocknetwork) | Block web | Permission settings | Any file |
| [`sandbox.enabled`](#sandbox-enabled) | Sandbox | Sandbox settings | Any file |
| [`fancyDiffs`](#fancydiffs) | Colors | Interface and terminal | User or managed |
| [`model`](#model) | Model | Model and responses | Any file |
| [`ancientSetting`](#ancientsetting) | Old | Interface and terminal | Any file |
| [`permissions.allow`](#permissions-allow) | Allow rules | Permission settings | Any file |
| [`autoConnectIde`](#autoconnectide) | IDE | Global config settings | Global config |

## Interface and terminal

### `quietMode`

* **Scope**: [`Any file`](#scopes)
* **Type**: Boolean

### `maxWidth`

* **Scope**: [`Any file`](#scopes)
* **Type**: integer, in columns

### `fancyDiffs`

* **Type**: Boolean

## Permission settings

### `permissions.blockNetwork`

* **Type**: Boolean

### `permissions.allow`

* **Type**: array of rules

## Sandbox settings

### `sandbox.enabled`

* **Type**: Boolean

## Model and responses

### `model`

* **Type**: string
