// CodeMaker 适配器：只使用官方固定额度/计费接口与已安装程序提供的官方认证 helper。
// 不读取环境变量中的地址，不接受声明指定的任意 URL；访问令牌只在内存中交给固定上游。
import http from 'node:http'
import https from 'node:https'
import { execFile } from 'node:child_process'
import { TransportError } from './transport.js'

export const CODEMAKER_HUB_ADAPTER = 'codemaker-hub'
export const CODEMAKER_HUB_TARGET = 'codemaker-hub://local'
export const CODEMAKER_HUB_PATH = '/api/v1/user_quota/usage?quota_type=global'
export const CODEMAKER_HUB_DEFAULT_BINARY = 'codemaker-hub-gui.exe'
// 额度接口约分钟级更新，当日模型费用为较慢的官方小时级汇总。组合快照标为两者中较旧的时刻；
// 75 分钟窗口覆盖每日费用的一次完整同步周期并留出余量，不把较旧数据伪装为刚刚更新。
export const CODEMAKER_HUB_STALE_AFTER_MS = 75 * 60 * 1000

const DAILY_ORIGIN = 'https://api-code-maker.nie.netease.com'
const DAILY_PATH = '/vega/user_daily_cost'
const PROJECT = 'dep305'
const MAX_RESPONSE_BYTES = 512 * 1024
const MAX_HELPER_OUTPUT = 64 * 1024
const DEFAULT_TIMEOUT_MS = 8000

export class BuiltinAdapterError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'BuiltinAdapterError'
    this.code = code
  }
}

export function isBuiltinAdapter(value) {
  return value === CODEMAKER_HUB_ADAPTER
}

/**
 * 将内置适配器的最小用户声明规范化为通用来源形状。
 * 映射与固定地址由代码定义，不接受配置覆盖；声明中的可执行程序路径进入授权绑定。
 */
export function normalizeBuiltinAdapterDeclaration(raw, id, label) {
  const timeoutMs = Object.prototype.hasOwnProperty.call(raw, 'timeoutMs') ? raw.timeoutMs : DEFAULT_TIMEOUT_MS
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 30000) {
    throw new BuiltinAdapterError('invalid-timeout', '数据源超时配置不合法')
  }
  let hubBinary = CODEMAKER_HUB_DEFAULT_BINARY
  if (Object.prototype.hasOwnProperty.call(raw, 'hubBinary')) {
    if (typeof raw.hubBinary !== 'string' || raw.hubBinary.trim().length === 0 || raw.hubBinary.length > 512
      || /[\u0000-\u001f\u007f]/.test(raw.hubBinary)) {
      throw new BuiltinAdapterError('invalid-hub-binary', '内置适配器程序路径不合法')
    }
    hubBinary = raw.hubBinary
  }
  return {
    schemaVersion: 1,
    id,
    label,
    adapter: CODEMAKER_HUB_ADAPTER,
    hubBinary,
    target: CODEMAKER_HUB_TARGET,
    path: CODEMAKER_HUB_PATH,
    networkPolicy: 'trusted',
    timeoutMs,
    credential: null,
    dailyUsage: null,
    mapping: {
      balance: { path: 'remaining', unit: 'major' },
      quota: { path: 'monthlyQuota', unit: 'major' },
      currency: 'currency',
      period: 'period',
      asOf: { path: 'asOf', format: 'iso8601' },
      monthSpend: { path: 'used', unit: 'major' },
      todaySpend: {
        path: 'rows',
        models: null,
        id: 'id',
        model: 'model',
        date: 'date',
        amount: { path: 'amount', unit: 'major' },
        currency: 'currency',
        period: 'period',
        asOf: { path: 'asOf', format: 'iso8601' },
      },
    },
  }
}

