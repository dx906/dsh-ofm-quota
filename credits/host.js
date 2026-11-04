/**
 * dsh-credits-hub — Host 半身。
 *
 * 0.2.0 起并入 dsh-ofm-quota，作为 credits/ 子模块由 index.js 的 apply 直接调用，
 * 不再作为独立插件注册。搬迁方式是原样复制：基线 commit 与本文件源版本逐字节相同。
 *
 * 只做三件事：
 *   1. 读本机台账（Our Free Model 渠道账号 / 配额台账 / 自动签到状态）；
 *   2. 用面板口令向 127.0.0.1:8788 取账户与积分，并代发一键签到；
 *   3. 把汇总快照挂到 /api/credits-hub/*，供左侧栏页面消费。
 *
 * 安全边界：8788 的面板口令与账户 apiKey 只在本文件内使用，
 * 出站的快照里永远不含口令，账户字段走白名单，密钥一律遮罩。
 */

import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const name = 'credits-hub'

const DEFAULTS = {
  wbBaseUrl: 'http://127.0.0.1:8788',
  wbPanelPassword: 'admin',
  cacheTtlMs: 15000,
  requestTimeoutMs: 20000,
  // 读哪个 profile 的 cordis.patch.yml 来判断「已填入的提供商」
  profile: 'desktop',
}

const ROUTE_PREFIX = '/api/credits-hub'

/* ── 小工具 ─────────────────────────────────────────────── */

function num(value, fallback = 0) {
  const n = typeof value === 'number' ? value : Number(value)
  // 四舍五入到 4 位小数：上游有些余额是浮点累加出来的（如 446.39559999999994）。
  return Number.isFinite(n) ? Math.round(n * 10000) / 10000 : fallback
}

function str(value) {
  return typeof value === 'string' ? value : ''
}

function maskKey(raw) {
  const key = str(raw)
  if (key === '') return ''
  if (key.length <= 8) return '••••'
  // 长 key 露前 6 位（`sk-ws-` 这种是格式前缀，不算信息）+ 后 4 位
  const head = key.length > 20 ? key.slice(0, 6) : key.slice(0, 3)
  return `${head}••••${key.slice(-4)}`
}

function resolveDshHome() {
  const env = str(process.env.DSH_HOME).trim()
  return env === '' ? join(homedir(), '.dsh') : env
}

async function readText(path) {
  try {
    return await readFile(path, 'utf8')
  } catch {
    return ''
  }
}

async function readJson(path) {
  try {
    const text = await readFile(path, 'utf8')
    return text.trim() === '' ? null : JSON.parse(text)
  } catch {
    return null
  }
}

/** 把一次数据源读取包成「永不抛出」的结果，失败只降级为 ok:false + error。 */
async function guard(task) {
  try {
    return { ok: true, ...(await task()) }
  } catch (error) {
    return { ok: false, error: String((error && error.message) || error) }
  }
}

/* ── 8788 面板客户端 ───────────────────────────────────── */

class WbPanel {
  constructor(config) {
    this.config = config
    this.token = ''
  }

  get base() {
    return str(this.config.wbBaseUrl).replace(/\/+$/, '')
  }

  async call(path, init = {}) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), num(this.config.requestTimeoutMs, 20000))
    try {
      const headers = { 'content-type': 'application/json', ...(init.headers || {}) }
      if (this.token !== '') headers['x-panel-token'] = this.token
      const response = await fetch(`${this.base}${path}`, { ...init, headers, signal: controller.signal })
      const text = await response.text()
      let body = null
      try {
        body = text === '' ? null : JSON.parse(text)
      } catch {
        body = { raw: text.slice(0, 400) }
      }
      return { status: response.status, body }
    } finally {
      clearTimeout(timer)
    }
  }

  async login(force = false) {
    if (this.token !== '' && !force) return
    const result = await this.call('/panel/login', {
      method: 'POST',
      body: JSON.stringify({ password: str(this.config.wbPanelPassword) }),
    })
    const token = str(result.body && result.body.token)
    if (result.status === 200 && token !== '') {
      this.token = token
      return
    }
    this.token = ''
    throw new Error(
      result.status === 401
        ? '面板口令不对，改 config.wbPanelPassword'
        : `登录 8788 失败：HTTP ${result.status}`,
    )
  }

  /** 带一次自动重登的请求。 */
  async request(path, init) {
    await this.login()
    let result = await this.call(path, init)
    if (result.status === 401) {
      await this.login(true)
      result = await this.call(path, init)
    }
    return result
  }

  async getJson(path) {
    const result = await this.request(path)
    if (result.status !== 200 || result.body === null) {
      throw new Error(`${path} 返回 HTTP ${result.status}`)
    }
    return result.body
  }
}

