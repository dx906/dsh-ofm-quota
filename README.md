[**中文**](./README.md) | [English](./README.en.md)

# dsh-ofm-quota

**看得见还剩多少，用光了自动换。**

给 [DSH（DeepSeek Harness）](https://github.com/deepseek-ai) 上的 [Our Free Model](https://github.com/Ebony-Vinyl/dsh-our-free-model) 加上**接口配额管理**：实时统计每次对话真正落在哪个接口上、花了多少 token；额度耗尽时自动切到**同名模型的其他接口**。左侧栏多一个「额度与积分」入口、模型选择器旁多一枚余额胶囊，把「还剩多少」摊开给你看。

> **0.2.0 起并入 dsh-credits-hub 的全部能力。** 原来分散在左侧栏「积分」页的东西——WB Proxy（8788）面板的账户余额、OFM 渠道账号、已填的提供商密钥、一键领取每日积分——现在与接口额度合成**同一个左侧栏面板**：额度在上、积分在下，一屏看完；WB Proxy 看板另给一个左侧栏图标，因为它整页嵌的是别人的 SPA。两个插件从此只需要装一个。**渠道与余额只画一次**：这条改动之后，积分那半不再列一遍 OFM 渠道账号——同一批渠道在两段里各有一份，读的人会以为「额度与积分」又被拆开了；积分那半只回答「这些余额来自哪个账户、怎么领」。**右侧栏不再有本插件的页签**：0.2.0 短暂用过右侧栏 tab，按「接口额度和积分其实是一件事，右侧栏看不直观」的反馈，0.2.1 把入口整体迁到了左侧栏与输入区。

> **官方路由默认不兜底。** DSH 内核自带的 `deepseek-account`（DeepSeek 官方账号）是**按量计费**的，和 Our Free Model 的免费车道是两套体系。本插件默认**不会**在你不知情时切过去——额度用尽就如实报错。想开兜底要显式配置 `officialFallback`；面板里官方路由永远单独标成「官方 · 计费」并沉底，不会混在免费车道里。

[![test](https://github.com/dx906/dsh-ofm-quota/actions/workflows/test.yml/badge.svg)](https://github.com/dx906/dsh-ofm-quota/actions/workflows/test.yml)
[![license](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![node](https://img.shields.io/badge/node-%5E22.19%20%7C%7C%20%3E%3D24-brightgreen.svg)](./package.json)
[![DSH plugin](https://img.shields.io/badge/DSH-plugin-6f42c1.svg)](#安装)
[![platform](https://img.shields.io/badge/platform-web%20%7C%20desktop-0a7ea4.svg)](#安装)

---

## 它解决什么问题

Our Free Model 把十几家免费与协付渠道聚合成一个 provider，好处是一次登录到处能用。但它带来三个麻烦：

1. **你看不见剩多少。** 每个渠道的积分是独立的一池，TRAE 剩 382、Qoder 剩 400、ZCode 已经 0——这些数字散在各家控制台里，聚合面板上不显示。
2. **用光了才知道。** 触发一线是 HTTP 429 或 `QUOTA_EXHAUSTED`。那一刻对话正卡在中间，你只能手动去模型选择器里翻下一个。
3. **累计消耗是笔糊涂账。** 一天下来跑了多少 token、哪家吃了大头，没有地方对得上。

这个插件补的就是这三件事。它不是 OFM 的替代品，是**架在它旁边的仪表盘与自动挡**。

## 特性

### 1. 用量检测

旁听内核的 `llm/stream` 水位，记录每次请求实际派发到的 `provider/model` 与适配器回报的 token 用量（输入 / 输出 / 思考 / 缓存读）。

两个数据源交叉印证：

| 来源 | 是什么 | 可信度 |
|---|---|---|
| **我们旁听** `llm/stream` | 本进程内每一次真实派发 | 实时，但只覆盖本进程 |
| **渠道包权威台账** `token-ledger.json` | 渠道包自己按 `direct\|provider\|accountId\|model` 逐日累计 | 含历史全部请求，是权威值 |

界面上两者都给：**模型用量明细**里能看到「我们旁听 773 次 / 渠道包权威 1628 次」这样的对照，差异说明有请求发生在插件安装之前。

### 2. 额度耗尽自动切换

额度耗尽时**自动切到同名模型的其他接口**。默认到此为止——不再往下走官方计费。

```
接口额度耗尽（QUOTA_EXHAUSTED / 429 / 授权失效）
      ↓
沿「同名族」找还有额度的备用接口
      ↓
找得到 → 换过去重跑本 step，对话不中断
找不到 → 如实报错（默认）
         └─ 只有显式配了 officialFallback，才切 DeepSeek 官方模型
```

**为什么默认不兜底到官方**：`deepseek-account` 是 DSH 内核自带的官方账号路由，**按量计费**。
自动兜底等于在用户不知情时花钱，而且失败是静默的——用户只会觉得「怎么变慢了」，
看不到账单。把失败如实抛出去，让用户自己决定值不值得花这个钱，才是正确的默认。

### 3. 左侧栏：额度与积分一屏

左侧栏多一个「额度与积分」图标。面板里**接口额度在上、积分在下**——两者本就是同一件事，不用来回切换。WB Proxy（8788）看板另占一个图标。

**余额是渠道账号的属性，不是模型的属性。** 同一渠道下的几十个模型共享一份积分池，所以卡片只画一张渠道卡（可展开看每个账号），而不是为每个模型重复同一个数字——后者只会得到满屏「额度未知」。模型级用量收在「用量与趋势」折叠组里，默认收起。

### 4. 模型选择器旁的余额胶囊

模型选择器右侧多一枚小胶囊：`provider 5,451`。它显示的是**上一次请求真的走了谁**，不是 composer 里选的谁——因为浏览器端没有能读当前模型的服务，而「实际在用的接口」本来就是更有用的那个语义。15 秒轮询一次；取不到余额时显示「余额取不到」，不编数字。

### 5. 会解释自己的自动切换

自动兜底切了接口，你得知道它为什么切。卡片里有三块补充说明：

- **同模型跨渠道对比**：同一模型挂在多个渠道上时（融合后这是常态），按「是否冷却 → 可用额度比例 → 近期失败率」排序，`★` 标出此刻该走的那条。
- **余额预警**：任一渠道余额低于 `warnBelowPct`（默认 20%）时，面板顶部挂一条窄带。**只对能读到总额的账号生效**——没有分母就不算比例，不编数字。
  > 实测（2026-11-04，8 个真实渠道账号）：渠道包回的 `total` 与 `remaining` 是同一个数（`codearts` 6485.99/6485.99、`qodercn` 795/795、`trae` 300/300），比例恒为 100%，所以这条窄带在渠道账号上**实际不会出现**；`packages` 的分项与 `row` 也不同步（`trae` 的包全部 `remaining: 0`，而 `row.remaining` 仍是 300），同样不能当分母。这套数据源只给「当前可用」，不给「周期总量」——要让它真的响，只能等上游补字段，或改成绝对阈值（属新语义，需另行拍板）。
- **近 14 天趋势**：按天汇总的请求量柱状图，hover 看当天的 token 与错误数。

## 界面

左侧栏 → **额度与积分**：额度在上、积分在下，同一屏看完。

额度与积分从上到下是几层，越往下越少看：

```
额度与积分
├─ 三块指标        可用余额 / 接口条数 / 今日调用（单位跟在标签后，不挤数字）
├─ 新鲜度一行      接口清单同步于…、余额读取于…
├─ 渠道卡 × N      一渠道一张，展开看账号明细与积分包
├─ ▸ 兜底、刷新与切换  手动刷新按钮、自动换接口开关、兜底去向
├─ ▸ 用量与趋势    N 天柱状图 + 模型明细（默认收起）
├─ ▸ 多车道与切换   跨渠道对比、切换记录、失败记录
├─ 积分            WB Proxy 账户余额 + 一键领取
└─ ▸ 账户 / 密钥
```

**为什么折叠**：上一版把八块内容平铺在一屏里，看到余额之前要先读完三段说明，47 行
模型明细还把页面直接顶长。现在首屏只留指标、新鲜度和渠道卡，其余按需展开——收起时
不渲染，展开才渲染。「同步 / 刷新余额」也收在第一组里：清单 60 秒节流自动补、余额超
5 分钟自动补读，手动只是备用手段。

左侧栏 → **WB Proxy**：整页嵌入 `http://127.0.0.1:8788` 的看板，独立面板，iframe 懒加载、撑满窗口。

模型选择器右侧 → `wb-proxy 5,451`：上一次请求实际走到的接口，及它的余额。

| 段 | 内容 | 数据来源 |
|---|---|---|
| **三块指标** | 可用余额、接口条数、今日调用（每个渠道都有数值且单位一致才求和，否则退回渠道数） | `/api/ofm-quota/status` |
| **接口额度** | 一渠道一张卡；模型明细、跨渠道对比、按天趋势收在三个折叠组里 | OFM 落盘文件 + `credits.balances` RPC |
| **积分** | WB Proxy 账户积分、已填密钥、一键领取每日积分（渠道与余额只在「接口额度」里画一次） | `ledger.json` + `our-free-model/subscriptions` + `cordis.patch.yml` + 8788 API |
| **WB Proxy** | `http://127.0.0.1:8788` 用量看板整页嵌入 | 直连 iframe（见下） |

`取不到` 是**如实报告**，不是失败：Cline 没配凭据时，插件不会伪造一个 0（那会让你以为积分没了）。

### 接口清单与额度：怎么做到「实时且正确」

面板顶部那行小字是这套数据的自证，两个数据面各带自己的时间戳：

```
接口清单 47 条 · 同步于 12 秒前        余额读取于 3 分钟前
```

- **清单不会缺**：`/status` 发现接口索引为空时，后台补一次目录同步（60 秒节流、in-flight 去重），**不阻塞本次响应**——首次打开不会看到「0 个接口」，下一次轮询就是真实条数（实测首帧 0 条 → 3 秒后 47 条）。
- **额度不会陈旧**：任何渠道的余额超过 5 分钟没更新，`/status` 同样在后台补读一次。放着不动自己也会变新，不会停在一排昨天的数字上。
- **每条额度都自证时刻**：卡片里写 `额度读取于 3 分钟前`；读不到就写「取不到（最近一次读取失败）」，绝不显示一个安静的 0。
- **来源可辨**：`observed`（真读到的）/ `manual`（手填兜底，标「手填」）/ `unknown`（取不到）。手填只在读不到真值时生效，不会盖住之后每次真实刷新。
- **读不到不等于不存在**：OFM 未启动、文件缺失时返回 `ok:false`，已有清单原样保留——「此刻读不到」不等于「那些接口不存在」。
- **清单会跟着上游收缩**：Our Free Model 升级后删掉的接口，下次目录同步时会从清单里消失。只删 `source: 'our-free-model'` 的条目，历史真的调用过的 `observed` 条目保留。旧版对清单只增不删，所以上游删掉的接口会一直挂在页面上（实测删掉 27 条后索引 47 → 20）。

### 关于 WB Proxy（8788）的嵌入方式

8788 是一整页 SPA，登录令牌存在它**自己的 sessionStorage** 里。所以这里不打同源代理——代理改不了那个存储域，而代用户认证属越权。实测它没有发 `X-Frame-Options`，也没有 `CSP frame-ancestors`，浏览器允许直连嵌入，于是就是一个 `loading="lazy"` 的 iframe 指过去。

它自己的登录闸门会在框里弹一次，照常登录即可。若 8788 没在跑，这一段就是空白——页面里留了「在新窗口打开」的兜底链接。

## 前置要求

- **DSH**（DeepSeek Harness），提供 profile / bundle / cordis 插件机制。
- **[dsh-our-free-model](https://github.com/Ebony-Vinyl/dsh-our-free-model)**，提供被管理的渠道。本插件依赖它的落盘文件与 `channel-pack` RPC。
- **Node.js** `^22.19.0 || >=24.0.0`。

**零运行时依赖。** 只用 Node 内置模块（`node:crypto` / `fs` / `os` / `path` / `url`），`client.js` 连 import 都没有。装进来的字节就是你审得完的字节——没有 `node_modules` 里的意外。

> 本插件只读 OFM 的**落盘文件**，不修改它、不替代它。两者可以独立升级。

## 安装

本包**不打到 npm**（`private: true`）。从源码打 tarball 装进 profile——这样装进去的字节和你审过的源码一致。

```sh
# 0. 拿到源码
git clone https://github.com/dx906/dsh-ofm-quota.git
cd dsh-ofm-quota

# 1. 打本地 tarball 到 profile 的 vendor/
mkdir -p "$DSH_HOME/profiles/desktop/vendor"
pnpm pack --pack-destination "$DSH_HOME/profiles/desktop/vendor"

# 2. 在 profile/package.json 的 dependencies 加一行：
#    "dsh-ofm-quota": "file:./vendor/dsh-ofm-quota-0.2.1.tgz"

# 3. 在 profile/package.json 的 dsh.profile.bundles 末尾追加：
#    "dsh-ofm-quota"

# 4. 在 profile 目录解析依赖
cd "$DSH_HOME/profiles/desktop"
pnpm install --frozen-lockfile --offline --ignore-scripts
```

> **改完 tarball 必须同步更新 `pnpm-lock.yaml` 里该包的 `integrity`**（sha512-base64），否则 `--frozen-lockfile` 会失败。同版本号时 pnpm 还会认为 `Already up to date`，需要先 `rm -rf node_modules/dsh-ofm-quota` 再 `--force`。

装完**从托盘退出并重开 DSH**。

> **开发时用 `link:` 更方便。** 打 tarball 那条路每改一行都要 `pnpm pack` → 拷进 vendor → `pnpm install` → 重启，四步。把 dependencies 写成 `"dsh-ofm-quota": "link:D:/AI/dsh-ofm-quota"` 之后，改代码只需重启 DSH（或用 dsh-unlag 刷新），省掉打包与安装。代价是 `pnpm-lock.yaml` 里记的是链接而不是 integrity，换机器要重装一次。

> ⚠️ **不重启等于没装。** 运行中的宿主是旧代码——这一点在开发期间骗过我们一次：磁盘上明明修好了，行为却还是坏的。插件启动时会打一行 `[ofm-quota] loaded build=<hash>`，拿它确认版本。

**web 与 desktop 共用同一个 profile，一次安装两边都生效。**

### 桌面端的一个坑

桌面端的 `desktop` profile 由 Electron 应用独占，CLI 直接 `dsh plugin add` 会报：

```
profile "desktop" is managed exclusively by the Electron application
```

所以上面的手工步骤是桌面端的正路（应用内插件管理器也可以，但本包建议手工装，理由见下）。

## 快速开始

1. 重开 DSH，点左侧栏的**额度与积分**。
2. 点**同步**——插件从本机落盘文件读取接口清单与历史用量。

| 数据源 | 路径 | 提供什么 |
|---|---|---|
| Our Free Model catalog | `$DSH_HOME/our-free-model/catalog.json` | free / EAC / Kilo 三条车道的接口清单（`entries` / `sealIds` / `kiloRows`） |
| 渠道包账号 | `$DSH_HOME/channel-pack/state.json` | 已登录的渠道账号（trae / qodercn / loomy / zcode …） |
| 渠道包用量 | `$DSH_HOME/channel-pack/token-ledger.json` | **权威 token 用量**，按 `direct\|provider\|accountId\|model` 逐日累计 |

3. 点**刷新余额**——拿到各渠道的真实剩余积分。
4. 正常用。额度耗尽时它会自己换接口。

> **为什么不走它们的 HTTP API？** `/api/our-free-model/*` 受内核 connection 的 `dsh-auth-*` cookie 围栏保护（无 launch token → 401），`/api/channel-pack` 是 exact Fetch route（非 owner peer → 403）。同进程读文件是被支持的路径，也是唯一稳的路径。

## 工作原理

### 1. 余额：为什么要绕一个弯

渠道包把余额 RPC 注册成 connection 的 **exact Fetch route**（`/api/channel-pack`），而 exact route 对**非 owner Peer 一律返回 403**（`dsh-client-connection/lib/index.js:830`）。这正是 Our Free Model 自己的 host 半身也读不到余额、只能靠浏览器半身去读的原因。

本插件在 host 半身里造一个**进程内 owner Peer** 再自己 dispatch：

```js
const peer = connection.createPeer({ principal: { kind: 'owner' } })
const handler = connection.createSharedFetchHandler('/api')
await handler.fetch(new Request('http://127.0.0.1/api/channel-pack', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    type: 'client-request', rpcId: '...', method: 'channel-pack',
    payload: { method: 'credits.balances', payload: { provider: 'trae', force: true } },
  }),
}), peer)
```

这样拿到的余额会落进接口行的 `quotaRemaining`，自动切换不必等 429 就能**提前**换走。

宿主没有 `createSharedFetchHandler` 时只降级（返回 `no-connection`），绝不抛错。

> **`balance: null` + `error` 绝不能当 0。** 渠道包自己记录过这个已修复的报障——查询失败显示成 0 会让用户以为积分没了。本插件只在拿到真实数字时才把 `quotaKnown` 置真；全部账号都查不到时返回 `ok:false` 并带上原因。

### 2. 自动切换：用内核原生的两个水位钩子

不碰 `ctx.llm`（它没有 middleware），用内核自己的 waterfall：

```
agent/request-error  → 失败且命中触发码 → 决定目标 → 记 pending → 返回 {kind:'retry'}
agent/request        → loop 重跑本 step → 读出 pending → 改写 provider/model → 丢弃 reasoningEffort
```

三个必须做对的细节：

1. **触发码要覆盖两个命名体系。** 内核的 `normalizeLlmFailure` 会**原样保留**适配器自己抛出的 `code`（`dsh-llm/lib/index.js:402-410` 的 `ownErrorCode`），并不把它映射成内核码。所以要同时列内核码与生态码：

   - 内核码：`QUOTA` / `ACCOUNT_QUOTA` / `RATE_LIMIT` / `INVALID_CREDENTIAL` / `CONTEXT_WINDOW_EXCEEDED`
   - OFM 生态码（`src/http.js:29-51`，channel-pack 沿用同一套）：`QUOTA_EXHAUSTED`（**最关键**）/ `PERMISSION_DENIED` / `AUTHORIZATION_REQUIRED` / `LANE_LOCKED`

   `QUOTA` 与 `ACCOUNT_QUOTA` 必须**都写**：`dsh-llm-deepseek-account` 会把前者升格成后者（`lib/index.js:455-460`），只写一个就少触发一半。

2. **换路必须丢弃源路由的 `reasoningEffort`。** 那是上一条路由自己的思考档位，目标适配器可能不认这个 id。与路由无关的字段（`maxTokens` 等）原样保留。

3. **`signal` 已 abort 时不得返回 retry**，否则 loop 会再跑一次被中止的 step。

其他行为：

- **同名匹配**按归一化族名（剥掉 `-free` / `-preview` / `-latest` / `-stable`）。实测 `trae/deepseek-v4.1-flash` 与 `our-free-model/deepseek-v4.1-flash-free` 互为备用接口。
- **官方路由永不作为「同名备用接口」**，它只能是兜底——否则兜底永远走不到。
- **`CONTEXT_WINDOW_EXCEEDED` 是请求级失败**，只换接口不打冷却，避免一个 1M 窗口接口被几轮长对话误判成不可用。
- **失败接口进冷却**（默认 15 分钟），冷却期内不会被优先选中。
- **每 step 切换次数有上限**（默认 3），防止链式循环放大延迟。
- **组合顺序天然正确**：本插件在 `dsh.profile.bundles` 末尾，注册晚于 `dsh-base` 里的 `llm-retry`，所以 llm-retry 先尝试重试，只有它放弃后才轮到换接口。

### 3. 路由自带信任围栏

插件的 HTTP 路由挂在 `/api/ofm-quota`，比内核的 `/api` 更长，**会先命中**——所以准入检查必须自己做，不能指望内核兜底。

有 `connection` 时用它的 `admit` 裁决；没有时按 loopback + 同源结构化复刻。**比较的是含端口的 `url.host`，不是 hostname**（只比 hostname 会让本机任意端口的页面越权）。fail-closed。

## 配置

`$DSH_HOME/ofm-quota/settings.json`，或卡片 / HTTP 改：

```json
{
  "enabled": true,
  "autoSwitch": true,
  "maxSwitchesPerStep": 3,
  "cooldownMs": 900000,
  "windowHours": 24,
  "warnBelowPct": 20,
  "officialFallback": null,
  "syncCatalog": true,
  "manualQuota": {}
}
```

| 字段 | 默认 | 说明 |
|---|---|---|
| `enabled` | `true` | 总开关 |
| `autoSwitch` | `true` | 自动切换开关 |
| `triggerCodes` | 9 个码（见下） | 触发切换的失败码。**必须同时覆盖内核码与 OFM 生态码** |
| `maxSwitchesPerStep` | `3` | 每 step 最多切换次数（防止链式循环） |
| `cooldownMs` | `900000` | 失败接口冷却时长（15 分钟） |
| `windowHours` | `24` | 用量统计窗口 |
| `warnBelowPct` | `20` | 余额低于该百分比时在面板顶部提示。**`0` 关闭**。只对能读到 `total` 的账号生效 |
| `officialFallback` | **`null`（关闭）** | 全部第三方不可用时的兜底路由。**官方按量计费，所以默认关**；开启请写真实 provider id：`{ "provider": "deepseek-account", "model": "deepseek-flash" }` |
| `syncCatalog` | `true` | 启动时自动从 OFM catalog 同步接口清单 |
| `manualQuota` | `{}` | 手填额度（真实读取优先，手填只兜底） |

`triggerCodes` 默认值：

```js
// 内核码
'QUOTA', 'ACCOUNT_QUOTA', 'RATE_LIMIT', 'INVALID_CREDENTIAL', 'CONTEXT_WINDOW_EXCEEDED',
// Our Free Model / channel-pack 适配器码
'QUOTA_EXHAUSTED', 'PERMISSION_DENIED', 'AUTHORIZATION_REQUIRED', 'LANE_LOCKED',
```

**设置迁移是并集式的**：升级插件时会补齐新增的默认触发码，但**不会删掉你自己加的码**，且幂等。

想手填额度还有两条路：

- `POST /api/ofm-quota/quota` `{provider, model, remaining, total}` — 给单个接口
- `POST /api/ofm-quota/provider-quota` `{provider, remaining, total}` — 给整个渠道

### credits：原 dsh-credits-hub 的配置

上表是**运行期设置**（存在 `settings.json`，可热改）。下面这几个不一样：它们是**插件装载配置**，写在插件包根目录 `cordis.patch.yml` 的 `config.credits` 子键里（键名与原 dsh-credits-hub 一字未改）；不想动包的话，也可以在 profile 的 patch 层按 `id: ofm-quota` 再覆盖一条。

```yaml
- insert:
    - id: ofm-quota
      name: 'dsh-ofm-quota'
      config:
        credits:
          wbBaseUrl: 'http://127.0.0.1:8788'
          wbPanelPassword: 'admin'
          cacheTtlMs: 15000
          requestTimeoutMs: 20000
          profile: desktop
```

| 字段 | 默认 | 说明 |
|---|---|---|
| `wbBaseUrl` | `http://127.0.0.1:8788` | 8788 面板地址 |
| `wbPanelPassword` | `admin` | 8788 面板口令 |
| `cacheTtlMs` | `15000` | 快照缓存时长 |
| `requestTimeoutMs` | `20000` | 上游请求超时 |
| `profile` | `desktop` | 读取的 profile 名 |

**改这些必须重启 DSH**（或用 dsh-unlag 刷新）。cordis 的 auto reload 是关的，插件重载是手动的——按浏览器的刷新键没有任何用。

## HTTP API

全部挂在 `/api/ofm-quota`（同源，与宿主 `/api` 同一信任围栏）：

| 方法 | 路径 | 作用 |
|---|---|---|
| GET | `/status` | 卡片用：接口行、各 lane 汇总、额度可得性、最近切换/失败 |
| GET | `/endpoints` | 仅接口行 |
| POST | `/sync` | 从落盘文件同步接口清单与用量 |
| POST | `/balances` | **读渠道真实剩余积分**（`credits.balances`）；可只给 `{provider}` |
| POST | `/settings` | 改开关（校验白名单字段） |
| POST | `/quota` | 手填单接口额度 |
| POST | `/provider-quota` | 手填整个渠道额度 |
| POST | `/unblock` | 手动解除冷却 |
| POST | `/reset` | 清空用量与切换记录 |

`/balances` 只接受**已知 provider**（静态 12 渠道表 + 已登录 / 已同步过的），避免被当成任意上游的探测跳板。

另有一组挂在 `/api/credits-hub`（原 dsh-credits-hub 的路由，路径一字未改，所以旧的调用方不用跟着改）：

| 方法 | 路径 | 作用 |
|---|---|---|
| GET | `/status` | 积分页用：8788 账户、OFM 渠道账号、已填密钥、签到状态，带 `at` 采集时间 |
| POST | `/claim` | 一键领取每日积分。响应里带 `results[]`（每个账号领没领到）与**领后的新快照** `snapshot` |

`/claim` 只回答「领没领到」和一句 msg，**不回答「领到多少」**。想知道加了多少积分，前端拿领前领后两次快照按 uid 相减——这就是面板上那个 `+N` 徽标的来源。上游若滞后导致差值为 0，就什么都不显示。

## 额度可得性（实测结论，不是免责声明）

**渠道包的十二个渠道能读到真实剩余积分**——点卡片上的「刷新余额」即可，走的是渠道包自己的 `credits.balances` RPC，拿到的就是 Our Free Model 卡片上显示的那个数字（例如 TRAE 的「剩余积分 382」对应返回值的 `balance.total`）。

| 车道 | 能读额度 | 依据 |
|---|---|---|
| channel（trae / qoder / qodercn / codearts / loomy / raccoon / minimax / zcode / cline / gemini / lobsterai / opencode） | ✅ 真实积分 | 渠道包 `credits.balances` RPC，`balance.total` |
| free（匿名免密车道） | ❌ | 只有 `429` + `retry-after`，无额度端点 |
| EAC（协付） | ❌ 个人额度 | 只有 GitHub 授权状态与池级容量 |
| Kilo | ❌ | 没有额度概念 |
| aggregate（自带 key 的 provider） | ❌ | 需对每个 provider 单独实现余额查询 |

读不到额度的车道不装死：它们靠**失败反馈**触发切换。

## 自检

```sh
pnpm test                  # 两套都跑
pnpm run test:host         # 仅 host 半身
pnpm run test:client       # 仅浏览器半身
pnpm run deadcode          # 死代码扫描
```

`scripts/selftest.mjs`（host 半身，**17 组**）覆盖：三个钩子的真实 payload 形状与返回契约、同名备用接口解析（含官方路由及其旧别名必须被排除）、**官方兜底默认关闭 / 显式开启 / 必须能再关掉**、落盘文件同步（catalog 三种 id 形态 / 渠道账号 / token-ledger）、渠道余额 RPC（owner Peer 与非 owner 403 的对照）、**路由准入围栏的正反例**、**有界内存**（turn 表上限 512、路由表上限 256）、**额度来源优先级（真实读取压过手填）**、**逐日趋势按天分桶且不并入跨天累计**、**余额预警阈值白名单（越界丢弃 / `0` 可关）**、HTTP 路由、契约审计三条、**死代码审计四条**（账号累加 / 解除冷却 / 失败回写 / reset）。

`scripts/client-test.mjs` 覆盖：ModuleLoader 入口契约、左侧栏两个图标与 `main` 面板的 **id↔key 配对**（少一边就是点了没反应，且完全静默）、图标必须带 `order`（没有会被宿主收进「更多」）、余额 chip 只注册在 `conversation.input.right` 且不碰 single 槽 `conversation.input.activity`、组件在最小 props 下不抛错、**路由 URL 不得带前导斜杠**（反代前缀或 `dsh-app://` 壳下会 404/跨源）。

全部离线运行，不启动宿主。CI 在 Node 22.19 与 24 上跑同一套（`.github/workflows/test.yml`）——因为零依赖，CI 里连 install 步骤都不需要。

> **测试哲学：每条关键断言都做反向对照。** 把修复改回坏代码，确认测试真的会红。这条规矩是被现实教出来的——我们曾写过一条**永远不会执行**的断言（`if (requested.length > 0)` 里的 `requested` 恒为空数组），于是「已锁定该缺陷」这句话整整骗了自己一轮。

## 常见问题

**Q：装了没反应？**
A：多半是没重启。宿主进程里跑的是旧代码。看日志有没有 `[ofm-quota] loaded build=`。

**Q：余额全是「未知」？**
A：先点「刷新余额」。如果仍未知，说明 `connection` 服务不可用——那是个真实降级，插件不会伪造数字。Cline 之类没配凭据的渠道会一直显示未知，这是对的。

**Q：为什么卡片不按模型显示额度？**
A：余额根本不在模型粒度上。同一渠道的几十个模型共享一份积分池，按模型重复画只会得到满屏「额度未知」。

**Q：自动切换没触发过？**
A：只有额度真的耗尽才会触发。如果 `switches: 0` 且 `failures: 0`，说明你还没撞上过额度墙。

**Q：它会偷偷联网吗？**
A：会联网，但不是偷偷的。启动 3 秒后它会主动打一次上游读余额（`bootstrap()`）。`settings.syncCatalog` 只能关掉清单同步，关不掉这个自举。想要零自动外联需要再加开关。

**Q：和 OFM 的自动更新冲突吗？**
A：如果你用包管理器（pnpm）装了本插件，本插件是独立包，与 OFM 各自的更新互不影响。

## 已知边界

- 只有渠道车道能**提前**读到余额；free / EAC 个人 / Kilo / aggregate 没有额度端点，只能靠失败反馈触发切换。
- 余额按**渠道账号**展示，不按模型。
- 真实读取到的余额压过用户手填值；手填只在读不到时兜底。
- 路由 `/api/ofm-quota` 自带信任围栏，因为它比内核 `/api` 更长、会先命中。

## 兼容性

| 组件 | 版本 |
|---|---|
| DSH | 内核 `0.2.1-rc.2` 上实测通过 |
| dsh-our-free-model | `2.5.8` 上实测通过 |
| Node.js | `^22.19.0 \|\| >=24.0.0` |

DSH 的插件 API 仍在快速演进（`0.1.x` / `0.2.x` 并存）。本插件对内核契约的依赖点都写在注释里并标了出处文件与行号，升级内核时按那些锚点检查。

## 免责声明

本插件是独立第三方作品，与 DeepSeek、Our Free Model 及各渠道提供方均无隶属关系。它只读取本机落盘文件并调用本机 DSH 进程内的 RPC，不上传任何数据到第三方服务器。

各渠道的免费额度由渠道方提供，其条款与可用性由渠道方决定。

## 许可

[MIT](./LICENSE)

## 致谢

- **[Our Free Model](https://github.com/Ebony-Vinyl/dsh-our-free-model)** — 本插件管理的渠道聚合层，也是本项目的存在理由。
- **dsh-better-sidebar** — 早期右侧栏卡片的形态参考（0.2.1 起改用左侧栏原生席位）。
- **dsh-my-guardian** — 原生 sidebarRightTabs + slots 写法的参考实现。
