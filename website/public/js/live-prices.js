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

  function roundRate(value) {
    if (typeof value !== "number" || !isFinite(value) || value <= 0) return null;
    if (value >= 100) return Math.round(value);
    if (value >= 10) return Math.round(value * 10) / 10;
    return Math.round(value * 100) / 100;
  }

  function getTimestamp(data) {
    if (!data || typeof data !== "object") return "";
    return data.fetchedAt || data.generatedAt || data.catalogFetchedAt || "";
  }

  function formatDate(data) {
    var ts = getTimestamp(data);
    if (!ts || typeof ts !== "string") return "";
    var m = ts.match(/^\d{4}-\d{2}-\d{2}/);
    return m ? m[0] : ts;
  }

  function isLive(data) {
    return Boolean(data && typeof data.source === "string" && data.source.indexOf("poe2scout") === 0);
  }

  function getSourceLabel(data) {
    if (!data || typeof data !== "object") return "Offline snapshot";
    if (data.source === "poe2scout") return "Live poe2scout";
    if (data.source === "poe2scout-partial") return "Live poe2scout (partial)";
    return "Offline snapshot";
  }

  function getPriceEx(data, itemName) {
    if (!data || !data.prices || typeof data.prices !== "object") return null;
    if (!itemName || !Object.prototype.hasOwnProperty.call(data.prices, itemName)) return null;
    var entry = data.prices[itemName];
    var val = typeof entry === "number" ? entry : entry && typeof entry === "object" ? entry.ex : null;
    return typeof val === "number" && isFinite(val) && val > 0 ? val : null;
  }

  function getPriceDiv(data, itemName) {
    if (!data || !data.prices || typeof data.prices !== "object") return null;
    if (!itemName || !Object.prototype.hasOwnProperty.call(data.prices, itemName)) return null;
    var entry = data.prices[itemName];
    if (entry && typeof entry === "object" && typeof entry.div === "number" && isFinite(entry.div) && entry.div > 0) {
      return entry.div;
    }
    var ex = getPriceEx(data, itemName);
    if (ex !== null && typeof data.exPerDiv === "number" && isFinite(data.exPerDiv) && data.exPerDiv > 0) {
      return ex / data.exPerDiv;
    }
    return null;
  }

  function getChaosPerDiv(data) {
    if (!data || typeof data.exPerDiv !== "number" || !isFinite(data.exPerDiv) || data.exPerDiv <= 0) {
      return null;
    }
    var chaosEx = getPriceEx(data, "Chaos Orb");
    if (chaosEx === null || chaosEx <= 0) return null;
    return Math.round((data.exPerDiv / chaosEx) * 10) / 10;
  }

  function trackUserEdit(el) {
    if (!el || el.dataset.liveEditTracked === "1") return;
    el.dataset.liveEditTracked = "1";
    el.addEventListener("input", function (ev) {
      if (ev && ev.isTrusted) {
        el.dataset.userEdited = "1";
      }
    });
  }

  window.ExileLivePrices = {
    ENDPOINT: ENDPOINT,
    formatAmount: formatAmount,
    roundRate: roundRate,
    getTimestamp: getTimestamp,
    formatDate: formatDate,
    isLive: isLive,
    getSourceLabel: getSourceLabel,
    getPriceEx: getPriceEx,
    getPriceDiv: getPriceDiv,
    getChaosPerDiv: getChaosPerDiv,
    trackUserEdit: trackUserEdit,
  };

  function applyPrices(data) {
    if (!data || typeof data !== "object") return;
    window.EXILE_LIVE_PRICES = data;
    window.EXILE_LIVE_PRICES_STATUS = isLive(data) ? "live" : "snapshot";

    if (typeof data.exPerDiv === "number" && isFinite(data.exPerDiv) && data.exPerDiv > 0) {
      var input = document.getElementById("exDivRate");
      if (input && "value" in input) {
        trackUserEdit(input);
        if (input.dataset.userEdited !== "1") {
          var nextValue = String(Math.round(data.exPerDiv * 100) / 100);
          if (input.value !== nextValue) {
            input.value = nextValue;
            input.dispatchEvent(new Event("input", { bubbles: true }));
          }
        }
      }
    }

    var exPerDivText = formatAmount(data.exPerDiv, "ex");
    if (exPerDivText) {
      var fxNodes = document.querySelectorAll("[data-live-ex-per-div]");
      for (var f = 0; f < fxNodes.length; f++) {
        fxNodes[f].textContent = exPerDivText;
      }
    }

    var dateText = formatDate(data);
    if (dateText) {
      var dateNodes = document.querySelectorAll("[data-live-date]");
      for (var d = 0; d < dateNodes.length; d++) {
        dateNodes[d].textContent = dateText;
      }
    }

    var badgeText = getSourceLabel(data);
    var badgeNodes = document.querySelectorAll("[data-live-badge]");
    for (var b = 0; b < badgeNodes.length; b++) {
      badgeNodes[b].textContent = badgeText;
      badgeNodes[b].setAttribute("data-live-state", isLive(data) ? "live" : "snapshot");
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

  function dispatchOffline() {
    window.EXILE_LIVE_PRICES_STATUS = "offline";
    var badgeNodes = document.querySelectorAll("[data-live-badge]");
    for (var b = 0; b < badgeNodes.length; b++) {
      badgeNodes[b].textContent = "Offline snapshot";
      badgeNodes[b].setAttribute("data-live-state", "offline");
    }
    try {
      window.dispatchEvent(new CustomEvent("exile:live-prices-error"));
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

    if (typeof window.fetch !== "function") {
      dispatchOffline();
      return;
    }

    window
      .fetch(ENDPOINT, { cache: "no-cache", headers: { Accept: "application/json" } })
      .then(function (res) {
        if (!res || !res.ok) {
          dispatchOffline();
          return null;
        }
        return res.json();
      })
      .then(function (data) {
        if (!data || typeof data !== "object") return;
        writeCache(data);
        applyPrices(data);
      })
      .catch(function () {
        dispatchOffline();
      });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", hydrate, { once: true });
  } else {
    hydrate();
  }
})();