/* ── 三处数据源 ─────────────────────────────────────────── */

function pickPackages(list) {
  if (!Array.isArray(list)) return []
  return list
    .map((item) => ({
      name: str(item && item.name),
      remain: num(item && item.remain),
      size: num(item && item.size),
      used: num(item && item.used),
      expireTime: str(item && item.expire_time),
      daysLeft: item && item.days_left !== null && item.days_left !== undefined ? num(item.days_left) : null,
      grantReason: str(item && item.grant_reason),
    }))
    .sort((a, b) => b.remain - a.remain)
}

/** 8788 的账户视图字段很多，其中含 apiKey —— 只放行白名单字段。 */
function pickWbAccount(view) {
  const credits = (view && view.credits) || {}
  const checkin = credits.checkin || null
  const expiring = credits.earliest_expiring || null
  return {
    uid: str(view && view.uid),
    nickname: str(view && view.nickname) || str(view && view.uid).slice(0, 8),
    product: str(view && view.product),
    realm: str(view && view.realm),
    platform: str(view && view.platform),
    enabled: (view && view.enabled) !== false,
    needRelogin: view && view.needRelogin === true,
    lastError: str(view && view.lastError),
    expiresAt: view && Number.isFinite(view.expiresAt) ? view.expiresAt : null,
    canCheckin: view && view.canCheckin === true,
    lastCheckin: str(view && view.lastCheckin),
    tier: str(view && view.tier),
    credits: {
      remain: num(credits.remain),
      used: num(credits.used),
      size: num(credits.size),
      remainPercent: str(credits.remain_percent),
      usedPercent: str(credits.used_percent),
      isPaid: credits.is_paid_user === true,
      updatedIso: str(credits.updated_iso),
      checkin:
        checkin === null
          ? null
          : {
              todayCheckedIn: checkin.today_checked_in === true,
              streakDays: num(checkin.streak_days),
              dailyCredit: num(checkin.daily_credit),
              todayCredit: num(checkin.today_credit),
              active: checkin.active === true,
            },
      earliestExpiring:
        expiring === null
          ? null
          : {
              name: str(expiring.name),
              remain: num(expiring.remain),
              daysLeft: expiring.days_left !== null && expiring.days_left !== undefined ? num(expiring.days_left) : null,
              cycleEnd: str(expiring.cycle_end_time),
            },
      packages: pickPackages(credits.packages),
    },
  }
}

async function collectWb(panel) {
  const body = await panel.getJson('/accounts')
  const accounts = Array.isArray(body.accounts) ? body.accounts.map(pickWbAccount) : []
  const remain = accounts.reduce((sum, item) => sum + (item.enabled ? item.credits.remain : 0), 0)
  return {
    baseUrl: panel.base,
    accounts,
    remain,
    usable: body.usable ?? null,
  }
}

