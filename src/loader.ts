// Loads the Gist widget the same way the install snippet does
// (convertfox-ui index.html): a queue stub on window.gist, the widget script,
// then setAppId, any messenger config and trackPageView. When the widget boots
// it replaces window.gist with the real client and replays the queued calls in
// order, so every SDK call made before that is kept, not dropped.

import type { MessengerAttributes } from "./types.js";

export const WIDGET_URL = "https://widget.getgist.com";
export const SCRIPT_ID = "_gist_npm_loader";

// Methods the stub queues. The widget replays a queued call to any method it
// has, so this is the public surface the SDK uses, not only the four the
// install snippet stubs.
const QUEUED_METHODS = ["setAppId", "trackPageView", "identify", "track", "chat", "trigger", "on", "off"] as const;

const STUB_MARKER = "__gistSdkStub";

type GistMethod = (...args: unknown[]) => unknown;

/** `window.gist`: the queue stub before the widget boots, the widget's client after. */
export type GistClient = { [method: string]: GistMethod | unknown };

type GistWindow = Window & { gist?: GistClient };

export const isBrowser = (): boolean => typeof window !== "undefined" && typeof document !== "undefined";

const gistWindow = (): GistWindow => window as GistWindow;

/** The widget's client, or the queue stub, or undefined. */
export const getClient = (): GistClient | undefined => (isBrowser() ? gistWindow().gist : undefined);

/**
 * Makes sure window.gist takes every SDK call: creates the queue stub when there
 * is none, and adds any missing queued method to a stub made by the install
 * snippet. Leaves a booted widget alone.
 */
export const ensureClient = (): GistClient => {
  const w = gistWindow();
  let client = w.gist;
  if (client === undefined || client === null) {
    const queue: unknown[] & GistClient = [] as unknown as unknown[] & GistClient;
    Object.defineProperty(queue, STUB_MARKER, { value: true });
    client = queue;
    w.gist = client;
  }
  if (Array.isArray(client)) {
    const queue = client as unknown[] & GistClient;
    for (const method of QUEUED_METHODS) {
      if (typeof queue[method] !== "function") {
        queue[method] = (...args: unknown[]) => {
          queue.push([method, ...args]);
          return queue;
        };
      }
    }
  }
  return client;
};

/**
 * Whether this SDK should inject the widget: only when nothing else on the page
 * has set up window.gist (the install snippet, or an earlier load) and our
 * script tag isn't there yet.
 */
const shouldInjectWidget = (): boolean => {
  if (document.getElementById(SCRIPT_ID)) {
    return false;
  }
  const client = gistWindow().gist;
  return client === undefined || client === null || (Array.isArray(client) && (client as GistClient)[STUB_MARKER] === true);
};

// The app id the page's own install snippet loads, if it can be read.
const existingAppId = (client: GistClient): string | undefined => {
  if (Array.isArray(client)) {
    const queued = (client as unknown[]).find((entry) => Array.isArray(entry) && entry[0] === "setAppId") as unknown[] | undefined;
    return queued && typeof queued[1] === "string" ? queued[1] : undefined;
  }
  const options = client.options as { applicationId?: unknown } | undefined;
  return options && typeof options.applicationId === "string" ? options.applicationId : undefined;
};

/**
 * Loads the widget for appId, with any messenger config queued ahead of
 * trackPageView. When the page already loads Gist by other means nothing is
 * injected (returns false) and queued calls reach that widget.
 */
export const loadWidget = (appId: string, messenger?: MessengerAttributes): boolean => {
  const inject = shouldInjectWidget();
  const client = ensureClient();
  if (!inject) {
    const otherAppId = existingAppId(client);
    if (otherAppId !== undefined && otherAppId !== appId) {
      console.warn(`[Gist] The page already loads the Messenger for app_id "${otherAppId}"; Gist({ app_id: "${appId}" }) uses that one.`);
    }
    return false;
  }
  // setAppId, the messenger config and trackPageView go first, ahead of calls
  // queued before Gist(): the widget replays the queue in order, and only the
  // first trackPageView.
  const start: unknown[][] = [["setAppId", appId]];
  if (messenger !== undefined) {
    start.push(["chat", "config", messenger]);
  }
  start.push(["trackPageView"]);
  (client as unknown as unknown[]).unshift(...start);
  const script = document.createElement("script");
  script.id = SCRIPT_ID;
  script.src = WIDGET_URL;
  script.async = true;
  script.addEventListener("error", () => {
    console.warn(`[Gist] The Messenger script failed to load from ${WIDGET_URL} (blocked or offline). Calls stay queued.`);
  });
  (document.head || document.getElementsByTagName("head")[0] || document.documentElement).appendChild(script);
  return true;
};
