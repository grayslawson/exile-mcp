"use strict";

const tokenName = "EXILE_MCP_POESESSID";
const tokenValue = "your-poesessid";
const args = ["-y", "exile-mcp@latest"];

function jsonConfig(withSession) {
  const server = { command: "npx", args };
  if (withSession) server.env = { [tokenName]: tokenValue };
  return JSON.stringify({ mcpServers: { "exile-mcp": server } }, null, 2);
}

const clients = {
  "claude-code": {
    hint: "Run in the project directory.",
    snippet: (session) => session
      ? `claude mcp add exile-mcp -e ${tokenName}=${tokenValue} -- npx ${args.join(" ")}`
      : "npx -y exile-mcp@latest init --claude",
  },
  cursor: {
    hint: "Merge into .cursor/mcp.json in your workspace.",
    snippet: jsonConfig,
  },
  "t3-code": {
    hint: (session) => session ? "Merge into your project .mcp.json." : "Run in the project directory to install shared skills and MCP config.",
    snippet: (session) => session ? jsonConfig(true) : "npx -y exile-mcp@latest init --t3 --global",
  },
  "claude-desktop": {
    hint: "Merge into claude_desktop_config.json.",
    snippet: jsonConfig,
  },
  "codex-cli": {
    hint: "Merge into your Codex config.toml.",
    snippet: (session) => [
      '[mcp_servers."exile-mcp"]',
      'command = "npx"',
      `args = ${JSON.stringify(args)}`,
      ...(session ? ["", '[mcp_servers."exile-mcp".env]', `${tokenName} = "${tokenValue}"`] : []),
    ].join("\n"),
  },
};

const tabs = [...document.querySelectorAll('[role="tab"]')];
const panel = document.getElementById("install-panel");
const hint = document.getElementById("install-hint");
const code = document.getElementById("install-code");
const session = document.getElementById("toggle-poesessid");
const copy = document.getElementById("copy-snippet-btn");
const copyLabel = copy.querySelector(".copy-label");
let activeIndex = 0;
let copyTimer;

function selectTab(index) {
  activeIndex = index;
  const tab = tabs[index];
  const client = clients[tab.dataset.client];
  panel.setAttribute("aria-labelledby", tab.id);
  tabs.forEach((item, position) => {
    item.setAttribute("aria-selected", String(index === position));
    item.tabIndex = index === position ? 0 : -1;
  });
  hint.textContent = typeof client.hint === "function" ? client.hint(session.checked) : client.hint;
  code.textContent = client.snippet(session.checked);
  clearTimeout(copyTimer);
  copyLabel.textContent = "Copy";
}

tabs.forEach((tab, index) => {
  tab.addEventListener("click", () => selectTab(index));
  tab.addEventListener("keydown", (event) => {
    const next = {
      ArrowRight: (index + 1) % tabs.length,
      ArrowLeft: (index + tabs.length - 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    selectTab(next);
    tabs[next].focus();
  });
});

session.addEventListener("change", () => selectTab(activeIndex));
copy.addEventListener("click", async () => {
  clearTimeout(copyTimer);
  try {
    await navigator.clipboard.writeText(code.textContent);
    copyLabel.textContent = "Copied";
    copyTimer = setTimeout(() => { copyLabel.textContent = "Copy"; }, 1600);
  } catch {
    window.getSelection()?.selectAllChildren(code);
    copyLabel.textContent = "Selected · Ctrl+C or ⌘C";
  }
});

selectTab(activeIndex);