function invalidResponse() {
  return new TransportError('invalid-response', 'upstream response is invalid')
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function moneyToCents(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 1e12) throw invalidResponse()
  const scaled = value * 100
  const cents = Math.round(scaled)
  if (!Number.isSafeInteger(cents) || Math.abs(scaled - cents) > 1e-4) throw invalidResponse()
  return cents
}

function centsToMajor(cents) {
  const negative = cents < 0
  const absolute = Math.abs(cents)
  const whole = Math.floor(absolute / 100)
  const fraction = String(absolute % 100).padStart(2, '0')
  const text = `${whole}.${fraction}`
  return negative ? `-${text}` : text
}

// Hub 的额度时间为不带时区的北京时间；只接受可逐字段验证的真实时刻。
function normalizeHubTimestamp(raw) {
  if (typeof raw !== 'string') throw invalidResponse()
  if (/[zZ]$|[+-]\d{2}:\d{2}$/.test(raw)) {
    const parsed = Date.parse(raw)
    if (!Number.isFinite(parsed)) throw invalidResponse()
    return new Date(parsed).toISOString()
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?$/.exec(raw)
  if (!match) throw invalidResponse()
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number)
  const check = new Date(Date.UTC(year, month - 1, day, hour, minute, second))
  if (check.getUTCFullYear() !== year || check.getUTCMonth() + 1 !== month || check.getUTCDate() !== day
    || check.getUTCHours() !== hour || check.getUTCMinutes() !== minute || check.getUTCSeconds() !== second) {
    throw invalidResponse()
  }
  const millis = (match[7] || '').padEnd(3, '0').slice(0, 3)
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    + `T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}.${millis}+08:00`
}

function beijingDateKey(ms, offsetDays = 0) {
  const date = new Date(ms + 8 * 60 * 60 * 1000 + offsetDays * 24 * 60 * 60 * 1000)
  return `${String(date.getUTCFullYear()).padStart(4, '0')}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`
}

function nodeRequest(url, { headers, timeoutMs, signal }) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) {
      reject(new TransportError('aborted', 'request aborted by caller'))
      return
    }
    const client = url.protocol === 'https:' ? https : http
    let settled = false
    let request = null
    let timer = null
    const finish = (fn, value) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      if (signal) signal.removeEventListener('abort', onAbort)
      fn(value)
    }
    function onAbort() {
      if (request) request.destroy()
      finish(reject, new TransportError('aborted', 'request aborted by caller'))
    }
    if (signal) signal.addEventListener('abort', onAbort, { once: true })
    timer = setTimeout(() => {
      if (request) request.destroy()
      finish(reject, new TransportError('timeout', 'request timed out'))
    }, timeoutMs)
    try {
      request = client.request(url, { method: 'GET', headers, agent: false, signal }, (response) => {
        const chunks = []
        let total = 0
        response.on('data', (chunk) => {
          total += chunk.length
          if (total > MAX_RESPONSE_BYTES) {
            response.destroy()
            finish(reject, new TransportError('response-too-large', 'response too large'))
            return
          }
          chunks.push(chunk)
        })
        response.on('error', () => finish(reject, new TransportError('request-failed', 'request failed')))
        response.on('end', () => {
          if (settled) return
          const body = Buffer.concat(chunks).toString('utf8')
          finish(resolve, { status: response.statusCode || 0, body })
        })
      })
      request.on('error', () => finish(reject, new TransportError('request-failed', 'request failed')))
      request.end()
    } catch {
      finish(reject, new TransportError('request-failed', 'request failed'))
    }
  })
}

function defaultHelperRunner(binary, args, { timeoutMs }) {
  return new Promise((resolve, reject) => {
    try {
      execFile(binary, args, { timeout: timeoutMs, maxBuffer: MAX_HELPER_OUTPUT, windowsHide: true, encoding: 'utf8' }, (error, stdout) => {
        if (error) {
          reject(new TransportError('auth-failed', 'authentication helper failed'))
          return
        }
        resolve(typeof stdout === 'string' ? stdout : '')
      })
    } catch {
      reject(new TransportError('auth-failed', 'authentication helper failed'))
    }
  })
}

