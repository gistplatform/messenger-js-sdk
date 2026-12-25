# @gistplatform/messenger-js-sdk

Load and control the [Gist](https://getgist.com/) Messenger from React, Next.js, Angular, Vue, Ember or any other web app.

The SDK wraps the [Messenger JavaScript API](https://developers.getgist.com/) (`window.gist`) with typed functions. It loads the widget once, queues calls made before the widget is ready, is safe to call on every render, and does nothing during server-side rendering.

- [Install](#install)
- [Quick start](#quick-start)
- [Identifying users](#identifying-users)
- [Methods](#methods)
- [Events](#events)
- [TypeScript](#typescript)
- [Upgrading from 0.0.x](#upgrading-from-00x)
- [Development](#development)

## Install

```sh
npm install @gistplatform/messenger-js-sdk
```

The SDK has no runtime dependencies and ships ES module and CommonJS builds with type declarations.

## Quick start

Call `Gist()` with your workspace's app id (the id in `gist.setAppId("...")` in your Gist install code) once the page is in the browser. Pass the logged-in user's details to identify them; leave them out for anonymous visitors.

```js
import Gist from "@gistplatform/messenger-js-sdk";

Gist({
  app_id: "YOUR_APP_ID",
  user_id: user.id,
  email: user.email,
  name: user.name,
});
```

`Gist()` can be called again on every render or route change. The widget script is added once, and the visitor is identified again only when their details change.

### Messenger options

Pass `messenger` to `Gist()` to override the Messenger's appearance and behaviour. Every key is optional:

```js
Gist({
  app_id: "YOUR_APP_ID",
  user_id: user.id,
  email: user.email,
  name: user.name,
  messenger: {
    alignment: "left",
    action_color: "#0f766e",
    header_text_color: "#ffffff",
    language_override: "fr",
  },
});
```

| Key | Type | What it changes |
| --- | --- | --- |
| `alignment` | `"left"` \| `"right"` | Launcher side. |
| `horizontal_padding` | `number` | Distance in px from the side of the window (desktop only). |
| `vertical_padding` | `number` | Distance in px from the bottom of the window (desktop only). |
| `hide_default_launcher` | `boolean` | Hides the default launcher button. |
| `background_color` | `string` | Messenger header background colour: hex or `rgb()`/`rgba()`. |
| `action_color` | `string` | Launcher and accent colour: hex or `rgb()`/`rgba()`. |
| `header_text_color` | `string` | Header text colour: hex or `rgb()`/`rgba()`. |
| `language_override` | `string` | One of the workspace's language codes, e.g. `"fr"`. |

Calling `Gist()` again sends `messenger` only when its keys or values change; removing a key from `messenger` removes that override (the SDK sends `null` for it). `updateMessenger()` (see [Methods](#methods)) changes only the keys it names, and passing `null` for a key removes that override so the workspace setting applies again:

```js
import { updateMessenger } from "@gistplatform/messenger-js-sdk";

updateMessenger({ alignment: null, action_color: "#0f766e" });
```

The widget validates the values and ignores invalid ones with a console warning.

### React and Next.js

```jsx
import { useEffect } from "react";
import Gist, { shutdown } from "@gistplatform/messenger-js-sdk";

export function GistMessenger({ user }) {
  useEffect(() => {
    Gist({ app_id: "YOUR_APP_ID", user_id: user?.id, email: user?.email, name: user?.name });
  }, [user]);

  return null;
}
```

Render it once near the root of the app. In the Next.js App Router, put it in a file marked `"use client"`. During server-side rendering every SDK function is a no-op, so importing the SDK on the server is safe.

### Angular

```ts
import Gist from "@gistplatform/messenger-js-sdk";

@Component({ selector: "app-root", templateUrl: "./app.component.html" })
export class AppComponent implements OnInit {
  ngOnInit() {
    Gist({ app_id: "YOUR_APP_ID", user_id: user.id, email: user.email, name: user.name });
  }
}
```

### Vue

```vue
<script setup>
import { onMounted } from "vue";
import Gist from "@gistplatform/messenger-js-sdk";

onMounted(() => {
  Gist({ app_id: "YOUR_APP_ID", user_id: user.id, email: user.email, name: user.name });
});
</script>
```

### Ember

Call `Gist()` from the application route (or any route that should show the Messenger):

```js
import Route from "@ember/routing/route";
import Gist from "@gistplatform/messenger-js-sdk";

export default class ApplicationRoute extends Route {
  activate() {
    Gist({ app_id: "YOUR_APP_ID", user_id: user.id, email: user.email, name: user.name });
  }
}
```

### Single-page apps

`Gist()` records the first page view. Call `trackPageView()` after each client-side route change so Gist records the new page too:

```js
import { trackPageView } from "@gistplatform/messenger-js-sdk";

router.afterEach(() => trackPageView());
```

## Identifying users

- `email` is required unless you pass a [signed JWT](#signed-identity-with-a-jwt). With only a `user_id`, the SDK logs a warning and the visitor stays anonymous.
- Every other trait you pass to `Gist()` (for example `name`, `phone`, `created_at`, `plan`) is saved as a contact property.
- If identity verification is on for your workspace, send either the existing `user_hash` HMAC or a [signed JWT](#signed-identity-with-a-jwt) as `user_jwt`. Sending both fails.
- **Call `shutdown()` when the user logs out.** It clears their conversations and Gist cookies on the device, so the next person on the computer doesn't see them. Call `Gist()` again with the next user's details after they log in.
- The widget ignores an identify call made within 3 seconds of the previous one, so the SDK holds a later call until then and sends only the newest. `shutdown()` cancels a held call.
- `Gist()` loads one workspace per page. Calling it with a different `app_id` logs a warning; reload the page to switch workspaces. If the page also has the Gist install snippet, the SDK uses that widget instead of loading a second one (and warns if its app id differs).

```js
import { shutdown } from "@gistplatform/messenger-js-sdk";

async function logOut() {
  await api.logOut();
  shutdown();
}
```

### Signed identity with a JWT

Generate a fresh token on your server using the authenticated account's stable ID and email. Keep your workspace identity verification secret on the server. Derive the HS256 key from the exact secret text, including any padding. Use the raw 32-byte digest.

```js
// Node.js server, using jsonwebtoken
import { createHash } from "node:crypto";
import jwt from "jsonwebtoken";

function signIdentity(account) {
  const secret = process.env.GIST_IDENTITY_SECRET;
  if (!secret) throw new Error("Missing Gist identity secret");
  const key = createHash("sha256").update("gist:identify:jwt:v1:" + secret).digest();
  return jwt.sign(
    { user_id: String(account.id), email: account.email },
    key,
    { algorithm: "HS256", expiresIn: "15m" }
  );
}
```

Only sign an email address you have verified. The token gives access to that contact's conversations.

Return the token to that account's browser over HTTPS, then make one of these calls. Fetch it once per page load or login and reuse it in later `Gist()` calls: a new token identifies the visitor again.

```js
Gist({ app_id: appId, user_jwt: token });

// Or with the install snippet
gist.identify({ user_jwt: token });
```

The JWT must include `user_id`, `email` and a future `exp` in Unix seconds. You don't need to pass the ID and email separately. If you do, they must match the token; letter case in the email doesn't matter.

**Contact properties.** You can sign them too: standard ones such as `name` and `phone` at the top level, and your own in `custom_attributes` (for example `{ plan: "Pro" }`). A signed value wins over the same trait in the call. If your workspace protects a property, an identify call can change it only with a signed value.

**Signing keys.** With a key created in your workspace settings, pass its secret to `jwt.sign` as it is, without the SHA-256 step, and add `keyid: process.env.GIST_JWT_KEY_ID` to the options. To replace a key, switch all your servers to the new one before you revoke the old one. Revoking a key ends the sessions it started.

**Sessions.** `exp` limits how long a token can sign someone in, not how long they stay signed in. A visitor signed in with a JWT stays signed in until 7 days without activity, unless your workspace settings say otherwise. After a session ends, pass a new token to sign them in again. Call `shutdown()` when they log out.

Sites that send `user_hash` keep working. Turn on identity verification in your workspace to require a JWT or an HMAC on identify calls.

## Methods

All functions are named exports. You can call them before the widget has finished loading (even before `Gist()`): calls are queued and run in order once the widget is ready. `track` calls are held until the visitor's session exists, because the widget ignores events before that.

| Function | What it does |
| --- | --- |
| `Gist(options)` | Loads the Messenger and identifies the user. Also the default export. |
| `identify(userId, traits)` / `identify(traits)` | Identifies the visitor. Supply `traits.email` or `traits.user_jwt`. Prefer passing the user to `Gist()`, which skips repeat calls. |
| `track(eventName, properties?)` | Records a custom event. `trackEvent` is an alias. |
| `trackPageView()` | Records a page view; call it on client-side route changes. |
| `updateMessenger(attributes)` | Changes Messenger appearance and behaviour overrides; pass `null` for a key to remove it. See [Messenger options](#messenger-options). |
| `shutdown()` | Logs the visitor out of the Messenger (see above). |
| `open()` / `close()` | Opens or closes the Messenger panel. |
| `show()` / `hide()` | Shows or hides the whole Messenger, launcher included. |
| `showLauncher()` / `hideLauncher()` | Shows or hides only the launcher button. |
| `chat("standard" \| "sidebar")` | Switches the Messenger layout. |
| `navigate(route, text?)` | Opens a screen: `"home"`, `"conversations"`, `"newConversation"` (with `text` prefilled in the composer) or `"articles"` (`"articles?q=search terms"` searches). |
| `openNewConversation(text?)` | Opens the new-conversation screen with `text` prefilled. |
| `openConversationList()` | Opens the visitor's conversation list. |
| `openArticle(articleId, layout?)` | Opens a help center article in the Messenger, or in the sidebar with `"sidebar"`. Opens the Messenger if it is closed. |
| `openNewsItem(newsItemId)` | Opens a news item in the Messenger. |
| `trigger(type, id)` | Shows an outbound message: `"survey"`, `"form"`, `"chat"`, `"post"`, `"bot"`, `"tour"` or `"tooltip"`. The id is in the message editor's URL in Gist. |

```js
import { open, navigate, trigger } from "@gistplatform/messenger-js-sdk";

open();
navigate("newConversation", "I need help with my invoice");
trigger("survey", 1234);
```

## Events

Subscribe with `on(event, handler)` or one of the helpers below. Each returns a function that removes the subscription, so you can clean up in a React effect:

```jsx
import { onUnreadCountChange } from "@gistplatform/messenger-js-sdk";

useEffect(() => onUnreadCountChange(({ count }) => setUnread(count)), []);
```

`off(event, handler)` removes a handler; `off(event)` removes every handler for the event. Subscriptions stay until you remove them, across route changes. `onReady` and `onChatReady` also run for handlers added after the event fired.

| Helper | Event | Payload |
| --- | --- | --- |
| `onReady` | `gistReady` | none. The widget has loaded. |
| `onChatReady` | `gistChatReady` | none. The Messenger is ready to use. |
| `onUnreadCountChange` | `onGistUnreadCountChange` | `{ count }`. Also kept in `window.gistUnreadCount`. |
| `onUnreadNewsChange` | `gistHasUnreadNewsUpdated` | `{ hasUnreadNews }` |
| `onMessengerOpened` / `onMessengerClosed` | `messenger:opened` / `messenger:closed` | none |
| `onConversationStarted` / `onConversationOpened` | `conversation:started` / `conversation:opened` | `{ conversationId }` |
| `onConversationFeedback` | `conversation:feedback` | `{ conversationId, rating }` |
| `onMessageSent` / `onMessageReceived` | `message:sent` / `message:received` | `{ conversationId, message }` |
| `onEmailCaptured` | `email:captured` | `{ email }` |
| `onGDPRClicked` | `gdpr:clicked` | `{ accepted, email, visitorId }` |
| `onMeetingRequested` | `meeting:requested` | `{ conversationId }` |
| `onMeetingBooked` | `meeting:booked` | `{ conversationId, meeting }` |
| `onTriggeredMessageFired` / `Clicked` / `Dismissed` | `triggeredMessage:fired` / `clicked` / `dismissed` | `{ conversationId, message, ... }` |
| `onChatbotFired` | `chatbot:fired` | `{ conversationId, assistantId }` |
| `onChatbotButtonClicked` | `chatbot:buttonClicked` | `{ conversationId, buttonText, buttonId, ... }` |
| `onArticleViewed` | `article:viewed` | `{ articleId, articleTitle, articleURL, authorId }` |
| `onArticleSearched` | `article:searched` | `{ searchTerm, resultsCount }` |
| `onArticleFeedback` | `article:feedback` | `{ articleId, rating }` |
| `onNewsItemViewed` | `newsItem:viewed` | `{ newsItemId }` |
| `onNewsItemFeedback` | `newsItem:feedback` | `{ newsItemId, ... }` |
| `onNewsItemLinkClicked` | `newsItem:linkClicked` | `{ newsItemId, url }` |

## TypeScript

Types are included. The useful ones:

```ts
import type {
  GistOptions,
  GistEventName,
  GistEventMap,
  MessengerAttributes,
  MessengerAttributeUpdate,
  MessengerRoute,
  TriggerType,
} from "@gistplatform/messenger-js-sdk";
```

`on` is typed by event name, so `on("onGistUnreadCountChange", ({ count }) => ...)` knows `count` is a number.

## Upgrading from 0.0.x

1.0 fixes several functions that never worked and changes a few behaviours:

- **The SDK loads the production widget** (`https://widget.getgist.com`). 0.0.x loaded the testing environment.
- **`onChatReady` and `onUnreadCountChange` now fire.** They listened for event names the widget never sends. `onUnreadCountChange` now gets `{ count }`.
- **`shutdown()` and `navigate()` now work.** They called methods the widget doesn't have and only logged a warning.
- **Calling `Gist()` again after the widget loaded no longer throws** (`window.gist.push is not a function`), and the visitor is only identified again when their details change.
- **Event subscriptions are no longer removed when the user presses Back.** Each helper returns an unsubscribe function; call it when your component unmounts.
- **Calls made before the widget is ready are queued**, not dropped with a warning. `track` waits for the visitor's session, and an identify within the widget's 3-second window is held instead of being ignored.
- `Gist()` no longer identifies a visitor without an email, which the widget rejected.
- `trackEvent(name, properties)` is now `track(name, properties)`; `trackEvent` stays as an alias.
- New: `on`, `off`, `identify`, `onReady`, `onUnreadNewsChange`, `openNewConversation`, `openConversationList`, `openNewsItem`, the news item events, and exported types.
- The SDK no longer declares `window.gist` and `window.gistSettings` globally, so it can't clash with your own declarations.

## Development

```sh
npm install
npm run verify      # typecheck, tests, build
npm test            # Jest (jsdom), test/
npm run build       # dist/esm and dist/cjs
```

`src/loader.ts` loads the widget the same way the Gist install snippet does: a queue stub on `window.gist`, then the widget script. When the widget boots it replaces `window.gist` and replays the queue. `src/index.ts` is the public API.

## Releasing

Releases publish from GitHub Actions (`.github/workflows/release.yml`) when a version tag is pushed. npm trusted publishing authenticates the workflow, so no npm token is stored, and each version gets a provenance attestation linking it to its commit.

1. In a PR, set `version` in `package.json` (`npm version <major|minor|patch> --no-git-tag-version`) and add a `## <version> (<date>)` section at the top of `CHANGELOG.md`. Merge it into `main`.
2. Tag the merge commit and push the tag:
   ```sh
   git switch main && git pull
   git tag v1.2.3 && git push origin v1.2.3
   ```
3. The workflow checks that the tag matches `package.json`, is on `main` and has a dated changelog section, runs `npm run verify`, publishes, and creates the GitHub release from the changelog section.

A prerelease version such as `1.3.0-rc.0` (tag `v1.3.0-rc.0`) is published under the `next` dist-tag, so `npm install` keeps getting the latest stable version; install it with `npm install @gistplatform/messenger-js-sdk@next`.

**One-time setup.** npm configures trusted publishing per package, so the first version (1.0.0) was published by hand with `npm publish`. The rest has to happen in this order:

1. **Wait until 1.0.0 is installable.** npm can hold a new package's first version for review; until it's released, the registry returns 404. `npm view @gistplatform/messenger-js-sdk version` prints `1.0.0` once it's out.
2. **Then push the `v1.0.0` tag.** The workflow sees 1.0.0 on npm, skips publishing and creates the GitHub release. Pushed while npm still hides 1.0.0, the workflow would try to publish it again and fail.
3. **Under Settings → Publishing access**, choose "Require two-factor authentication and disallow tokens". This can be done at any time, and trusted publishing keeps working.
4. **Add the trusted publisher only when the next version is ready to release.** A new trusted publisher expires if it doesn't publish within 2 days, and the `v1.0.0` run doesn't count because it skips publishing.
   - On the package's **Settings** page, add a trusted publisher for GitHub Actions with organization `gistplatform`, repository `messenger-js-sdk` and workflow `release.yml` (exact, case-sensitive).
   - Turn on **Allow npm publish**. New trusted publishers allow only `npm stage publish` by default, and the workflow runs `npm publish`; without it, the publish step fails with a 403.
   - Then push that version's tag within 2 days.

## License

MIT
