<p align="center">
  <img src="https://raw.githubusercontent.com/grayslawson/exile-mcp/main/assets/banner.svg" alt="ExileMCP — Drop-In Path of Exile 2 1.0 Intelligence for Any AI Agent" width="100%" />
</p>

<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/Docs-English%20README-1d4ed8?style=flat-square" alt="English README" /></a>
  <a href="https://github.com/grayslawson/exile-mcp/blob/main/LICENSE"><img src="https://img.shields.io/badge/License-MIT-d4a24c?style=flat-square" alt="MIT License" /></a>
  <a href="https://glama.ai/mcp/servers/grayslawson/exile-mcp"><img src="https://glama.ai/mcp/servers/grayslawson/exile-mcp/badges/score.svg" alt="ExileMCP Glama MCP Server Score (Rated A)" height="20" /></a>
  <img src="https://img.shields.io/badge/PoE2-1.0.0c%20Conquerors-b45309?style=flat-square" alt="PoE2 1.0.0c" />
  <img src="https://img.shields.io/badge/Node-%3E%3D24%20(LTS%2026)-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node >=24 (LTS 26)" />
  <img src="https://img.shields.io/badge/Dependencies-0%20runtime-22d3ee?style=flat-square" alt="Zero Dependencies" />
  <img src="https://img.shields.io/badge/MCP-63%20Tools%20%C2%B7%2012%20Resources%20%C2%B7%206%20Prompts-6366f1?style=flat-square" alt="MCP 63 Tools 12 Resources 6 Prompts" />
  <img src="https://img.shields.io/badge/TypeScript-7.0%20Strict-3178c6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript 7.0 Strict" />
</p>

> 🌐 **语言 / Language:** 简体中文 | [**English README (`README.md`)**](./README.md)

**`exile-mcp`** 是一个独立开源（**MIT 协议**）的 **《流放之路 2》（Path of Exile 2 `1.0.0c` — *Conquerors of Wraeclast / 瓦尔克拉斯征服者*）** AI 智能引擎，基于 **TypeScript + Node.js >=24（LTS 26）** 构建，**0 运行时 npm 依赖**，原生支持 MCP `2026-07-28`（`structuredContent`、无状态 Streamable HTTP、交互式 MCP Apps HTML 卡片与表单引导）。

> **100% 符合 GGG 服务条款（ToS-Safe）：** `exile-mcp` **绝不**读取游戏内存、**绝不**注入游戏覆盖层，也**绝不**自动化任何按键或鼠标操作。所有能力均严格基于离线数学求解、你手动 `Ctrl+C` 复制粘贴的装备文本、本地无头 PoB2 计算，以及只读的公开接口（Trade2 / `poe.ninja` / `poe2scout` / YouTube RSS / Reddit）。
>
> **零门槛开箱即用，无需 `POESESSID`：** 绝大部分功能完全不需要登录态凭证。仅当你希望使用登录态 Trade2 加权检索时，才可选择配置 `EXILE_MCP_POESESSID` 环境变量，或通过系统原生密钥环（Windows DPAPI / macOS Keychain / Linux `secret-tool`）安全保存；该凭证**仅**发送至官方 Trade2 API，绝不写入日志、遥测或工具返回结果。

---

## 核心特性（PoE 2 `1.0.0c` 确定性数学，而非幻觉）

通用大模型常常把 PoE 1 的机制（改造石洗词缀、重铸石、工艺台、`75%` 格挡上限）套用到 PoE 2，算错前后缀空位，或在 50 神圣石破裂底子上胡乱推荐“盲点崇高”。`exile-mcp` 用确定性 PoE 2 `1.0.0c` 规则引擎取代猜测：

- **精确工艺 MDP 规划与独立预言机验证（最高省 376× 成本）**
  - `poe2_craft_plan` 使用精确 Bellman 最短随机路径（`4t ssp_mdp + 5th-mod Desecrate`）+ 蒙特卡洛分位数（`p10 / p50 / p80 / p95`），生成 `optimal` / `budget` / `deterministic` 多方案与精确止损重开阈值，并真实计入品质催化剂消耗成本。
  - 完整建模 PoE 2 `1.0.0c` 工艺规则：13 种 Verisium 合金（含 `Transcendent Alloy` + `Crystallisation`）、13 种 Forgemark（含 `Sanguar Resin/Thread/Oil` 与 `Raw Bloodstone`）、5 种 `Flux` 转换、珠宝 `Liquid Emotions`、`Astrid's Creativity`、`Runeforged` 铁砧警告、6 词缀稀有底子 Desecrate 挽救、左/右旋剥离与抹除之兆（`Sinistral/Dextral Annulment & Erasure`）、削切之兆（`Omen of Whittling` 最低需求物等目标检查）及光明之兆（`Omen of Light`）。
  - 所有步骤均经过 **`poe2_craft_validate`** 规则校验，并由零依赖的独立蒙特卡洛模拟器 **`npm run eval:oracle`**（不导入 `src/crafting/` 任何代码，`6/6` 通过）交叉验证。
