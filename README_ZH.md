# exile-mcp

![exile-mcp 项目横幅](assets/banner.svg)

[English](README.md) · [官方网站](https://exilemcp.com) · [文档与百科](https://exilemcp.com/docs/) · [玩家指南](docs/PLAYERS.md) · [AI 安装指南](llms-install.md) · [Discord 社区](https://discord.gg/s6dYqsBjGB) · [客户端安装](docs/MCP-CLIENTS.md) · [工具参考](docs/REFERENCE.md) · [基准测试](BENCHMARKS.md)

[![Install in Cursor](https://img.shields.io/badge/Install_in-Cursor-000000?style=for-the-badge&logo=cursor&logoColor=white)](cursor://anysphere.cursor-deeplink/mcp/install?name=exile-mcp&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsImV4aWxlLW1jcEBsYXRlc3QiXX0=)
[![Install in VS Code](https://img.shields.io/badge/Install_in-VS_Code-007ACC?style=for-the-badge&logo=visualstudiocode&logoColor=white)](vscode:mcp/install?%7B%22name%22%3A%22exile-mcp%22%2C%22type%22%3A%22stdio%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22exile-mcp%40latest%22%5D%7D)
[![Download Claude Desktop .mcpb](https://img.shields.io/badge/Claude_Desktop-Download_.mcpb-d97757?style=for-the-badge&logo=anthropic&logoColor=white)](https://github.com/grayslawson/exile-mcp/releases/latest/download/exile-mcp-latest.mcpb)

**[正则编译 `/regex/`](https://exilemcp.com/regex/)** · **[1.0 目录查询 `/check/`](https://exilemcp.com/check/)** · **[工艺规划 `/craft/`](https://exilemcp.com/craft/)** · **[征服者战争 `/war/`](https://exilemcp.com/war/)**

**`exile-mcp`** 是一个独立开源（**MIT 协议**）的 **《流放之路 2》（Path of Exile 2 `1.0.1` — *Conquerors of Wraeclast / 瓦尔克拉斯征服者*）** AI 智能引擎，基于 **TypeScript + Node.js >=24** 构建，**轻量级纯 JS 依赖（无原生插件）**，原生支持 MCP `2026-07-28`（`structuredContent`、无状态 Streamable HTTP、交互式 MCP Apps HTML 卡片与表单引导）。

> **运行方式：** `exile-mcp` **绝不**读取游戏内存、**绝不**注入游戏覆盖层，也**绝不**自动化任何按键或鼠标操作。所有能力均严格基于离线数学求解、你手动 `Ctrl+C` 复制粘贴的装备文本、本地无头 PoB2 计算，以及只读的公开接口（Trade2 / `poe.ninja` / `poe2scout` / YouTube RSS / Reddit）。
>
> **零门槛开箱即用，无需 `POESESSID`：** 绝大部分功能完全不需要登录态凭证。仅当你希望使用登录态 Trade2 加权检索时，才可选择配置 `EXILE_MCP_POESESSID` 环境变量，或通过系统原生密钥环（Windows DPAPI / macOS Keychain / Linux `secret-tool`）安全保存；该凭证**仅**发送至官方 Trade2 API，绝不写入日志、遥测或工具返回结果。

---

## 核心特性（PoE 2 `1.0.1` 确定性数学，而非幻觉）

通用大模型常常把 PoE 1 的机制（改造石洗词缀、重铸石、工艺台、`75%` 格挡上限）套用到 PoE 2，算错前后缀空位，或在 50 神圣石破裂底子上胡乱推荐“盲点崇高”。`exile-mcp` 用确定性 PoE 2 `1.0.1` 规则引擎取代猜测：

- **精确工艺 MDP 规划与独立预言机验证（最高省 376× 成本）**
  - `poe2_craft_plan` 使用精确 Bellman 最短随机路径（`4t ssp_mdp + 5th-mod Desecrate`）+ 蒙特卡洛分位数（`p10 / p50 / p80 / p95`），生成 `optimal` / `budget` / `deterministic` 多方案与精确止损重开阈值，并真实计入品质催化剂消耗成本。
  - 完整建模 PoE 2 `1.0.1` 工艺规则：13 种 Verisium 合金（含 `Transcendent Alloy` + `Crystallisation`）、13 种 Forgemark（含 `Sanguar Resin/Thread/Oil` 与 `Raw Bloodstone`）、5 种 `Flux` 转换、珠宝 `Liquid Emotions`、`Astrid's Creativity`、`Runeforged` 铁砧警告、6 词缀稀有底子 Desecrate 挽救、左/右旋剥离与抹除之兆（`Sinistral/Dextral Annulment & Erasure`）、削切之兆（`Omen of Whittling` 最低需求物等目标检查）及光明之兆（`Omen of Light`）。
  - 所有步骤均经过 **`poe2_craft_validate`** 规则校验，并由零依赖的独立蒙特卡洛模拟器 **`npm run eval:oracle`**（不导入 `src/crafting/` 任何代码，`6/6` 通过）交叉验证。
- **实时 `Ctrl+C` 中途工艺教练 (`poe2_craft_next`)**
  - 粘贴游戏中 `Ctrl+C` / `Ctrl+Alt+C` 的物品信息，即可识别现有前后缀空位、当前词缀等级、命中概率、沉没成本止损线与安全预兆组合。
- **无头 PoB2 LuaJIT 计算与升级路线图**
  - 自动探测本地 Path of Building (PoE2) 与 `luajit`，单次批量微扰计算（`poe2_pob_weights`，热态约 `478ms`）直接导出精确的每点属性 `dDPS% / dEHP%` 权重及 Trade2 加权过滤条件。
  - **零幻觉原则：** 未配置 PoB2 引擎时绝不伪造 DPS/EHP 数值（`poe2_pob_weights` 返回 `unavailable`，`poe2_whatif` 明确拒绝计算）。
  - 提供可行性优先的 **买现成 vs. 自己做 vs. 补完当前装备** 升级对比（`poe2_upgrade_efficiency` / `poe2_pob_roadmap`）、珠宝审计与模拟（`poe2_jewel_recommend`）、符文/灵魂核心/`Flux` 缺口修复（`poe2_pob_fix_gaps` / `poe2_rune_compare`）、涂油规划（`poe2_anoint_plan`）及 Boss 通关准备度评估（`poe2_boss_readiness`）。
- **0 误报 `poe2.re` 正则编译 & `1.0.1` 过滤器审计**
  - `poe2_regex` 生成严格控制在游戏字符上限内（`<=50` / `<=250`）的引路石/NPC/石板/圣物正则，覆盖全 32 条 PoE 2 `1.0` 引路石词缀且 **`0` 误报**。
  - `poe2_filter_audit` 提前检测 `1.0.1` 赛季更名或移除的 `BaseType`（例如 `Crimson Copper/Leather/Silver` → `Sanguar Resin/Thread/Oil`，移除的 `Homogenising` 预兆），防止进游戏后过滤器报错失效，并生成一键补丁。
- **限流安全的 Trade2 检索、实盘比价与利润工艺**
  - 基于响应头 `X-Rate-Limit-*` 主动节流、10 件批量拉取与跨进程锁持久化磁盘缓存；支持一键生成零 API 开销的官方 Trade2 搜索与通货市集 URL（`poe2_trade_url` / `poe2_trade_exchange`），以及 `poe2_profit_craft` 12 套 `1.0.1` 热门利润工艺扫描。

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
- 从 GitHub Releases 下载预构建的 [`exile-mcp-latest.mcpb`](https://github.com/grayslawson/exile-mcp/releases/latest/download/exile-mcp-latest.mcpb)，双击即可导入 Claude Desktop；或在本仓库中自行构建：

```bash
npm run build && npm run build:mcpb
```

---

## MCP 工具精简模式（`core` vs `--profile full`）

为避免 68 个工具一次性撑爆 AI 上下文窗口，`exile-mcp` 默认以 **`core` 精简模式** 启动：

| 模式 | 启动方式 | 暴露工具数 | 说明 |
| --- | --- | --- | --- |
| **`core`（默认）** | `exile-mcp` 或 `exile-mcp mcp` | **10 个核心工具** | 包含 `exile-mcp_status`、`poe2_search_knowledge`、`poe2_craft_next`、`poe2_craft_plan`、`poe2_craft_coach`、`poe2_pob_audit`、`poe2_price_item`、`poe2_trade_search`、`poe2_memory`，以及 **`poe2_module` 动态调度器** |
| **`full`（完整）** | `exile-mcp --profile=full` 或 `exile-mcp mcp --profile=full` | **全部 68 个工具** | 直接展开全量 68 个 MCP 工具、14 个资源与 6 个引导提示词 |

在默认的 `core` 模式下，AI 可以通过 **`poe2_module`** 按 8 大模块（`knowledge`、`crafting`、`pob`、`trade`、`economy`、`filter`、`meta`、`memory`）按需列出并调用剩余工具，兼顾低 token 消耗与完整能力。

---

## 功能概览

- **`core` 10 工具精简模式** + `poe2_module` 调度器（`list`/`search`/`describe`/`call`）；`--profile full` 展开全部 68 个工具。
- `poe2_craft_coach`、联合购物车 + 半成品交易、概率置信区间；SQLite+FTS5 `gamedata.sqlite` + `exile-mcp update-data`；`include_wiki`。
- PoB2：`pob import-local`、`patch-impact` / `map-clear` / `explain-calc`、Raw vs. Sustainable 审计摘要 + Deflect %。
- `poe.ninja` protobuf 索引、系统钥匙串登录（`auth login`）、GFN 安全掩码过滤器生成/修复（`--gfn`）、GFN Steam 覆盖层模式（`--mode gfn`）。
- `.mcpb` Claude Desktop 扩展包；5 种语言共 341 个已验证别名；`poe2scout` 实时目录护栏。

## 基准测试

运行日期 `2026-12-28` UTC · Node `v24.19.0` · PoE 2 补丁 `1.0.1`（*Conquerors of Wraeclast / 瓦尔克拉斯征服者*）。完整矩阵、对比与原始数据见 [BENCHMARKS.md](BENCHMARKS.md)。

| 套件 | 结果 | 说明 |
| --- | --- | --- |
| 通用 4 维度基准（`npm run bench:universal`） | **113/113 (100.0%)** · Perf Grade A **7/7** | 知识 `35/35`、系统 `25/25`、合成与蜕变 `53/53`、`0` OOS；热态 `p50/p95` **`1.28 / 4.61 ms`**、10 并发 stdio **`1,177 RPS`**、冷启动 **`157 ms`** (`core`) / **`127 ms`** (`full`)、`100%` Glama A（68 工具） |
| 65 题玩家真实问题基准（`fixture` 模式） | **65/65 (100.0%)** | 核心 `50/50`、前沿 `15/15`、`0` 已知缺口；`answer 42/42`、`caveat 11/11`、`provisional 4/4`、`refuse 8/8`；**`~864`** est. tok/回答（**-45.8%**），RSS **`53.58 MB`**（[快照](benchmarks/results/2026-12-28-player-bench.json)） |
| 匿名 7 工具实测对比（20 题，PoE 2 `1.0.1`） | **`exile-mcp` 20/20 (100.0%)** | **`5 ms`** 热态中位 · **`1.7k core / 11.0k full`** est. tok · **`132 ms`** 冷启动（`full`）· 轻量级纯 JS 依赖 · MIT |
| 离线定价回测（16 样本） | **100%** 区间重叠 · Spearman **0.979** · **14.6%** MdAPE | 确定性离线回测（[`offline-evals.json`](benchmarks/results/offline-evals.json)，非实盘市场可得性） |

复现命令：

```sh
npm run bench:universal
node benchmarks/run-player-bench.mjs --mode fixture --cold-start-probe --out benchmarks/results/2026-12-28-player-bench.json
npx -y exile-mcp@latest eval --pricing
```

## 常用 CLI 命令速查

任意子命令均可追加 `--json` 输出机器可读格式：

```bash
# 环境诊断、热更新与本地 PoB2 导入
exile-mcp doctor                              # 检查 Node >=24、词缀池、68 工具、13 资源、6 提示词与 PoB2 引擎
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

## 在线站点与文档（`exilemcp.com`）

访问 **[exilemcp.com](https://exilemcp.com)**（支持 **`Ctrl+K` Pagefind 全站检索**）：

- **文档与百科：** [`exilemcp.com/docs/`](https://exilemcp.com/docs/)
- **15 套交互式打宝实战手册：** [`exilemcp.com/farming/`](https://exilemcp.com/farming/)
- **10 套工艺实战手册：** [`exilemcp.com/crafting/`](https://exilemcp.com/crafting/)
- **11 套 PoE 2 `1.0.1` 流派实战手册：** [`exilemcp.com/builds/`](https://exilemcp.com/builds/)
- **10 个交互式在线工具：** [`/anoint/`](https://exilemcp.com/anoint/) · [`/armour/`](https://exilemcp.com/armour/) · [`/bench/`](https://exilemcp.com/bench/) · [`/check/`](https://exilemcp.com/check/) · [`/craft/`](https://exilemcp.com/craft/) · [`/filter/`](https://exilemcp.com/filter/) · [`/regex/`](https://exilemcp.com/regex/) · [`/spectres/`](https://exilemcp.com/spectres/) · [`/spirit/`](https://exilemcp.com/spirit/) · [`/war/`](https://exilemcp.com/war/)

## 多语言实体词库与相关文档

- 仓库内置 PoE 2 `1.0` 多语言别名映射（`data/i18n-aliases-1.0.json` 与 `src/data/i18n.ts`），支持 **简体中文 (`zh-CN`)、繁体中文 (`zh-TW`)、韩语 (`ko`)、日语 (`ja`)、俄语 (`ru`)** 与英文规范名互转及混合语言查询翻译；可通过 `node scripts/extract-i18n.mjs --check` 校验词库完整性。
- 完整 18 个客户端接入细节请参阅 [`docs/MCP-CLIENTS.md`](./docs/MCP-CLIENTS.md)，性能与玩家问题基准（含简短的维护者附录）请参阅 [`BENCHMARKS.md`](./BENCHMARKS.md)，隐私策略请参阅 [`PRIVACY.md`](./PRIVACY.md)。
- 回到英文完整说明文档：[**`README.md`**](./README.md)。

---

## 开源协议与免责声明

- **代码协议：** 本项目基于 [MIT License](./LICENSE) 开源（`Copyright (c) 2026 Grayswandir`）。
- **非官方声明：** `exile-mcp` 为独立开源项目，与 Grinding Gear Games (GGG) 无任何关联、授权或赞助关系。Path of Exile 2 为 Grinding Gear Games 的注册商标。