async function jsonFrom(requestImpl, url, { headers, timeoutMs, signal }) {
  let result
  try {
    result = await requestImpl(url, { headers, timeoutMs, signal })
  } catch (error) {
    if (error instanceof TransportError) throw error
    throw new TransportError('request-failed', 'request failed')
  }
  if (!result || typeof result !== 'object' || !Number.isInteger(result.status)) throw new TransportError('request-failed', 'request failed')
  if (result.status < 200 || result.status >= 300) {
    const error = new TransportError('http-status', `HTTP status ${result.status}`)
    error.status = result.status
    throw error
  }
  if (typeof result.body !== 'string' || Buffer.byteLength(result.body, 'utf8') > MAX_RESPONSE_BYTES) throw new TransportError('response-too-large', 'response too large')
  try {
    const value = JSON.parse(result.body)
    if (!isPlainObject(value)) throw invalidResponse()
    return value
  } catch (error) {
    if (error instanceof TransportError) throw error
    throw invalidResponse()
  }
}

async function accessToken(helperRunner, binary, timeoutMs) {
  let stdout
  try {
    stdout = await helperRunner(binary, ['hub-auth-helper', 'user-info'], { timeoutMs })
  } catch (error) {
    throw new TransportError('auth-failed', 'authentication helper failed')
  }
  if (typeof stdout !== 'string' || stdout.length > MAX_HELPER_OUTPUT) throw new TransportError('auth-failed', 'authentication helper failed')
  let info
  try {
    info = JSON.parse(stdout.trim())
  } catch {
    throw new TransportError('auth-failed', 'authentication helper failed')
  }
  if (!isPlainObject(info) || typeof info.access_token !== 'string' || !/^[\x21-\x7E]{1,8192}$/.test(info.access_token)) {
    throw new TransportError('auth-failed', 'authentication helper failed')
  }
  return info.access_token
}

async function readDailyRows(hub, params, timeoutMs, signal, token) {
  const payload = await jsonFrom(hub.requestImpl, params.dailyUrl, {
    headers: { Accept: 'application/json', 'X-Access-Token': token, 'X-Auth-Project': PROJECT },
    timeoutMs,
    signal,
  })
  if (!Array.isArray(payload.records)) throw invalidResponse()
  const record = payload.records.find((item) => isPlainObject(item) && item.snapshot_date === params.today)
  if (!record || record.synced_at === null || record.synced_at === undefined) throw invalidResponse()
  const syncedAt = normalizeHubTimestamp(record.synced_at)
  if (record.model_costs === undefined || record.model_costs === null) throw invalidResponse()
  if (!isPlainObject(record.model_costs)) throw invalidResponse()
  const rows = []
  for (const model of Object.keys(record.model_costs)) {
    if (typeof model !== 'string' || model.trim().length === 0 || model.length > 256) throw invalidResponse()
    const cents = moneyToCents(record.model_costs[model])
    if (cents < 0) throw invalidResponse()
    rows.push({
      id: `codemaker-hub:${model}`,
      model,
      date: params.today,
      amount: centsToMajor(cents),
      currency: 'CNY',
      period: params.period,
      asOf: params.asOf,
    })
  }
  return { rows, syncedAt }
}

/**
 * 固定的 CodeMaker 适配器传输。
 * 主响应同时组合官方月度人民币额度与官方当日模型费用，二者都成功才返回完整快照。
 */