/** Our Free Model：配额台账 + 渠道账号状态 + 自动签到记录。 */
async function collectOfm(home) {
  const [ledger, state, checkin] = await Promise.all([
    readJson(join(home, 'ofm-quota', 'ledger.json')),
    readJson(join(home, 'channel-pack', 'state.json')),
    readJson(join(home, 'channel-pack', 'auto-checkin.json')),
  ])
  const accounts = Array.isArray(state && state.accounts) ? state.accounts : []
  const stateById = new Map(accounts.map((item) => [str(item.id), item]))

  const providers = []
  const covered = new Set()
  const bundles = (ledger && ledger.accounts) || {}
  for (const [provider, entry] of Object.entries(bundles)) {
    const rows = Array.isArray(entry && entry.rows) ? entry.rows : []
    const mapped = rows.map((row) => {
      const accountId = str(row.accountId)
      covered.add(accountId)
      const live = stateById.get(accountId) || null
      return {
        accountId,
        nickname: str(row.nickname) || accountId.slice(0, 12),
        remaining: num(row.remaining),
        total: num(row.total),
        unit: str(row.unit) || 'credits',
        error: str(row.error),
        expiredTotal: num(row.expiredTotal),
        enabled: live ? live.enabled !== false : true,
        refreshable: live ? live.refreshable === true : false,
        expiresAt: live && Number.isFinite(live.expiresAt) ? live.expiresAt : null,
        packages: (Array.isArray(row.packages) ? row.packages : [])
          .map((pack) => ({
            name: str(pack && pack.name),
            remaining: num(pack && pack.remaining),
            total: num(pack && pack.total),
            used: num(pack && pack.used),
          }))
          .sort((a, b) => b.remaining - a.remaining),
      }
    })
    providers.push({
      provider,
      ok: (entry && entry.ok) !== false,
      unit: str(entry && entry.unit) || 'credits',
      at: num(entry && entry.at),
      total: num(entry && entry.total),
      rows: mapped,
    })
  }

  // 台账里还没查过余额的渠道账户也列出来，标成「未取到余额」而不是凭空 0。
  const pending = accounts
    .filter((item) => !covered.has(str(item.id)))
    .map((item) => ({
      accountId: str(item.id),
      provider: str(item.provider),
      nickname: str(item.nickname) || str(item.id).slice(0, 12),
      enabled: item.enabled !== false,
      refreshable: item.refreshable === true,
      expiresAt: Number.isFinite(item.expiresAt) ? item.expiresAt : null,
    }))

  providers.sort((a, b) => b.total - a.total)

  // 当前实际在用的接口：取 ofm-quota 台账里最近一次真实调用的 provider，再配上
  // 它在上面 providers 里的余额。语义是「上一次请求真的走了谁」，不是「composer
  // 里选中的是谁」——后者浏览器端拿不到（客户端没有 model 选择服务）。
  // 余额取不到时给 null 而不是 0：前端要显式写「取不到」，不能拿 0 冒充。
  const endpointStats = (ledger && ledger.endpoints) || {}
  let recent = null
  for (const [key, value] of Object.entries(endpointStats)) {
    const at = num(value && value.lastAt)
    if (!Number.isFinite(at) || at <= 0) continue
    if (recent === null || at > recent.at) recent = { key, at, value }
  }
  let active = null
  if (recent !== null) {
    const provider = str(recent.value && recent.value.provider) || str(recent.key).split('/')[0]
    const suffix = str(recent.key).split('/').slice(1).join('/')
    const hit = providers.find((item) => item.provider === provider) || null
    active = {
      provider,
      model: str(recent.value && recent.value.model) || suffix,
      at: recent.at,
      ok: hit !== null && hit.ok !== false,
      unit: hit === null ? '' : hit.unit,
      remaining: hit === null ? null : hit.total,
    }
  }

  return {
    home,
    providers,
    active,
    pending,
    remain: providers.reduce((sum, provider) => sum + provider.total, 0),
    checkin:
      checkin === null
        ? null
        : {
            enabled: checkin.enabled === true,
            lastDate: str(checkin.lastDate),
            lastResult: str(checkin.lastResult),
            lastAt: num(checkin.lastAt),
            channels: Array.isArray(checkin.channels)
              ? checkin.channels.map((item) => ({ provider: str(item && item.provider), text: str(item && item.text) }))
              : [],
          },
    gatewayEnabled: state ? state.gatewayEnabled === true : null,
  }
}

