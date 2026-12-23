"use strict";

const TOKEN_ENV = "EXILE_MCP_POESESSID";
const TOKEN_PLACEHOLDER = "your-poesessid";
const NPX_ARGS = ["-y", "exile-mcp@latest"];

function mcpJson(withSession, rootKey = "mcpServers") {
  const server = { command: "npx", args: NPX_ARGS };
  if (withSession) {
    server.env = { [TOKEN_ENV]: TOKEN_PLACEHOLDER };
  }
  return JSON.stringify({ [rootKey]: { "exile-mcp": server } }, null, 2);
}

const MCP_CLIENTS = {
  "claude-code": {
    hint: (session) =>
      session
        ? "Add exile-mcp to Claude Code with your Trade2 session cookie (moves search accounting off shared IP/CGNAT)."
        : "Run in your project directory to install .mcp.json, skills, and PoE 2 1.0.0c rules.",
    snippet: (session) =>
      session
        ? `claude mcp add exile-mcp -e ${TOKEN_ENV}=${TOKEN_PLACEHOLDER} -- npx ${NPX_ARGS.join(" ")}`
        : "npx -y exile-mcp@latest init --claude",
  },
  cursor: {
    hint: "Merge into .cursor/mcp.json in your workspace (or run npx -y exile-mcp@latest init --cursor).",
    snippet: (session) => mcpJson(session),
  },
  "t3-code": {
    hint: (session) =>
      session
        ? "Merge into your project .mcp.json for T3 Code."
        : "Install shared skills and MCP config for T3 Code in one command.",
    snippet: (session) =>
      session ? mcpJson(true) : "npx -y exile-mcp@latest init --t3 --global",
  },
  "claude-desktop": {
    hint: "Merge into claude_desktop_config.json and restart Claude Desktop.",
    snippet: (session) => mcpJson(session),
  },
  "codex-cli": {
    hint: "Merge into your Codex config.toml file.",
    snippet: (session) =>
      [
        '[mcp_servers."exile-mcp"]',
        'command = "npx"',
        `args = ${JSON.stringify(NPX_ARGS)}`,
        ...(session
          ? ["", '[mcp_servers."exile-mcp".env]', `${TOKEN_ENV} = "${TOKEN_PLACEHOLDER}"`]
          : []),
      ].join("\n"),
  },
  "cline-roo-gemini-zed": {
    hint: (session) =>
      session
        ? "Cline (.cline/mcp_settings.json), Roo Code (.roo/mcp.json), and Gemini CLI (.gemini/settings.json) use mcpServers. For Zed, wrap under context_servers with source: \"custom\"."
        : "Works with Cline, Roo Code, Gemini CLI, and Zed — copy the snippet matching your editor.",
    snippet: (session) => {
      const envBlock = session ? `,\n      "env": { "${TOKEN_ENV}": "${TOKEN_PLACEHOLDER}" }` : "";
      return [
        "// Cline (.cline/mcp_settings.json) · Roo (.roo/mcp.json) · Gemini (.gemini/settings.json)",
        "{",
        '  "mcpServers": {',
        '    "exile-mcp": {',
        '      "command": "npx",',
        `      "args": ["-y", "exile-mcp@latest"]${envBlock}`,
        "    }",
        "  }",
        "}",
        "",
        "// Zed (.zed/settings.json)",
        "{",
        '  "context_servers": {',
        '    "exile-mcp": {',
        '      "source": "custom",',
        '      "command": "npx",',
        `      "args": ["-y", "exile-mcp@latest"]${envBlock}`,
        "    }",
        "  }",
        "}",
      ].join("\n");
    },
  },
  openclaw: {
    hint: (session) =>
      session
        ? `Install the OpenClaw plugin manifest and set ${TOKEN_ENV} in your environment before launching.`
        : "Installs openclaw.plugin.json and bundled skills into .openclaw/plugins/exile-mcp/ (all 68 tools discovered).",
    snippet: (session) =>
      session
        ? [
            `export ${TOKEN_ENV}="${TOKEN_PLACEHOLDER}"`,
            "npx -y exile-mcp@latest init --openclaw",
          ].join("\n")
        : "npx -y exile-mcp@latest init --openclaw",
  },
};