- **实时 `Ctrl+C` 中途工艺教练 (`poe2_craft_next`)**
  - 粘贴游戏中 `Ctrl+C` / `Ctrl+Alt+C` 的物品信息，即可识别现有前后缀空位、当前词缀等级、命中概率、沉没成本止损线与安全预兆组合。
- **无头 PoB2 LuaJIT 计算与升级路线图**
  - 自动探测本地 Path of Building (PoE2) 与 `luajit`，单次批量微扰计算（`poe2_pob_weights`，热态约 `478ms`）直接导出精确的每点属性 `dDPS% / dEHP%` 权重及 Trade2 加权过滤条件。
  - **零幻觉原则：** 未配置 PoB2 引擎时绝不伪造 DPS/EHP 数值（`poe2_pob_weights` 返回 `unavailable`，`poe2_whatif` 明确拒绝计算）。
  - 提供可行性优先的 **买现成 vs. 自己做 vs. 补完当前装备** 升级对比（`poe2_upgrade_efficiency` / `poe2_pob_roadmap`）、珠宝审计与模拟（`poe2_jewel_recommend`）、符文/灵魂核心/`Flux` 缺口修复（`poe2_pob_fix_gaps` / `poe2_rune_compare`）、涂油规划（`poe2_anoint_plan`）及 Boss 通关准备度评估（`poe2_boss_readiness`）。
- **0 误报 `poe2.re` 正则编译 & `1.0.0c` 过滤器审计**
  - `poe2_regex` 生成严格控制在游戏字符上限内（`<=50` / `<=250`）的引路石/NPC/石板/圣物正则，覆盖全 32 条 PoE 2 `1.0` 引路石词缀且 **`0` 误报**。
  - `poe2_filter_audit` 提前检测 `1.0.0c` 赛季更名或移除的 `BaseType`（例如 `Crimson Copper/Leather/Silver` → `Sanguar Resin/Thread/Oil`，移除的 `Homogenising` 预兆），防止进游戏后过滤器报错失效，并生成一键补丁。
- **限流安全的 Trade2 检索、实盘比价与利润工艺**
  - 基于响应头 `X-Rate-Limit-*` 主动节流、10 件批量拉取与跨进程锁持久化磁盘缓存；支持一键生成零 API 开销的官方 Trade2 搜索与通货市集 URL（`poe2_trade_url` / `poe2_trade_exchange`），以及 `poe2_profit_craft` 12 套 `1.0.0c` 热门利润工艺扫描。

---

## 1 分钟快速安装与使用

> 💡 **最懒惰也最简单的安装技巧：** 直接把本仓库地址（`https://github.com/grayslawson/exile-mcp`）复制粘贴给你的 AI 助手（Claude Code、Cursor、Codex、Antigravity、Windsurf 等），直接对它说：**“帮我安装并配置这个 exile-mcp 仓库”**，AI 助手就会自动完成安装、客户端写入与自检！

### 命令行一键配置全部客户端

```bash
# 一键为本机检测到的客户端（Claude Code / Desktop / Cursor / VS Code / Codex / Antigravity / Hermes / OpenClaw 等）写入配置与技能包：
npx -y exile-mcp@latest init --all

# 自检环境（Node >=24、本地词缀库、工具数、PoB2 引擎）并运行离线评估：
npx -y exile-mcp@latest doctor
npx -y exile-mcp@latest eval
```

### Claude Desktop 一键 `.mcpb` 扩展包

支持 **Anthropic Desktop Extensions (`.mcpb`)** 格式，无需手动编辑 JSON：
- 从 GitHub Releases 下载预构建的 `exile-mcp.mcpb`，双击即可导入 Claude Desktop；或在本仓库中自行构建：

```bash
npm run build && npm run build:mcpb
```

---

## MCP 工具精简模式（`core` vs `--profile full`）

为避免 63 个工具一次性撑爆 AI 上下文窗口，`exile-mcp` 默认以 **`core` 精简模式** 启动：

| 模式 | 启动方式 | 暴露工具数 | 说明 |
| --- | --- | --- | --- |
| **`core`（默认）** | `exile-mcp` 或 `exile-mcp mcp` | **9 个核心工具** | 包含 `exile-mcp_status`、`poe2_search_knowledge`、`poe2_craft_next`、`poe2_craft_plan`、`poe2_craft_coach`、`poe2_pob_audit`、`poe2_price_item`、`poe2_trade_search`，以及 **`poe2_module` 动态调度器** |
| **`full`（完整）** | `exile-mcp --profile=full` 或 `exile-mcp mcp --profile=full` | **全部 63 个工具** | 直接展开全量 63 个 MCP 工具、12 个资源与 6 个引导提示词 |

在默认的 `core` 模式下，AI 可以通过 **`poe2_module`** 按 8 大模块（`knowledge`、`crafting`、`pob`、`trade`、`economy`、`filter`、`meta`、`memory`）按需列出并调用剩余工具，兼顾低 token 消耗与完整能力。

---

## v0.2.0-alpha.2 新特性与基准测试