/**
 * 把 `.credentials.yaml` 的 refs 段读成 { ENV名: 值 }，用于判断「key 到底存没存」。
 * 文件是 YAML，这里只认 refs: 下两空格缩进的 `NAME: '值'` 行，够用且不引依赖。
 */
async function collectCredentialRefs(home) {
  const text = await readText(join(home, '.credentials.yaml'))
  const refs = {}
  let inRefs = false
  for (const line of text.split(/\r?\n/)) {
    if (/^refs:\s*$/.test(line)) {
      inRefs = true
      continue
    }
    if (!inRefs) continue
    if (/^[^\s#]/.test(line)) {
      inRefs = false
      continue
    }
    const match = /^\s{2}([A-Za-z0-9_]+):\s*(.*)$/.exec(line)
    if (match === null) continue
    let value = match[2].trim()
    if (
      (value.startsWith("'") && value.endsWith("'")) ||
      (value.startsWith('"') && value.endsWith('"'))
    ) {
      value = value.slice(1, -1)
    }
    refs[match[1]] = value
  }
  return refs
}

/**
 * 已填入的提供商 —— 权威来源是 profile 的 `cordis.patch.yml`：
 * 哪个插件声明了 provider、用什么 api/baseURL、要哪个 apiKeyEnv。
 * 只看 `dsh-llm-*` 段，外加 agent-default-model 判断谁是当前默认。
 */
async function collectLlmProviders(home, profileName) {
  const patch = join(home, 'profiles', str(profileName) || 'desktop', 'cordis.patch.yml')
  const text = await readText(patch)
  if (text === '') return { items: [], defaults: null, source: patch, ok: false }

  const refs = await collectCredentialRefs(home)
  const items = []
  const defaults = { provider: '', model: '' }

  let plugin = ''
  let current = null
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/\s+$/, '')
    if (/^- id:/.test(line)) {
      plugin = ''
      current = null
      continue
    }
    const nameLine = /^ {2}name:\s*"?([^"\s]+)"?\s*$/.exec(line)
    if (nameLine !== null) {
      plugin = nameLine[1]
      continue
    }
    // agent-default-model：谁是当前默认提供商/模型
    if (plugin.endsWith('dsh-agent-default-model')) {
      const m = /^ {4}(provider|model):\s*(.+)$/.exec(line)
      if (m !== null) defaults[m[1]] = m[2].trim()
      continue
    }
    // provider 键（缩进正好 6 空格），且只认 LLM 适配器插件段
    const providerKey = /^ {6}([A-Za-z0-9_.-]+):\s*$/.exec(line)
    if (providerKey !== null && !/dsh-llm/.test(plugin)) {
      current = null
      continue
    }
    if (providerKey !== null) {
      current = {
        id: providerKey[1],
        plugin,
        api: '',
        baseUrl: '',
        apiKeyEnv: '',
        modelCount: 0,
      }
      items.push(current)
      continue
    }
    if (current === null) continue
    const field = /^ {8}(apiKeyEnv|apiKey|api|baseURL|baseUrl|base_url):\s*(.+)$/.exec(line)
    if (field !== null) {
      const value = field[2].trim()
      if (field[1] === 'apiKeyEnv') current.apiKeyEnv = value
      else if (field[1] === 'apiKey') current.apiKey = value
      else if (field[1] === 'api') current.api = value
      else current.baseUrl = value
      continue
    }
    if (/^ {10}- (id|name):/.test(line)) current.modelCount += 1
  }

  const shaped = items.map((item) => {
    const envName = item.apiKeyEnv
    const stored = envName !== '' && typeof refs[envName] === 'string' ? refs[envName] : ''
    const fromEnv = envName !== '' && str(process.env[envName]) !== '' ? str(process.env[envName]) : ''
    const raw = stored !== '' ? stored : fromEnv !== '' ? fromEnv : str(item.apiKey)
    return {
      id: item.id,
      plugin: item.plugin,
      api: item.api,
      baseUrl: item.baseUrl,
      apiKeyEnv: envName,
      keyPresent: raw !== '',
      keyMask: maskKey(raw),
      keyLength: raw.length,
      keySource: stored !== '' ? 'credentials' : fromEnv !== '' ? 'env' : str(item.apiKey) !== '' ? 'patch' : '',
      modelCount: item.modelCount,
      isDefault: item.id === defaults.provider,
    }
  })

  return { items: shaped, defaults, source: patch, ok: true }
}

