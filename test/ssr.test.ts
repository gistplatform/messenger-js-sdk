/**
 * @jest-environment node
 */
import * as sdk from "../src/index";
import Gist from "../src/index";

describe("server-side rendering", () => {
  it("imports and runs without a window", () => {
    expect(typeof window).toBe("undefined");
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});

    expect(() => {
      Gist({ app_id: "abc123", user_id: 1, email: "jo@example.com" });
      sdk.identify({ email: "jo@example.com" });
      sdk.track("Event");
      sdk.trackPageView();
      sdk.open();
      sdk.navigate("home");
      sdk.trigger("survey", 1);
      sdk.shutdown();
      sdk.off("gistReady");
      const unsubscribe = sdk.onChatReady(() => {});
      unsubscribe();
    }).not.toThrow();
    expect(warn).not.toHaveBeenCalled();
  });
});
