type Sdk = typeof import("../src/index");
type Call = [string, ...unknown[]];
type FakeClient = Record<string, jest.Mock> & { emit: (event: string, detail?: unknown) => void };

const WIDGET_METHODS = ["setAppId", "trackPageView", "identify", "track", "chat", "trigger", "on", "off"];

const w = window as unknown as {
  gist?: unknown;
  __gistSdkState?: unknown;
  gtIdentifyTime?: Date | null;
  trackPageViewCalled?: boolean;
};

// A fresh copy of the SDK, so module state (loaded app id, last identity) doesn't leak between tests.
const loadSdk = (): Sdk => {
  let sdk!: Sdk;
  jest.isolateModules(() => {
    sdk = require("../src/index");
  });
  return sdk;
};

const queuedCalls = (): Call[] => (w.gist as unknown[]).map((call) => call as Call);

const scripts = (): HTMLScriptElement[] => Array.from(document.querySelectorAll<HTMLScriptElement>("script#_gist_npm_loader"));

// Does what the widget does when it boots: replaces window.gist with the real
// client and replays the queued calls in order.
const makeClient = (): FakeClient => {
  const handlers: Record<string, Array<(detail?: unknown) => void>> = {};
  const client = {} as FakeClient;
  for (const method of WIDGET_METHODS) {
    client[method] = jest.fn(() => client);
  }
  client.on.mockImplementation((event: string, handler: (detail?: unknown) => void) => {
    (handlers[event] = handlers[event] ?? []).push(handler);
    return client;
  });
  client.off.mockImplementation((event: string, handler?: unknown) => {
    handlers[event] = (handlers[event] ?? []).filter((h) => handler !== undefined && h !== handler);
    return client;
  });
  client.emit = (event, detail) => [...(handlers[event] ?? [])].forEach((h) => h(detail));
  return client;
};

const bootWidget = (): FakeClient => {
  const queue = (w.gist as Call[] | undefined) ?? [];
  const client = makeClient();
  w.gist = client;
  for (const [method, ...args] of queue) {
    client[method](...args);
  }
  return client;
};

const user = { app_id: "abc123", user_id: 42, email: "jo@example.com", name: "Jo" };

let warn: jest.SpyInstance;
let error: jest.SpyInstance;