const INSTALL_MODES = {
  desktop: {
    hint: "Extract exile-mcp-win-portable.zip anywhere and double-click ExileMCP.cmd — zero lingering console, system tray icon, Node.js 24+ guided install.",
    snippet: [
      "# Windows 1-Click Portable Bundle",
      "# 1. Extract exile-mcp-win-portable.zip",
      "# 2. Double-click: apps\\launcher\\ExileMCP.cmd",
      "",
      "# macOS / Linux launcher",
      "chmod +x apps/launcher/exile-mcp-launcher.sh",
      "./apps/launcher/exile-mcp-launcher.sh",
      "",
      "# Optional PowerShell flags",
      "apps\\launcher\\ExileMCP.cmd -MiniHud -League \"Conquerors of Wraeclast\"",
    ].join("\n"),
    footNote: "Tray menu includes Open HUD, GeForce NOW Mode, Toggle Mini-HUD, and Copy MCP Config.",
    footLink: "https://github.com/grayslawson/exile-mcp/blob/main/docs/DESKTOP-INSTALLER.md",
    footLabel: "Desktop installer guide →",
  },
  overlay: {
    hint: "Starts the passive local HUD at http://127.0.0.1:4320. Add optional pywebview for frameless always-on-top Windowed Fullscreen + click-through cursor Mini-HUD.",
    snippet: [
      "# Browser HUD (Windows, macOS, Linux — Node.js 24+)",
      "npx -y exile-mcp@latest overlay",
      "",
      "# Frameless always-on-top + click-through Mini-HUD (optional)",
      "pip install pywebview",
      "python apps/overlay/launch-overlay.py --mini-hud",
      "",
      "# Hotkeys: Ctrl+C (auto-inspect) · Ctrl+Shift+O (toggle) · Ctrl+Shift+A (AI verdict)",
    ].join("\n"),
    footNote: "100% passive: WM_CLIPBOARDUPDATE on Ctrl+C + read-only Client.txt. Zero memory reads.",
    footLink: "https://github.com/grayslawson/exile-mcp/blob/main/docs/OVERLAY-AND-GFN.md",
    footLabel: "Overlay guide →",
  },
  gfn: {
    hint: "Run on any PC or homelab you control, tunnel HTTPS, and pin your private tokenized URL inside Steam Overlay (Shift+Tab) on GeForce NOW.",
    snippet: [
      "# 1. Start token-protected GFN server (loopback only until tunneled)",
      "npx -y exile-mcp@latest overlay --mode gfn",
      "",
      "# 2. Expose with HTTPS tunnel (or Tailscale Funnel)",
      "cloudflared tunnel --url http://127.0.0.1:4320",
      "",
      "# 3. Optional: generate a GFN-safe loot filter with built-in sounds",
      "npx -y exile-mcp@latest filter generate --strictness strict --gfn --compact --gfn-sound-mode builtin",
    ].join("\n"),
    footNote: "In GeForce NOW: Ctrl+C item, press Shift+Tab, paste Ctrl+V into the pinned HUD tab.",
    footLink: "https://github.com/grayslawson/exile-mcp/blob/main/docs/OVERLAY-AND-GFN.md#2-geforce-now-steam-overlay-browser",
    footLabel: "GeForce NOW setup →",
  },
  cli: {
    hint: "Run fast offline PoE 2 1.0.0c tools directly from your terminal — zero AI client and zero API keys required.",
    snippet: [
      "# 0-FP Waystone regex (<= 50 chars)",
      "npx -y exile-mcp@latest regex compile --domain waystone --preset es_ci --max-chars 50",
      "",
      "# Heal renamed/removed 1.0.0c BaseTypes in your loot filter",
      "npx -y exile-mcp@latest filter restyle --filter @myfilter.filter --heal-deprecated",
      "",
      "# Mid-craft advice & live Trade2 price check from a Ctrl+C item",
      'npx -y exile-mcp@latest craft next --item @item.txt --targets "T1 maximum Life,T1 Fire Resistance"',
      "npx -y exile-mcp@latest econ price --item @item.txt",
    ].join("\n"),
    footNote: "Verify installation & bundled PoE 2 1.0.0c rules anytime: npx -y exile-mcp@latest doctor",
    footLink: "https://github.com/grayslawson/exile-mcp/blob/main/docs/REFERENCE.md#cli-commands",
    footLabel: "All CLI commands →",
  },
};

