(function () {
  "use strict";

  var CACHE_KEY = "exile_live_prices_v1";
  var CACHE_TTL_MS = 15 * 60 * 1000;
  var ENDPOINT = "/data/live-prices.json";

  function readCache() {
    try {
      var raw = window.sessionStorage.getItem(CACHE_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return null;
      if (typeof parsed.savedAt !== "number" || Date.now() - parsed.savedAt > CACHE_TTL_MS) {
        return null;
      }
      if (!parsed.data || typeof parsed.data !== "object") return null;
      return parsed.data;
    } catch (_err) {
      return null;
    }
  }

  function writeCache(data) {
    try {
      window.sessionStorage.setItem(
        CACHE_KEY,
        JSON.stringify({ savedAt: Date.now(), data: data }),
      );
    } catch (_err) {
      // Ignore storage quota or privacy-mode errors.
    }
  }

  function formatAmount(value, unit) {
    if (typeof value !== "number" || !isFinite(value) || value <= 0) return "";
    var formatted;
    if (value >= 100) formatted = String(Math.round(value));
    else if (value >= 10) formatted = value.toFixed(1).replace(/\.0$/, "");
    else if (value >= 1) formatted = value.toFixed(2).replace(/\.?0+$/, "");
    else formatted = value.toFixed(3).replace(/\.?0+$/, "");
    return unit ? formatted + " " + unit : formatted;
  }

  function applyPrices(data) {
    if (!data || typeof data !== "object") return;
    window.EXILE_LIVE_PRICES = data;

    if (typeof data.exPerDiv === "number" && isFinite(data.exPerDiv) && data.exPerDiv > 0) {
      var input = document.getElementById("exDivRate");
      if (input && "value" in input) {
        var nextValue = String(Math.round(data.exPerDiv * 100) / 100);
        if (input.value !== nextValue) {
          input.value = nextValue;
          input.dispatchEvent(new Event("input", { bubbles: true }));
        }
      }
    }

    var prices = data.prices;
    if (prices && typeof prices === "object") {
      var nodes = document.querySelectorAll("[data-live-price]");
      for (var i = 0; i < nodes.length; i++) {
        var el = nodes[i];
        var item = el.getAttribute("data-live-price");
        if (!item || !Object.prototype.hasOwnProperty.call(prices, item)) continue;
        var entry = prices[item];
        var wantDiv = el.getAttribute("data-live-unit") === "div";
        var amount = null;
        var unit = wantDiv ? "div" : "ex";

        if (typeof entry === "number") {
          amount = wantDiv && data.exPerDiv > 0 ? entry / data.exPerDiv : entry;
        } else if (entry && typeof entry === "object") {
          amount = wantDiv
            ? (typeof entry.div === "number" ? entry.div : (data.exPerDiv > 0 ? entry.ex / data.exPerDiv : null))
            : entry.ex;
        }

        var text = formatAmount(amount, unit);
        if (text) {
          el.textContent = text;
          if (data.league) {
            el.setAttribute("data-live-league", data.league);
          }
        }
      }
    }

    try {
      window.dispatchEvent(new CustomEvent("exile:live-prices", { detail: data }));
    } catch (_err) {
      // Ignore environments without CustomEvent.
    }
  }

  function hydrate() {
    var cached = readCache();
    if (cached) {
      applyPrices(cached);
      return;
    }

    if (typeof window.fetch !== "function") return;

    window
      .fetch(ENDPOINT, { headers: { Accept: "application/json" } })
      .then(function (res) {
        if (!res || !res.ok) return null;
        return res.json();
      })
      .then(function (data) {
        if (!data || typeof data !== "object") return;
        writeCache(data);
        applyPrices(data);
      })
      .catch(function () {
        // Fail silently when offline or unavailable.
      });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", hydrate, { once: true });
  } else {
    hydrate();
  }
})();
