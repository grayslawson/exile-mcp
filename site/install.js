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
  prompt: {
    hint: "Copy this prompt and paste it into Claude Code, Cursor, Codex, T3 Code, Cline, Roo Code, Gemini CLI, or Windsurf — your AI will install and verify exile-mcp for you.",
    snippet: [
      "Install and configure the exile-mcp MCP server for Path of Exile 2 (https://github.com/grayslawson/exile-mcp) in my environment:",
      "1. Check that Node.js 24+ is installed (if not, give me the one-line install command for my OS).",
      "2. Run `npx -y exile-mcp@latest init --all` (or configure my current AI client's MCP config to run `npx -y exile-mcp@latest`).",
      "3. Run `npx -y exile-mcp@latest doctor` to verify the server starts cleanly.",
      "4. Tell me if I need to restart or open a new chat, then ask me to paste a PoE 2 item (`Ctrl+C`) or `pobb.in` link to test it.",
    ].join("\n"),
    footNote: "Works with any AI assistant that can run commands or edit your MCP config — zero manual JSON editing.",
    footLink: "https://github.com/grayslawson/exile-mcp/blob/main/docs/MCP-CLIENTS.md",
    footLabel: "All MCP client guides →",
  },
  overlay: {
    hint: "Experimental (in active development): passive local browser HUD or Steam Overlay GeForce NOW mode. Requires Node 24+.",
    snippet: [
      "# Experimental local browser HUD",
      "npx -y exile-mcp@latest overlay",
      "",
      "# Experimental GeForce NOW Steam Overlay mode",
      "npx -y exile-mcp@latest overlay --mode gfn",
    ].join("\n"),
    footNote: "Overlay is experimental while we polish in-game reactivity — AI Chat & CLI are the recommended v1.0 experience.",
    footLink: "https://github.com/grayslawson/exile-mcp/blob/main/docs/OVERLAY-AND-GFN.md",
    footLabel: "Experimental overlay notes →",
  },
  mcp: {
    hint: "One command auto-detects and configures Claude Code, Cursor, T3 Code, Claude Desktop, Codex, Cline, Roo, Gemini, Zed, and OpenClaw.",
    snippet: [
      "# Auto-install for all detected AI clients in 1 command",
      "npx -y exile-mcp@latest init --all",
      "",
      "# Optional: verify everything is wired properly",
      "npx -y exile-mcp@latest doctor",
    ].join("\n"),
    footNote: "Fastest trick: paste https://github.com/grayslawson/exile-mcp into your AI chat and say 'Install exile-mcp'.",
    footLink: "https://github.com/grayslawson/exile-mcp/blob/main/docs/MCP-CLIENTS.md",
    footLabel: "All MCP client guides →",
  },
  cli: {
    hint: "No AI client and no overlay needed — run instant offline PoE 2 tools right from your terminal.",
    snippet: [
      "# Copy-pasteable 0-FP Waystone regex (<= 50 chars)",
      "npx -y exile-mcp@latest regex compile --domain waystone --preset es_ci --max-chars 50",
      "",
      "# Auto-heal deprecated 1.0.0c BaseTypes in your loot filter",
      "npx -y exile-mcp@latest filter restyle --filter @myfilter.filter --heal-deprecated",
    ].join("\n"),
    footNote: "Zero login, zero API key, 100% offline.",
    footLink: "https://github.com/grayslawson/exile-mcp/blob/main/docs/PLAYERS.md",
    footLabel: "Player quickstart guide →",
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
// 3-Choice Simple Install Hub
// =========================================================
const modeBtns = [...document.querySelectorAll(".mode-tab")];
const installPanel = document.getElementById("install-panel");
const mcpAdvanced = document.getElementById("mcp-advanced");
const clientTabs = [...document.querySelectorAll(".client-tab")];
const installHint = document.getElementById("install-hint");
const installCode = document.getElementById("install-code");
const installFootNote = document.getElementById("install-foot-note");
const installFootLink = document.getElementById("install-foot-link");
const manualClientHint = document.getElementById("manual-client-hint");
const manualClientCode = document.getElementById("manual-client-code");
const sessionToggle = document.getElementById("toggle-poesessid");
const copyInstallBtn = document.getElementById("copy-install-btn");
const copyInstallLabel = copyInstallBtn ? copyInstallBtn.querySelector(".copy-label") : null;
const copyManualBtn = document.getElementById("copy-manual-btn");
const copyManualLabel = copyManualBtn ? copyManualBtn.querySelector(".copy-label") : null;

let activeModeIndex = 0;
let activeClientIndex = 0;

function resetCopyButton(btn, label) {
  if (!btn || !label) return;
  clearTimeout(btn._copyTimer);
  label.textContent = "Copy";
  btn.classList.remove("is-copied");
}

function renderClient(index) {
  activeClientIndex = index;
  const tab = clientTabs[index];
  if (!tab) return;
  const cfg = MCP_CLIENTS[tab.dataset.client];
  const withSession = Boolean(sessionToggle && sessionToggle.checked);
  clientTabs.forEach((item, pos) => {
    const active = pos === index;
    item.setAttribute("aria-selected", String(active));
    item.tabIndex = active ? 0 : -1;
  });
  if (manualClientHint) {
    manualClientHint.textContent = typeof cfg.hint === "function" ? cfg.hint(withSession) : cfg.hint;
  }
  if (manualClientCode) {
    manualClientCode.textContent = cfg.snippet(withSession);
  }
  resetCopyButton(copyManualBtn, copyManualLabel);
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

  if (mcpAdvanced) {
    mcpAdvanced.hidden = modeKey !== "mcp";
    if (modeKey === "mcp") renderClient(activeClientIndex);
  }

  const cfg = INSTALL_MODES[modeKey];
  installHint.textContent = cfg.hint;
  installCode.textContent = cfg.snippet;
  installFootNote.textContent = cfg.footNote;
  installFootLink.href = cfg.footLink;
  installFootLink.textContent = cfg.footLabel;
  resetCopyButton(copyInstallBtn, copyInstallLabel);
}

if (modeBtns.length > 0 && installCode) {
  setupTabGroup(modeBtns, renderMode);
  setupTabGroup(clientTabs, renderClient);

  if (sessionToggle) {
    sessionToggle.addEventListener("change", () => renderClient(activeClientIndex));
  }

  if (copyInstallBtn && copyInstallLabel) {
    copyInstallBtn.dataset.defaultLabel = "Copy";
    copyInstallBtn.addEventListener("click", () => {
      copyTextWithFeedback(installCode.textContent, copyInstallBtn, copyInstallLabel, installCode);
    });
  }

  if (copyManualBtn && copyManualLabel && manualClientCode) {
    copyManualBtn.dataset.defaultLabel = "Copy";
    copyManualBtn.addEventListener("click", () => {
      copyTextWithFeedback(manualClientCode.textContent, copyManualBtn, copyManualLabel, manualClientCode);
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
