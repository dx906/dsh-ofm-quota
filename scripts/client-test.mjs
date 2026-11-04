/**
 * 离线校验浏览器半身：在假 ModuleLoader + 假 slots/sidebarRightTabs 上跑
 * client.js 的 apply，确认它注册了一个原生 tab 类型 + 两个 keyed 席位。
 *
 * 跑法：node scripts/client-test.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const source = fs.readFileSync(path.join(here, '..', 'client.js'), 'utf8')

const registered = { tabs: [], slots: [] }
let entry = null

// 记录树而不是丢弃：`createElement: () => null` 会让「渲染会不会崩」变成不可测——
// 宿主在数据未到时的第一帧、以及三段切换，此前没有任何断言覆盖。
// paneOverride 只作用于被渲染组件的第一个 state（即统一 tab 的当前段），
// 子组件自己的 state 一律保持初值，避免把 Dashboard 的 data 覆盖成字符串。
let paneOverride = null
let paneOverrideUsed = false
const reactStub = {
  createElement: (type, props, ...children) => ({
    type,
    props: { ...(props ?? {}), children: children.length > 1 ? children : children[0] },
  }),
  useEffect: () => {},
  useCallback: fn => fn,
  useMemo: fn => fn(),
  useRef: () => ({ current: true }),
  useState: (value) => {
    if (paneOverride !== null && !paneOverrideUsed) {
      paneOverrideUsed = true
      return [paneOverride, () => {}]
    }
    return [value, () => {}]
  },
}

globalThis.window = {
  __ModuleLoader__: {
    load(definition) {
      entry = definition.factory(() => reactStub)
    },
  },
}
globalThis.document = {
  head: { appendChild() {} },
  documentElement: { lang: 'zh' },
  // 反代目录前缀下的页面 base：routeUrl 必须相对它解析，而不是钉在 origin root。
  baseURI: 'https://example.test/dataops/proxy/3080/',
  createElement: () => ({ setAttribute() {}, style: {}, parentNode: { removeChild() {} } }),
}
// Node 内置的 navigator 是只读 getter，用 defineProperty 覆盖。
Object.defineProperty(globalThis, 'navigator', {
  value: { language: 'zh' },
  writable: true,
  configurable: true,
})

// eval 而不是 import：client.js 是 ModuleLoader bundle，不是 ESM。
new Function(source)()

if (entry === null) throw new Error('client.js 未调用 __ModuleLoader__.load')
if (!Array.isArray(entry.inject)) throw new Error('client 必须声明 inject 数组')
if (typeof entry.apply !== 'function') throw new Error('client 必须导出 apply')

const slots = {
  inject(_seat, callback) {
    callback()
    return () => {}
  },
  register(descriptor, component) {
    registered.slots.push({ descriptor, component })
    return () => {}
  },
}

const tabs = {
  register(descriptor) {
    registered.tabs.push(descriptor)
    return () => {}
  },
}

const ctx = {
  effect(run) {
    run()
    return () => {}
  },
  get(name) {
    if (name === 'slots') return slots
    if (name === 'sidebarRightTabs') return tabs
    return undefined
  },
}

entry.apply(ctx)

// ── 断言 ────────────────────────────────────────────────────
const assert = (condition, message) => {
  if (!condition) throw new Error(message)
}

assert(registered.tabs.length === 0, `右侧栏 tab 类型应已退场，实际 ${registered.tabs.length}`)
assert(entry.inject.length === 1 && entry.inject[0] === 'slots',
  `client 只应依赖 slots，实际 ${entry.inject.join(',')}`)

const bySeat = seat => registered.slots.filter(item => item.descriptor.name === seat)
const panellist = bySeat('sidebar.panellist')
const panels = bySeat('main')
assert(panellist.length === 2, `左侧栏应有 2 个图标，实际 ${panellist.length}`)
assert(panels.length === 2, `main 应有 2 个面板，实际 ${panels.length}`)

// 图标 id 与 main key 必须一一配对：宿主按「同 id」把图标点击接到面板上，
// 少一边就是点了没反应，而且这个错误在界面上完全静默。
const iconIds = panellist.map(item => item.descriptor.id).sort()
const panelKeys = panels.map(item => item.descriptor.key).sort()
assert(JSON.stringify(iconIds) === JSON.stringify(panelKeys),
  `图标 id 与面板 key 必须一致：${iconIds.join(',')} vs ${panelKeys.join(',')}`)
assert(iconIds[0] === 'dsh-ofm-quota' && iconIds[1] === 'dsh-ofm-quota:8788',
  `面板 id 不符：${iconIds.join(',')}`)
for (const item of panellist) {
  const { label, order } = item.descriptor
  assert(typeof label === 'function', '侧栏图标的 label 必须是函数，否则不跟随语言')
  assert(typeof label() === 'string' && label() !== '', 'label 必须返回非空字符串')
  // 没有 order 的条目会被宿主收进「更多」，用户明确要求不要被收进去。
  assert(Number.isFinite(order), '侧栏图标必须有 order，否则会被收进「更多」')
}
assert(panellist[0].descriptor.order < panellist[1].descriptor.order, 'order 应稳定递增')

const chips = bySeat('conversation.input.right')
assert(chips.length === 1, `模型旁应有一个余额 chip，实际 ${chips.length}`)
assert(chips[0].descriptor.id === 'ofm-quota:balance', `chip id 不符：${chips[0].descriptor.id}`)
assert(bySeat('conversation.input.activity').length === 0,
  '不得占用 conversation.input.activity：那是 single 槽，已被 registerUi 占着')

// 组件在最小 props 下不得抛错。chip 首帧是 loading，必须安静返回 null，
// 不能在余额还没到时先画一个 0 或一个「—」。
for (const item of registered.slots) assert(typeof item.component === 'function', '席位必须注册组件')
const creditsPanel = panels.find(item => item.descriptor.key === 'dsh-ofm-quota').component
const wbPanel = panels.find(item => item.descriptor.key === 'dsh-ofm-quota:8788').component
const iconQuota = panellist.find(item => item.descriptor.id === 'dsh-ofm-quota').component
const iconWb = panellist.find(item => item.descriptor.id === 'dsh-ofm-quota:8788').component
assert(creditsPanel({}).type === 'div', '额度主面板应返回容器')
assert(wbPanel({}).type === 'div', '8788 主面板应返回容器')
iconQuota({ size: 20, active: true })
iconQuota({})
iconWb({ size: 20, active: false })
assert(chips[0].component({}) === null, '余额未就绪时 chip 必须返回 null（不能先画 0）')

// ── 路由 URL：绝不能带前导斜杠 ───────────────────────────────
//
// 这条锁住一个真实部署缺陷：`fetch('/api/ofm-quota/...')` 钉死在 origin root，
// 反代目录前缀下 404、Electron 的 dsh-app:// 壳下跨源。routeUrl 必须相对
// document.baseURI 解析。
//
// 上一版这里是**无效断言**：它靠「渲染组件 → useEffect 发请求」观察 URL，
// 但 react stub 的 useEffect 是空函数，于是 requested 恒为空数组，
// `if (requested.length > 0)` 从不成立，这条检查从未验证过任何东西
// （死代码审计 M-12）。
//
// 现在改成直接验证 routeUrl 的行为：从 bundle 里取出这个纯函数调用，
// 不依赖 React 渲染。为此 client.js 在 exports 上暴露了内部工具函数。
const { routeUrl } = entry.__internal ?? {}
if (typeof routeUrl !== 'function') throw new Error('client 必须暴露 routeUrl 供测试')

{
  const url = routeUrl('status')
  assert(!url.startsWith('/'), `路由 URL 不得以斜杠开头，实际 ${url}`)
  assert(url.startsWith('https://example.test/dataops/proxy/3080/api/ofm-quota/'),
    `路由 URL 必须相对 document.baseURI 解析，实际 ${url}`)
  // 前导斜杠的 pathname 也必须被正确拼到 base 之后，而不是顶掉目录前缀。
  const withSlash = routeUrl('/status')
  assert(withSlash.startsWith('https://example.test/dataops/proxy/3080/api/ofm-quota/'),
    `带前导斜杠的入参也必须剥掉，实际 ${withSlash}`)
  // 反向对照：以 base 为 null 时应退回相对路径（不抛错）。
  const savedBase = document.baseURI
  document.baseURI = ''
  try {
    const fallback = routeUrl('status')
    assert(!fallback.startsWith('/'), `无 baseURI 时也必须返回相对路径，实际 ${fallback}`)
  } finally {
    document.baseURI = savedBase
  }
}

// ── 主面板渲染：额度与积分必须在同一屏里 ──────────────────────
//
// 用户在 m01302 说「接口额度和积分其实是一件事」，所以主面板不再分段切换，
// 而是额度在上、积分在下堆叠。这条锁住三件只在浏览器里才会暴露的事：两段都在
// 同一棵树里、分隔线在、8788 是独立面板且 iframe 仍然 lazy。此前 createElement
// 桩直接返回 null，整棵树没有任何人看过。
const textOf = (node) => {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return textOf(node.props?.children)
}
const findAll = (node, className, out = []) => {
  if (!node || typeof node !== 'object') return out
  if (node.props?.className === className) out.push(node)
  const kids = node.props?.children
  for (const kid of Array.isArray(kids) ? kids : [kids]) findAll(kid, className, out)
  return out
}

{
  const tree = creditsPanel({})
  assert(tree.props?.className === 'ofmq-main', `主面板容器类名不符：${tree.props?.className}`)
  // 结构：main > [sec.quota > QuotaPanel, sep, sec.credits > Dashboard]
  const kids = tree.props.children
  assert(Array.isArray(kids) && kids.length === 3, `主面板必须恰好三段（额度/分隔/积分），实际 ${kids?.length}`)
  const quotaSec = kids[0]
  const creditsSec = kids[2]
  assert(quotaSec.props?.className === 'ofmq-main-sec ofmq-main-sec-quota',
    `第一段类名不符：${quotaSec.props?.className}`)
  assert(quotaSec.props.children?.type?.name === 'QuotaPanel',
    `第一段必须是接口额度面板，实际 ${quotaSec.props.children?.type?.name}`)
  assert(kids[1].props?.className === 'ofmq-main-sep', '两段之间必须有分隔线')
  assert(creditsSec.props?.className === 'ofmq-main-sec ofmq-main-sec-credits',
    `第三段类名不符：${creditsSec.props?.className}`)
  assert(creditsSec.props.children?.type?.name === 'Dashboard',
    `第三段必须是积分面板，实际 ${creditsSec.props.children?.type?.name}`)

  const dashTree = creditsSec.props.children.type({})
  assert(findAll(dashTree, 'crh-root').length > 0, 'Dashboard 首帧必须画出根节点（数据未到也不能崩）')
  assert(findAll(dashTree, 'crh-root')[0].props.ref !== undefined, 'Dashboard 根节点必须带 ref 以供高度兜底')
}

{
  const tree = wbPanel({})
  assert(tree.props?.className === 'ofmq-main-wb', `WB Proxy 面板容器类名不符：${tree.props?.className}`)
  const frameNode = tree.props.children
  assert(frameNode.type?.name === 'WbFrame', `8788 面板必须是 WbFrame，实际 ${frameNode.type?.name}`)
  const iframe = findAll(frameNode.type({}), 'crh-wbframe-el')
  assert(iframe.length === 1, '8788 面板必须画出 iframe')
  assert(iframe[0].props.src === 'http://127.0.0.1:8788',
    `iframe 默认地址应为 8788，实际 ${iframe[0].props.src}`)
  assert(iframe[0].props.loading === 'lazy', 'iframe 必须 lazy 加载，避免未打开时也拉整页 SPA')
}

// ── 首屏指标：什么时候才允许把余额加起来 ──────────────────────
//
// 面板顶上的「可用余额」必须能算准。上游多数渠道只回剩余、不回总额，单位还可能
// 是 credits / 次数 / unknown；只要有一个渠道缺数值、或单位混杂，求和出来的
// 数字就是编的。这条锁住那条边界，而不是只锁「有没有渲染出一个数字」。
const { summarizeKpi } = entry.__internal ?? {}
if (typeof summarizeKpi !== 'function') throw new Error('client 必须暴露 summarizeKpi 供测试')
{
  const two = summarizeKpi({
    channels: [{ remaining: 100, unit: 'credits' }, { remaining: 50, unit: 'credits' }],
    totals: { endpoints: 47, known: 12 },
    daily: [{ day: '2026-11-02', requests: 8 }, { day: '2026-11-03', requests: 1068 }],
    failures: [{ at: 1 }],
  })
  assert(two.canSum === true, '同单位且都有数值时必须允许求和')
  assert(two.total === 150, `求和结果不符：${two.total}`)
  assert(two.unit === 'credits', `单位不符：${two.unit}`)
  assert(two.endpoints === 47 && two.known === 12, '接口与已知额度计数必须原样透出')
  assert(two.todayRequests === 1068, `今日调用应取 daily 末条，实际 ${two.todayRequests}`)
  assert(two.failures === 1, '失败数必须透出给脚注')

  const missing = summarizeKpi({
    channels: [{ remaining: 100, unit: 'credits' }, { remaining: null, unit: 'credits' }],
  })
  assert(missing.canSum === false, '有渠道缺数值时不得求和（那是编数字）')
  assert(missing.channelCount === 2, '算不准时退回渠道数')

  const mixed = summarizeKpi({
    channels: [{ remaining: 100, unit: 'credits' }, { remaining: 50, unit: 'calls' }],
  })
  assert(mixed.canSum === false, '单位混杂时不得求和')

  const unknownUnit = summarizeKpi({ channels: [{ remaining: 7, unit: 'unknown' }] })
  assert(unknownUnit.canSum === true && unknownUnit.unit === '',
    'unknown 单位不算冲突，但不显示单位')

  const stale = summarizeKpi({
    channels: [{ remaining: 1, unit: 'credits', refreshedAt: Date.now() - 6 * 60 * 1000 }],
  })
  assert(stale.balanceStale === true, '超过 5 分钟未读的余额必须标陈旧')
  const fresh = summarizeKpi({
    channels: [{ remaining: 1, unit: 'credits', refreshedAt: Date.now() - 60 * 1000 }],
  })
  assert(fresh.balanceStale === false, '1 分钟前读到的余额不算陈旧')
}

// ── 首屏结构：数据未到时不画 0，低频内容必须收进折叠组 ─────────
{
  const quotaEl = creditsPanel({}).props.children[0].props.children
  const tree = quotaEl.type({ visible: true })
  assert(findAll(tree, 'ofmq-kpi').length === 0, '数据未到不得先画 0 余额')
  assert(findAll(tree, 'ofmq-fold').length === 3,
    `低频内容应恰好收成 3 个折叠组，实际 ${findAll(tree, 'ofmq-fold').length}`)
  const folds = findAll(tree, 'ofmq-fold').map(node => textOf(node).slice(0, 12))
  assert(folds.some(text => text.includes('兜底')) || folds.some(text => text.includes('fallback')),
    `必须有「兜底与自动切换」折叠组，实际 ${JSON.stringify(folds)}`)
}

// ── 第 1 步（纯 CSS）：一条流只能有一个左边缘、一套按钮度量 ────
{
  const near = needle => {
    const at = source.indexOf(needle)
    assert(at >= 0, `样式里找不到 ${needle}`)
    return source.slice(at, at + 240)
  }
  // 横向缩进只允许出现在 .ofmq-main 的 gutter 上，块自己不许再加左右内距
  for (const leftover of ['padding:0 14px', 'padding:14px 14px', 'padding:20px 14px',
    'padding:0 10px 14px', 'padding:0 2px', 'padding:6px 2px 2px']) {
    assert(!source.includes(leftover), `块级横向缩进应归零，不该再有 ${leftover}`)
  }
  assert(near('.ofmq-main { display:flex').includes('padding:0 var(--ofmq-gutter'),
    '.ofmq-main 必须用 gutter token 撑左右内距')
  assert(near('.ofmq-main .ofmq-root {').includes('gap:var(--ofmq-block'),
    '纵向节奏应交给 --ofmq-block')
  assert(/\.ofmq-main \.ofmq-btn,\s*\.ofmq-main-sec-credits \.crh-btn/.test(source),
    '两段按钮必须共用同一条度量规则')
  // 状态色：一个语义只留一个变量名与一个 fallback
  for (const dead of ['dsw-alias-warning', 'dsw-alias-label-error', '#3ba55c',
    '#ffba42', 'dsw-alias-state-warn,']) {
    assert(!source.includes(dead), `状态色应已收敛，不该再出现 ${dead}`)
  }
}

// ── 第 2 步：答案位独立成行、满格条退场、折叠头能键盘操作 ──────
{
  // 渠道卡不再画那条恒 100% 宽的绿条：上游只给剩余不给总额，铺满全宽在视觉上
  // 就是「满额」，与「没有分母」直接冲突。
  const at = source.indexOf('function ChannelCard({ card })')
  const end = source.indexOf('function QuotaRow', at)
  assert(at >= 0 && end > at, '找不到 ChannelCard 的函数体')
  const body = source.slice(at, end)
  assert(!body.includes("'ofmq-bar'"),
    '渠道卡不得再画进度条：总额未知，任何宽度都是编的')
  assert(body.includes("'ofmq-amount'"),
    '渠道卡必须把余额放进独立的答案位 ofmq-amount')

  // 折叠头必须是 button：div+onClick 键盘到不了，读屏也不知道开合状态
  const foldAt = source.indexOf('const fold = (open, onToggle, title, count, children)')
  assert(foldAt >= 0, '找不到折叠组的 fold()')
  const foldBody = source.slice(foldAt, foldAt + 420)
  assert(foldBody.includes("createElement('button'"), '折叠头必须是 button')
  assert(foldBody.includes("type: 'button'"), '折叠头 button 必须声明 type=button')
  assert(foldBody.includes("'aria-expanded'"), '折叠头必须带 aria-expanded')

  const tree = creditsPanel({}).props.children[0].props.children.type({ visible: true })
  const heads = findAll(tree, 'ofmq-section ofmq-fold-head')
  assert(heads.length === 3, `空数据下也该渲染 3 个折叠头，实际 ${heads.length}`)
  assert(heads.every(head => head.type === 'button'), '折叠头渲染出来必须是 button 元素')
  assert(heads.every(head => head.props['aria-expanded'] === 'false'),
    '默认收起时 aria-expanded 必须是 false')
}

// ── 第 3 步：单位不挤数字、刷新按钮退到折叠组、计数只说一遍 ────
{
  // 单位移进标签：320px 侧栏下第一格内容区约 84px，而「12.4k credits」要 93px，
  // 并排时被省略号吃掉的是数字本身——三块指标里最该读的那个数。
  const tileAt = source.indexOf('const kpiTile = (label, unit, value, foot, tone)')
  assert(tileAt >= 0, '找不到 kpiTile：单位应作为第二个参数、渲染进标签')
  // 用函数边界而不是固定字符窗口：窗口太短会让断言静默空转（写这段时踩过）。
  const kpiAt = source.indexOf('const kpi = status === null', tileAt)
  assert(kpiAt > tileAt, '找不到 kpiTile 的结束边界')
  const tileBody = source.slice(tileAt, kpiAt)
  assert(tileBody.includes("'ofmq-kpi-unit'"), '单位必须渲染成 ofmq-kpi-unit')
  assert(!tileBody.includes("createElement('small'"), '单位不得再跟数字并排')
  assert(source.includes('grid-template-columns:minmax(0,1.4fr) minmax(0,1fr) minmax(0,1fr)'),
    'KPI 网格必须允许列收缩（minmax(0,…)），否则单位会把数字挤出格子')

  // 计数只说一遍：标题行的 8/47 徽标与 KPI 是同一组数，两处都写等于催人比对。
  assert(!source.includes('ofmq-badge'), '标题行计数徽标应已删除')
  const freshAt = source.indexOf('const fresh = status === null')
  assert(freshAt >= 0, '找不到新鲜度行')
  const freshEnd = source.indexOf('// ── 首屏三块指标', freshAt)
  assert(freshEnd > freshAt, '找不到新鲜度行的结束边界')
  assert(!source.slice(freshAt, freshEnd).includes('totals?.endpoints'),
    '新鲜度行不得再重复接口条数（KPI 已报）')

  // 求不出总和时，标签必须承认它报的是渠道数，不能站在「可用余额」的位置上。
  assert(source.includes("t('渠道数', 'channels')"), '求不出总和时标签应写「渠道数」')

  // 手动刷新退到折叠组：它是最低频动作，不占首屏标题行。
  const headAt = source.indexOf('const head = createElement')
  const headBody = source.slice(headAt, source.indexOf('const refreshButtons'))
  assert(!headBody.includes("postJson('sync')"), '「同步」按钮不应再占标题行')
  assert(!headBody.includes("postJson('balances')"), '「刷新余额」按钮不应再占标题行')
  const controlsAt = source.indexOf('const controls = status === null')
  const controlsEnd = source.indexOf('const channelCards = Array.isArray', controlsAt)
  assert(controlsEnd > controlsAt, '找不到 controls 的结束边界')
  const controlsBody = source.slice(controlsAt, controlsEnd)
  assert(controlsBody.includes("'ofmq-actions'"), '折叠组里必须有手动刷新区')
  assert(controlsBody.includes('refreshButtons'), '折叠组必须真的渲染那两个按钮')

  const tree = creditsPanel({}).props.children[0].props.children.type({ visible: true })
  const foldTexts = findAll(tree, 'ofmq-fold').map(node => textOf(node).slice(0, 14))
  assert(foldTexts.some(text => text.includes('兜底')),
    `第一组标题应仍以「兜底」开头，实际 ${JSON.stringify(foldTexts)}`)
}

console.log('client-test PASS')
