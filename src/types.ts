/**
 * Visitor traits sent with `identify`. Supply `email` or `user_jwt` to identify
 * a visitor; keys other than credentials are stored as contact properties.
 */
export interface GistUserTraits {
  email?: string;
  name?: string;
  /** HMAC of the user id or email, when identity verification is on for the workspace. */
  user_hash?: string;
  /** Short-lived signed identity token. Send instead of user_hash. */
  user_jwt?: string;
  [trait: string]: unknown;
}

/** Messenger appearance and behaviour overrides. */
export interface MessengerAttributes {
  /** Launcher side. */
  alignment?: "left" | "right";
  /** Distance in px from the side of the browser window (desktop only). */
  horizontal_padding?: number;
  /** Distance in px from the bottom of the browser window (desktop only). */
  vertical_padding?: number;
  /** Hide the default launcher button. */
  hide_default_launcher?: boolean;
  /** Messenger header background colour: hex or rgb()/rgba(). */
  background_color?: string;
  /** Launcher and accent colour: hex or rgb()/rgba(). */
  action_color?: string;
  /** Header text colour: hex or rgb()/rgba(). */
  header_text_color?: string;
  /** One of the workspace's language codes, e.g. "fr". */
  language_override?: string;
}

/** Messenger overrides to change with `updateMessenger()`. `null` removes an override. */
export interface MessengerAttributeUpdate {
  alignment?: "left" | "right" | null;
  horizontal_padding?: number | null;
  vertical_padding?: number | null;
  hide_default_launcher?: boolean | null;
  background_color?: string | null;
  action_color?: string | null;
  header_text_color?: string | null;
  language_override?: string | null;
}

/** Options for `Gist()`: the workspace's app id plus the visitor's identity, if known. */
export interface GistOptions extends GistUserTraits {
  /** The workspace's app id: the id in `gist.setAppId("...")` in the Gist install code. */
  app_id: string;
  /** Messenger appearance and behaviour overrides. */
  messenger?: MessengerAttributes;
  /** Your own id for a logged-in user. */
  user_id?: string | number;
}

/** @deprecated Use `GistOptions`. */
export type InitType = GistOptions;

export type MessengerLayout = "standard" | "sidebar";

/** Messenger screens for `navigate`. Any other route the Messenger accepts is also allowed. */
export type MessengerRoute =
  | "home"
  | "conversations"
  | "newConversation"
  | "articles"
  | (string & {});

/** Message types `trigger` can show. */
export type TriggerType = "survey" | "form" | "chat" | "post" | "bot" | "tour" | "tooltip";

/** A Messenger event's payload. The keys depend on the event (see the README). */
export type GistEventDetail = Record<string, unknown>;

/**
 * Every event the Gist widget emits, with its payload. Events without a payload
 * call the handler with `undefined`.
 */
export interface GistEventMap {
  gistReady: undefined;
  gistChatReady: undefined;
  onGistUnreadCountChange: { count: number };
  gistHasUnreadNewsUpdated: { hasUnreadNews: boolean };
  "messenger:opened": undefined;
  "messenger:closed": undefined;
  "conversation:started": GistEventDetail;
  "conversation:opened": GistEventDetail;
  "conversation:feedback": GistEventDetail;
  "message:sent": GistEventDetail;
  "message:received": GistEventDetail;
  "email:captured": GistEventDetail;
  "gdpr:clicked": GistEventDetail;
  "meeting:requested": GistEventDetail;
  "meeting:booked": GistEventDetail;
  "triggeredMessage:fired": GistEventDetail;
  "triggeredMessage:clicked": GistEventDetail;
  "triggeredMessage:dismissed": GistEventDetail;
  "chatbot:fired": GistEventDetail;
  "chatbot:buttonClicked": GistEventDetail;
  "article:viewed": GistEventDetail;
  "article:searched": GistEventDetail;
  "article:feedback": GistEventDetail;
  "newsItem:viewed": GistEventDetail;
  "newsItem:feedback": GistEventDetail;
  "newsItem:linkClicked": GistEventDetail;
}

export type GistEventName = keyof GistEventMap;

export type GistEventHandler<E extends GistEventName> = (detail: GistEventMap[E]) => void;

/** Removes the subscription it was returned for. */
export type Unsubscribe = () => void;