function setupTabGroup(tabs, onSelect) {
  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => onSelect(index));
    tab.addEventListener("keydown", (event) => {
      const nextMap = {
        ArrowRight: (index + 1) % tabs.length,
        ArrowLeft: (index + tabs.length - 1) % tabs.length,
        Home: 0,
        End: tabs.length - 1,
      };
      const next = nextMap[event.key];
      if (next === undefined) return;
      event.preventDefault();
      onSelect(next);
      tabs[next].focus();
    });
  });
}

async function copyTextWithFeedback(text, button, labelEl, fallbackEl) {
  const defaultLabel = button.dataset.defaultLabel || "Copy";
  clearTimeout(button._copyTimer);
  try {
    await navigator.clipboard.writeText(text);
    labelEl.textContent = "Copied!";
    button.classList.add("is-copied");
    button._copyTimer = setTimeout(() => {
      labelEl.textContent = defaultLabel;
      button.classList.remove("is-copied");
    }, 1800);
  } catch {
    if (fallbackEl) {
      const selection = window.getSelection();
      if (selection) {
        const range = document.createRange();
        range.selectNodeContents(fallbackEl);
        selection.removeAllRanges();
        selection.addRange(range);
      }
    }
    labelEl.textContent = "Selected - Ctrl+C";
    button._copyTimer = setTimeout(() => {
      labelEl.textContent = defaultLabel;
    }, 2200);
  }
}

// =========================================================
// Mobile Navigation Drawer
// =========================================================
const navToggle = document.getElementById("nav-toggle");
const mobileMenu = document.getElementById("mobile-menu");

if (navToggle && mobileMenu) {
  const closeMenu = () => {
    navToggle.setAttribute("aria-expanded", "false");
    mobileMenu.classList.remove("is-open");
    mobileMenu.setAttribute("aria-hidden", "true");
    document.body.style.overflow = "";
  };

  navToggle.addEventListener("click", () => {
    const open = navToggle.getAttribute("aria-expanded") !== "true";
    navToggle.setAttribute("aria-expanded", String(open));
    mobileMenu.classList.toggle("is-open", open);
    mobileMenu.setAttribute("aria-hidden", String(!open));
    document.body.style.overflow = open ? "hidden" : "";
  });

  mobileMenu.querySelectorAll("a").forEach((link) => {
    link.addEventListener("click", closeMenu);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && mobileMenu.classList.contains("is-open")) {
      closeMenu();
      navToggle.focus();
    }
  });
}

// =========================================================
// 4-Tab Interactive Showcase
// =========================================================
const showcaseTabs = [...document.querySelectorAll(".showcase-tab")];
const showcasePanels = [...document.querySelectorAll(".showcase-panel")];

function selectShowcaseTab(index) {
  showcaseTabs.forEach((tab, pos) => {
    const active = pos === index;
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
    showcasePanels[pos].hidden = !active;
  });
}

if (showcaseTabs.length > 0 && showcasePanels.length === showcaseTabs.length) {
  setupTabGroup(showcaseTabs, selectShowcaseTab);
  selectShowcaseTab(0);
}

// Copy buttons for inline snippets (e.g. 0-FP Waystone regex)
document.querySelectorAll("[data-copy-target]").forEach((btn) => {
  const target = document.getElementById(btn.dataset.copyTarget);
  const label = btn.querySelector(".copy-label") || btn;
  btn.dataset.defaultLabel = label.textContent;
  btn.addEventListener("click", () => {
    if (!target) return;
    copyTextWithFeedback(target.textContent.trim(), btn, label, target);
  });
});