beforeEach(() => {
  jest.useFakeTimers();
  delete w.gist;
  delete w.__gistSdkState;
  delete w.gtIdentifyTime;
  delete w.trackPageViewCalled;
  document.head.innerHTML = "";
  warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  error = jest.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe("Gist()", () => {
  it("injects the production widget once and queues setAppId, trackPageView and identify", () => {
    const { Gist } = loadSdk();
    Gist(user);

    expect(scripts()).toHaveLength(1);
    expect(scripts()[0].src).toBe("https://widget.getgist.com/");
    expect(scripts()[0].async).toBe(true);
    expect(queuedCalls()).toEqual([
      ["setAppId", "abc123"],
      ["trackPageView"],
      ["identify", 42, { email: "jo@example.com", name: "Jo" }],
    ]);
  });

  it("queues messenger config between setAppId and trackPageView, ahead of earlier calls", () => {
    const { Gist, open } = loadSdk();
    open();
    const messenger = { alignment: "left" as const, action_color: "#0f766e", hide_default_launcher: true };
    Gist({ app_id: "abc123", messenger });

    expect(queuedCalls()).toEqual([
      ["setAppId", "abc123"],
      ["chat", "config", messenger],
      ["trackPageView"],
      ["chat", "open"],
    ]);
  });

  it("re-sends messenger only when it changes, and omitting it sends nothing", () => {
    const { Gist } = loadSdk();
    const first = { alignment: "left" as const, action_color: "#0f766e" };
    Gist({ app_id: "abc123", messenger: first });
    Gist({ app_id: "abc123", messenger: { alignment: "left", action_color: "#0f766e" } });
    Gist({ app_id: "abc123" });
    expect(queuedCalls().filter(([method]) => method === "chat")).toEqual([["chat", "config", first]]);

    const changed = { alignment: "right" as const, action_color: "#0f766e" };
    Gist({ app_id: "abc123", messenger: changed });
    Gist({ app_id: "abc123", messenger: { ...changed } });
    expect(queuedCalls().filter(([method]) => method === "chat")).toEqual([
      ["chat", "config", first],
      ["chat", "config", changed],
    ]);
  });

  it("removes a dropped messenger key with null on later queued calls", () => {
    const { Gist } = loadSdk();
    Gist({ app_id: "abc123", messenger: { alignment: "left", action_color: "#f00" } });
    Gist({ app_id: "abc123", messenger: { alignment: "left" } });
    Gist({ app_id: "abc123", messenger: { alignment: "left" } });
    Gist({ app_id: "abc123", messenger: { alignment: "left", action_color: "#0f766e" } });

    expect(queuedCalls().filter(([method]) => method === "chat")).toEqual([
      ["chat", "config", { alignment: "left", action_color: "#f00" }],
      ["chat", "config", { alignment: "left", action_color: null }],
      ["chat", "config", { alignment: "left", action_color: "#0f766e" }],
    ]);
  });

  it("removes a dropped messenger key with null on a booted widget", () => {
    const { Gist } = loadSdk();
    Gist({ app_id: "abc123", messenger: { alignment: "left", action_color: "#f00" } });
    const client = bootWidget();
    expect(client.chat).toHaveBeenCalledTimes(1);

    Gist({ app_id: "abc123", messenger: { alignment: "left" } });
    expect(client.chat).toHaveBeenLastCalledWith("config", { alignment: "left", action_color: null });
    expect(client.chat).toHaveBeenCalledTimes(2);

    Gist({ app_id: "abc123", messenger: { alignment: "left" } });
    expect(client.chat).toHaveBeenCalledTimes(2);
  });

  it("removes every messenger key when messenger becomes empty", () => {
    const { Gist } = loadSdk();
    Gist({ app_id: "abc123", messenger: { alignment: "left", action_color: "#f00" } });
    const client = bootWidget();

    Gist({ app_id: "abc123", messenger: {} });
    expect(client.chat).toHaveBeenLastCalledWith("config", { alignment: null, action_color: null });
  });

  it("treats an undefined messenger key as removed", () => {
    const { Gist } = loadSdk();
    Gist({ app_id: "abc123", messenger: { alignment: "left", action_color: "#f00" } });
    Gist({ app_id: "abc123", messenger: { alignment: "left", action_color: undefined } });
    Gist({ app_id: "abc123", messenger: { alignment: "left" } });

    expect(queuedCalls().filter(([method]) => method === "chat")).toEqual([
      ["chat", "config", { alignment: "left", action_color: "#f00" }],
      ["chat", "config", { alignment: "left", action_color: null }],
    ]);
  });

  it("treats messenger: null like an omitted messenger", () => {
    const { Gist } = loadSdk();
    expect(() => Gist({ app_id: "abc123", messenger: null as never })).not.toThrow();
    expect(queuedCalls().filter(([method]) => method === "chat")).toEqual([]);

    Gist({ app_id: "abc123", messenger: { alignment: "left" } });
    expect(() => Gist({ app_id: "abc123", messenger: null as never })).not.toThrow();
    expect(queuedCalls().filter(([method]) => method === "chat")).toEqual([
      ["chat", "config", { alignment: "left" }],
    ]);
  });

  it("re-sends changed messenger to a booted widget and skips equal or omitted ones", () => {
    const { Gist } = loadSdk();
    const first = { alignment: "left" as const };
    Gist({ app_id: "abc123", messenger: first });
    const client = bootWidget();
    expect(client.chat).toHaveBeenCalledTimes(1);

    Gist({ app_id: "abc123", messenger: { ...first } });
    Gist({ app_id: "abc123" });
    expect(client.chat).toHaveBeenCalledTimes(1);

    const changed = { alignment: "right" as const };
    Gist({ app_id: "abc123", messenger: changed });
    expect(client.chat).toHaveBeenLastCalledWith("config", changed);
    expect(client.chat).toHaveBeenCalledTimes(2);
  });

  it("sends messenger when a later Gist() call adds it", () => {
    const { Gist } = loadSdk();
    Gist({ app_id: "abc123" });
    const client = bootWidget();
    Gist({ app_id: "abc123", messenger: { alignment: "left" } });
    expect(client.chat).toHaveBeenCalledWith("config", { alignment: "left" });
  });

  it("is safe to call on every render", () => {
    const { Gist } = loadSdk();
    Gist(user);
    Gist({ ...user });
    Gist({ ...user, phone: undefined });

    expect(scripts()).toHaveLength(1);
    expect(queuedCalls().filter(([method]) => method === "identify")).toHaveLength(1);
    expect(queuedCalls().filter(([method]) => method === "setAppId")).toHaveLength(1);
  });

  it("identifies again when the visitor's traits change, after the widget's 3-second window", () => {
    const { Gist } = loadSdk();
    Gist(user);
    Gist({ ...user, name: "Jo Smith" });
    expect(queuedCalls().filter(([method]) => method === "identify")).toHaveLength(1);
    jest.advanceTimersByTime(3100);

    const identifies = queuedCalls().filter(([method]) => method === "identify");
    expect(identifies).toEqual([
      ["identify", 42, { email: "jo@example.com", name: "Jo" }],
      ["identify", 42, { email: "jo@example.com", name: "Jo Smith" }],
    ]);
  });

  it("identifies with a server-issued JWT alone", () => {
    const { Gist } = loadSdk();
    Gist({ app_id: "abc123", user_jwt: "signed" });
    expect(queuedCalls()).toContainEqual(["identify", { user_jwt: "signed" }]);
  });

  it.each([null, ""])("waits for the token when it is still empty next to an email (%p)", (token) => {
    const { Gist } = loadSdk();
    Gist({ app_id: "abc123", email: "a@example.com", user_jwt: token as string });
    expect(queuedCalls().map(([name]) => name)).not.toContain("identify");
    Gist({ app_id: "abc123", email: "a@example.com", user_jwt: "signed" });
    expect(queuedCalls()).toContainEqual(["identify", { email: "a@example.com", user_jwt: "signed" }]);
  });

  it("warns and sends nothing when identify() gets an empty token", () => {
    const { identify } = loadSdk();
    identify({ email: "a@example.com", user_jwt: "" });
    expect(w.gist).toBeUndefined();
    expect(warn.mock.calls[0][0]).toMatch(/user_jwt is empty/);
  });

  it.each([undefined, null, ""])("keeps the visitor anonymous when the only credential is an empty token (%p)", (token) => {
    const { Gist } = loadSdk();
    Gist({ app_id: "abc123", user_jwt: token as string | undefined });
    expect(queuedCalls().map(([name]) => name)).not.toContain("identify");
  });

  it("identifies with a token alone through identify()", () => {
    const { identify } = loadSdk();
    identify({ user_jwt: "signed" });
    expect(queuedCalls()).toContainEqual(["identify", { user_jwt: "signed" }]);
  });

  it("identifies by email alone when there is no user_id", () => {
    const { Gist } = loadSdk();
    Gist({ app_id: "abc123", email: "lead@example.com" });

    expect(queuedCalls()).toContainEqual(["identify", { email: "lead@example.com" }]);
  });

  it("does not pass messenger to identify", () => {
    const { Gist } = loadSdk();
    Gist({ ...user, messenger: { alignment: "left" } });

    expect(queuedCalls()).toEqual([
      ["setAppId", "abc123"],
      ["chat", "config", { alignment: "left" }],
      ["trackPageView"],
      ["identify", 42, { email: "jo@example.com", name: "Jo" }],
    ]);
  });

  it("leaves an anonymous visitor anonymous", () => {
    const { Gist } = loadSdk();
    Gist({ app_id: "abc123" });

    expect(queuedCalls()).toEqual([["setAppId", "abc123"], ["trackPageView"]]);
    expect(warn).not.toHaveBeenCalled();
  });

  it("warns once, and doesn't identify, when a user has no email", () => {
    const { Gist } = loadSdk();
    Gist({ app_id: "abc123", user_id: 7 });
    Gist({ app_id: "abc123", user_id: 7 });

    expect(queuedCalls().some(([method]) => method === "identify")).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/needs an email/);
  });

  it("rejects a missing app_id", () => {
    const { Gist } = loadSdk();
    Gist({ app_id: " " });
    Gist(undefined as never);

    expect(scripts()).toHaveLength(0);
    expect(w.gist).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("refuses to switch to another app_id", () => {
    const { Gist } = loadSdk();
    Gist(user);
    Gist({ ...user, app_id: "other", name: "Changed" });

    expect(scripts()).toHaveLength(1);
    expect(queuedCalls().filter(([method]) => method === "setAppId")).toEqual([["setAppId", "abc123"]]);
    expect(queuedCalls().filter(([method]) => method === "identify")).toHaveLength(1);
    expect(warn.mock.calls[0][0]).toMatch(/already loaded for app_id "abc123"/);
  });

  it("keeps the booted widget's methods on later calls", () => {
    const { Gist, open } = loadSdk();
    Gist(user);
    const client = bootWidget();
    expect(client.setAppId).toHaveBeenCalledWith("abc123");
    expect(client.identify).toHaveBeenCalledWith(42, { email: "jo@example.com", name: "Jo" });

    Gist({ ...user, name: "Jo Smith" });
    open();
    jest.advanceTimersByTime(3100);

    expect(w.gist).toBe(client);
    expect(client.identify).toHaveBeenLastCalledWith(42, { email: "jo@example.com", name: "Jo Smith" });
    expect(client.chat).toHaveBeenCalledWith("open");
    expect(client.setAppId).toHaveBeenCalledTimes(1);
    expect(scripts()).toHaveLength(1);
  });

  it("doesn't inject a second widget when the install snippet is already on the page", () => {
    const snippetQueue: unknown[] = [];
    w.gist = snippetQueue;
    const { Gist, onChatReady } = loadSdk();
    const handler = jest.fn();
    Gist(user);
    onChatReady(handler);

    expect(scripts()).toHaveLength(0);
    expect(w.gist).toBe(snippetQueue);
    expect(queuedCalls()).toEqual([
      ["identify", 42, { email: "jo@example.com", name: "Jo" }],
      ["on", "gistChatReady", handler],
    ]);
  });

  it("sends messenger config to the page's existing install snippet", () => {
    const snippetQueue: unknown[] = [["setAppId", "abc123"], ["trackPageView"]];
    w.gist = snippetQueue;
    const { Gist } = loadSdk();
    const messenger = { alignment: "right" as const };
    Gist({ app_id: "abc123", messenger });

    expect(scripts()).toHaveLength(0);
    expect(queuedCalls()).toEqual([
      ["setAppId", "abc123"],
      ["trackPageView"],
      ["chat", "config", messenger],
    ]);
  });

  it("sends messenger config to a widget already booted from the install snippet", () => {
    const client = makeClient();
    w.gist = client;
    const { Gist } = loadSdk();
    const messenger = { alignment: "left" as const };
    Gist({ app_id: "abc123", messenger });

    expect(scripts()).toHaveLength(0);
    expect(client.chat).toHaveBeenCalledWith("config", messenger);
  });

  it("warns when the install snippet loads another app_id", () => {
    w.gist = [["setAppId", "snippet-app"], ["trackPageView"]];
    const { Gist } = loadSdk();
    Gist(user);

    expect(scripts()).toHaveLength(0);
    expect(warn.mock.calls[0][0]).toMatch(/already loads the Messenger for app_id "snippet-app"/);
  });

  it("shares its state with another copy of the SDK on the page", () => {
    loadSdk().Gist(user);
    loadSdk().Gist(user);

    expect(scripts()).toHaveLength(1);
    expect(queuedCalls().filter(([method]) => method === "identify")).toHaveLength(1);
  });

  it("doesn't inject when the widget already booted from the install snippet", () => {
    const client = makeClient();
    w.gist = client;
    const { Gist } = loadSdk();
    Gist(user);

    expect(scripts()).toHaveLength(0);
    expect(client.identify).toHaveBeenCalledWith(42, { email: "jo@example.com", name: "Jo" });
  });

  it("warns when the widget script fails to load", () => {
    const { Gist } = loadSdk();
    Gist(user);
    scripts()[0].dispatchEvent(new Event("error"));

    expect(warn.mock.calls[0][0]).toMatch(/failed to load/);
  });
});

describe("calls before the widget boots", () => {
  it("queues calls made before Gist() and replays them in order", () => {
    const { Gist, onChatReady, open } = loadSdk();
    const handler = jest.fn();
    onChatReady(handler);
    open();
    Gist({ app_id: "abc123" });

    expect(scripts()).toHaveLength(1);
    expect(queuedCalls()).toEqual([
      ["setAppId", "abc123"],
      ["trackPageView"],
      ["on", "gistChatReady", handler],
      ["chat", "open"],
    ]);
    const client = bootWidget();
    expect(client.on).toHaveBeenCalledWith("gistChatReady", handler);
    expect(client.chat).toHaveBeenCalledWith("open");
    expect(client.setAppId).toHaveBeenCalledWith("abc123");
  });
});

describe("methods", () => {
  let sdk: Sdk;
  let client: FakeClient;

  beforeEach(() => {
    sdk = loadSdk();
    sdk.Gist({ app_id: "abc123" });
    client = bootWidget();
  });

  it.each([
    ["hide", () => sdk.hide(), ["hide"]],
    ["show", () => sdk.show(), ["show"]],
    ["open", () => sdk.open(), ["open"]],
    ["close", () => sdk.close(), ["close"]],
    ["showLauncher", () => sdk.showLauncher(), ["showLauncher"]],
    ["hideLauncher", () => sdk.hideLauncher(), ["hideLauncher"]],
    ["chat", () => sdk.chat("sidebar"), ["sidebar"]],
    ["navigate", () => sdk.navigate("newConversation", "Hi"), ["navigate", "newConversation", "Hi"]],
    ["openNewConversation", () => sdk.openNewConversation("Hi"), ["openNewConversation", "Hi"]],
    ["openConversationList", () => sdk.openConversationList(), ["openConversationList"]],
    ["openArticle", () => sdk.openArticle("a1", "sidebar"), ["article", "a1", "sidebar"]],
    ["openNewsItem", () => sdk.openNewsItem(9), ["newsItem", 9]],
    ["shutdown", () => sdk.shutdown(), ["shutdown"]],
  ] as const)("%s sends gist.chat", (_name, run, args) => {
    run();
    expect(client.chat).toHaveBeenCalledWith(...args);
  });

  it("trigger sends gist.trigger", () => {
    sdk.trigger("survey", 12);
    expect(client.trigger).toHaveBeenCalledWith("survey", 12);
  });

  it("updateMessenger sends config through gist.chat", () => {
    sdk.updateMessenger({ alignment: null, action_color: "#0f766e" });
    expect(client.chat).toHaveBeenCalledWith("config", { alignment: null, action_color: "#0f766e" });
  });

  it("track and trackEvent send gist.track with properties", () => {
    w.trackPageViewCalled = true;
    sdk.track("Signed up", { plan: "pro" });
    sdk.trackEvent("Clicked");
    expect(client.track).toHaveBeenNthCalledWith(1, "Signed up", { plan: "pro" });
    expect(client.track).toHaveBeenNthCalledWith(2, "Clicked", {});
  });

  it("trackPageView sends gist.trackPageView", () => {
    client.trackPageView.mockClear();
    sdk.trackPageView();
    expect(client.trackPageView).toHaveBeenCalledWith();
  });

  it("identify takes a user id and traits, or traits alone", () => {
    sdk.identify(5, { email: "a@example.com" });
    jest.advanceTimersByTime(3100);
    sdk.identify({ email: "b@example.com", name: "B" });
    jest.advanceTimersByTime(3100);
    expect(client.identify).toHaveBeenNthCalledWith(1, 5, { email: "a@example.com" });
    expect(client.identify).toHaveBeenNthCalledWith(2, { email: "b@example.com", name: "B" });
  });

  it("holds track until the visitor's session exists", () => {
    sdk.track("Signed up", { plan: "pro" });
    expect(client.track).not.toHaveBeenCalled();

    w.trackPageViewCalled = true;
    client.emit("gistReady");
    client.emit("gistReady");
    expect(client.track).toHaveBeenCalledTimes(1);
    expect(client.track).toHaveBeenCalledWith("Signed up", { plan: "pro" });
  });

  it("shutdown lets the same visitor be identified again", () => {
    sdk.Gist(user);
    sdk.shutdown();
    sdk.Gist(user);
    expect(client.identify).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(3100);
    expect(client.identify).toHaveBeenCalledTimes(2);
  });

  it("shutdown cancels an identify still waiting for the 3-second window", () => {
    sdk.Gist(user);
    sdk.Gist({ ...user, name: "Changed" });
    sdk.shutdown();
    jest.advanceTimersByTime(10000);
    expect(client.identify).toHaveBeenCalledTimes(1);
  });

  it("sends only the newest of several held identify calls", () => {
    sdk.identify({ email: "a@example.com" });
    sdk.identify({ email: "b@example.com" });
    sdk.identify({ email: "c@example.com" });
    jest.advanceTimersByTime(3100);
    expect(client.identify.mock.calls).toEqual([[{ email: "a@example.com" }], [{ email: "c@example.com" }]]);
  });

  it("waits for the widget's own last identify", () => {
    w.gtIdentifyTime = new Date(Date.now() - 1000);
    sdk.identify({ email: "a@example.com" });
    expect(client.identify).not.toHaveBeenCalled();
    jest.advanceTimersByTime(2100);
    expect(client.identify).toHaveBeenCalledWith({ email: "a@example.com" });
  });

  it("a throwing widget method doesn't throw into the app", () => {
    client.chat.mockImplementation(() => {
      throw new Error("boom");
    });
    expect(() => sdk.open()).not.toThrow();
    expect(error).toHaveBeenCalled();
  });

  it("warns about a method the widget doesn't have", () => {
    delete client.trigger;
    sdk.trigger("form", 1);
    expect(warn.mock.calls[0][0]).toMatch(/gist.trigger is not available/);
  });
});

describe("outside the browser", () => {
  it("updateMessenger does nothing and doesn't throw", () => {
    let updateMessenger!: Sdk["updateMessenger"];
    try {
      jest.isolateModules(() => {
        jest.doMock("../src/loader", () => ({
          ...jest.requireActual("../src/loader"),
          isBrowser: () => false,
        }));
        updateMessenger = require("../src/index").updateMessenger;
      });
      expect(() => updateMessenger({ alignment: null })).not.toThrow();
      expect(warn).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
      expect(w.gist).toBeUndefined();
    } finally {
      jest.dontMock("../src/loader");
    }
  });
});

describe("events", () => {
  it("subscribes through gist.on with the widget's event names", () => {
    const sdk = loadSdk();
    sdk.Gist({ app_id: "abc123" });
    const client = bootWidget();
    const handler = jest.fn();

    const helpers: Array<[keyof Sdk, string]> = [
      ["onReady", "gistReady"],
      ["onChatReady", "gistChatReady"],
      ["onUnreadCountChange", "onGistUnreadCountChange"],
      ["onUnreadNewsChange", "gistHasUnreadNewsUpdated"],
      ["onMessengerOpened", "messenger:opened"],
      ["onMessengerClosed", "messenger:closed"],
      ["onConversationStarted", "conversation:started"],
      ["onConversationOpened", "conversation:opened"],
      ["onConversationFeedback", "conversation:feedback"],
      ["onMessageSent", "message:sent"],
      ["onMessageReceived", "message:received"],
      ["onEmailCaptured", "email:captured"],
      ["onGDPRClicked", "gdpr:clicked"],
      ["onMeetingRequested", "meeting:requested"],
      ["onMeetingBooked", "meeting:booked"],
      ["onTriggeredMessageFired", "triggeredMessage:fired"],
      ["onTriggeredMessageClicked", "triggeredMessage:clicked"],
      ["onTriggeredMessageDismissed", "triggeredMessage:dismissed"],
      ["onChatbotFired", "chatbot:fired"],
      ["onChatbotButtonClicked", "chatbot:buttonClicked"],
      ["onArticleViewed", "article:viewed"],
      ["onArticleSearched", "article:searched"],
      ["onArticleFeedback", "article:feedback"],
      ["onNewsItemViewed", "newsItem:viewed"],
      ["onNewsItemFeedback", "newsItem:feedback"],
      ["onNewsItemLinkClicked", "newsItem:linkClicked"],
    ];
    for (const [helper, event] of helpers) {
      (sdk[helper] as (h: jest.Mock) => unknown)(handler);
      expect(client.on).toHaveBeenLastCalledWith(event, handler);
    }
    expect(client.on).toHaveBeenCalledTimes(helpers.length);
  });

  it("returns an unsubscribe that calls gist.off once", () => {
    const sdk = loadSdk();
    sdk.Gist({ app_id: "abc123" });
    const client = bootWidget();
    const handler = jest.fn();

    const unsubscribe = sdk.onMessengerOpened(handler);
    unsubscribe();
    unsubscribe();

    expect(client.off).toHaveBeenCalledTimes(1);
    expect(client.off).toHaveBeenCalledWith("messenger:opened", handler);
  });

  it("off without a handler removes every handler for the event", () => {
    const sdk = loadSdk();
    sdk.Gist({ app_id: "abc123" });
    const client = bootWidget();

    sdk.off("message:sent");
    expect(client.off).toHaveBeenCalledWith("message:sent");
  });

  it("ignores a handler that isn't a function", () => {
    const sdk = loadSdk();
    const unsubscribe = sdk.on("gistReady", undefined as never);
    expect(typeof unsubscribe).toBe("function");
    expect(w.gist).toBeUndefined();
  });

  it("doesn't drop subscriptions on history navigation", () => {
    const sdk = loadSdk();
    sdk.Gist({ app_id: "abc123" });
    const client = bootWidget();
    sdk.onChatReady(jest.fn());
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(client.off).not.toHaveBeenCalled();
  });
});

describe("types", () => {
  it("accepts messenger attributes and null updates, and rejects an invalid alignment", () => {
    const check = (sdk: Sdk) => {
      sdk.updateMessenger({ alignment: null });
      sdk.updateMessenger({ alignment: "left", hide_default_launcher: null });
      sdk.Gist({ app_id: "x", messenger: { alignment: "left", action_color: "#0f766e", hide_default_launcher: true } });
      // @ts-expect-error alignment must be "left" or "right"
      sdk.Gist({ app_id: "x", messenger: { alignment: "center" } });
    };
    expect(typeof check).toBe("function");
  });
});
