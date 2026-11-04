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

// 主面板现在只有一个孩子，props.children 因此是标量而不是数组。
const mainSection = () => {
  const kids = creditsPanel({}).props.children
  return Array.isArray(kids) ? kids[0] : kids
}

{
  const tree = creditsPanel({})
  assert(tree.props?.className === 'ofmq-main', `主面板容器类名不符：${tree.props?.className}`)
  // 结构：main > sec.quota > QuotaPanel —— 一个版面只有一个主人。
  // 上一版是 [额度面板, 分隔线, 积分 Dashboard] 三段硬拼，于是 OFM 的段标题落在
  // 自己渠道卡下面、可用余量画两遍、「刷新」出现在三个地方。
  const kids = Array.isArray(tree.props.children) ? tree.props.children : [tree.props.children]
  assert(kids.length === 1, `主面板必须只有一个孩子，实际 ${kids.length}`)
  const quotaSec = kids[0]
  assert(quotaSec.props?.className === 'ofmq-main-sec ofmq-main-sec-quota',
    `面板段类名不符：${quotaSec.props?.className}`)
  assert(quotaSec.props.children?.type?.name === 'QuotaPanel',
    `面板段必须是额度与积分面板，实际 ${quotaSec.props.children?.type?.name}`)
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

// ── 首屏结构：总额度卡打头，来源分组，低频内容收进折叠组 ───────
{
  const quotaEl = mainSection().props.children
  const tree = quotaEl.type({ visible: true })
  assert(findAll(tree, 'ofmq-total').length === 1,
    `首屏必须恰好一张总额度卡，实际 ${findAll(tree, 'ofmq-total').length}`)
  assert(findAll(tree, 'ofmq-group').length === 3,
    `三个来源应各成一组，实际 ${findAll(tree, 'ofmq-group').length}`)
  assert(findAll(tree, 'ofmq-fold').length === 2,
    `低频内容应恰好收成 2 个折叠组，实际 ${findAll(tree, 'ofmq-fold').length}`)
  const folds = findAll(tree, 'ofmq-fold').map(node => textOf(node).slice(0, 14))
  assert(folds.some(text => text.includes('用量')) && folds.some(text => text.includes('多车道')),
    `两个折叠组应是「用量与趋势」「多车道与切换」，实际 ${JSON.stringify(folds)}`)
  // 「兜底、刷新与切换」整组删除：兜底去向进了「多车道与切换」，刷新进了页头工具栏。
  assert(!folds.some(text => text.includes('兜底')),
    `「兜底、刷新与切换」是重复功能，必须整组删除，实际 ${JSON.stringify(folds)}`)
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
  // 一条流里只剩一套按钮度量：积分段的 .crh-btn 联选择器随 Dashboard 一起退场，
  // 它当初存在的理由是「两段按钮一个 22px 一个 30px」——现在只有一个段。
  assert(near('.ofmq-main .ofmq-btn {').includes('padding:5px 10px'),
    '按钮度量必须统一为 5px 10px')
  assert(!source.includes('.ofmq-main-sec-credits'),
    '积分半身不再自己画一屏，-credits 的父选择器应已删除')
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

  const tree = mainSection().props.children.type({ visible: true })
  const heads = findAll(tree, 'ofmq-section ofmq-fold-head')
  assert(heads.length === 2, `空数据下也该渲染 2 个折叠头，实际 ${heads.length}`)
  assert(heads.every(head => head.type === 'button'), '折叠头渲染出来必须是 button 元素')
  assert(heads.every(head => head.props['aria-expanded'] === 'false'),
    '默认收起时 aria-expanded 必须是 false')
}

// ── 计数只说一遍 ────────────────────────────────────────────
{
  // 计数只说一遍：标题行的 8/47 徽标与总额度卡是同一组数，两处都写等于催人比对。
  assert(!source.includes('ofmq-badge'), '标题行计数徽标应已删除')
  const freshAt = source.indexOf('const fresh = status === null')
  assert(freshAt >= 0, '找不到新鲜度行')
  const freshEnd = source.indexOf('const fallbackRow', freshAt)
  assert(freshEnd > freshAt, '找不到新鲜度行的结束边界')
  assert(!source.slice(freshAt, freshEnd).includes('totals?.endpoints'),
    '新鲜度行不得再重复接口条数（总额度卡已报）')

  // 取不到合计时给破折号：0 表示「刚好用完」，跟「不知道」是两回事。
  assert(source.includes("totalRemain === null ? '—' : formatNumber(totalRemain)"),
    '取不到合计时必须显示 —，不许拿 0 顶替')
  // 合计用服务端给的数字，不在前端把混单位的余额加起来。
  assert(!source.includes('kpiData.total'), '总额度不得由前端求和冒充')
}

// ── 第 4 步：工具栏在右上、总额度卡带来源小字、按来源分三组 ──────
{
  const headAt = source.indexOf('const head = createElement')
  assert(headAt >= 0, '找不到 QuotaPanel 的 head')
  const headEnd = source.indexOf('const channelCards = Array.isArray', headAt)
  assert(headEnd > headAt, '找不到 head 的结束边界')
  const headBody = source.slice(headAt, headEnd)
  assert(headBody.includes("'ofmq-toolbar'"), '刷新/领取/自动切换必须收进页头工具栏')
  assert(headBody.includes("postJson('sync')"), '刷新必须是工具栏上的一个动作')
  assert(headBody.includes('credits.claim()'), '领取积分必须是工具栏上的一个按钮')
  assert(headBody.includes('autoSwitch'), '自动切换开关必须在工具栏里')
  // 反过来：这些动作不许再散落到下半页。
  assert(!source.includes('const refreshButtons'), '「同步/刷新余额」两个按钮应已并入工具栏')
  assert(!source.includes('const controls = status === null'), '「兜底、刷新与切换」折叠组应整组删除')

  // 从合计的取值开始切：来源小字（WB Proxy X · OFM Y）在卡片之前拼好，
  // 只从 `const totalCard` 切会把它整段漏掉。
  const totalAt = source.indexOf('const totalRemain = asNum(')
  assert(totalAt >= 0, '找不到总额度卡的取值段')
  const totalEnd = source.indexOf('const group = (title, note, children)', totalAt)
  assert(totalEnd > totalAt, '找不到总额度卡的结束边界')
  const totalBody = source.slice(totalAt, totalEnd)
  assert(totalBody.includes("'ofmq-total-src'"), '总额度卡必须用小字写明各来源的总额')
  assert(totalBody.includes('WB Proxy') && totalBody.includes('OFM'),
    '来源小字必须点名 WB Proxy 与 OFM')
  assert(totalBody.includes("'ofmq-total-meta'"), '总额度卡还该有一行渠道/接口/今日调用')

  const tree2 = mainSection().props.children.type({ visible: true })
  const groupTitles = findAll(tree2, 'ofmq-group-title').map(node => textOf(node))
  // 一个来源一组：WB Proxy → 各渠道来源 → 已填入的密钥。中间那段的组数取决于
  // 本机登录了几个渠道，所以只能断言「至少一组」，不能钉死成 3。
  assert(groupTitles.length >= 3,
    `至少三组（WB Proxy / 渠道来源 / 密钥），实际 ${JSON.stringify(groupTitles)}`)
  assert(groupTitles[0].includes('WB Proxy'), `第一组应是 WB Proxy 账户，实际 ${groupTitles[0]}`)
  assert(/密钥|keys/i.test(groupTitles[groupTitles.length - 1]),
    `最后一组应是已填入的提供商 API 密钥，实际 ${groupTitles[groupTitles.length - 1]}`)
  assert(groupTitles.slice(1, -1).length >= 1, 'WB Proxy 与密钥之间必须至少有一个渠道来源组')
}

// ── P1 打磨：悬停反馈只给真能点的东西、字号不落半像素、版面不抖 ──────
{
  assert(!source.includes('.ofmq-row:hover'),
    '卡片行不可点，不许给悬停底色——那是假承诺')
  const line1At = source.indexOf('.ofmq-line1 {')
  assert(line1At >= 0, '找不到 .ofmq-line1 规则')
  assert(!source.slice(line1At, line1At + 300).includes('align-items:baseline'),
    '车道胶囊带描边，baseline 对齐会把它往下拽一格')
  assert(!source.includes('font-size:10.5px'), '10.5px 是半像素字号，必须落到 11px')
  const freshAt2 = source.indexOf('.ofmq-fresh {')
  assert(freshAt2 >= 0, '找不到 .ofmq-fresh 规则')
  const freshRule = source.slice(freshAt2, source.indexOf('}', freshAt2))
  assert(freshRule.includes('display:grid') && !freshRule.includes('flex-wrap'),
    '新鲜度恒为两条，用定宽网格；flex-wrap 会让整页高度抖动')
  assert(/\.ofmq-search \{[^}]*cursor:text/.test(source), '搜索框光标必须是 I 型')
  assert(source.includes('.ofmq-search:hover { background:transparent; }'),
    '搜索框是输入框，悬停不该有按钮底色')
  assert(/\.ofmq-main-wb \{[^}]*padding:/.test(source),
    'WB Proxy 页是独立一页，留白要自己给，否则 iframe 贴边')
}

// ── 按来源声明显示：主清单只给来源自己声明的接口，其余收进「历史调用痕迹」 ──
{
  const declaredAt = source.indexOf('const declaredRows = ')
  assert(declaredAt >= 0, '找不到主清单的取数（declaredRows）')
  const declaredLine = source.slice(declaredAt, source.indexOf('\n', declaredAt))
  assert(declaredLine.includes('row.declared === true'),
    '主清单必须只取来源声明过的接口，否则调用痕迹又混进来')

  const undeclaredAt = source.indexOf('const undeclaredRows = ')
  assert(undeclaredAt >= 0, '找不到历史痕迹的取数（undeclaredRows）')
  const undeclaredLine = source.slice(undeclaredAt, source.indexOf('\n', undeclaredAt))
  assert(undeclaredLine.includes('row.declared !== true'),
    '历史痕迹必须是「不是声明过的」那一半，两半才不重不漏')

  // 痕迹列表要真的渲染 undeclaredRows，而不是复制一份主清单。
  const traceAt = source.indexOf('const traceList = ')
  assert(traceAt >= 0, '找不到历史痕迹列表 traceList')
  const traceEnd = source.indexOf('const ', traceAt + 10)
  assert(traceEnd > traceAt, '找不到 traceList 的结束边界')
  assert(source.slice(traceAt, traceEnd).includes('undeclaredRows.map'),
    '痕迹列表必须渲染 undeclaredRows')

  // 痕迹不能默认展开，否则等于没折叠。
  assert(/const \[showTraces, setShowTraces\] = useState\(false\)/.test(source),
    '历史调用痕迹默认收起，不能让几十条脏数据占满首屏')
  const foldAt = source.indexOf('fold(showTraces,')
  assert(foldAt >= 0, '找不到痕迹折叠组的挂载点')
  // 折叠组的标题与条数就写在这句调用的下一行，取三行即可，不去猜 `),\n` 的位置。
  const foldCall = source.slice(foldAt).split('\n').slice(0, 3).join('\n')
  assert(foldCall.includes('历史调用痕迹'), `痕迹折叠组标题必须点名，实际 ${foldCall}`)
  assert(foldCall.includes('undeclaredRows.length'),
    '折叠组标题要报条数，否则用户不知道里面有多少')

  // 总额度卡必须说明这次的清单是按哪个来源核对的。
  const noteAt = source.indexOf('.ofmq-total-note {')
  assert(noteAt >= 0, '找不到 .ofmq-total-note 规则（来源核对说明）')
  const noteRule = source.slice(noteAt, source.indexOf('}', noteAt))
  assert(noteRule.includes('opacity'),
    '来源核对说明是附注，必须压住权重，不能与金额抢视线')
}

// ── 凭证过期：账号全过期的渠道不能算「可用」，卡上要认账 ──────────────
{
  const cardAt = source.indexOf('function ChannelCard(')
  assert(cardAt >= 0, '找不到 ChannelCard')
  // 整个 client.js 缩进在导出函数里，所以下一个函数声明前面是缩进而不是行首。
  const restAfterCard = source.slice(cardAt + 10)
  const nextFn = restAfterCard.search(/\n\s+(?:async\s+)?function\s/)
  assert(nextFn > 0, '找不到 ChannelCard 的结束边界')
  const cardBody = restAfterCard.slice(0, nextFn)
  assert(cardBody.includes('expiredAccounts'),
    '渠道卡必须读取过期账号数，否则过期渠道会伪装成可用')
  assert(cardBody.includes('已过期') || cardBody.includes('expired'),
    '过期必须说成人话（凭证已过期 / 需重新登录），不能只给内部字段')
}

// ── 渠道可用性：凭证全过期的渠道不许装成可用渠道 ──────────────
{
  assert(source.includes('const liveCards = channelCards.filter(card => card.enabled !== false)'),
    '渠道卡要先分出「可用」的一摞，判据用后端算好的 enabled')
  assert(source.includes('const deadCards = channelCards.filter(card => card.enabled === false)'),
    '凭证全过期的渠道必须单独分出来；codearts 三个账号早就过期了，不能混在主清单里')
  assert(source.includes('liveCards.map(card => sourceGroupOf(card, false))'),
    '主渠道清单只渲染可用渠道，并且一个来源一组')
  assert(source.includes("t('已失效渠道', 'retired channels')"),
    '失效渠道要有一个明确的折叠组，而不是静默消失——用户得能看见它为什么没了')
  assert(source.includes('const [showDead, setShowDead] = useState(false)'),
    '失效渠道默认收起：过期的东西不该占首屏，但不能不给入口')
  assert(source.includes("${liveCards.length} ${t('个渠道', 'channels')}"),
    '总额度卡报的渠道数必须是可用渠道数')
  assert(source.includes('...deadCards.map((card, index) => createElement('),
    '失效渠道必须真的渲染出来；只留一个标题、卡片不画，等于静默删掉')
  assert(source.includes('fold(showDead,'),
    '失效渠道要挂在折叠组上才有入口，否则收起来就再也打不开了')
  assert(source.includes('个凭证已过期'),
    '总额度卡要另注还有几个渠道的凭证过期了，不能只报一个偏小的数')
}

// ── 按来源分组：CodeArts 这类来源必须与 Our Free Model 平级，各占一组 ────
//
// CodeArts 不在 catalog.json 里、也不在 WB Proxy 的 21 个里，它是 DSH 内置的
// 独立渠道插件，自己声明 13 个接口。上一版把 5 个来源的卡全塞进一个叫
// 「Our Free Model」的组，标题和内容不是一回事。
{
  assert(source.includes('const sourceGroupOf = (card, dead) =>'),
    '一个来源一组必须由一个函数统一生成，否则各来源的样子会漂移')
  assert(source.includes("card.displayName || card.provider"),
    '组标题要用后端给的渠道名（华为云 CodeArts 等），不能直接把 provider id 摆上桌')
  assert(source.includes('card.declaredModels > 0'),
    '来源未核对清单时必须如实标注，不能假装它提供了 0 个接口')
  assert(source.includes('card.declaredModelIds'),
    '组里要能列出「这个来源提供哪些接口」，只报个数等于让人再去别处数')
  assert(source.includes("'ofmq-source-models'"),
    '接口名要有自己的样式，混在额度行里读不出层次')
  assert(source.includes('...sourceGroups'),
    '来源组必须真的展开进页面；只算不渲染等于没做')
  assert(source.includes("t('渠道账号', 'channel accounts')"),
    '没有可用渠道时要给一句人话，而不是直接空白')
}

console.log('client-test PASS')