// =========================================================
// 5-Mode Install & Setup Hub
// =========================================================
const modeBtns = [...document.querySelectorAll(".mode-tab")];
const installPanel = document.getElementById("install-panel");
const mcpBar = document.getElementById("mcp-client-bar");
const clientTabs = [...document.querySelectorAll(".client-tab")];
const installHint = document.getElementById("install-hint");
const installCode = document.getElementById("install-code");
const installFootNote = document.getElementById("install-foot-note");
const installFootLink = document.getElementById("install-foot-link");
const sessionToggle = document.getElementById("toggle-poesessid");
const copyInstallBtn = document.getElementById("copy-install-btn");
const copyInstallLabel = copyInstallBtn ? copyInstallBtn.querySelector(".copy-label") : null;

let activeModeIndex = 0;
let activeClientIndex = 0;

function resetInstallCopy() {
  if (!copyInstallBtn || !copyInstallLabel) return;
  clearTimeout(copyInstallBtn._copyTimer);
  copyInstallLabel.textContent = "Copy";
  copyInstallBtn.classList.remove("is-copied");
}

function renderClient(index) {
  activeClientIndex = index;
  const tab = clientTabs[index];
  const cfg = MCP_CLIENTS[tab.dataset.client];
  const withSession = Boolean(sessionToggle && sessionToggle.checked);
  clientTabs.forEach((item, pos) => {
    const active = pos === index;
    item.setAttribute("aria-selected", String(active));
    item.tabIndex = active ? 0 : -1;
  });
  installHint.textContent = typeof cfg.hint === "function" ? cfg.hint(withSession) : cfg.hint;
  installCode.textContent = cfg.snippet(withSession);
  installFootNote.textContent = "Default core profile loads 10 core tools (68 total). Verify with: npx -y exile-mcp@latest doctor";
  installFootLink.href = "https://github.com/grayslawson/exile-mcp/blob/main/docs/MCP-CLIENTS.md";
  installFootLink.textContent = "All MCP client guides →";
  resetInstallCopy();
}

function renderMode(index) {
  activeModeIndex = index;
  const btn = modeBtns[index];
  const modeKey = btn.dataset.mode;
  if (installPanel) installPanel.setAttribute("aria-labelledby", btn.id);

  modeBtns.forEach((item, pos) => {
    const active = pos === index;
    item.setAttribute("aria-selected", String(active));
    item.tabIndex = active ? 0 : -1;
  });

  if (modeKey === "mcp") {
    if (mcpBar) mcpBar.hidden = false;
    renderClient(activeClientIndex);
    return;
  }

  if (mcpBar) mcpBar.hidden = true;
  const cfg = INSTALL_MODES[modeKey];
  installHint.textContent = cfg.hint;
  installCode.textContent = cfg.snippet;
  installFootNote.textContent = cfg.footNote;
  installFootLink.href = cfg.footLink;
  installFootLink.textContent = cfg.footLabel;
  resetInstallCopy();
}

if (modeBtns.length > 0 && installCode) {
  setupTabGroup(modeBtns, renderMode);
  setupTabGroup(clientTabs, renderClient);

  if (sessionToggle) {
    sessionToggle.addEventListener("change", () => {
      if (modeBtns[activeModeIndex].dataset.mode === "mcp") {
        renderClient(activeClientIndex);
      }
    });
  }

  if (copyInstallBtn && copyInstallLabel) {
    copyInstallBtn.dataset.defaultLabel = "Copy";
    copyInstallBtn.addEventListener("click", () => {
      copyTextWithFeedback(installCode.textContent, copyInstallBtn, copyInstallLabel, installCode);
    });
  }

  renderMode(0);
}

// =========================================================
// GPU-Safe Scroll Reveals (IntersectionObserver)
// =========================================================
const revealEls = [...document.querySelectorAll(".reveal")];
const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

if (prefersReducedMotion || !("IntersectionObserver" in window)) {
  revealEls.forEach((el) => el.classList.add("is-visible"));
} else {
  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add("is-visible");
        observer.unobserve(entry.target);
      });
    },
    { threshold: 0.1, rootMargin: "0px 0px -40px 0px" }
  );

  revealEls.forEach((el) => observer.observe(el));
}
