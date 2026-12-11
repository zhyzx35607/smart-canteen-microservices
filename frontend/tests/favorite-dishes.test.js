import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFavoriteDishes } from "../favorite-dishes/index.js";

let previousDocument;
let previousCustomEvent;
let listeners;

beforeEach(() => {
  previousDocument = globalThis.document;
  previousCustomEvent = globalThis.CustomEvent;
  listeners = {};
  globalThis.document = {
    addEventListener: (name, listener) => { listeners[name] = listener; },
    querySelectorAll: () => [],
    dispatchEvent: vi.fn()
  };
  globalThis.CustomEvent = class { constructor(type) { this.type = type; } };
});

afterEach(() => {
  if (previousDocument === undefined) delete globalThis.document;
  else globalThis.document = previousDocument;
  if (previousCustomEvent === undefined) delete globalThis.CustomEvent;
  else globalThis.CustomEvent = previousCustomEvent;
});

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

describe("菜品收藏状态", () => {
  it("初次收藏完成后忽略更早发出的列表响应", async () => {
    const initialRead = deferred();
    const saveRequest = deferred();
    const saveStarted = deferred();
    const api = vi.fn(path => {
      if (path === "/api/user/favorites") return initialRead.promise;
      saveStarted.resolve();
      return saveRequest.promise;
    });
    const button = {
      dataset: { favoriteDish: "17", favoriteMerchant: "2" },
      disabled: false,
      isConnected: true
    };
    const favorites = createFavoriteDishes({
      api,
      toast: vi.fn(),
      hasUser: () => true,
      getCart: () => ({}),
      getMerchant: () => null,
      prepareMerchant: vi.fn(),
      canAcceptOrders: vi.fn(),
      addCart: vi.fn(),
      onCartAdded: vi.fn()
    });

    const firstLoad = favorites.loadFavorites();
    listeners.click({
      preventDefault: vi.fn(),
      target: { closest: selector => selector === "[data-favorite-dish]" ? button : null }
    });
    await saveStarted.promise;
    saveRequest.resolve({
      code: 0,
      data: { dishId: 17, merchantId: 2, dishName: "红烧鱼", available: true, stockLeft: 3, currentPriceCents: 1200 }
    });
    await vi.waitFor(() => expect(favorites.favoriteButtonHtml(17, 2)).toContain('aria-pressed="true"'));

    initialRead.resolve({ code: 0, data: [] });
    await firstLoad;
    expect(favorites.favoriteButtonHtml(17, 2)).toContain('aria-pressed="true"');
  });
});