export function createCodeMakerHubTransport(options = {}) {
  if (!isPlainObject(options)) throw new TypeError('createCodeMakerHubTransport options must be a plain object')
  const helperRunner = typeof options.helperRunner === 'function' ? options.helperRunner : defaultHelperRunner
  const requestImpl = typeof options.requestImpl === 'function' ? options.requestImpl : nodeRequest
  const now = typeof options.now === 'function' ? options.now : () => Date.now()
  const hub = { helperRunner, requestImpl }

  return {
    async get(request) {
      if (!isPlainObject(request) || request.adapter !== CODEMAKER_HUB_ADAPTER || request.target !== CODEMAKER_HUB_TARGET || request.path !== CODEMAKER_HUB_PATH) {
        throw new TransportError('invalid-request', 'unsupported adapter request')
      }
      const timeoutMs = request.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : request.timeoutMs
      if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 30000) throw new TransportError('invalid-timeout', 'timeoutMs is outside the supported range')
      const signal = request.signal
      const binary = typeof request.hubBinary === 'string' && request.hubBinary.length > 0 ? request.hubBinary : CODEMAKER_HUB_DEFAULT_BINARY
      if (signal && signal.aborted) throw new TransportError('aborted', 'request aborted by caller')
      if (typeof request.trustedNetwork !== 'function' || request.trustedNetwork() !== true) throw new TransportError('network-untrusted', 'trusted adapter unavailable')

      const token = await accessToken(helperRunner, binary, timeoutMs)
      if (signal && signal.aborted) throw new TransportError('aborted', 'request aborted by caller')
      const headers = { Accept: 'application/json', 'X-Access-Token': token, 'X-Auth-Project': PROJECT }
      const quotaUrl = new URL(CODEMAKER_HUB_PATH, DAILY_ORIGIN)
      const nowMs = now()
      if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) throw invalidResponse()
      const today = beijingDateKey(nowMs)
      const dailyUrl = new URL(DAILY_PATH, DAILY_ORIGIN)
      dailyUrl.searchParams.set('start_time', today)
      dailyUrl.searchParams.set('end_time', beijingDateKey(nowMs, 1))
      const quota = await jsonFrom(requestImpl, quotaUrl, { headers, timeoutMs, signal })
      if (signal && signal.aborted) throw new TransportError('aborted', 'request aborted by caller')
      const qc = quota.quota_config
      const cm = quota.current_month
      if (!isPlainObject(qc) || !isPlainObject(cm) || qc.is_active !== true) throw invalidResponse()
      const quotaCents = moneyToCents(qc.monthly_quota)
      const usedCents = moneyToCents(cm.usage_cost)
      const remainingCents = moneyToCents(cm.remaining)
      if (quotaCents <= 0 || usedCents < 0) throw invalidResponse()
      if (!Number.isInteger(cm.year) || cm.year < 2000 || cm.year > 2100
        || !Number.isInteger(cm.month) || cm.month < 1 || cm.month > 12
        || !Number.isInteger(qc.reset_day) || qc.reset_day < 1 || qc.reset_day > 31) throw invalidResponse()
      const period = `${cm.year}-${String(cm.month).padStart(2, '0')}`
      const asOf = normalizeHubTimestamp(quota.last_updated_at)
      const daily = await readDailyRows(hub, { dailyUrl, today, period, asOf }, timeoutMs, signal, token)
      if (typeof request.trustedNetwork !== 'function' || request.trustedNetwork() !== true) throw new TransportError('network-untrusted', 'trusted adapter unavailable')
      // 两个官方接口各自同步。组合快照统一标注为较旧的观测时刻，只展示在此时刻已经取齐的数据。
      const asOfMs = Math.min(Date.parse(asOf), Date.parse(daily.syncedAt))
      const compositeAsOf = new Date(asOfMs).toISOString()
      const rows = daily.rows.map((row) => ({ ...row, asOf: compositeAsOf }))

      const text = JSON.stringify({
        remaining: centsToMajor(remainingCents),
        monthlyQuota: centsToMajor(quotaCents),
        used: centsToMajor(usedCents),
        currency: 'CNY',
        period,
        asOf: compositeAsOf,
        rows,
      })
      return { status: 200, text, byteLength: Buffer.byteLength(text, 'utf8') }
    },
  }
}
