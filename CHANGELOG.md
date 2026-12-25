# Changelog

## 1.2.0 (2026-12-25)

### Added
- `user_jwt`: identify a visitor with a token signed on your server. The token alone is enough; `email` and `user_id` are optional next to it. See [Signed identity with a JWT](https://github.com/gistplatform/messenger-js-sdk#signed-identity-with-a-jwt).

### Fixed
- Nothing is sent while `user_jwt` is `null` or empty, for example before your token has loaded.

## 1.1.0 (2026-12-18)

### Added
- `messenger` option on `Gist()` and `updateMessenger(attributes)` to override Messenger alignment, padding, default launcher visibility, colours and language. `Gist()`'s `messenger` describes the full desired set of overrides, so removing a key removes that override (the SDK sends `null` for it), while `updateMessenger()` changes only the keys it names; `null` removes an override.
- `MessengerAttributes` and `MessengerAttributeUpdate` types.

## 1.0.0 (2026-12-18)

A rewrite that makes the SDK match the Gist widget's JavaScript API. See [Upgrading from 0.0.x](https://github.com/gistplatform/messenger-js-sdk#upgrading-from-00x).

### Fixed
- Loads the production widget (`https://widget.getgist.com`) instead of the testing environment.
- `onChatReady` and `onUnreadCountChange` listen for the events the widget sends (`gistChatReady`, `onGistUnreadCountChange`).
- `shutdown()` and `navigate()` send `gist.chat('shutdown')` and `gist.chat('navigate', …)`.
- Calling `Gist()` after the widget loaded no longer overwrites the widget's methods and throws.
- Event subscriptions are no longer removed on the browser's Back button.
- A visitor without an email is no longer sent to `identify`, which the widget rejected.

### Added
- Calls made before the widget is ready are queued and replayed in order.
- `Gist()` identifies again only when the visitor's details change.
- `track` waits for the visitor's session, and an identify within the widget's 3-second window is held and sent afterwards instead of being ignored.
- `on`, `off`, `identify`, `track`, `onReady`, `onUnreadNewsChange`, `openNewConversation`, `openConversationList`, `openNewsItem`, and the news item events.
- Every subscription returns an unsubscribe function.
- Exported types, ES module and CommonJS builds, tests, CI.

### Changed
- `trackEvent` is an alias of `track(name, properties)`.
- The package no longer augments the global `Window` type.

## 0.0.161

The last version of the original SDK.