- **`core` 9 工具精简模式** + `poe2_module` 调度器（`list`/`search`/`describe`/`call`）；`--profile full` 展开全部 63 个工具。
- `poe2_craft_coach`、联合购物车 + 半成品交易、概率置信区间；SQLite+FTS5 `gamedata.sqlite` + `exile-mcp update-data`；`include_wiki`。
- PoB2：`pob import-local`、`patch-impact` / `map-clear` / `explain-calc`、Raw vs. Sustainable 审计摘要 + Deflect %。
- `poe.ninja` protobuf 索引、系统钥匙串登录（`auth login`）、GFN 安全掩码过滤器生成/修复（`--gfn`）、GFN Steam 覆盖层模式（`--mode gfn`）。
- `.mcpb` Claude Desktop 扩展包；5 种语言共 341 个已验证别名；`poe2scout` 实时目录护栏。

基准测试（7 个真实 PoE 2 `1.0.0c` 问题，同模型、同存档、开箱即用）：

<p align="center">
  <img src="https://raw.githubusercontent.com/grayslawson/exile-mcp/main/assets/bench-accuracy.svg" alt="准确率：exile-mcp 100.0%（72/72）" width="100%" />
</p>
<p align="center">
  <img src="https://raw.githubusercontent.com/grayslawson/exile-mcp/main/assets/bench-efficiency.svg" alt="总耗时与工具调用次数" width="100%" />
</p>

说明：采用我们自己的 72 分自动评分标准（DeepSeek V4.1 Flash 1214 via pi 1.10.0），所有服务器均未启用可选的 PoB2 LuaJIT 引导。`exile-mcp` 得分 `72/72`（100.0%），工具调用 `53` 次（第 1 名），总耗时 `181.0s`；`ad93144` 提速来自 `poe2_module` 的 `batch` 并行执行、内联参数提示、多类别 `poe2_prices_live` 以及 5 分钟内存 `poe2scout` 缓存。总耗时包含 `profit-craft`（`66.8s`）和 `market`（`30.0s`），Tool B 因缺少实时价格工具而放弃了这两题。详见 [BENCHMARKS.md](./BENCHMARKS.md)。

## 常用 CLI 命令速查

任意子命令均可追加 `--json` 输出机器可读格式：

```bash
# 环境诊断、热更新与本地 PoB2 导入
exile-mcp doctor                              # 检查 Node >=24、词缀池、63 工具、12 资源、6 提示词与 PoB2 引擎
exile-mcp update-data                         # 1 秒在线热更新 mod-pools-1.0.json.gz 至 ~/.exile-mcp/data/（无需重装包）
exile-mcp pob import-local --list             # 列出本地 Path of Building (PoE2) 存档目录中的角色配装
exile-mcp pob import-local <名称或路径>       # 直接导入本地 PoB2 XML 配装并解析

# 工艺规划与中途顾问
exile-mcp craft sweetspot --base "Rings" --targets "T1 maximum Life,T1 Fire Resistance"
exile-mcp craft plan --base "Ornate Greaves" --ilvl 83 --targets "35% MS,Life,Armour,Cold Res,Chaos Res"
exile-mcp craft next --item @item.txt --targets "T1 maximum Life,T1 Fire Resistance"

# PoB2 审计、正则、市集与经济
exile-mcp pob audit https://pobb.in/example
exile-mcp regex compile --domain waystone --avoid-hazards --archetypes es_ci --max-chars 50
exile-mcp trade url --base "Breach Ring" --min-ilvl 82 --max-price "2 div"
exile-mcp econ price --item @item.txt --stage week1_2
exile-mcp econ profit-craft --max-bankroll 20

# HTTP MCP + OpenAPI 3.1 服务（适用于远程客户端 / OpenWebUI / n8n / 自定义 GPT）
exile-mcp --http --port=8091 --token=your-secret-token
```

---

## 多语言实体词库与相关文档

- 仓库内置 PoE 2 `1.0` 多语言别名映射（`data/i18n-aliases-1.0.json` 与 `src/data/i18n.ts`），支持 **简体中文 (`zh-CN`)、繁体中文 (`zh-TW`)、韩语 (`ko`)、日语 (`ja`)、俄语 (`ru`)** 与英文规范名互转及混合语言查询翻译；可通过 `node scripts/extract-i18n.mjs --check` 校验词库完整性。
- 完整 18 个客户端接入细节请参阅 [`docs/MCP-CLIENTS.md`](./docs/MCP-CLIENTS.md)，性能与 33 项一致性基准请参阅 [`BENCHMARKS.md`](./BENCHMARKS.md)，隐私策略请参阅 [`PRIVACY.md`](./PRIVACY.md)。
- 回到英文完整说明文档：[**`README.md`**](./README.md)。

---

## 开源协议与免责声明

- **代码协议：** 本项目基于 [MIT License](./LICENSE) 开源（`Copyright (c) 2026 Grayswandir`）。
- **非官方声明：** `exile-mcp` 为独立开源项目，与 Grinding Gear Games (GGG) 无任何关联、授权或赞助关系。Path of Exile 2 为 Grinding Gear Games 的注册商标。
