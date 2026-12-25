import { ensureClient, isBrowser, loadWidget } from "./loader.js";
import type {
  GistEventHandler,
  GistEventName,
  GistOptions,
  GistUserTraits,
  MessengerAttributes,
  MessengerAttributeUpdate,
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
  MessengerAttributes,
  MessengerAttributeUpdate,
  MessengerLayout,
  MessengerRoute,
  TriggerType,
  Unsubscribe,
} from "./types.js";

// The widget drops an identify call made within 3 seconds of the previous one
// (gtGist.prototype.identify), so the SDK holds a later one until then.
const IDENTIFY_GAP_MS = 3100;

interface SdkState {
  // The app id the widget was loaded with; the widget can't switch workspaces
  // without a page load.
  appId?: string;
  // The last identity sent, so repeated Gist() calls (every render) don't
  // re-identify an unchanged visitor.
  identity?: string;
  // The last messenger attributes sent, so repeated Gist() calls only resend a
  // change (with null for any key dropped from the new set).
  messenger?: MessengerAttributes;
  // No identify goes to the widget before this time (ms).
  identifyNotBefore: number;
  pendingIdentify?: ReturnType<typeof setTimeout>;
}

// Kept on window, so two copies of the SDK on one page (an ESM and a CJS build,
// or a re-evaluated module) share it.
const STATE_KEY = "__gistSdkState";

const state = (): SdkState => {
  const w = window as unknown as Record<string, SdkState | undefined>;
  let current = w[STATE_KEY];
  if (!current) {
    current = { identifyNotBefore: 0 };
    w[STATE_KEY] = current;
  }
  return current;
};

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

const hasValue = (value: unknown): boolean => value !== undefined && value !== null && value !== "";

// Gist refuses an identify call with an empty token. Sending the email without it
// would be an unsigned sign-in the site didn't ask for.
const isEmptyToken = (traits: GistUserTraits): boolean => traits.user_jwt !== undefined && !hasValue(traits.user_jwt);

// A fresh copy without undefined keys, so dropping a key (or setting it to
// undefined) compares and stores the same as omitting it.
const definedAttributes = (attributes: MessengerAttributes): MessengerAttributes => {
  const defined: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(attributes)) {
    if (value !== undefined) {
      defined[key] = value;
    }
  }
  return defined as MessengerAttributes;
};

// The widget merges each config call, so a key dropped from the new messenger
// set needs an explicit null to remove the previous override.
const configWithRemovals = (previous: MessengerAttributes | undefined, next: MessengerAttributes): Record<string, unknown> => {
  const config: Record<string, unknown> = { ...next };
  for (const key of Object.keys(previous ?? {})) {
    if (next[key as keyof MessengerAttributes] === undefined) {
      config[key] = null;
    }
  }
  return config;
};

const sameAttributes = (a: MessengerAttributes, b: MessengerAttributes): boolean => {
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  return (
    aKeys.length === bKeys.length &&
    aKeys.every((key) => Object.prototype.hasOwnProperty.call(b, key) && a[key as keyof MessengerAttributes] === b[key as keyof MessengerAttributes])
  );
};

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

// When the widget last ran an identify (it sets window.gtIdentifyTime), in ms.
const widgetIdentifiedAt = (): number => {
  const time = (window as unknown as { gtIdentifyTime?: { getTime?: () => number } | null }).gtIdentifyTime;
  return time && typeof time.getTime === "function" ? time.getTime() : 0;
};

const cancelPendingIdentify = (current: SdkState): void => {
  if (current.pendingIdentify !== undefined) {
    clearTimeout(current.pendingIdentify);
    current.pendingIdentify = undefined;
  }
};

