import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { subscribeQueues } from "../common/realtime.js";

const realtime = vi.hoisted(() => ({
  requests: vi.fn(),
  listenDemo: vi.fn(),
  demoMode: vi.fn(),
  stopDemo: vi.fn()
}));

vi.mock("../common/api.js", () => ({ API_BASE: "https://gateway.test" }));
vi.mock("../common/demo.js", () => ({ listenDemo: realtime.listenDemo }));
vi.mock("../common/runtime.js", () => ({ demoMode: realtime.demoMode }));
vi.mock("@stomp/stompjs", () => ({
  Client: class {
    subscribe = vi.fn();
    activate = vi.fn();
    deactivate = vi.fn();

    constructor(options) {
      this.options = options;
      realtime.requests(this);
    }
  }
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("window", { location: { href: "https://frontend.test/screen.html" } });
  realtime.demoMode.mockReturnValue(false);
  realtime.listenDemo.mockReturnValue(realtime.stopDemo);
});

afterEach(() => vi.unstubAllGlobals());

describe("queue subscriptions", () => {
  const topic = "/topic/eta/C01";

  it("connects to the gateway's native STOMP endpoint", () => {
    subscribeQueues([topic], vi.fn());
    const client = realtime.requests.mock.calls[0][0];
    expect(client.options.brokerURL).toBe("wss://gateway.test/ws/screen");
    expect(client.activate).toHaveBeenCalledOnce();
  });

  it("notifies subscribers on connection and on valid queue updates", () => {
    const update = vi.fn();
    const status = vi.fn();
    subscribeQueues([topic], update, status);

    const client = realtime.requests.mock.calls[0][0];
    client.options.onConnect();
    expect(status).toHaveBeenCalledWith("实时推送已连接");
    expect(update).toHaveBeenCalledWith();

    const [destination, receive] = client.subscribe.mock.calls[0];
    const payload = [{ orderId: 42, etaSeconds: 90 }];
    expect(destination).toBe(topic);
    receive({ body: JSON.stringify(payload) });
    expect(update).toHaveBeenLastCalledWith(topic, payload);
  });

  it("requests a refresh when a queue message cannot be decoded", () => {
    const update = vi.fn();
    subscribeQueues([topic], update);
    const client = realtime.requests.mock.calls[0][0];
    client.options.onConnect();
    update.mockClear();

    const [, receive] = client.subscribe.mock.calls[0];
    receive({ body: "bad json" });
    expect(update).toHaveBeenCalledWith();
  });

  it("deactivates the live STOMP client when unsubscribing", () => {
    const unsubscribe = subscribeQueues([topic], vi.fn());
    unsubscribe();
    expect(realtime.requests.mock.calls[0][0].deactivate).toHaveBeenCalledOnce();
  });

  it("refreshes from local simulation changes in demo mode", () => {
    realtime.demoMode.mockReturnValue(true);
    const update = vi.fn();
    const status = vi.fn();

    expect(subscribeQueues([topic], update, status)).toBe(realtime.stopDemo);
    const [notify] = realtime.listenDemo.mock.calls[0];
    notify();
    expect(update).toHaveBeenCalledOnce();
    expect(status).toHaveBeenCalledWith("离线演示");
    expect(realtime.requests).not.toHaveBeenCalled();
  });
});