/** OFM「自定义 API 订阅」（如 WB Proxy），与上面的 DSH 提供商分开列，一律遮罩。 */
async function collectProviders(home) {
  const file = await readJson(join(home, 'our-free-model', 'subscriptions', 'credentials.json'))
  const list = Array.isArray(file && file.accounts) ? file.accounts : []
  const items = list.map((entry) => {
    const credentials = (entry && entry.credentials) || {}
    const raw = str(credentials.apiKey) || str(entry && entry.apiKey)
    return {
      id: str(entry && entry.id),
      label: str(entry && entry.label) || str(entry && entry.provider) || '未命名',
      provider: str(entry && entry.provider),
      baseUrl: str(entry && entry.baseUrl),
      format: str(entry && entry.format),
      enabled: (entry && entry.enabled) !== false,
      modelCount: Array.isArray(entry && entry.models) ? entry.models.length : 0,
      models: Array.isArray(entry && entry.models) ? entry.models.slice(0, 60).map(str) : [],
      keyMask: maskKey(raw),
      keyPresent: raw !== '',
      updatedAt: entry && Number.isFinite(entry.updatedAt) ? entry.updatedAt : null,
    }
  })
  return { items }
}

/* ── 快照 ───────────────────────────────────────────────── */

/**
 * 汇总三处数据源。任何一处失败都只影响它自己那一栏。
 * 独立导出，便于脱离 Cordis 直接跑自测。
 */
export async function collectSnapshot(config, state) {
  const cfg = { ...DEFAULTS, ...(config || {}) }
  const home = (state && state.home) || resolveDshHome()
  const panel = state && state.panel ? state.panel : new WbPanel(cfg)
  const [wb, ofm, providers, llm] = await Promise.all([
    guard(() => collectWb(panel)),
    guard(() => collectOfm(home)),
    guard(() => collectProviders(home)),
    guard(() => collectLlmProviders(home, cfg.profile)),
  ])
  const wbRemain = wb.ok ? num(wb.remain) : 0
  const ofmRemain = ofm.ok ? num(ofm.remain) : 0
  // 名义 provider 与渠道账号不是同一套名字。DSH 里选中的 `wb-proxy` 的 baseURL 是
  // `http://127.0.0.1:8788/v1`（见 profile 的 cordis.patch.yml），它的额度就是 8788
  // 面板上那点积分，不在 ofm 渠道账号表里。不补这条映射，模型旁的 chip 会长期显示
  // 「取不到」——而它明明能取到。
  if (ofm && ofm.active && ofm.active.remaining === null && wb && wb.ok && ofm.active.provider === 'wb-proxy') {
    ofm.active.remaining = num(wb.remain)
    ofm.active.unit = 'credits'
    ofm.active.ok = true
    ofm.active.source = 'workbench-8788'
  }
  return {
    at: Date.now(),
    wb,
    ofm,
    providers,
    llm,
    totals: {
      remain: wbRemain + ofmRemain,
      wb: wbRemain,
      ofm: ofmRemain,
    },
  }
}

/* ── 一键领取 ───────────────────────────────────────────── */

async function claimCheckin(panel, uid) {
  await panel.login()
  const payload = uid === '' ? {} : { uid }
  let result = await panel.call('/accounts/checkin', { method: 'POST', body: JSON.stringify(payload) })
  if (result.status === 401) {
    await panel.login(true)
    result = await panel.call('/accounts/checkin', { method: 'POST', body: JSON.stringify(payload) })
  }
  const body = result.body || {}
  const results = Array.isArray(body.results) ? body.results : []
  return {
    ok: result.status === 200,
    status: result.status,
    error: str(body.error),
    results: results.map((item) => ({
      uid: str(item && item.uid),
      nickname: str(item && item.nickname) || str(item && item.uid).slice(0, 8),
      ok: (item && item.ok) === true,
      msg: str(item && item.msg),
      error: str(item && item.error),
    })),
  }
}

