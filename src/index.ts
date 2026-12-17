import { ensureClient, isBrowser, loadWidget } from "./loader.js";
import type {
  GistEventHandler,
  GistEventName,
  GistOptions,
  GistUserTraits,
  MessengerLayout,
  MessengerRoute,
  TriggerType,
  Unsubscribe,
} from "./types.js";

export type {
  GistEventDetail,
  GistEventHandler,
  GistEventMap,
  GistEventName,
  GistOptions,
  GistUserTraits,
  InitType,
  MessengerLayout,
  MessengerRoute,
  TriggerType,
  Unsubscribe,
} from "./types.js";

// The app id the widget was loaded with; the widget can't switch workspaces
// without a page load.
let loadedAppId: string | undefined;
// The last identity sent, so repeated Gist() calls (every render) don't
// re-identify an unchanged visitor.
let lastIdentity: string | undefined;

const noop: Unsubscribe = () => {};

// Calls window.gist[method]. Before the widget boots the stub queues the call;
// the widget replays it once it is ready. A no-op outside the browser.
const call = (method: string, ...args: unknown[]): void => {
  if (!isBrowser()) {
    return;
  }
  const client = ensureClient();
  const fn = client[method];
  if (typeof fn !== "function") {
    console.warn(`[Gist] gist.${method} is not available.`);
    return;
  }
  try {
    fn.apply(client, args);
  } catch (error) {
    console.error(`[Gist] gist.${method} failed`, error);
  }
};

const chatCommand = (command: string, ...args: unknown[]): void => call("chat", command, ...args);

// A stable key for a visitor's identity: undefined traits are dropped and keys
// sorted, so the same visitor gives the same key on every render.
const identityKey = (userId: string | number | undefined, traits: GistUserTraits): string | undefined => {
  const defined: Record<string, unknown> = {};
  for (const key of Object.keys(traits).sort()) {
    if (traits[key] !== undefined) {
      defined[key] = traits[key];
    }
  }
  try {
    return JSON.stringify([userId ?? null, defined]);
  } catch {
    return undefined; // Not serialisable: always send.
  }
};

const sendIdentify = (userId: string | number | undefined, traits: GistUserTraits): void => {
  if (typeof traits.email !== "string" || traits.email.trim() === "") {
    console.warn("[Gist] identify needs an email; the visitor stays anonymous.");
    return;
  }
  lastIdentity = identityKey(userId, traits);
  if (userId !== undefined && userId !== null && userId !== "") {
    call("identify", userId, { ...traits });
  } else {
    call("identify", { ...traits });
  }
};

/**
 * Boots the Gist Messenger and identifies the visitor when `email` is given.
 * Safe to call on every render: the widget loads once and an unchanged visitor
 * isn't identified again. A no-op during server-side rendering.
 */
export const Gist = (options: GistOptions): void => {
  if (!isBrowser()) {
    return;
  }
  if (!options || typeof options !== "object" || typeof options.app_id !== "string" || options.app_id.trim() === "") {
    console.warn("[Gist] Gist() needs an options object with an app_id.");
    return;
  }
  const { app_id, user_id, ...traits } = options;
  const appId = app_id.trim();
  if (loadedAppId === undefined) {
    loadWidget(appId);
    loadedAppId = appId;
  } else if (loadedAppId !== appId) {
    console.warn(`[Gist] The Messenger is already loaded for app_id "${loadedAppId}"; reload the page to switch to "${appId}".`);
    return;
  }
  const hasIdentity = (user_id !== undefined && user_id !== null && user_id !== "") || traits.email !== undefined;
  if (!hasIdentity) {
    return; // An anonymous visitor.
  }
  const key = identityKey(user_id, traits);
  if (key !== undefined && key === lastIdentity) {
    return;
  }
  lastIdentity = key; // Also when sendIdentify only warns, so a re-render doesn't warn again.
  sendIdentify(user_id, traits);
};

export default Gist;

/**
 * Identifies the visitor as a known contact. `traits.email` is required.
 * Prefer passing the user to `Gist()`, which skips repeat calls.
 */
export function identify(traits: GistUserTraits): void;
export function identify(userId: string | number, traits: GistUserTraits): void;
export function identify(userIdOrTraits: string | number | GistUserTraits, traits?: GistUserTraits): void {
  if (typeof userIdOrTraits === "object" && userIdOrTraits !== null) {
    sendIdentify(undefined, userIdOrTraits);
  } else {
    sendIdentify(userIdOrTraits, traits ?? {});
  }
}

/** Records a custom event for the visitor. */
export const track = (eventName: string, properties?: Record<string, unknown>): void => call("track", eventName, properties ?? {});

