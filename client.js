/**
 * dsh-ofm-quota — 浏览器半身。
 *
 * 注册三处 UI：
 *   1. 左侧栏两个图标（`sidebar.panellist` + 同名 `main` 面板）：「额度与积分」
 *      和「8788」。图标 id 必须与 main 的 key 字面一致 —— 宿主按同 id 把两者
 *      配对，少一边就是点了没反应。
 *   2. 「额度与积分」主面板：接口额度在上、积分在下同屏堆叠。用户的原话是
 *      「接口额度和积分其实是一件事」，所以这里刻意不再分段切换。
 *   3. 模型选择器右侧的余额 chip（`conversation.input.right`）：显示上一次请求
 *      实际走到的 provider 及其余额。
 *
 * 为什么不再用右侧栏 tab（0.2.0 曾这么做）：用户反馈右侧栏看不直观，且两者
 * 本是同一件事。`sidebar.right.pane.tab` 那条注册路径已整体退场。
 *
 * 手写 ModuleLoader bundle：无构建步骤，只 require 宿主已提供的 `react`。
 * 颜色全部走主题变量，深浅色切换不重画。
 */

window.__ModuleLoader__.load({
  id: 'dsh-ofm-quota',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const { createElement, useEffect, useMemo, useRef, useState } = require('react')

    /** 左侧栏面板身份。id 同时是 sidebar.panellist 的条目 id 与 main 的 key：
     *  宿主按「同 id 配对」把图标和面板连起来，两处必须字面一致。 */
    const PANEL_QUOTA = 'dsh-ofm-quota'
    /** 8788 工作台单独一个图标：它和积分不是一回事，混进一屏滚动会互相打架。 */
    const PANEL_WB = 'dsh-ofm-quota:8788'
    /** 余额 chip 的轮询间隔；与 credits status 的 15s 缓存对齐。 */
    const CHIP_POLL_MS = 15000
    const POLL_MS = 4000

    const t = (zh, en) => (locale().startsWith('en') ? en : zh)

    function locale() {
      try {
        const raw = document.documentElement?.lang || navigator.language || 'zh'
        return String(raw).toLowerCase()
      } catch {
        return 'zh'
      }
    }

    const STYLES = `
/* ── 局部度量 token ───────────────────────────────────────────
   只在本插件作用域里定义，不进宿主。gutter 决定一条流里所有块的左边缘，
   block/card 管纵向节奏，fs-* 是字号阶梯。值全部沿用改动前的实测值——
   这一步只把散落的同一个数收成一个名字，不改审美。 */
.ofmq-root, .ofmq-main {
  --ofmq-gutter:14px; --ofmq-block:16px; --ofmq-card:8px; --ofmq-hair:.5px;
  --ofmq-fs-value:22px; --ofmq-fs-amount:17px; --ofmq-fs-title:13px;
  --ofmq-fs-body:12px; --ofmq-fs-meta:11px; --ofmq-fs-badge:10px; }
.ofmq-root { display:flex; flex-direction:column; gap:6px; padding:6px 8px 12px;
  font:var(--dsw-font-s-14,13px/1.5 system-ui); color:var(--dsw-alias-label-primary,#ddd); }
.ofmq-head { display:flex; align-items:center; gap:6px; padding:2px 2px 4px; }
.ofmq-title { font-weight:600; flex:1; }
.ofmq-btn { border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.14));
  background:transparent; color:inherit; font:inherit; font-size:12px;
  padding:2px 8px; border-radius:6px; cursor:pointer; }
.ofmq-btn:hover { background:color-mix(in srgb, currentColor 8%, transparent); }
.ofmq-btn:disabled { opacity:.45; cursor:default; }
.ofmq-sum { display:flex; gap:6px; flex-wrap:wrap; padding:0; }
.ofmq-sum span { font-size:11px; opacity:.72; }
.ofmq-list { display:flex; flex-direction:column; gap:4px; }
/* 卡片行是读数，不是按钮：不加 hover 底色、不加过渡。上一版给每一行都挂了
   :hover 背景，鼠标扫过整列时一片片亮起来，暗示"点一下能进详情"——点下去
   什么都不会发生。悬停反馈只给真的有动作的东西（.ofmq-btn / .ofmq-fold-head）。 */
.ofmq-row { display:flex; flex-direction:column; gap:3px; padding:6px 8px; border-radius:8px;
  border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.10)); }
.ofmq-row-blocked { border-color:color-mix(in srgb, var(--dsw-alias-state-warn-primary,#e0a030) 45%, transparent); }
.ofmq-row-exhausted { border-color:color-mix(in srgb, var(--dsw-alias-state-error-primary,#e05252) 45%, transparent); }
/* 官方计费路由：压暗 + 虚线边，与免费车道一眼可分（它不是一条可用车道，
   出现在列表里只代表"有过调用记录"）。 */
.ofmq-row-official { opacity:.62; border-style:dashed; }
.ofmq-row-official .ofmq-lane { opacity:.85;
  border-color:color-mix(in srgb, var(--dsw-alias-state-warn-primary,#e0a030) 50%, transparent); }
/* 车道胶囊是带描边的盒子，baseline 对齐会把它往下拽一格；统一按中线对齐，
   模型名与车道号看起来才在同一条水平线上。 */
.ofmq-line1 { display:flex; align-items:center; gap:6px; }
.ofmq-model { font-weight:600; font-size:12px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; flex:1; }
.ofmq-lane { font-size:10px; padding:0 5px; border-radius:4px; opacity:.75;
  border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.12)); }
.ofmq-line2 { display:flex; align-items:center; gap:6px; font-size:11px; opacity:.75; }
/* 卡片的答案位：剩余多少。它是这张卡上最重要的字，所以给独立一行、17px/600，
   而不是继续塞在 line2 里当 11px + opacity .75 的注脚——之前「剩余 12.4k」
   和「12 个模型」同字号同灰度，读的人得先分辨哪个是结论。 */
.ofmq-amount { display:flex; align-items:baseline; gap:4px; line-height:24px;
  font-size:var(--ofmq-fs-amount,17px); font-weight:600; font-variant-numeric:tabular-nums; }
.ofmq-amount small { font-size:var(--ofmq-fs-meta,11px); font-weight:500; opacity:.68; }
.ofmq-amount small.zero { color:var(--dsw-alias-state-error-primary,#e05252); opacity:1; }
.ofmq-amount-na { font-size:var(--ofmq-fs-meta,11px); font-weight:500; opacity:.55; }
/* 11px：先前 10.5px 是半像素字号，在 Windows 的 96/120/144 dpi 下都会被
   亚像素舍入，同一段等宽文字在不同缩放下粗细不一。 */
.ofmq-prov { font-family:var(--dsw-font-mono,ui-monospace); font-size:11px; }
.ofmq-bar { flex:1; height:4px; border-radius:999px; overflow:hidden;
  background:color-mix(in srgb, currentColor 12%, transparent); }
.ofmq-bar-fill { height:100%; border-radius:999px; transition:width 240ms ease;
  background:var(--dsw-alias-state-success-primary,#4caf72); }
.ofmq-bar-fill.low { background:var(--dsw-alias-state-warn-primary,#e0a030); }
.ofmq-bar-fill.gone { background:var(--dsw-alias-state-error-primary,#e05252); }
.ofmq-empty { padding:16px 8px; text-align:center; font-size:12px; opacity:.6; line-height:1.7; }
.ofmq-section { font-size:11px; opacity:.6; padding:6px 2px 0; letter-spacing:.02em; }
/* 数据新鲜度：额度必须能自证「什么时候读到的」，否则「实时」只是口号。
   恒为两条（清单时间 / 余额时间），所以用两列定宽网格；flex-wrap 会让它
   有时 1 行有时 2 行，下面所有内容跟着上下跳。 */
.ofmq-fresh { display:grid; grid-template-columns:max-content max-content;
  justify-content:start; gap:2px 14px; padding:0;
  font-size:var(--ofmq-fs-meta,11px); opacity:.62; font-variant-numeric:tabular-nums; }
.ofmq-fresh-stale { color:var(--dsw-alias-state-warn-primary,#e0a030); opacity:1; }
/* 余额预警：一条顶在最上面的窄带，不抢余额卡片的注意力，但躲不开。 */
.ofmq-warn { display:flex; flex-wrap:wrap; align-items:center; gap:6px 10px;
  padding:6px 10px; border-radius:8px; font-size:11px; line-height:1.4;
  border:.5px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary,#e0a030) 55%, transparent);
  background:color-mix(in srgb, var(--dsw-alias-state-warn-primary,#e0a030) 14%, transparent);
  color:var(--dsw-alias-state-warn-primary,#e0a030); font-variant-numeric:tabular-nums; }
.ofmq-warn-tag { font-weight:600; }
/* 逐日柱状：条高按当窗口峰值归一，最小 3% 保证「有 0 之外的极小值」也看得见。 */
.ofmq-spark { display:flex; align-items:flex-end; gap:2px; height:46px; padding:2px 0 0; }
.ofmq-spark-bar { flex:1 1 0; display:flex; align-items:flex-end; height:100%; min-width:0; }
.ofmq-spark-bar i { display:block; width:100%; border-radius:2px 2px 0 0;
  background:color-mix(in srgb, var(--dsw-alias-brand-primary,#4f6ef7) 75%, transparent); }
.ofmq-spark-bar:hover i { background:var(--dsw-alias-brand-primary,#4f6ef7); }
.ofmq-spark-axis { display:flex; justify-content:space-between; gap:6px;
  font-size:var(--ofmq-fs-badge,10px); opacity:.45; padding:0;
  font-variant-numeric:tabular-nums; }
.ofmq-err { font-size:11px; opacity:.7; color:var(--dsw-alias-state-error-primary,#e05252); }
.ofmq-kv { display:flex; justify-content:space-between; gap:8px; font-size:11px; opacity:.75; }
/* 自动切换开关与工具栏里的按钮同族；accent 用品牌色，状态绿留给状态 */
.ofmq-switch { display:flex; align-items:center; gap:6px; font-size:11px; opacity:.85; }
.ofmq-switch input { accent-color:var(--dsw-alias-brand-primary,#4f6ef7); }

/* ── 左侧栏 main 面板 ───────────────────────────────────────────
   主区整页，**一条滚动流**：页头工具栏 → 总额度卡 → 三组来源 → 两个折叠组。
   版面只有一个主人（QuotaPanel）；积分半身只交出数据与部件，不再自己画一屏。 */
.ofmq-main { display:flex; flex-direction:column; height:100%; min-height:0;
  padding:0 var(--ofmq-gutter,14px) 16px;
  overflow-y:auto; overflow-x:hidden; overscroll-behavior:contain; }
.ofmq-main-sec { display:flex; flex-direction:column; min-width:0; }
.ofmq-main-sec-quota { flex:0 0 auto; }
/* 一条流只有一个左边缘：gutter 提到 .ofmq-main 上，下面每块的左右内距归零。
   卡片内部的 12/14px 是"卡内的呼吸"，不是"块的缩进"，保留不动。 */
/* 右栏时代 .ofmq-root 自带 6/8px 内距；进主区后横向交还给 gutter，
   纵向交给 gap——否则"块 padding + 容器 gap"会叠成五种间距。 */
.ofmq-main .ofmq-root { padding:0; gap:var(--ofmq-block,16px); }
.ofmq-main .ofmq-head { display:flex; align-items:center; gap:4px 8px;
  flex-wrap:wrap; flex:0 0 auto; padding:14px 0 0; }
.ofmq-main .ofmq-head .ofmq-title { font-size:13px; font-weight:600; flex:1; }
/* 页头工具栏：刷新 / 领取积分 / 自动切换三个动作靠右上，一屏只有一处入口 */
.ofmq-toolbar { display:flex; align-items:center; gap:6px; flex-wrap:wrap; }
.ofmq-main .ofmq-btn { padding:5px 10px; line-height:18px;
  font-size:var(--ofmq-fs-body,12px); border-radius:var(--dsw-radius-sm,8px); }
.ofmq-main .ofmq-row,
.ofmq-main .crh-row { padding:12px 14px; gap:6px;
  border-radius:var(--dsw-radius-md,12px);
  border:.5px solid var(--dsw-alias-settings-card-stroke,var(--dsw-alias-border-l2,rgba(255,255,255,.12)));
  background:var(--dsw-alias-settings-card-fill,transparent); }
.ofmq-main .ofmq-row-flat, .ofmq-main .crh-row.flat { padding:10px 14px; }
.ofmq-main .ofmq-list { gap:var(--ofmq-card,8px); padding:0; }
.ofmq-main .ofmq-section,
.ofmq-main .crh-sec-head { font-size:12px; font-weight:600; opacity:1;
  color:var(--dsw-alias-label-secondary); letter-spacing:.02em; padding:4px 0 0; }
.ofmq-main .ofmq-empty,
.ofmq-main .crh-empty { padding:20px 0; }

/* ── 总额度卡 ──────────────────────────────────────────────────
   先回答「一共还剩多少」，再用小字交代这笔钱是哪几个来源凑的。WB Proxy 与
   Our Free Model 是两套完全不同的账户体系，混成一个数以后就分不清该去哪领。 */
.ofmq-total { display:flex; flex-direction:column; gap:2px; min-width:0;
  padding:12px 14px; border-radius:var(--dsw-radius-md,12px);
  border:.5px solid var(--dsw-alias-settings-card-stroke,var(--dsw-alias-border-l2,rgba(127,127,127,.18)));
  background:var(--dsw-alias-settings-card-fill,rgba(127,127,127,.06)); }
.ofmq-total-label { font-size:11px; color:var(--dsw-alias-label-secondary);
  letter-spacing:.02em; }
.ofmq-total-num { display:flex; align-items:baseline; gap:4px;
  font-size:var(--ofmq-fs-value,22px); font-weight:600; line-height:1.2;
  font-variant-numeric:tabular-nums; }
.ofmq-total-num small { font-size:var(--ofmq-fs-meta,11px); font-weight:400; opacity:.68; }
.ofmq-total-src { font-size:var(--ofmq-fs-meta,11px);
  color:var(--dsw-alias-label-secondary); font-variant-numeric:tabular-nums; }
.ofmq-total-meta { font-size:var(--ofmq-fs-meta,11px); opacity:.62;
  font-variant-numeric:tabular-nums; }
/* 来源核对结果：谁回答了「提供了哪些接口」，这一轮又清掉了几条。 */
.ofmq-total-note { font-size:var(--ofmq-fs-meta,11px); opacity:.55;
  font-variant-numeric:tabular-nums; }

/* ── 按来源分组的标题 ────────────────────────────────────────── */
.ofmq-group { display:flex; flex-direction:column; gap:var(--ofmq-card,8px); min-width:0; }
.ofmq-group-head { display:flex; align-items:baseline; gap:8px; }
.ofmq-group-title { font-size:var(--ofmq-fs-title,13px); font-weight:600; }
.ofmq-group-note { font-size:var(--ofmq-fs-meta,11px); opacity:.6;
  font-variant-numeric:tabular-nums; }
/* 这个来源声明提供的接口名。一个来源一组，组里先看到「我提供哪些」再去谈额度。 */
.ofmq-source-models { font-size:var(--ofmq-fs-meta,11px); opacity:.5;
  line-height:1.5; word-break:break-all; }
.ofmq-source-more { opacity:.8; }
/* 失效渠道里第二个及以后的来源，与自己上一组隔开，避免读成一整块。 */
.ofmq-dead-item { margin-top:var(--ofmq-block,16px); }

/* 领取/刷新的结果可能多行（每个账户一行），保留换行 */
.ofmq-toast { font-size:var(--ofmq-fs-meta,11px); white-space:pre-line; opacity:.85; }
.ofmq-toast-err { color:var(--dsw-alias-state-error-primary,#e05252); opacity:1; }


/* ── 折叠组：低频内容收进来，首屏只留总额度卡和三个来源组 ─────── */
.ofmq-fold { display:flex; flex-direction:column; min-width:0; }
/* 折叠头是 <button>：键盘能 Tab 到、Enter/Space 能开合，aria-expanded 让读屏
   知道现在开着还是关着。它对外仍是一行小节标题，所以按钮外观全部抹掉。 */
.ofmq-fold-head { appearance:none; -webkit-appearance:none; width:100%; text-align:left;
  font:inherit; color:inherit; background:none; border:0;
  cursor:pointer; user-select:none; display:flex; align-items:center; gap:6px; }
.ofmq-fold-head:hover { opacity:.82; }
.ofmq-fold-head:focus-visible { outline:2px solid var(--dsw-alias-brand-primary,#4f6ef7);
  outline-offset:1px; border-radius:var(--dsw-radius-xs,4px); }
.ofmq-fold-caret { width:10px; font-size:10px; opacity:.7; }
.ofmq-fold-count { margin-left:auto; font-weight:400; opacity:.6;
  font-variant-numeric:tabular-nums; }
.ofmq-fold-body { display:flex; flex-direction:column; gap:var(--ofmq-card,8px);
  padding:0; }
/* 47 行明细自己滚，不靠折叠组把整页顶长 */
.ofmq-folds-scroll { display:flex; flex-direction:column; gap:6px; max-height:44vh;
  overflow-y:auto; overscroll-behavior:contain; padding-right:2px; }
.ofmq-block { display:flex; flex-direction:column; gap:6px; min-width:0; }
.ofmq-sub { font-size:var(--ofmq-fs-meta,11px); font-weight:600; opacity:.66;
  padding:0; }
/* 搜索框借了 .ofmq-btn 的描边与内边距，但它是输入框：光标必须是 I 型，
   悬停也不给按钮底色——否则「点一下会执行什么」是假承诺。 */
.ofmq-search { width:100%; text-align:left; padding:4px 8px; cursor:text; }
.ofmq-search:hover { background:transparent; }

/* WB Proxy 看板：整页 iframe，撑满剩下的高度。
   它是独立一页（不在 .ofmq-main 里），左右留白与顶部间距得自己给——否则
   iframe 紧贴侧栏边框，和隔壁「额度与积分」页的左边缘对不齐。 */
.ofmq-main-wb { flex:1 1 auto; display:flex; flex-direction:column; height:100%;
  min-height:0; box-sizing:border-box; padding:14px var(--ofmq-gutter,14px) 12px; }
.ofmq-main-wb .crh-wbframe { flex:1 1 auto; min-height:0; gap:0; }
.ofmq-main-wb .crh-wbframe-el { flex:1 1 0; height:auto; min-height:0;
  border:0; border-radius:0; }
.ofmq-main-wb .crh-wbframe-foot { flex:0 0 auto; padding:4px 12px 6px; }

/* ── 模型选择器旁的实时余额 chip ───────────────────────────────
   尺寸刻意与 composer 里其它紧凑控件齐平（22px 高、11px 字）。不设 pointer
   cursor：它只是读数，不是按钮——点它没有任何事会发生，别给假承诺。 */
.ofmq-chip { display:inline-flex; align-items:center; gap:5px; max-width:200px; height:22px;
  padding:0 8px; border-radius:999px; border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.14));
  background:transparent; color:inherit; font-size:11px; line-height:1; white-space:nowrap;
  cursor:default; user-select:none; }
.ofmq-chip-prov { min-width:0; overflow:hidden; text-overflow:ellipsis; opacity:.85; }
.ofmq-chip-num { flex:0 0 auto; font-variant-numeric:tabular-nums; font-weight:600; }
.ofmq-chip.low { border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#e0a030) 55%,transparent);
  color:var(--dsw-alias-state-warn-primary,#e0a030); }
.ofmq-chip.dead { opacity:.55; }
`

    /* ── 数据 ────────────────────────────────────────────────── */

    /**
     * 把插件自己的 host 路由解析成页面可 fetch 的绝对 URL。
     *
     * **绝不能用前导斜杠**（`fetch('/api/ofm-quota/...')`）。那会把自己钉死在
     * ORIGIN ROOT，两种部署下都坏：
     *   - 反代目录前缀（`https://host/proxy/3080/`）下直接 404；
     *   - Electron 壳的页面是 `dsh-app://app/`，壳的 protocol.handle 只把
     *     「相对 base 的路径」转发给 Host。
     * HTTP 必须走「页面 base」（`document.baseURI`）；用 `new URL(path,
     * document.baseURI)` 即可，剥前导斜杠由这里的写法保证。
     * 参考实现：dsh-better-sidebar 的 src/client/host-route-url.ts:46-70。
     */
    function routeUrl(pathname) {
      const relative = `api/ofm-quota/${String(pathname).replace(/^\/+/, '')}`
      try {
        const base = document.baseURI
        if (typeof base === 'string' && base !== '') return new URL(relative, base).toString()
      } catch { /* 拿不到 baseURI 时退回相对路径 */ }
      return relative
    }

    async function getJson(pathname) {
      const response = await fetch(routeUrl(pathname), {
        headers: { accept: 'application/json' },
        credentials: 'same-origin',
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.json()
    }

    async function postJson(pathname, body) {
      const response = await fetch(routeUrl(pathname), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(body ?? {}),
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.json()
    }

    /** 单例轮询器：多个 tab 实例共享一条定时器，可见性取并集。 */
    function useQuotaStatus(visible) {
      const [state, setState] = useState({ status: null, error: '', loading: true })
      const mounted = useRef(true)
      // 「刷新」按钮要和积分半身共用一个动作：它调 reload 让 ofm 侧立刻重取，
      // 不必等下一轮 4 秒轮询。ref 里存的是当前轮次里那个 tick 闭包。
      const pullRef = useRef(null)
      useEffect(() => () => { mounted.current = false }, [])
      useEffect(() => {
        if (!visible) return undefined
        let cancelled = false
        let timer = null
        const tick = async () => {
          // 手动 reload 会和自动轮询撞一起：先清掉已排的那一轮，避免两条链并行各自排期。
          if (timer !== null) {
            clearTimeout(timer)
            timer = null
          }
          try {
            const status = await getJson('status')
            if (!cancelled && mounted.current) setState({ status, error: '', loading: false })
          } catch (error) {
            if (!cancelled && mounted.current) {
              setState(previous => ({ ...previous, error: error.message ?? String(error), loading: false }))
            }
          } finally {
            if (!cancelled) timer = setTimeout(tick, POLL_MS)
          }
        }
        pullRef.current = tick
        void tick()
        return () => {
          cancelled = true
          pullRef.current = null
          if (timer !== null) clearTimeout(timer)
        }
      }, [visible])
      return {
        ...state,
        reload: () => {
          if (pullRef.current !== null) void pullRef.current()
        },
      }
    }

    /* ── 展示 ────────────────────────────────────────────────── */

    const UNIT_LABEL = {
      credits: () => t('积分', 'credits'),
      requests: () => t('请求', 'requests'),
      token: () => t('token', 'tokens'),
      unknown: () => '',
    }

    function unitLabel(unit) {
      const fn = UNIT_LABEL[unit]
      return fn === undefined ? String(unit ?? '') : fn()
    }

    function formatNumber(value) {
      const n = Number(value) || 0
      if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
      if (n >= 10_000) return `${(n / 1000).toFixed(1)}k`
      return String(Math.round(n))
    }

    function formatTokens(row) {
      const total = (row.input ?? 0) + (row.output ?? 0)
      if (total === 0) return t('尚无消耗', 'no usage yet')
      return `${t('入', 'in')} ${formatNumber(row.input)} / ${t('出', 'out')} ${formatNumber(row.output)}`
    }

    function relativeTime(at) {
      if (!at) return ''
      const diff = Date.now() - at
      if (diff < 60_000) return t('刚刚', 'just now')
      if (diff < 3600_000) return `${Math.round(diff / 60_000)} ${t('分钟前', 'min ago')}`
      if (diff < 86400_000) return `${Math.round(diff / 3600_000)} ${t('小时前', 'h ago')}`
      return `${Math.round(diff / 86400_000)} ${t('天前', 'd ago')}`
    }

    /**
     * 首屏三块指标的唯一计算入口。抽成纯函数是为了能单独断言——
     * 「什么时候才允许把余额加起来」这件事写错，面板就会显示一个谁也没见过的
     * 数字：上游多数渠道只回剩余不回总额，单位还可能是 credits / 次数 / 未知。
     * 规则：**每个渠道都给出了数值、且单位一致**才求和，否则退回渠道数。
     */
    function summarizeKpi(status) {
      const channels = Array.isArray(status?.channels) ? status.channels : []
      const values = channels.map(card => (typeof card.remaining === 'number' ? card.remaining : null))
      const summable = values.length > 0 && values.every(value => value !== null)
      const units = [...new Set(channels
        .map(card => String(card.unit ?? ''))
        .filter(unit => unit !== '' && unit !== 'unknown'))]
      const times = channels.map(card => Number(card.refreshedAt) || 0).filter(at => at > 0)
      const balanceAt = times.length > 0 ? Math.max(...times) : 0
      const daily = Array.isArray(status?.daily) ? status.daily : []
      const today = daily.length > 0 ? Number(daily[daily.length - 1].requests) || 0 : 0
      return {
        channelCount: channels.length,
        usable: channels.filter(card => card.enabled !== false).length,
        canSum: summable && units.length <= 1,
        total: summable ? values.reduce((sum, value) => sum + value, 0) : 0,
        unit: units.length === 1 ? units[0] : '',
        endpoints: Number(status?.totals?.endpoints) || 0,
        // 「声明」是来源自己列的清单，「痕迹」是本机调用留下的。两者之和才是
        // 索引里的条目数——但面对面报数时只该报前者。
        declared: Number(status?.totals?.declared) || 0,
        undeclared: Number(status?.totals?.undeclared) || 0,
        known: Number(status?.totals?.known) || 0,
        todayRequests: daily.length > 0 ? today : (Number(status?.totals?.calls) || 0),
        failures: Array.isArray(status?.failures) ? status.failures.length : 0,
        blocked: Number(status?.totals?.blocked) || 0,
        balanceAt,
        balanceStale: balanceAt > 0 && Date.now() - balanceAt > 5 * 60 * 1000,
      }
    }

    /**
     * 一个已登录渠道的卡片：**余额是这个渠道/账号的属性，不是模型的属性**。
     *
     * 同一渠道下的几十个模型共享一份积分池，所以这里只画一张卡（可展开看
     * 每个账号），而不是为每个模型重复同一个数字——那正是上一版满屏
     * 「额度未知」的来源：额度本来就不在模型粒度上。
     */
    function ChannelCard({ card }) {
      const [open, setOpen] = useState(false)
      const known = card.quotaKnown === true
      // 官方路由（`deepseek-account`，按量计费）与免费车道是两套计费体系。它出现在
      // 列表里只因为「有过调用记录」，**不是一条可用车道**，所以视觉上必须可区分：
      // 灰底 + 明确徽标，否则用户会以为它也是免费额度的一部分。
      const official = card.official === true
      // 不画进度条：上游只给「剩余」，不给「总额」，任何比例都是编造的。
      // 之前用 0.5/0.7 常量填宽度，纯粹是假象（死代码审计 M-13）。
      const rowClass = official
        ? 'ofmq-row ofmq-row-official'
        : !known
          ? 'ofmq-row'
          : card.remaining <= 0 ? 'ofmq-row ofmq-row-exhausted' : 'ofmq-row'
      const accountLine = card.accountCount > 1
        ? `${card.accountCount} ${t('个账号', 'accounts')}`
        : (card.rows?.[0]?.nickname || t('1 个账号', '1 account'))
      return createElement('div', { className: rowClass },
        createElement('div', { className: 'ofmq-line1' },
          createElement('span', { className: 'ofmq-model' }, card.displayName || card.provider),
          official
            ? createElement('span', { className: 'ofmq-lane' }, t('官方 · 计费', 'official · billed'))
            : null,
          createElement('span', { className: 'ofmq-lane' }, accountLine),
          card.enabled === false
            ? createElement('span', { className: 'ofmq-lane', style: { opacity: 0.55 } }, t('已停用', 'disabled'))
            : null,
          // 凭证过期与「停用」是两件事：账号还 enabled，只是凭证早就到期了。
          // 之前面板只看 enabled，于是三个 187 小时前就过期的 CodeArts 账号
          // 一直被画成可用渠道。这里把过期说清楚，别让人以为它还能用。
          card.expiredAccounts > 0
            ? createElement('span', { className: 'ofmq-lane', style: { opacity: 0.55 } },
                card.liveAccounts > 0
                  ? t(`${card.expiredAccounts} 个账号凭证已过期`, `${card.expiredAccounts} expired`)
                  : t('凭证已过期 · 需重新登录', 'credentials expired — sign in again'))
            : null,
        ),
        // 答案位：还剩多少。三种状态都占这一行（数值 / 整行提示），卡片高度
        // 才不随数据状态跳。官方路由没有免费额度，所以不画数字只画一句说明。
        createElement('div', { className: 'ofmq-amount' },
          official
            ? createElement('span', { className: 'ofmq-amount-na' }, t('不参与额度检测', 'not quota-tracked'))
            : known
              ? [
                  createElement('span', null, formatNumber(card.remaining)),
                  createElement('small', { className: card.remaining > 0 ? '' : 'zero' },
                    card.remaining > 0
                      ? unitLabel(card.unit)
                      : `${unitLabel(card.unit)} · ${t('已用尽', 'exhausted')}`),
                ]
              : createElement('span', { className: 'ofmq-amount-na' }, t('取不到', 'unavailable')),
        ),
        createElement('div', { className: 'ofmq-line2' },
          // 「为什么是取不到」保留一行原因，否则卡上只剩一个「—」等于没说。
          official || known
            ? null
            : createElement('span', { className: 'ofmq-err' },
                card.refreshedAt === 0
                  ? t('余额未读取 · 见「兜底、刷新与切换」', 'not read yet · see fallback group')
                  : t('取不到（最近一次读取失败）', 'unavailable (last read failed)')),
          createElement('span', null, `${card.models} ${t('个模型', 'models')}`),
        ),
        createElement('div', { className: 'ofmq-kv' },
          createElement('span', null,
            card.refreshedAt ? `${t('刷新于', 'read')} ${relativeTime(card.refreshedAt)}` : ''),
          createElement('span', null,
            card.rows?.length > 1 || (card.packages?.length ?? 0) > 0
              ? createElement('button', {
                  className: 'ofmq-btn',
                  style: { padding: '0 6px', fontSize: '10.5px' },
                  onClick: () => setOpen(value => !value),
                }, open ? t('收起', 'hide') : t('明细', 'details'))
              : ''),
        ),
        // 明细：每个账号一行余额 + 积分包明细。
        open
          ? createElement('div', null,
              (card.rows ?? []).map((row, index) =>
                createElement('div', { key: `${row.accountId}:${index}`, className: 'ofmq-kv' },
                  createElement('span', null, row.nickname || row.accountId || t('账号', 'account')),
                  createElement('span', null, typeof row.remaining === 'number'
                    ? `${formatNumber(row.remaining)} ${unitLabel(row.unit)}`
                    : (row.error || t('未知', 'unknown'))),
                )),
              (card.packages ?? []).map((item, index) =>
                createElement('div', { key: `pkg:${index}`, className: 'ofmq-kv', style: { opacity: 0.7 } },
                  createElement('span', null, item.name || t('积分包', 'package')),
                  createElement('span', null, `${formatNumber(item.remaining)} / ${formatNumber(item.total)}`),
                )),
              card.expiresAt
                ? createElement('div', { className: 'ofmq-kv', style: { opacity: 0.7 } },
                    createElement('span', null, t('凭据过期', 'credential expires')),
                    createElement('span', null, new Date(card.expiresAt).toLocaleString()))
                : null,
            )
          : null,
      )
    }

    function QuotaRow({ row }) {
      // 「额度已知」的唯一依据是后端给的 quotaKnown 标志，不看 total > 0。
      // 用 total>0 判定会把「余额真的是 0」显示成「额度未知」——那正好是
      // 用户最需要看见的状态（死代码审计 H-5）。
      const known = row.quotaKnown === true
      const totalUnknown = row.quotaTotalUnknown === true || !(row.quotaTotal > 0)
      // 总额未知时只画「剩余」文字，不画进度条（画比例需要总额）。
      const ratio = known && !totalUnknown
        ? Math.max(0, Math.min(1, row.quotaRemaining / row.quotaTotal))
        : 0
      const fillClass = !known ? '' : (row.quotaRemaining <= 0 ? 'gone' : ratio <= 0.2 ? 'low' : '')
      const rowClass = row.blocked
        ? 'ofmq-row ofmq-row-blocked'
        : (known && row.quotaRemaining <= 0 ? 'ofmq-row ofmq-row-exhausted' : 'ofmq-row')
      const account = row.account
      return createElement('div', { className: rowClass, title: row.lastError || undefined },
        createElement('div', { className: 'ofmq-line1' },
          createElement('span', { className: 'ofmq-model' }, row.name || row.model),
          row.lane ? createElement('span', { className: 'ofmq-lane' }, row.lane) : null,
          account !== null && account !== undefined && account.enabled === false
            ? createElement('span', { className: 'ofmq-lane', style: { opacity: 0.55 } }, t('已停用', 'disabled'))
            : null,
        ),
        createElement('div', { className: 'ofmq-line2' },
          createElement('span', { className: 'ofmq-prov' }, row.provider),
          known
            ? createElement('span', null, totalUnknown
                ? `${t('剩余', 'left')} ${formatNumber(row.quotaRemaining)} ${unitLabel(row.unit)}`
                : `剩余 ${formatNumber(row.quotaRemaining)} / ${formatNumber(row.quotaTotal)} ${unitLabel(row.unit)}`)
            // 未知不再含糊成「额度未知」：要么从没读到，要么上次读失败，两种都
            // 必须一眼看出是「取不到」——安静地显示一个 0 是最坏的做法。
            : createElement('span', { className: 'ofmq-err' }, t('取不到', 'unavailable')),
          row.quotaSource === 'manual'
            ? createElement('span', { className: 'ofmq-lane' }, t('手填', 'manual'))
            : null,
        ),
        known && row.quotaAt > 0
          ? createElement('div', { className: 'ofmq-kv' },
              createElement('span', null, t('额度读取于', 'quota read')),
              createElement('span', null, relativeTime(row.quotaAt)))
          : null,
        known && !totalUnknown
          ? createElement('div', { className: 'ofmq-bar' },
              createElement('div', { className: `ofmq-bar-fill ${fillClass}`, style: { width: `${Math.round(ratio * 100)}%` } }))
          : null,
        createElement('div', { className: 'ofmq-kv' },
          createElement('span', null, formatTokens(row)),
          createElement('span', null,
            row.blocked && row.blockedUntil
              ? `${t('冷却至', 'cooling until')} ${new Date(row.blockedUntil).toLocaleTimeString()}`
              : (row.lastUsedAt ? relativeTime(row.lastUsedAt) : '')),
        ),
        // 渠道账号：本机登录状态与昵称，便于判断「这个接口到底还通不通」。
        account !== null && account !== undefined
          ? createElement('div', { className: 'ofmq-kv' },
              createElement('span', null,
                `${t('账号', 'account')} ${account.count}${account.nickname ? ` · ${account.nickname}` : ''}`),
              createElement('span', null,
                account.expiresAt ? t('凭据过期', 'expires') + ' ' + relativeTime(account.expiresAt) : ''),
            )
          : null,
        row.lastError
          ? createElement('div', { className: 'ofmq-err' }, row.lastError.slice(0, 120))
          : null,
      )
    }

    function QuotaPanel({ visible }) {
      const { status, error, loading, reload } = useQuotaStatus(visible)
      // 积分半身只交数据、不交版面：一屏只能有一个主人。它原先自带标题、合计额度、
      // 刷新按钮和三段列表，和这边的面板各画一遍同样的东西——可用余量出现两次、
      // 刷新按钮出现两次、「Our Free Model」的标题落在它自己渠道的下面。
      const credits = creditsClient.useCreditsStatus()
      const { WbAccount, Providers } = creditsClient.parts
      const [busy, setBusy] = useState('')
      const [notice, setNotice] = useState('')
      const [filter, setFilter] = useState('')
      // 首屏只留「总额度 + 三组来源」；低频的两块（用量趋势、多车道切换）收进折叠。
      const [showUsage, setShowUsage] = useState(false)
      const [showLanes, setShowLanes] = useState(false)
      // 「来源没声明、只在本机留下调用痕迹」的接口单独收着，默认不展开。
      const [showTraces, setShowTraces] = useState(false)
      // 凭证全过期的渠道也收起来：它不该占着主视图装成可用渠道，但也不能从
      // 页面上消失——用户得能看见「它为什么没了」。
      const [showDead, setShowDead] = useState(false)

      const rows = useMemo(() => {
        const all = Array.isArray(status?.endpoints) ? status.endpoints : []
        const needle = filter.trim().toLowerCase()
        const filtered = needle === '' ? all : all.filter(row =>
          String(row.model).toLowerCase().includes(needle)
          || String(row.provider).toLowerCase().includes(needle)
          || String(row.name ?? '').toLowerCase().includes(needle))
        // 有额度的排前面，冷却中的沉底。
        return filtered.slice().sort((a, b) => {
          if (a.blocked !== b.blocked) return a.blocked ? 1 : -1
          const ka = a.quotaKnown ? a.quotaRemaining / Math.max(1, a.quotaTotal) : 2
          const kb = b.quotaKnown ? b.quotaRemaining / Math.max(1, b.quotaTotal) : 2
          if (ka !== kb) return kb - ka
          return String(a.model).localeCompare(String(b.model))
        })
      }, [status, filter])

      /**
       * 「来源提供什么接口就显示什么接口」。
       *
       * 主清单只放 `declared === true` 的条目——那些是被 OFM catalog.json 或
       * WB Proxy /v1/models 明确列出来的。剩下的是历史调用痕迹：本机确实打过它，
       * 但没有任何来源在声明它（codearts 就是典型：3 个账号 187 小时前就过期，
       * 上游清单里根本没有它，账本里却还留着 576 次调用）。
       *
       * 这些痕迹不该消失——它们是「这个接口曾经能用」的证据，也是排查时的线索——
       * 但也不该冒充「现在可用的接口」。所以收进单独的折叠组，默认关闭。
       */
      const declaredRows = useMemo(() => rows.filter(row => row.declared === true), [rows])
      const undeclaredRows = useMemo(() => rows.filter(row => row.declared !== true), [rows])

      const run = async (name, fn) => {
        setBusy(name)
        setNotice('')
        try {
          const result = await fn()
          setNotice(typeof result === 'string' ? result : t('完成', 'done'))
        } catch (error) {
          setNotice(`${t('失败', 'failed')}: ${error.message ?? error}`)
        } finally {
          setBusy('')
        }
      }

      // 标题行右侧是工具栏：刷新 / 领取积分 / 自动切换。这三个动作此前分居三处
      // （标题行两个、积分段头部两个、底部折叠组一个），同一件事「把数拿新」
      // 要记住三个位置。
      const busyAll = busy !== '' || credits.busy === true || credits.claiming === true
      const head = createElement('div', { className: 'ofmq-head' },
        createElement('span', { className: 'ofmq-title' }, t('额度与积分', 'Quotas & credits')),
        createElement('div', { className: 'ofmq-toolbar' },
          createElement('button', {
            className: 'ofmq-btn',
            disabled: busyAll,
            title: t('重读接口清单、渠道余额与积分', 'Reload endpoints, balances and credits'),
            onClick: () => run('refresh', async () => {
              await postJson('sync')
              const r = await postJson('balances')
              reload()
              void credits.refresh()
              if (!r.ok) {
                const first = Array.isArray(r.results) ? r.results.find(item => item.ok !== true) : null
                return t(`余额读取失败：${first?.reason ?? '未知'}`, `balance read failed: ${first?.reason ?? 'unknown'}`)
              }
              const okRows = (r.results ?? []).filter(item => item.ok === true)
              return t(`已刷新 · ${okRows.length} 个渠道`, `refreshed · ${okRows.length} channels`)
            }),
          }, busy === 'refresh' ? '…' : t('刷新', 'Refresh')),
          createElement('button', {
            className: 'ofmq-btn',
            disabled: busyAll || credits.checkinReady !== true,
            title: t('把可领取的积分一次领完', 'Claim every available credit'),
            onClick: () => { void credits.claim() },
          }, credits.claiming === true
            ? '…'
            : (credits.checkinReady === true ? t('领取积分', 'Claim') : t('已领完', 'Claimed'))),
          createElement('label', {
            className: 'ofmq-switch',
            title: t('余额耗尽自动换接口（同名模型的其他接口优先）', 'Auto-switch on exhaustion (same model, other endpoint first)'),
          },
            createElement('input', {
              type: 'checkbox',
              disabled: busy === 'toggle',
              checked: status !== null && status.autoSwitch === true,
              onChange: event => run('toggle', async () => {
                const r = await postJson('settings', { autoSwitch: event.target.checked })
                return r.ok ? '' : t('保存失败', 'save failed')
              }),
            }),
            t('自动切换', 'auto'),
          ),
        ),
      )

      // 总额度卡：先回答「一共还剩多少」，再用小字交代这笔钱是哪几个来源凑的。
      // 来源分开写而不是只给一个总数字——WB Proxy 与 Our Free Model 是两套完全
      // 不同的账户体系，混成一个数以后就分不清该去哪边领了。
      const channelCards = Array.isArray(status?.channels) ? status.channels : []
      /**
       * 渠道卡分两摞：账号里还有没过期的凭证 → 可用；全部过期 → 失效。
       * 判据是后端算好的 `enabled`（`liveAccounts > 0`），前端不重复推导，
       * 否则两处判断一漂移就会互相矛盾。失效的不是删掉——codearts 三个账号
       * 2026-10-27 就过期了，页面上得留着它、写明原因，用户才知道该去重新登录
       * 而不是以为插件坏了。
       */
      const liveCards = channelCards.filter(card => card.enabled !== false)
      const deadCards = channelCards.filter(card => card.enabled === false)
      const kpiData = summarizeKpi(status)
      const asNum = value => (typeof value === 'number' ? value : null)
      const totalRemain = asNum(credits.totals?.remain)
      const totalSources = []
      const wbRemain = asNum(credits.totals?.wb)
      const ofmRemain = asNum(credits.totals?.ofm)
      if (wbRemain !== null && wbRemain > 0) totalSources.push(`WB Proxy ${formatNumber(wbRemain)}`)
      if (ofmRemain !== null && ofmRemain > 0) totalSources.push(`OFM ${formatNumber(ofmRemain)}`)
      // 本次「按来源核对清单」的结果：每个源自报提供了多少个接口、删掉了几条。
      // 探测失败的源必须如实写「未核对」——删了 0 条不等于整张表都对过了。
      const reconcile = status?.reconcile ?? null
      const probes = Array.isArray(reconcile?.probes) ? reconcile.probes : []
      const verified = []
      const seenBase = new Set()
      for (const probe of probes) {
        if (probe?.ok !== true) continue
        const base = String(probe.baseUrl ?? probe.provider ?? '')
        if (seenBase.has(base)) continue
        seenBase.add(base)
        verified.push(`${probe.provider} ${Number(probe.count) || 0}`)
      }
      const unverified = probes.filter(probe => probe?.ok !== true)
        .map(probe => String(probe?.provider ?? '?'))
      const removedCount = Array.isArray(reconcile?.removed) ? reconcile.removed.length : 0
      const sourceNote = reconcile === null
        ? null
        : createElement('div', { className: 'ofmq-total-note' },
            verified.length === 0
              ? t('来源清单没探到，本次没有清理任何接口', 'source lists unreachable — nothing pruned')
              : `${t('按来源核对', 'verified')} ${verified.join(' · ')}`
                + (removedCount > 0 ? ` · ${t('清理', 'pruned')} ${removedCount}` : '')
                + (unverified.length > 0 ? ` · ${unverified.join('/')} ${t('未核对', 'unverified')}` : ''),
          )
      const totalCard = createElement('div', { className: 'ofmq-total' },
        createElement('div', { className: 'ofmq-total-label' }, t('总额度', 'total available')),
        createElement('div', { className: 'ofmq-total-num' },
          totalRemain === null ? '—' : formatNumber(totalRemain),
          createElement('small', null, t('积分', 'credits'))),
        totalSources.length === 0 ? null : createElement('div', { className: 'ofmq-total-src' },
          ...totalSources.map((text, index) => createElement('span', { key: text },
            index === 0 ? text : ` · ${text}`))),
        createElement('div', { className: 'ofmq-total-meta' },
          `${liveCards.length} ${t('个渠道', 'channels')}`
          + (deadCards.length > 0 ? ` ${t(`（另有 ${deadCards.length} 个凭证已过期）`, ` (+${deadCards.length} expired)`)}` : '')
          // 这里报的是「来源声明了几条」，不是「索引里躺着几条」。后者含历史
          // 调用痕迹，把它当接口数报出去，等于把已经消失的接口算成现役。
          + ` · ${kpiData.declared} ${t('条接口', 'declared')}`
          + (kpiData.undeclared > 0 ? ` ${t(`（另有 ${kpiData.undeclared} 条历史痕迹）`, ` (+${kpiData.undeclared} traces)`)}` : '')
          + ` · ${t('今日', 'today')} ${formatNumber(kpiData.todayRequests)}`,
        ),
        sourceNote,
      )

      // 一个来源一组：WB Proxy 账户 / Our Free Model 渠道 / 已填入的提供商密钥。
      // 组标题跟着自己的内容走——上一版 Our Free Model 的标题落在它自己 8 张
      // 渠道卡下面，读的人先看 20 行数据才知道那是谁家的。
      const group = (title, note, children) => createElement('div', { className: 'ofmq-group' },
        createElement('div', { className: 'ofmq-group-head' },
          createElement('span', { className: 'ofmq-group-title' }, title),
          note === '' ? null : createElement('span', { className: 'ofmq-group-note' }, note)),
        children,
      )

      // 主视图：已登录渠道的账号余额。余额属于渠道/账号，不属于模型。
      const channelList = loading && status === null
        ? createElement('div', { className: 'ofmq-empty' }, t('读取中…', 'loading…'))
        : liveCards.length === 0
          ? createElement('div', { className: 'ofmq-empty' },
              channelCards.length === 0
                ? t('本机还没有已登录的渠道账号。在 Our Free Model 的设置页登录后，点右上角「刷新」。',
                    'No signed-in channel accounts yet. Sign in from Our Free Model, then press Refresh.')
                : t(`没有可用渠道：${deadCards.length} 个渠道的登录凭证都已过期，见下方「已失效渠道」。`,
                    `No usable channel — all ${deadCards.length} had their credentials expire (see retired channels below).`))
          : createElement('div', { className: 'ofmq-list' },
              liveCards.map(card => createElement(ChannelCard, { key: card.provider, card })))

      // 次级视图：模型级用量。外层「用量与趋势」折叠已经负责开关，这里不再套
      // 第二层折叠——两层开关只会让人多点一次。47 行靠自己滚动，不把整页顶长。
      const searchBox = createElement('input', {
        className: 'ofmq-btn ofmq-search',
        placeholder: t('搜索模型 / 接口…', 'filter models…'),
        value: filter,
        onChange: event => setFilter(event.target.value),
      })

      const modelList = declaredRows.length === 0
        ? createElement('div', { className: 'ofmq-list' },
            searchBox,
            createElement('div', { className: 'ofmq-empty' },
              rows.length === 0
                ? t('还没有任何接口。点右上角「刷新」读一次清单。', 'No endpoints yet — press Refresh.')
                : t('来源清单里没有匹配的接口。', 'No declared endpoint matches.')))
        : createElement('div', { className: 'ofmq-folds-scroll' },
            searchBox,
            createElement('div', { className: 'ofmq-list' },
              declaredRows.map(row => createElement(QuotaRow, { key: row.key, row }))),
          )

      // 历史调用痕迹：本机打过、但没有任何来源在声明它（来源清单里没有、或那个
      // 来源本机核对不到）。默认折叠——它是证据，不是可用接口。
      const traceList = undeclaredRows.length === 0
        ? null
        : createElement('div', null,
            createElement('div', { className: 'ofmq-group-note', style: { marginBottom: '6px' } },
              t('这些接口没有任何来源在声明，只在本机留下过调用记录；上游是否还提供，在这里无法核对。',
                'No source declares these — only call records remain locally.')),
            createElement('div', { className: 'ofmq-folds-scroll' },
              createElement('div', { className: 'ofmq-list' },
                undeclaredRows.map(row => createElement(QuotaRow, { key: row.key, row })))),
          )

      // 三组按来源分：WB Proxy 账户 / Our Free Model 渠道 / 已填入的提供商密钥。
      // 密钥是第三种东西（配了才有，且本身不产生额度），所以不并进前两组。
      const wbGroup = group('WB Proxy',
        credits.wbAccounts.length === 0 ? '' : `${credits.wbAccounts.length} ${t('个账户', 'accounts')}`,
        credits.wbAccounts.length === 0
          ? createElement('div', { className: 'ofmq-empty' }, t('还没有 WB Proxy 账户', 'no WB Proxy account yet'))
          : createElement('div', { className: 'ofmq-list' },
              credits.wbAccounts.map(account => createElement(WbAccount, {
                key: account.uid,
                account,
                gain: credits.gains[account.uid],
              }))))
      /**
       * 一个来源一组。来源就是 provider：CodeArts、TRAE、Loomy 各自是一套账号
       * 体系，也各自声明自己的接口，把它们塞进同一个叫「Our Free Model」的组里，
       * 标题说的和内容根本不是一回事——codearts 的凭证 2026-10-27 就过期了，却
       * 长得像 OFM 名下的渠道，用户看不出「谁提供服务、谁暂时登不上」。
       */
      const sourceGroupOf = (card, dead) => {
        const note = [
          card.declaredModels > 0
            ? `${card.declaredModels} ${t('个接口', 'endpoints')}`
            : t('来源清单未核对', 'declarations unavailable'),
          card.expiredAccounts > 0
            ? t(`${card.expiredAccounts} 个账号凭证已过期`, `${card.expiredAccounts} expired`)
            : '',
        ].filter(text => text !== '').join(' · ')
        // 声明了哪些接口，直接列出来。只报「13 个接口」等于让人再去别处数。
        const ids = Array.isArray(card.declaredModelIds) ? card.declaredModelIds : []
        const shown = ids.slice(0, 12)
        const modelLine = ids.length === 0
          ? null
          : createElement('div', { className: 'ofmq-source-models' },
              ...shown.map((id, index) => createElement('span', { key: id },
                index === 0 ? id : ` · ${id}`)),
              ids.length > shown.length
                ? createElement('span', { className: 'ofmq-source-more' }, ` +${ids.length - shown.length}`)
                : null)
        return group(card.displayName || card.provider, note,
          createElement('div', { className: 'ofmq-list' },
            createElement(ChannelCard, { key: card.provider, card }),
            modelLine))
      }
      const sourceGroups = liveCards.length === 0
        ? [group(t('渠道账号', 'channel accounts'), '', channelList)]
        : liveCards.map(card => sourceGroupOf(card, false))
      // 失效渠道：凭证全过期。默认收起，但必须留在页面上——静默删掉等于替用户
      // 假装这台机器从没登录过 codearts，那比显示一行过期更难查。
      const deadList = deadCards.length === 0 ? null : createElement('div', null,
        ...deadCards.map((card, index) => createElement('div', {
          key: card.provider,
          className: index === 0 ? '' : 'ofmq-dead-item',
        }, sourceGroupOf(card, true))))
      const providerGroup = group(t('已填入的提供商 API 密钥', 'provider API keys'),
        `${credits.llmItems.length + credits.providerItems.length} ${t('项', 'items')}`,
        createElement(Providers, { dsh: credits.llmItems, subs: credits.providerItems }))

      // 余额预警：只有「剩余」和「总额」都在的账号才算比例。渠道包多数只回剩余
      // 不回总额，那时没有分母——宁可不提醒，也不拿假百分比吓人。
      const warnPct = Number(status?.warnBelowPct) || 0
      const lowList = []
      if (warnPct > 0 && Array.isArray(status?.channels)) {
        for (const card of status.channels) {
          if (card.official === true || card.enabled === false) continue
          for (const row of Array.isArray(card.rows) ? card.rows : []) {
            if (typeof row.remaining !== 'number') continue
            if (typeof row.total !== 'number' || row.total <= 0) continue
            const ratio = (row.remaining / row.total) * 100
            if (ratio >= warnPct) continue
            lowList.push({
              provider: `${card.provider}:${row.accountId ?? ''}`,
              name: card.displayName || card.provider,
              ratio,
            })
          }
        }
      }
      const warn = lowList.length === 0 ? null : createElement('div', { className: 'ofmq-warn' },
        createElement('span', { className: 'ofmq-warn-tag' },
          t(`余额低于 ${warnPct}%`, `below ${warnPct}%`)),
        lowList.slice(0, 3).map(item => createElement('span', { key: item.provider },
          `${item.name} ${Math.round(item.ratio)}%`)),
        lowList.length > 3 ? createElement('span', null, `+${lowList.length - 3}`) : null,
      )

      // 逐日趋势：status.daily 是 host 每次同步 token-ledger 时按天求和算好的。
      // 没有数据整段不出现，不占位置。柱状而不是折线——右侧栏宽度画折线看不出拐点。
      const daily = Array.isArray(status?.daily) ? status.daily : []
      const peak = daily.reduce((max, item) => Math.max(max, Number(item.requests) || 0), 0)
      const trend = daily.length === 0 ? null : createElement('div', { className: 'ofmq-block' },
        createElement('div', { className: 'ofmq-spark' },
          daily.map(item => createElement('div', {
            key: item.day,
            className: 'ofmq-spark-bar',
            title: `${item.day} · ${formatNumber(item.requests)} ${t('次', 'req')} · `
              + `${formatNumber(item.input)} in / ${formatNumber(item.output)} out`
              + (item.errors > 0 ? ` · ${item.errors} ${t('错', 'err')}` : ''),
          }, createElement('i', {
            style: { height: `${Math.max(3, Math.round(((Number(item.requests) || 0) / Math.max(1, peak)) * 100))}%` },
          })))),
        createElement('div', { className: 'ofmq-spark-axis' },
          createElement('span', null, daily[0].day),
          createElement('span', null, peak > 0 ? `${t('峰值', 'peak')} ${formatNumber(peak)}` : ''),
          createElement('span', null, daily[daily.length - 1].day)),
      )

      // 同模型跨渠道对比：同一 model 挂在多个 provider 上时，把「为什么切到这一条」
      // 摊开给用户看。排序与自动兜底同一套判据：先看是否冷却，再看可用户额比例，
      // 最后看近期失败率。★ 标的是「此刻该走的那条」。
      const compare = (() => {
        const all = Array.isArray(status?.endpoints) ? status.endpoints : []
        const map = new Map()
        for (const row of all) {
          const model = String(row.model ?? '')
          if (model === '') continue
          const list = map.get(model) ?? []
          list.push(row)
          map.set(model, list)
        }
        const ratioOf = row => (row.quotaKnown ? row.quotaRemaining / Math.max(1, row.quotaTotal) : -1)
        const failOf = row => (row.calls > 0 ? row.failed / row.calls : 0)
        const groups = [...map.entries()]
          .filter(([, list]) => list.length > 1)
          .map(([model, list]) => ({
            model,
            rows: list.slice().sort((a, b) => {
              if (a.blocked !== b.blocked) return a.blocked ? 1 : -1
              const ka = ratioOf(a)
              const kb = ratioOf(b)
              if (ka !== kb) return kb - ka
              return failOf(a) - failOf(b)
            }),
          }))
          .sort((a, b) => b.rows.length - a.rows.length)
        return groups.length === 0 ? null : createElement('div', { className: 'ofmq-block' },
          groups.slice(0, 6).map(group => createElement('div', { key: group.model, className: 'ofmq-row' },
            createElement('div', { className: 'ofmq-line1' },
              createElement('span', { className: 'ofmq-model' }, group.model),
              createElement('span', { className: 'ofmq-lane' },
                `${group.rows.length} ${t('条车道', 'lanes')}`)),
            group.rows.map((row, index) => createElement('div', {
              key: row.key ?? `${row.provider}:${index}`,
              className: 'ofmq-kv',
            },
              createElement('span', { className: 'ofmq-prov' },
                `${index === 0 && !row.blocked ? '★ ' : '· '}${row.provider}`),
              createElement('span', null,
                row.blocked
                  ? t('冷却中', 'cooling')
                  : row.quotaKnown
                    ? `${formatNumber(row.quotaRemaining)} / ${formatNumber(row.quotaTotal)}`
                    : `${formatNumber(row.calls)} ${t('次', 'calls')}`)),
          ))),
        )
      })()

      const recent = Array.isArray(status?.switches) && status.switches.length > 0
        ? createElement('div', { className: 'ofmq-block' },
            createElement('div', { className: 'ofmq-sub' }, t('最近切换', 'recent switches')),
            status.switches.slice(0, 5).map((item, index) =>
              createElement('div', { key: `${item.at}:${index}`, className: 'ofmq-kv' },
                createElement('span', { className: 'ofmq-prov' }, `${item.from} → ${item.to}`),
                createElement('span', null, relativeTime(item.at)),
              )),
          )
        : null

      const failures = Array.isArray(status?.failures) && status.failures.length > 0
        ? createElement('div', { className: 'ofmq-block' },
            createElement('div', { className: 'ofmq-sub' }, t('最近失败', 'recent failures')),
            status.failures.slice(0, 5).map((item, index) =>
              createElement('div', { key: `${item.at}:${index}`, className: 'ofmq-kv' },
                createElement('span', { className: 'ofmq-prov' }, `${item.provider}/${item.model}`),
                createElement('span', { style: { opacity: 0.8 } }, item.code),
              )),
          )
        : null

      // 数据新鲜度：清单同步与余额读取是两条独立的时间线（前者来自 Our Free
      // Model 的 catalog，后者来自渠道包）。两者都标出「多久之前」，超时变黄。
      const catalogAt = Number(status?.catalogSyncedAt) || 0
      const balanceTimes = Array.isArray(status?.channels)
        ? status.channels.map(card => Number(card.refreshedAt) || 0).filter(at => at > 0)
        : []
      const balanceAt = balanceTimes.length > 0 ? Math.max(...balanceTimes) : 0
      const balanceStale = balanceAt > 0 && Date.now() - balanceAt > 5 * 60 * 1000
      const fresh = status === null ? null : createElement('div', { className: 'ofmq-fresh' },
        // 条数不在这里重复：KPI 第二格已经说了「接口 47 条」，这行只负责时间。
        createElement('span', null,
          catalogAt > 0
            ? `${t('接口清单同步于', 'catalog synced')} ${relativeTime(catalogAt)}`
            : t('接口清单尚未同步', 'catalog not synced')),
        createElement('span', { className: balanceStale ? 'ofmq-fresh-stale' : undefined },
          balanceAt > 0
            ? `${t('余额读取于', 'balances read')} ${relativeTime(balanceAt)}`
            : t('余额未读取', 'balances not read')),
      )

      // 调用量、兜底去向：低频、且只有排查时才看，收进最后一个折叠组。
      const fallbackRow = status === null ? null : createElement('div', { className: 'ofmq-block' },
        createElement('div', { className: 'ofmq-sub' }, t('兜底与调用量', 'fallback & volume')),
        createElement('div', { className: 'ofmq-kv' },
          createElement('span', null, t('全部用尽则兜底', 'final fallback')),
          createElement('span', { className: 'ofmq-prov' },
            status.officialFallback
              ? `${status.officialFallback.provider}/${status.officialFallback.model}`
              : t('已关闭（不会自动走官方计费）', 'off (never bills the official route)'))),
        createElement('div', { className: 'ofmq-sum' },
          createElement('span', null, `${t('调用', 'calls')} ${formatNumber(status.totals?.calls ?? 0)}`),
          createElement('span', null, `${t('入', 'in')} ${formatNumber(status.totals?.input ?? 0)}`),
          createElement('span', null, `${t('出', 'out')} ${formatNumber(status.totals?.output ?? 0)}`),
          createElement('span', null, `${t('冷却', 'cooling')} ${status.totals?.blocked ?? 0}`),
        ),
      )

      // 折叠组：一层开关，标题右侧带一句计数。低频内容全收进来，首屏只留
      // 「总额度 + 三组来源」——原来八块内容平铺，读的人要先读完说明才看见余额。
      const fold = (open, onToggle, title, count, children) => createElement('div', { className: 'ofmq-fold' },
        // 用 <button> 而不是 div+onClick：Tab 能得到焦点、Enter/Space 能开合，
        // aria-expanded 把开合状态说给读屏。div 版这三样一个都没有。
        createElement('button', {
          type: 'button',
          className: `ofmq-section ofmq-fold-head${open ? ' ofmq-fold-open' : ''}`,
          'aria-expanded': open ? 'true' : 'false',
          onClick: onToggle,
        },
          createElement('span', { className: 'ofmq-fold-caret' }, open ? '▾' : '▸'),
          createElement('span', null, title),
          count === '' ? null : createElement('span', { className: 'ofmq-fold-count' }, count)),
        open ? createElement('div', { className: 'ofmq-fold-body' }, children) : null,
      )

      return createElement('div', { className: 'ofmq-root' },
        head,
        totalCard,
        fresh,
        notice !== '' ? createElement('div', { className: 'ofmq-kv' }, createElement('span', null, notice)) : null,
        error !== '' && status !== null ? createElement('div', { className: 'ofmq-err' }, error) : null,
        credits.toast !== null
          ? createElement('div', {
              className: `ofmq-toast${credits.toast.err === true ? ' ofmq-toast-err' : ''}`,
            }, credits.toast.text)
          : null,
        warn,
        wbGroup,
        // 每个来源一组，顺序即后端排好的优先级（有额度的在前、官方计费路由沉底）。
        ...sourceGroups,
        // 失效渠道紧跟在这些来源组下面：它属于同一件事的另一半（登录过、
        // 但凭证过期了），放到页面尾部会让人以为是别的东西。
        deadList === null ? null : fold(showDead, () => setShowDead(value => !value),
          t('已失效渠道', 'retired channels'), `${deadCards.length} ${t('个', 'items')}`, [deadList]),
        providerGroup,
        fold(showUsage, () => setShowUsage(value => !value),
          t('用量与趋势', 'usage & trend'), `${daily.length} ${t('天', 'days')}`, [trend, modelList]),
        fold(showLanes, () => setShowLanes(value => !value),
          t('多车道与切换', 'lanes & switches'), '', [compare, recent, failures, fallbackRow]),
        traceList === null ? null : fold(showTraces, () => setShowTraces(value => !value),
          t('历史调用痕迹', 'call traces'), `${undeclaredRows.length} ${t('条', 'items')}`, [traceList]),
      )
    }

    /* ── 注册 ────────────────────────────────────────────────── */

    exports.inject = ['slots']

    exports.apply = function apply(ctx) {
      // 样式：一次注入，卸载时移除。
      ctx.effect(() => {
        if (typeof document === 'undefined' || document === null || typeof document.head === 'undefined') {
          return () => {}
        }
        const style = document.createElement('style')
        style.setAttribute('data-dsh-ofm-quota', 'styles')
        style.textContent = STYLES
        document.head.appendChild(style)
        return () => {
          if (style.parentNode) style.parentNode.removeChild(style)
        }
      }, 'dsh-ofm-quota: styles')

      // 原 dsh-credits-hub 的注册（左侧栏图标 + main 面板）：逻辑原样，独立 try，
      // 出问题只降级自己。放在 tabs/slots 提前 return 之前，避免被本体的降级路径跳过。
      try {
        // 离线自检的 ctx 桩没有 cordis 作用域：跳过，别让 hub 半身的 try/catch
        // 在测试输出里打一条假的「插件初始化失败」。
        if (typeof ctx.inject === 'function') creditsClient.apply(ctx)
      } catch (error) {
        console.error('[dsh-ofm-quota] credits client degraded', error)
      }

      const slots = ctx.get('slots', false)
      if (slots === undefined || slots === null) return

      /* 左侧栏两个图标。id 必须与下面 main 的 key 字面一致：sidebar.panellist
         的每个 id 都指向同名 main 面板，这是宿主的配对规则，不是本插件的约定。 */
      ctx.effect(() => slots.inject('sidebar.panellist', () => slots.register({
        name: 'sidebar.panellist',
        id: PANEL_QUOTA,
        order: 30,
        label: () => t('额度与积分', 'Quotas & Credits'),
      }, QuotaPanelIcon)), 'dsh-ofm-quota: panellist credits')

      ctx.effect(() => slots.inject('sidebar.panellist', () => slots.register({
        name: 'sidebar.panellist',
        id: PANEL_WB,
        order: 31,
        label: () => 'WB Proxy',
      }, WbPanelIcon)), 'dsh-ofm-quota: panellist 8788')

      /* 模型选择器旁的实时余额。为什么是 conversation.input.right 而不是
         conversation.input.activity：后者是 single 槽且已被 registerUi 占着，
         塞进去等于把别人的功能挤掉。 */
      ctx.effect(() => slots.inject('conversation.input.right', () => slots.register({
        name: 'conversation.input.right',
        id: 'ofm-quota:balance',
        order: 30,
        label: () => t('接口余额', 'Endpoint balance'),
      }, BalanceChip)), 'dsh-ofm-quota: balance chip')

      ctx.effect(() => slots.inject('main', () => slots.register({
        name: 'main',
        key: PANEL_QUOTA,
      }, QuotaMainPanel)), 'dsh-ofm-quota: main credits')

      ctx.effect(() => slots.inject('main', () => slots.register({
        name: 'main',
        key: PANEL_WB,
      }, WbMainPanel)), 'dsh-ofm-quota: main 8788')
    }

    /**
     * 额度与积分的主面板：**一条滚动流**，页头是工具栏，下面一张总额度卡，再往下
     * 按来源分三组（WB Proxy 账户 / Our Free Model 渠道 / 已填入的提供商密钥），
     * 最后是两个折叠组（用量与趋势、多车道与切换）。
     *
     * 历史：这里曾经是两半身硬拼——QuotaPanel 在上、creditsClient.Dashboard 在下，
     * 中间一条细线。结果是 Our Free Model 的标题落在它自己 8 张渠道卡下面、可用
     * 余量上下各画一遍、「刷新」出现在三处（标题行、积分段头、底部折叠组）。
     * 用户 m02357 的原话是「重复信息依旧存在，可用余量出现两次……刷新，领取积分和
     * 自动切换接口的开关的按钮放置在右上」。现在积分半身只交出数据（useCreditsStatus）
     * 与部件（WbAccount / Providers），版面只有这一个主人。
     */
    function QuotaMainPanel() {
      return createElement('div', { className: 'ofmq-main' },
        createElement('div', { className: 'ofmq-main-sec ofmq-main-sec-quota' },
          createElement(QuotaPanel, { visible: true })))
    }

    /** 8788 工作台整页嵌入。不代认证：登录令牌在它自己的 sessionStorage 里。 */
    function WbMainPanel() {
      return createElement('div', { className: 'ofmq-main-wb' },
        createElement(creditsClient.WbFrame))
    }

    /** 侧栏图标：线性、跟随 currentColor，选中时略加粗。 */
    function QuotaPanelIcon({ size, active }) {
      const edge = typeof size === 'number' && size > 0 ? size : 20
      return createElement('svg', {
        width: edge,
        height: edge,
        viewBox: '0 0 20 20',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: active ? 1.7 : 1.4,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
      },
        createElement('rect', { x: 2, y: 6, width: 13, height: 8, rx: 2 }),
        createElement('path', { d: 'M17.5 9v2' }),
        createElement('path', { d: 'M5 8.5v3M8.5 8.5v3M12 8.5v3' }))
    }

    function WbPanelIcon({ size, active }) {
      const edge = typeof size === 'number' && size > 0 ? size : 20
      return createElement('svg', {
        width: edge,
        height: edge,
        viewBox: '0 0 20 20',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: active ? 1.7 : 1.4,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
      },
        createElement('rect', { x: 2, y: 4, width: 16, height: 12, rx: 2 }),
        createElement('path', { d: 'M2 8h16' }),
        createElement('path', { d: 'M4.5 6h.01M6.5 6h.01' }))
    }

    /**
     * 模型选择器右侧的实时余额。
     *
     * 数据取自 credits 半身的 status：`ofm.active` 是「上一次请求真的走了谁」加
     * 该 provider 的余额（wb-proxy 会被映射成 8788 面板的积分）。浏览器端没有
     * model 选择服务，拿不到 composer 里「选中」的模型，所以用「实际调用」——
     * 那才是真正花掉额度的那个。
     *
     * 取不到就明说取不到（本插件的硬约束）：不拿旧数字糊，也不拿 0 顶。
     */
    function BalanceChip() {
      const [state, setState] = useState({ phase: 'loading', active: null, error: '' })
      useEffect(() => {
        let alive = true
        let timer = 0
        const pull = async () => {
          try {
            const res = await fetch(creditsStatusUrl(), { credentials: 'same-origin' })
            if (!res.ok) throw new Error(`HTTP ${res.status}`)
            const body = await res.json()
            const active = body?.ofm?.active ?? null
            if (!alive) return
            setState({ phase: active === null ? 'empty' : 'ready', active, error: '' })
          } catch (error) {
            if (!alive) return
            setState({ phase: 'error', active: null, error: String(error?.message || error) })
          }
        }
        pull()
        // status 自己带 15s 缓存，再快也只是打缓存。
        timer = setInterval(pull, CHIP_POLL_MS)
        return () => {
          alive = false
          clearInterval(timer)
        }
      }, [])

      if (state.phase === 'loading' || state.phase === 'empty') return null
      if (state.phase === 'error') {
        return createElement('span', {
          className: 'ofmq-chip dead',
          title: t(`余额取不到：${state.error}`, `Balance unavailable: ${state.error}`),
        }, t('余额取不到', 'no balance'))
      }
      const { active } = state
      const known = typeof active.remaining === 'number' && Number.isFinite(active.remaining)
      const spent = known && active.remaining <= 0
      return createElement('span', {
        className: `ofmq-chip${spent ? ' low' : ''}`,
        title: t(
          `${active.provider} / ${active.model} · 最近调用 ${new Date(active.at).toLocaleString()}`,
          `${active.provider} / ${active.model} · last call ${new Date(active.at).toLocaleString()}`,
        ),
      },
        createElement('span', { className: 'ofmq-chip-prov' }, active.provider),
        createElement('span', { className: 'ofmq-chip-num' },
          known ? compactNumber(active.remaining) : t('取不到', 'n/a')))
    }

    /** 1 234 567 → 1.2M，123 456 → 123k。chip 宽度要稳，只留一位有效小数。 */
    function compactNumber(value) {
      const n = Number(value)
      if (!Number.isFinite(n)) return '—'
      if (Math.abs(n) >= 1e6) return `${(n / 1e6).toFixed(1)}M`
      if (Math.abs(n) >= 1e5) return `${Math.round(n / 1e3)}k`
      return Math.round(n).toLocaleString('en-US')
    }

    /** credits 半身 status 的相对 URL。同 apiUrl 规则：绝不能带前导斜杠。 */
    function creditsStatusUrl() {
      const base = new URL('.', document.baseURI)
      return new URL('api/credits-hub/status', base).toString()
    }

    exports.QuotaPanel = QuotaPanel
    exports.ChannelCard = ChannelCard
    /**
     * 供离线自检验证的内部工具。宿主不使用这些字段。
     *
     * 之所以要暴露 routeUrl：上一版自检靠「渲染组件 → 观察 fetch URL」来验证
     * 它，但 react stub 的 useEffect 是空函数，那条断言从未真正执行过。
     * 直接测纯函数才是可靠的。
     */
    /* ── 原 dsh-credits-hub 浏览器半身（0.2.0 原样并入，用 IIFE 隔离命名空间） ──
     *
     * 为什么用 IIFE 而不是直接摊平：hub 半身自带一套 t/fmt/apiUrl/h/exports，
     * 与上半身重名。摊平要逐个改名，diff 不可审；包一层作用域则正文逐字节不变，
     * 将来要拆回去也只要把这段搬走。
     */
    const creditsClient = (function () {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React

    const POLL_MS = 30000
    const ROUTE = 'api/credits-hub'

    /* ── 文案 ─────────────────────────────────────────────── */

    const ZH = (typeof navigator !== 'undefined' && /^zh/i.test(navigator.language || '')) ||
      (typeof navigator !== 'undefined' && /^zh/i.test((navigator.languages || [''])[0] || ''))

    function t(zh, en) {
      return ZH ? zh : en
    }

    /* ── 工具 ─────────────────────────────────────────────── */

    function apiUrl(rel) {
      const base = new URL('.', document.baseURI)
      return new URL(`${ROUTE}/${rel}`, base).toString()
    }

    function fmt(value) {
      const n = Number(value)
      if (!Number.isFinite(n)) return '—'
      return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    }

    // ISO 时间串只取 HH:MM，全串留给 title（`2026-10-29T18:24:13+08:00` 太长）
    function isoTime(iso) {
      const hit = /T(\d{2}):(\d{2})/.exec(String(iso || ''))
      return hit ? `${hit[1]}:${hit[2]}` : String(iso || '')
    }

    // 剩余比例 → 进度条状态色（对齐 DSH 的 success/warn/error 三档）
    function tone(remain, size) {
      const ratio = pct(remain, size)
      if (ratio <= 10) return ' low'
      if (ratio <= 30) return ' warn'
      return ''
    }

    function pct(remain, size) {
      if (!Number.isFinite(remain) || !Number.isFinite(size) || size <= 0) return 0
      return Math.max(0, Math.min(100, (remain / size) * 100))
    }

    function when(ms) {
      if (!Number.isFinite(ms) || ms <= 0) return ''
      const d = new Date(ms)
      return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    }

    function daysText(days) {
      if (days === null || days === undefined || !Number.isFinite(Number(days))) return ''
      const n = Number(days)
      return n >= 1 ? `${Math.round(n)}${t(' 天', 'd')}` : t('不到 1 天', '<1d')
    }

    // 各数据源自己带采集时间，和现在比一下就知道这块数字是不是旧的。
    // 快照整体 data.at 每次轮询都会变，靠它永远判断不出「某一源停在昨天」。
    const STALE_WARN_MS = 6 * 60 * 60 * 1000
    const STALE_OLD_MS = 24 * 60 * 60 * 1000

    function freshClass(ms) {
      const at = Number(ms)
      if (!Number.isFinite(at) || at <= 0) return ''
      const age = Date.now() - at
      if (age > STALE_OLD_MS) return ' stale-old'
      if (age > STALE_WARN_MS) return ' stale-warn'
      return ''
    }


    // 同一个权益包常被上游拆成好几条发下来，按名字合并后金额才读得懂。
    function mergePacks(list, nameOf, valueOf) {
      const map = new Map()
      ;(Array.isArray(list) ? list : []).forEach((pack) => {
        if (!pack) return
        const name = nameOf(pack)
        const hit = map.get(name)
        if (hit) hit.value += Number(valueOf(pack)) || 0
        else map.set(name, { name, value: Number(valueOf(pack)) || 0 })
      })
      return Array.from(map.values())
    }

    async function getJson(url, init) {
      const response = await fetch(url, { credentials: 'same-origin', ...(init || {}) })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.json()
    }

    /* ── 样式 ─────────────────────────────────────────────── */

    const STYLES = `
.crh-root{position:relative;container-type:inline-size;display:flex;flex-direction:column;height:100%;min-height:0;min-width:0;overflow:hidden;font-family:var(--dsw-font-family,inherit);font-size:14px;line-height:1.6;color:var(--dsw-alias-label-primary,#e8e8e8)}
.crh-scroll{flex:1 1 auto;min-height:0;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;scrollbar-gutter:stable;display:flex;flex-direction:column;gap:20px;padding:calc(28px + var(--dsh-frame-top-clearance,0px)) clamp(16px,4vw,32px) 24px}
.crh-scroll::-webkit-scrollbar{width:10px}
.crh-scroll::-webkit-scrollbar-track{background:transparent}
.crh-scroll::-webkit-scrollbar-thumb{background:var(--dsw-alias-scrollbar-bg-l2,rgba(140,140,140,.4));border-radius:999px;border:3px solid transparent;background-clip:content-box}
.crh-scroll::-webkit-scrollbar-thumb:hover{background:var(--dsw-alias-scrollbar-hover-l2,rgba(140,140,140,.68));background-clip:content-box}
.crh-head{display:flex;align-items:flex-end;gap:10px 12px;flex-wrap:wrap}
.crh-total{font-size:26px;font-weight:600;line-height:34px;font-variant-numeric:tabular-nums}
.crh-total small{font-size:13px;font-weight:400;margin-left:6px;color:var(--dsw-alias-label-tertiary)}
.crh-split{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding-bottom:3px;font-size:12px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.crh-split b{font-weight:500;color:var(--dsw-alias-label-primary)}
.crh-spacer{flex:1 1 auto}
.crh-actions{display:flex;align-items:center;gap:8px;margin-left:auto}
.crh-btn{appearance:none;cursor:pointer;border-radius:var(--dsw-radius-sm,8px);padding:6px 12px;font:inherit;font-size:12px;line-height:18px;border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.18));background:transparent;color:inherit;transition:background .16s,border-color .16s}
.crh-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.14))}
.crh-btn:disabled{opacity:.5;cursor:default}
.crh-btn.primary{border-color:transparent;background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary,#4f6ef7));color:var(--dsw-alias-label-primary-foreground,#fff)}
.crh-btn.primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-brand-primary,#4f6ef7))}
.crh-sec{display:flex;flex-direction:column}
.crh-sec-head{display:flex;align-items:center;gap:8px;padding:0 0 10px;font-size:12px;font-weight:600;letter-spacing:.02em;line-height:18px;color:var(--dsw-alias-label-secondary)}
.crh-sec-head .pill{font-size:11px;font-weight:400;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.crh-sec-body{display:flex;flex-direction:column;gap:10px}
.crh-prov-list{display:flex;flex-direction:column;gap:8px}
.crh-group-label{font-size:11px;line-height:16px;color:var(--dsw-alias-label-caption,var(--dsw-alias-label-tertiary));margin-top:2px}
.crh-prov-list>.crh-group-label:first-child{margin-top:0}
.crh-row{display:flex;flex-direction:column;gap:8px;padding:12px 14px;border-radius:var(--dsw-radius-md,12px);border:.5px solid var(--dsw-alias-settings-card-stroke,var(--dsw-alias-border-l2,rgba(255,255,255,.12)));background:var(--dsw-alias-settings-card-fill,transparent)}
.crh-row.flat{border:none;border-radius:0;background:transparent;padding:10px 0;border-top:.5px solid var(--dsw-alias-border-l2,rgba(255,255,255,.12))}
.crh-row.flat:first-child{border-top:none;padding-top:0}
.crh-row-title{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.crh-name{font-size:14px;font-weight:600}
.crh-badge{font-size:11px;line-height:16px;padding:0 6px;border-radius:var(--dsw-radius-xs,4px);border:.5px solid var(--dsw-alias-border-l2,rgba(255,255,255,.2));color:var(--dsw-alias-label-tertiary)}
.crh-badge.on{color:var(--dsw-alias-state-success-primary,#4caf72);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary,#4caf72) 50%,transparent)}
.crh-badge.off{color:var(--dsw-alias-state-warn-primary,#e0a030);border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#e0a030) 50%,transparent)}
.crh-num{display:flex;align-items:baseline;gap:6px;flex-wrap:wrap;font-variant-numeric:tabular-nums}
.crh-big{font-size:17px;font-weight:600;line-height:24px}
.crh-dim{font-size:12px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.crh-bar{position:relative;height:4px;border-radius:999px;background:rgba(127,127,127,.2);overflow:hidden}
.crh-bar i{position:absolute;inset:0 auto 0 0;border-radius:999px;background:var(--dsw-alias-state-success-primary,#4caf72);transition:width .24s ease}
.crh-bar i.warn{background:var(--dsw-alias-state-warn-primary,#e0a030)}
.crh-bar i.low{background:var(--dsw-alias-state-error-primary,#e05252)}
.crh-meta{display:flex;gap:4px 12px;flex-wrap:wrap;font-size:12px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.crh-chips{display:flex;gap:6px;flex-wrap:wrap}
.crh-chip{font-size:11px;line-height:18px;padding:0 8px;border-radius:var(--dsw-radius-xs,4px);background:rgba(127,127,127,.14);color:var(--dsw-alias-label-secondary);white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis}
.crh-chip b{font-weight:500;margin-left:4px;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums}
.crh-more{cursor:pointer;font-size:11px;color:var(--dsw-alias-link,var(--dsw-alias-brand-primary,#4f6ef7));background:none;border:none;padding:0;text-decoration:underline;text-underline-offset:2px;opacity:.85}
.crh-more:hover{opacity:1}
.crh-prov{display:flex;flex-direction:column;gap:8px;padding:10px 0 0 12px;border-top:.5px solid var(--dsw-alias-border-l2,rgba(255,255,255,.12));border-left:2px solid color-mix(in srgb,var(--dsw-alias-border-l2,rgba(255,255,255,.12)) 70%,transparent)}
.crh-prov:first-child{border-top:none;padding-top:0}
.crh-prov-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px;font-weight:500;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-tertiary)}
.crh-err{padding:8px 12px;border-radius:var(--dsw-radius-sm,8px);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#e05252) 12%,transparent);border:.5px solid color-mix(in srgb,var(--dsw-alias-state-error-primary,#e05252) 40%,transparent);color:var(--dsw-alias-state-error-primary,#e05252);font-size:12px;line-height:18px;word-break:break-all}
.crh-empty{padding:16px 8px;text-align:center;font-size:12px;line-height:1.7;color:var(--dsw-alias-label-tertiary)}
.crh-toast{position:absolute;left:clamp(16px,4vw,32px);right:clamp(16px,4vw,32px);bottom:12px;z-index:5;padding:8px 12px;border-radius:var(--dsw-radius-sm,8px);font-size:12px;line-height:18px;white-space:pre-wrap;word-break:break-word;background:var(--dsw-alias-toast-bg,rgba(76,141,255,.16));color:var(--dsw-alias-toast-label,inherit);border:.5px solid var(--dsw-alias-border-l2,rgba(255,255,255,.2));box-shadow:var(--dsw-shadow-lv3,0 2px 10px rgba(0,0,0,.18))}
.crh-toast.err{background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#e05252) 14%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#e05252) 40%,transparent);color:var(--dsw-alias-state-error-primary,#e05252)}
.crh-foot{display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:11px;color:var(--dsw-alias-label-caption,var(--dsw-alias-label-tertiary));font-variant-numeric:tabular-nums}
.crh-foot .stale{color:var(--dsw-alias-state-warn-primary,#e0a030)}
.crh-dim.stale-warn,.crh-meta .crh-dim.stale-warn{color:var(--dsw-alias-state-warn-primary,#e0a030)}
.crh-dim.stale-old,.crh-meta .crh-dim.stale-old{color:var(--dsw-alias-state-error-primary,#e05252)}
.crh-row.expired{opacity:.62}

/* 本次签到新增的积分：领完立刻挂 10 秒，让「+N」看得见再消失。 */
.crh-gain{margin-left:6px;padding:0 6px;border-radius:999px;font-size:11px;font-weight:600;
  background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#4caf72) 18%,transparent);
  color:var(--dsw-alias-state-success-primary,#4caf72);font-variant-numeric:tabular-nums}

/* 8788 看板整页嵌入：iframe 自己滚，所以给定高度而不是让它撑满（撑满要先有确定
   的父高度，右侧栏 tab 的高度链不受本插件控制）。 */
.crh-wbframe{display:flex;flex-direction:column;gap:6px;min-width:0}
.crh-wbframe-el{width:100%;height:clamp(360px,62vh,720px);border:.5px solid var(--dsw-alias-border-l2,rgba(255,255,255,.12));border-radius:var(--dsw-radius-md,12px);background:var(--dsw-alias-bg-l1,#141414)}
.crh-wbframe-foot{display:flex;align-items:center;gap:10px;justify-content:space-between;font-size:11px}
.crh-wbframe-foot .crh-more{margin-left:auto}
.crh-prov-head .crh-more{margin-left:auto}
@container (max-width:520px){.crh-total{font-size:22px}.crh-big{font-size:16px}.crh-head{align-items:center}.crh-meta{gap:2px 10px}.crh-btn{padding:5px 10px}}
@container (max-width:380px){.crh-total{font-size:19px}.crh-split{font-size:11px}.crh-big{font-size:15px}}
`

    const MODE_CSS = 'dsh-credits-hub: styles'

    /* ── 小组件 ───────────────────────────────────────────── */


    function Chips(props) {
      const [open, setOpen] = useState(false)
      const items = props.items
      if (!Array.isArray(items) || items.length === 0) return null
      const shown = open ? items : items.slice(0, props.limit || 4)
      return h(
        'div',
        { className: 'crh-chips' },
        shown.map((item, index) =>
          h(
            'span',
            { className: 'crh-chip', key: `${item.name}-${index}`, title: item.title || '' },
            item.name,
            h('b', null, item.value),
          ),
        ),
        items.length > (props.limit || 4)
          ? h(
              'button',
              { type: 'button', className: 'crh-more', onClick: () => setOpen(!open) },
              open ? t('收起', 'less') : t(`+${items.length - (props.limit || 4)} 项`, `+${items.length - (props.limit || 4)}`),
            )
          : null,
      )
    }

    function WbAccount(props) {
      const account = props.account
      const credits = account.credits || {}
      const checkin = credits.checkin
      const expiring = credits.earliestExpiring
      const packs = mergePacks(
        credits.packages,
        (pack) => pack.name || t('额度包', 'Pack'),
        (pack) => pack.remain,
      ).map((pack) => ({
        name: pack.name,
        value: fmt(pack.value),
        title: t(`同名权益包合计 ${fmt(pack.value)}`, `sum ${fmt(pack.value)}`),
      }))
      return h(
        'div',
        { className: 'crh-row' },
        h(
          'div',
          { className: 'crh-row-title' },
          h('span', { className: 'crh-name' }, account.nickname),
          h('span', { className: 'crh-dim' }, `${account.product || '?'} · ${account.realm || '?'}`),
          account.enabled ? null : h('span', { className: 'crh-badge off' }, t('已停用', 'disabled')),
          account.needRelogin ? h('span', { className: 'crh-badge off' }, t('需重登', 'relogin')) : null,
          credits.isPaid ? h('span', { className: 'crh-badge on' }, t('付费', 'paid')) : null,
        ),
        h(
          'div',
          { className: 'crh-num' },
          h('span', { className: 'crh-big' }, fmt(credits.remain)),
          typeof props.gain === 'number' && props.gain > 0
            ? h('span', { className: 'crh-gain', title: t('本次签到新增', 'added by this check-in') }, `+${fmt(props.gain)}`)
            : null,
          h('span', { className: 'crh-dim' }, `/ ${fmt(credits.size)} ${t('积分', 'credits')}`),
        ),
        h(
          'div',
          { className: 'crh-bar' },
          h('i', { className: tone(credits.remain, credits.size), style: { width: `${pct(credits.remain, credits.size)}%` } }),
        ),
        h(
          'div',
          { className: 'crh-meta' },
          checkin
            ? h(
                'span',
                null,
                checkin.todayCheckedIn
                  ? t(`签到 已领 · 连续 ${checkin.streakDays} 天`, `checked in · ${checkin.streakDays}d streak`)
                  : t('签到 未领', 'not checked in'),
                checkin.todayCredit ? t(` · 今日 +${fmt(checkin.todayCredit)}`, ` · +${fmt(checkin.todayCredit)} today`) : '',
              )
            : null,
          expiring
            ? h('span', null, t('最近到期 ', 'expiring ') + expiring.name, ` · ${fmt(expiring.remain)} · ${daysText(expiring.daysLeft)}`)
            : null,
          credits.updatedIso
            ? h(
                'span',
                { className: `crh-dim${freshClass(Date.parse(credits.updatedIso))}`, title: credits.updatedIso },
                t('更新 ', 'updated ') + isoTime(credits.updatedIso),
              )
            : null,
        ),
        account.lastError ? h('div', { className: 'crh-err' }, account.lastError) : null,
        h(Chips, { items: packs, limit: 4 }),
      )
    }


    /** DSH 里真正在用的提供商（profile 声明的那几个，如 qianwen）。 */
    function LlmProvider(props) {
      const item = props.item
      return h(
        'div',
        { className: 'crh-row' },
        h(
          'div',
          { className: 'crh-row-title' },
          h('span', { className: 'crh-name' }, item.id),
          item.isDefault ? h('span', { className: 'crh-badge on' }, t('当前默认', 'default')) : null,
          item.api ? h('span', { className: 'crh-dim' }, item.api) : null,
          item.keyPresent
            ? h('span', { className: 'crh-badge on' }, t('密钥已填', 'key set'))
            : h('span', { className: 'crh-badge off' }, t('无密钥', 'no key')),
        ),
        h(
          'div',
          { className: 'crh-meta' },
          h('span', null, item.baseUrl || '—'),
          item.modelCount ? h('span', null, t(`模型 ${item.modelCount} 个`, `${item.modelCount} models`)) : null,
          item.apiKeyEnv ? h('span', null, `${item.apiKeyEnv}${item.keySource === 'env' ? ' · 环境变量' : ''}`) : null,
          item.keyPresent
            ? h('span', { title: t('只显示前后几位', 'masked') }, `${item.keyMask}${item.keyLength ? t(` · ${item.keyLength} 字符`, ` · ${item.keyLength} chars`) : ''}`)
            : null,
        ),
      )
    }

    /** OFM 的「自定义 API 订阅」（如把本地 8788 伪装成一个 OpenAI 接口）。 */
    function OfmSubscription(props) {
      const item = props.item
      return h(
        'div',
        { className: 'crh-row' },
        h(
          'div',
          { className: 'crh-row-title' },
          h('span', { className: 'crh-name' }, item.label),
          h('span', { className: 'crh-dim' }, item.format || item.provider || 'api'),
          item.enabled ? h('span', { className: 'crh-badge on' }, t('启用', 'on')) : h('span', { className: 'crh-badge off' }, t('停用', 'off')),
        ),
        h(
          'div',
          { className: 'crh-meta' },
          h('span', null, item.baseUrl || '—'),
          h('span', null, t(`模型 ${item.modelCount} 个`, `${item.modelCount} models`)),
          h('span', null, item.keyPresent ? `${t('密钥', 'key')} ${item.keyMask}` : t('未配置密钥', 'no key')),
          item.updatedAt ? h('span', null, when(item.updatedAt)) : null,
        ),
      )
    }

    function Providers(props) {
      const dsh = props.dsh || []
      const subs = props.subs || []
      if (dsh.length === 0 && subs.length === 0) {
        return h('div', { className: 'crh-empty' }, t('还没有填入任何提供商密钥', 'no provider key configured'))
      }
      return h(
        'div',
        { className: 'crh-prov-list' },
        dsh.length > 0
          ? h('div', { className: 'crh-group-label' }, t('DSH 提供商', 'DSH providers'))
          : null,
        dsh.map((item) => h(LlmProvider, { key: item.id, item })),
        subs.length > 0
          ? h('div', { className: 'crh-group-label' }, t('OFM 自定义订阅', 'OFM subscriptions'))
          : null,
        subs.map((item) => h(OfmSubscription, { key: item.id || item.label, item })),
      )
    }

    /* ── 主面板 ───────────────────────────────────────────── */

    function useCreditsStatus() {
      const [data, setData] = useState(null)
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(false)
      const [claiming, setClaiming] = useState(false)
      const [toast, setToast] = useState(null)
      /** 本次签到每个 uid 新增的积分，10 秒后自动清空。 */
      const [gains, setGains] = useState({})
      const mounted = useRef(true)

      const load = useCallback(async (force) => {
        setBusy(true)
        try {
          const next = await getJson(apiUrl(`status${force ? '?refresh=1' : ''}`))
          if (!mounted.current) return
          setData(next)
          setError('')
        } catch (cause) {
          if (!mounted.current) return
          setError(String((cause && cause.message) || cause))
        } finally {
          if (mounted.current) setBusy(false)
        }
      }, [])

      useEffect(() => {
        mounted.current = true
        load(false)
        const timer = setInterval(() => {
          if (typeof document !== 'undefined' && document.hidden) return
          load(false)
        }, POLL_MS)
        return () => {
          mounted.current = false
          clearInterval(timer)
        }
      }, [load])

      const claim = useCallback(async () => {
        setClaiming(true)
        setToast({ text: t('正在领取…', 'claiming…') })
        try {
          // 签到接口只回答「领没领到」，不回答「领到多少」。所以领之前先把每个账号
          // 的余额记下来，领完拿新快照减旧值：差额就是这次加上的积分。上游若滞后，
          // 差额会算成 0，此时不显示 +N —— 宁可少说，不凭空报数。
          const before = {}
          for (const account of (data && data.wb && Array.isArray(data.wb.accounts) ? data.wb.accounts : [])) {
            const remain = account && account.credits ? account.credits.remain : undefined
            if (typeof remain === 'number') before[account.uid] = remain
          }
          const result = await getJson(apiUrl('claim'), { method: 'POST', body: JSON.stringify({}) })
          if (!mounted.current) return
          if (result.snapshot) setData(result.snapshot)
          const gained = {}
          const afterAccounts = result.snapshot && result.snapshot.wb && Array.isArray(result.snapshot.wb.accounts)
            ? result.snapshot.wb.accounts
            : []
          for (const account of afterAccounts) {
            const now = account && account.credits ? account.credits.remain : undefined
            const was = before[account.uid]
            if (typeof now !== 'number' || typeof was !== 'number') continue
            if (now - was > 0) gained[account.uid] = now - was
          }
          const lines = (result.results || []).map((item) => {
            const delta = gained[item.uid]
            const tail = typeof delta === 'number' && delta > 0 ? ` +${fmt(delta)}` : ''
            return item.ok
              ? `✓ ${item.nickname} ${item.msg || t('已领取', 'claimed')}${tail}`
              : `· ${item.nickname} ${item.error || item.msg || t('未领取', 'not claimed')}`
          })
          setGains(gained)
          if (Object.keys(gained).length > 0) {
            setTimeout(() => { if (mounted.current) setGains({}) }, 10_000)
          }
          if (!result.ok) lines.unshift(`✗ ${result.error || `HTTP ${result.status}`}`)
          if (lines.length === 0) lines.push(t('没有可签到的账户', 'no account to check in'))
          const failed = result.ok === false || (result.results || []).some((item) => !item.ok)
          setToast({ text: lines.join('\n'), err: failed })
        } catch (cause) {
          if (mounted.current) setToast({ text: `✗ ${String((cause && cause.message) || cause)}`, err: true })
        } finally {
          if (mounted.current) setClaiming(false)
        }
      }, [data])

      const totals = (data && data.totals) || { remain: 0, wb: 0, ofm: 0 }
      const wb = data && data.wb
      const ofm = data && data.ofm
      const providers = data && data.providers
      const wbAccounts = (wb && wb.accounts) || []
      const ofmPending = (ofm && ofm.pending) || []
      const checkin = ofm && ofm.checkin
      const providerItems = (providers && providers.items) || []
      const llmItems = (data && data.llm && data.llm.items) || []
      const checkinReady = wbAccounts.some((account) => account.enabled && (account.credits.checkin ? !account.credits.checkin.todayCheckedIn : true))

      const updated = useMemo(() => (data && data.at ? when(data.at) : ''), [data])
      // 数据比两轮轮询还旧 -> 标黄，避免把旧数字当成实时值
      const stale = Boolean(data && data.at && Date.now() - Number(data.at) > POLL_MS * 2 + 5000)

      // 这里只交出数据与动作，不再交出「自己的一屏」。原来它自带标题、合计额度、
      // 刷新按钮和三段列表，和上方面板各画一遍同样的东西：可用余量出现两次、
      // 刷新按钮出现两次、「Our Free Model」的标题落在它自己渠道的下面。
      return {
        data, wb, ofm, providers, totals,
        wbAccounts, ofmPending, checkin, providerItems, llmItems,
        error, busy, claiming, toast, gains, checkinReady,
        updated, stale,
        refresh: () => load(true),
        claim,
      }

    }

    // 样式注入用 ctx.effect：Cordis 会把回调返回值当 disposer，若拿到 thenable 就一直
    // 等它，fiber 停在 LOADING、整个 web boot 直接抛错（2026-10-29 的真实崩溃原因）。
    // 所以下面那个 effect 只返回函数，别的什么都不返回。
    //
    // 0.2.0 之前这里还有 toDisposer / safeRegister 两个函数，用来给 slots 注册席位并
    // 把注册返回值安全地收进 disposer。融合后本半身不再注册任何席位（入口已并到右侧栏
    // 页签），这两个函数连同 Icon 图标一起删掉了——不是漏了，是不需要了。

    const DEFAULT_WB_BASE = 'http://127.0.0.1:8788'

    /**
     * 8788（workbuddy2api-hub）自己的用量看板，整页 iframe 嵌进来。
     *
     * 为什么不走同源反向代理：那页是 1MB 的整页 SPA，资源全是 `/` 开头的绝对路径，
     * 代理要重写全部路径；更要命的是它的登录令牌存在 sessionStorage，代理改不了
     * 那个存储域。8788 自己没发 X-Frame-Options / CSP frame-ancestors，可以直连嵌。
     *
     * 代价：它的登录闸门会在 iframe 里自己弹一次（口令进 iframe 自己的会话存储）。
     * 这里不代登录、不注入口令——那属于越权替用户做认证。
     */
    function WbFrame() {
      const [base, setBase] = useState(DEFAULT_WB_BASE)
      useEffect(() => {
        let alive = true
        getJson(apiUrl('status'))
          .then((next) => {
            if (!alive) return
            const url = next && next.wb && next.wb.baseUrl
            if (typeof url === 'string' && url !== '') setBase(url)
          })
          .catch(() => {})
        return () => { alive = false }
      }, [])
      return h('div', { className: 'crh-wbframe' },
        h('iframe', {
          className: 'crh-wbframe-el',
          src: base,
          title: 'WB Proxy',
          loading: 'lazy',
        }),
        h('div', { className: 'crh-wbframe-foot' },
          h('span', { className: 'crh-dim' }, base),
          h('a', { className: 'crh-more', href: base, target: '_blank', rel: 'noreferrer' },
            t('在新窗口打开', 'open in new window')),
        ),
      )
    }

    const exports = { name: 'dsh-credits-hub' }

    // 上半身的统一面板自己组装版面：这里交出「取数 + 动作」的 hook 与几个行部件，
    // 不再交出整屏组件——一屏只能有一个主人，否则两半身各画一遍同一批数字。
    exports.useCreditsStatus = useCreditsStatus
    exports.parts = { WbAccount, Providers, Chips }
    exports.WbFrame = WbFrame

    // 本半身不需要任何服务（不再注册席位，只把组件交给上半身），所以 inject 保持空数组。
    //
    // 历史教训也指向同一个结论：绝不要在这里声明 inject: ['slots']。Web boot 的激活校验
    // （见 index-*.js 的 IZ 函数）会在 entries 启动后立刻检查每个 entry 的 fiber 状态；
    // slots 是 entry 启动之后才 provide 的，写进 inject 会让 fiber 先 PENDING 再 LOADING，
    // 校验恰好落在这个窗口里就报 `dsh-credits-hub: loading`，整个界面起不来。
    exports.inject = []

    exports.apply = function apply(ctx) {
      try {
        ctx.effect(() => {
          if (typeof document === 'undefined' || document === null || typeof document.head === 'undefined') {
            return () => {}
          }
          const style = document.createElement('style')
          style.setAttribute('data-dsh-credits-hub', 'styles')
          style.textContent = STYLES
          document.head.appendChild(style)
          return () => {
            if (style.parentNode) style.parentNode.removeChild(style)
          }
        }, MODE_CSS)

        // 0.2.0：不再注册任何 slot 席位。
        //
        // 原来这里往主区注册 `main` 面板、往侧栏注册 `sidebar.panellist` 图标，于是
        // 「积分」有了两个入口。融合后入口统一到右侧栏那一个页签，Dashboard 由上半身
        // 的 UnifiedTabBody 直接渲染（见 exports.Dashboard），本半身只留样式注入。
        // 左侧栏因此不再出现积分图标——这是刻意的，不是漏注册。
      } catch (error) {
        // 兜底：插件自身出问题也不能把整个 web boot 拖崩。
        console.error('[dsh-credits-hub] 插件初始化失败', error)
      }
    }

      return exports
    })()

    exports.__internal = { routeUrl, summarizeKpi }
    return module.exports
  },
})