// Sends identify now, or once the widget's 3-second window has passed. Only the
// newest held identify is sent.
const sendIdentify = (userId: string | number | undefined, traits: GistUserTraits): void => {
  if (!isBrowser()) {
    return;
  }
  if (isEmptyToken(traits)) {
    console.warn("[Gist] user_jwt is empty; the visitor stays anonymous.");
    return;
  }
  if (traits.user_jwt === undefined && (typeof traits.email !== "string" || traits.email.trim() === "")) {
    console.warn("[Gist] identify needs an email or a user_jwt; the visitor stays anonymous.");
    return;
  }
  const current = state();
  current.identity = identityKey(userId, traits);
  const args = hasValue(userId) ? [userId, { ...traits }] : [{ ...traits }];
  cancelPendingIdentify(current);
  const run = (): void => {
    const wait = Math.max(current.identifyNotBefore, widgetIdentifiedAt() + IDENTIFY_GAP_MS) - Date.now();
    if (wait > 0) {
      current.pendingIdentify = setTimeout(run, wait);
      return;
    }
    current.pendingIdentify = undefined;
    current.identifyNotBefore = Date.now() + IDENTIFY_GAP_MS;
    call("identify", ...args);
  };
  run();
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
  const { app_id, user_id, messenger: rawMessenger, ...traits } = options;
  const appId = app_id.trim();
  const current = state();
  const messenger = rawMessenger == null ? undefined : definedAttributes(rawMessenger);
  if (current.appId === undefined) {
    const injected = loadWidget(appId, messenger);
    current.appId = appId;
    if (messenger !== undefined) {
      if (!injected) {
        chatCommand("config", messenger);
      }
      current.messenger = messenger;
    }
  } else if (current.appId !== appId) {
    console.warn(`[Gist] The Messenger is already loaded for app_id "${current.appId}"; reload the page to switch to "${appId}".`);
    return;
  } else if (messenger !== undefined && (current.messenger === undefined || !sameAttributes(current.messenger, messenger))) {
    chatCommand("config", configWithRemovals(current.messenger, messenger));
    current.messenger = messenger;
  }
  // An anonymous visitor, or one whose token hasn't arrived yet.
  if (isEmptyToken(traits) || (!hasValue(user_id) && traits.email === undefined && traits.user_jwt === undefined)) {
    return;
  }
  const key = identityKey(user_id, traits);
  if (key !== undefined && key === current.identity) {
    return;
  }
  current.identity = key; // Also when sendIdentify only warns, so a re-render doesn't warn again.
  sendIdentify(user_id, traits);
};

export default Gist;

/**
 * Identifies the visitor as a known contact. Supply `traits.email` or a signed `user_jwt`.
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

/**
 * Records a custom event for the visitor. The widget ignores events until the
 * visitor's session exists, so an earlier call is held until `gistReady`.
 */
export const track = (eventName: string, properties?: Record<string, unknown>): void => {
  if (!isBrowser()) {
    return;
  }
  const args = [eventName, properties ?? {}];
  if ((window as unknown as { trackPageViewCalled?: boolean }).trackPageViewCalled === true) {
    call("track", ...args);
    return;
  }
  // The widget sets trackPageViewCalled before it emits gistReady.
  const sendWhenReady = (): void => {
    call("off", "gistReady", sendWhenReady);
    call("track", ...args);
  };
  call("on", "gistReady", sendWhenReady);
};

/** @deprecated Use `track`. */
export const trackEvent = track;

/** Records a page view; call it on client-side route changes. */
export const trackPageView = (): void => call("trackPageView");

/**
 * Logs the visitor out of the Messenger: clears their conversations and Gist
 * cookies on this device. Call it when your user logs out.
 */
export const shutdown = (): void => {
  if (!isBrowser()) {
    return;
  }
  const current = state();
  cancelPendingIdentify(current);
  current.identity = undefined;
  // Give the widget's shutdown (new anonymous session) time before the next identify.
  current.identifyNotBefore = Math.max(current.identifyNotBefore, Date.now() + IDENTIFY_GAP_MS);
  chatCommand("shutdown");
};

/**
 * Changes Messenger appearance and behaviour overrides. Each call changes only
 * the keys it names; a `null` value removes an override. The widget validates
 * and warns about invalid values.
 */
export const updateMessenger = (attributes: MessengerAttributeUpdate): void => chatCommand("config", attributes);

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