/* ── 挂载 ───────────────────────────────────────────────── */

function readBody(req) {
  return new Promise((resolve) => {
    let raw = ''
    req.on('data', (chunk) => {
      raw += chunk
      if (raw.length > 64 * 1024) raw = raw.slice(0, 64 * 1024)
    })
    req.on('end', () => {
      if (raw.trim() === '') return resolve({})
      try {
        const parsed = JSON.parse(raw)
        resolve(parsed && typeof parsed === 'object' ? parsed : {})
      } catch {
        resolve({})
      }
    })
    req.on('error', () => resolve({}))
  })
}

function sendJson(res, status, body) {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(text),
  })
  res.end(text)
}

/**
 * 同源围栏：页面从 http://127.0.0.1:<port> 发起，Origin/Referer 必须与 Host 一致；
 * 两者都没有时只放行回环地址。避免 LAN 暴露后别人点一下就把签到代打了。
 */
function sameOrigin(req) {
  const host = str(req.headers.host)
  for (const header of ['origin', 'referer']) {
    const value = str(req.headers[header])
    if (value === '') continue
    try {
      return new URL(value).host === host
    } catch {
      return false
    }
  }
  const peer = str(req.socket && req.socket.remoteAddress)
  return peer === '127.0.0.1' || peer === '::1' || peer === '::ffff:127.0.0.1'
}

export function apply(ctx, config) {
  const cfg = { ...DEFAULTS, ...(config || {}) }
  const home = resolveDshHome()
  const panel = new WbPanel(cfg)
  const cache = { at: 0, data: null }
  let inflight = null

  async function snapshot(force) {
    const now = Date.now()
    if (!force && cache.data !== null && now - cache.at < num(cfg.cacheTtlMs, 15000)) {
      return cache.data
    }
    if (inflight !== null) return inflight
    inflight = collectSnapshot(cfg, { home, panel })
      .then((data) => {
        cache.at = Date.now()
        cache.data = data
        return data
      })
      .finally(() => {
        inflight = null
      })
    return inflight
  }

  async function api(req, res) {
    if (!sameOrigin(req)) {
      sendJson(res, 403, { ok: false, error: 'cross-origin request refused' })
      return
    }
    const url = new URL(str(req.url), 'http://127.0.0.1')
    const path = url.pathname.replace(/\/+$/, '')
    const method = str(req.method).toUpperCase()

    if (path === ROUTE_PREFIX && method === 'GET') {
      sendJson(res, 200, { ok: true, route: 'status' })
      return
    }

    if (path === `${ROUTE_PREFIX}/status` && method === 'GET') {
      const force = url.searchParams.get('refresh') === '1'
      const data = await snapshot(force).catch((error) => ({ ok: false, error: String(error) }))
      sendJson(res, 200, data)
      return
    }

    if (path === `${ROUTE_PREFIX}/claim` && method === 'POST') {
      const body = await readBody(req)
      const uid = str(body.uid)
      const result = await claimCheckin(panel, uid).catch((error) => ({
        ok: false,
        status: 0,
        error: String((error && error.message) || error),
        results: [],
      }))
      cache.at = 0
      const data = await snapshot(true).catch(() => null)
      sendJson(res, 200, { ...result, snapshot: data })
      return
    }

    sendJson(res, 404, { ok: false, error: 'not found' })
  }

  ctx.inject(['webServer'], (scoped) => {
    const dispose = scoped.webServer.register({ kind: 'prefix', path: ROUTE_PREFIX, handler: api })
    scoped.effect(() => () => {
      try {
        if (typeof dispose === 'function') dispose()
      } catch {
        /* 已经释放 */
      }
      cache.at = 0
      cache.data = null
    }, 'dsh-credits-hub: routes')
  })
}