/** @deprecated Use `track`. */
export const trackEvent = track;

/** Records a page view; call it on client-side route changes. */
export const trackPageView = (): void => call("trackPageView");

/**
 * Logs the visitor out of the Messenger: clears their conversations and Gist
 * cookies on this device. Call it when your user logs out.
 */
export const shutdown = (): void => {
  lastIdentity = undefined;
  chatCommand("shutdown");
};

/** Hides the whole Messenger, launcher included. */
export const hide = (): void => chatCommand("hide");
/** Shows the Messenger again after `hide`. */
export const show = (): void => chatCommand("show");
/** Opens the Messenger panel. */
export const open = (): void => chatCommand("open");
/** Closes the Messenger panel. */
export const close = (): void => chatCommand("close");
export const showLauncher = (): void => chatCommand("showLauncher");
export const hideLauncher = (): void => chatCommand("hideLauncher");
/** Switches the Messenger layout. */
export const chat = (layout: MessengerLayout): void => chatCommand(layout);
/** Opens a Messenger screen; `text` prefills the composer on `newConversation`. */
export const navigate = (route: MessengerRoute, text?: string): void => chatCommand("navigate", route, text);
/** Opens the new-conversation screen, with `text` prefilled in the composer. */
export const openNewConversation = (text?: string): void => chatCommand("openNewConversation", text);
/** Opens the visitor's conversation list. */
export const openConversationList = (): void => chatCommand("openConversationList");
/** Opens a help center article in the Messenger, or in the sidebar layout. */
export const openArticle = (articleId: string | number, layout?: MessengerLayout): void => chatCommand("article", articleId, layout);
/** Opens a news item in the Messenger. */
export const openNewsItem = (newsItemId: string | number): void => chatCommand("newsItem", newsItemId);
/** Shows an outbound message (survey, form, chat, post, bot, tour or tooltip) by its id. */
export const trigger = (type: TriggerType, id: string | number): void => call("trigger", type, id);

/**
 * Subscribes to a widget event. Returns a function that removes the
 * subscription. `gistReady` and `gistChatReady` also reach handlers added after
 * they fired.
 */
export const on = <E extends GistEventName>(event: E, handler: GistEventHandler<E>): Unsubscribe => {
  if (!isBrowser() || typeof handler !== "function") {
    return noop;
  }
  call("on", event, handler);
  let active = true;
  return () => {
    if (active) {
      active = false;
      off(event, handler);
    }
  };
};

/** Removes a handler added with `on`; without a handler, removes every handler for the event. */
export const off = <E extends GistEventName>(event: E, handler?: GistEventHandler<E>): void => {
  if (handler === undefined) {
    call("off", event);
  } else {
    call("off", event, handler);
  }
};

const subscriber =
  <E extends GistEventName>(event: E) =>
  (handler: GistEventHandler<E>): Unsubscribe =>
    on(event, handler);

// Event helpers. Each returns an unsubscribe function.
export const onReady = subscriber("gistReady");
export const onChatReady = subscriber("gistChatReady");
export const onUnreadCountChange = subscriber("onGistUnreadCountChange");
export const onUnreadNewsChange = subscriber("gistHasUnreadNewsUpdated");
export const onMessengerOpened = subscriber("messenger:opened");
export const onMessengerClosed = subscriber("messenger:closed");
export const onConversationStarted = subscriber("conversation:started");
export const onConversationOpened = subscriber("conversation:opened");
export const onConversationFeedback = subscriber("conversation:feedback");
export const onMessageSent = subscriber("message:sent");
export const onMessageReceived = subscriber("message:received");
export const onEmailCaptured = subscriber("email:captured");
export const onGDPRClicked = subscriber("gdpr:clicked");
export const onMeetingRequested = subscriber("meeting:requested");
export const onMeetingBooked = subscriber("meeting:booked");
export const onTriggeredMessageFired = subscriber("triggeredMessage:fired");
export const onTriggeredMessageClicked = subscriber("triggeredMessage:clicked");
export const onTriggeredMessageDismissed = subscriber("triggeredMessage:dismissed");
export const onChatbotFired = subscriber("chatbot:fired");
export const onChatbotButtonClicked = subscriber("chatbot:buttonClicked");
export const onArticleViewed = subscriber("article:viewed");
export const onArticleSearched = subscriber("article:searched");
export const onArticleFeedback = subscriber("article:feedback");
export const onNewsItemViewed = subscriber("newsItem:viewed");
export const onNewsItemFeedback = subscriber("newsItem:feedback");
export const onNewsItemLinkClicked = subscriber("newsItem:linkClicked");
