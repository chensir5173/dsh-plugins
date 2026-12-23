// A05 受限只读传输：仅 HTTPS GET、不跟随重定向、不带环境凭据、不缓存、限时与限额。
// 所有请求都必须由调用方传入可信网络信号；无信号或信号非 true 时不发起请求。
// 运行：node dsh-plugin-manager/src/features/dsh-ai-quota-guard/test/transport.test.mjs

export const MAX_RESPONSE_BYTES = 256 * 1024
export const DEFAULT_TIMEOUT_MS = 8000
export const MIN_TIMEOUT_MS = 1000
export const MAX_TIMEOUT_MS = 30000

const MAX_TARGET_LENGTH = 200
const MAX_PATH_LENGTH = 512
const MAX_HEADER_COUNT = 32
const MAX_HEADER_VALUE_LENGTH = 2048

// 路径只允许 RFC 3986 的可见 ASCII 子集；禁止反斜杠、空白、片段与协议相对写法。
const PATH_PATTERN = /^\/[A-Za-z0-9\-._~!$&'()*+,;=:@%/?]*$/
const HEADER_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/
// 请求头值只允许可见 ASCII 与空格，禁止 CR/LF/控制字符造成的头注入。
const HEADER_VALUE_PATTERN = /^[\x20-\x7E]*$/

// 禁止调用方覆盖会改变只读语义或绕过代理/缓存边界的请求头。
const FORBIDDEN_HEADERS = new Set([
  'host',
  'content-length',
  'content-type',
  'content-encoding',
  'connection',
  'keep-alive',
  'proxy-connection',
  'proxy-authorization',
  'transfer-encoding',
  'upgrade',
  'te',
  'trailer',
  'expect',
  'cookie',
  'set-cookie',
  'range',
  'if-range',
  'if-match',
  'if-none-match',
  'if-modified-since',
  'if-unmodified-since',
  'accept-encoding',
  'user-agent',
  'referer',
  'origin',
])

const REQUEST_KEYS = new Set(['target', 'path', 'headers', 'timeoutMs', 'signal', 'trustedNetwork'])

/** 传输层错误；message 只描述类别，不携带响应体、请求头或底层异常文本。 */
export class TransportError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'TransportError'
    this.code = code
  }
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/**
 * 校验 HTTPS 目标并返回规范 origin（仅 `https://host[:port]`）。
 * 不接受非 https、内嵌凭据、路径、查询、片段或非规范大小写/默认端口写法。
 * @param {unknown} target 目标 origin 字符串
 * @returns {string} 规范 origin
 * @throws {TransportError} code 为 'invalid-target'
 */
export function normalizeHttpsTarget(target) {
  if (typeof target !== 'string' || target.length === 0 || target.length > MAX_TARGET_LENGTH) {
    throw new TransportError('invalid-target', 'target must be a canonical https origin')
  }
  let url
  try {
    url = new URL(target)
  } catch {
    throw new TransportError('invalid-target', 'target must be a canonical https origin')
  }
  if (url.protocol !== 'https:') throw new TransportError('invalid-target', 'target must use https')
  if (url.username !== '' || url.password !== '') {
    throw new TransportError('invalid-target', 'target must not embed credentials')
  }
  if (url.search !== '' || url.hash !== '') {
    throw new TransportError('invalid-target', 'target must not include query or fragment')
  }
  // 只接受 origin 本身：带路径、尾斜杠、非规范大小写的输入都会与 url.origin 不相等。
  if (url.origin !== target) {
    throw new TransportError('invalid-target', 'target must be a canonical https origin')
  }
  return url.origin
}

/**
 * 校验只读请求路径：必须是以单个 `/` 开头的绝对路径（可带查询串），
 * 不允许协议相对、点段、反斜杠、空白、片段或控制字符。
 * @param {unknown} path 请求路径
 * @returns {string} 原样路径
 * @throws {TransportError} code 为 'invalid-path'
 */
export function validateRequestPath(path) {
  if (typeof path !== 'string' || path.length === 0 || path.length > MAX_PATH_LENGTH) {
    throw new TransportError('invalid-path', 'path must be a bounded absolute path')
  }
  if (path[0] !== '/' || path[1] === '/') {
    throw new TransportError('invalid-path', 'path must be an absolute path without a host')
  }
  if (!PATH_PATTERN.test(path)) throw new TransportError('invalid-path', 'path contains unsupported characters')
  const pathname = path.split('?')[0]
  for (const segment of pathname.split('/')) {
    if (segment === '.' || segment === '..') throw new TransportError('invalid-path', 'path must not contain dot segments')
  }
  return path
}

/**
 * 由规范 origin 与受限路径拼接请求 URL，并复核 origin 未被改写。
 * @param {unknown} target 目标 origin
 * @param {unknown} path 请求路径
 * @returns {string} 请求 URL
 * @throws {TransportError} code 为 'invalid-target' 或 'invalid-path'
 */
export function buildRequestUrl(target, path) {
  const origin = normalizeHttpsTarget(target)
  validateRequestPath(path)
  let url
  try {
    url = new URL(origin + path)
  } catch {
    throw new TransportError('invalid-path', 'path cannot be resolved against the target')
  }
  if (url.origin !== origin || url.username !== '' || url.password !== '' || url.hash !== '') {
    throw new TransportError('invalid-path', 'path cannot change the target origin')
  }
  return url.href
}

function normalizeRequestHeaders(headers) {
  if (headers === undefined) return {}
  if (!isPlainObject(headers)) throw new TransportError('invalid-headers', 'headers must be a plain object')
  const names = Object.keys(headers)
  if (names.length > MAX_HEADER_COUNT) throw new TransportError('invalid-headers', 'too many request headers')
  const result = {}
  const seen = new Set()
  for (const name of names) {
    if (!HEADER_NAME_PATTERN.test(name)) throw new TransportError('invalid-headers', 'invalid header name')
    const lower = name.toLowerCase()
    if (FORBIDDEN_HEADERS.has(lower) || seen.has(lower)) {
      throw new TransportError('invalid-headers', 'header is forbidden or duplicated')
    }
    const value = headers[name]
    if (typeof value !== 'string' || value.length > MAX_HEADER_VALUE_LENGTH || !HEADER_VALUE_PATTERN.test(value)) {
      throw new TransportError('invalid-headers', 'invalid header value')
    }
    seen.add(lower)
    result[name] = value
  }
  return result
}

function cancelBody(response) {
  try {
    const body = response.body
    if (body && typeof body.cancel === 'function') {
      const pending = body.cancel()
      if (pending && typeof pending.catch === 'function') pending.catch(() => {})
    }
  } catch {
    // 取消失败不影响拒绝结果。
  }
}

const textEncoder = new TextEncoder()

function toBytes(chunk) {
  if (typeof chunk === 'string') return textEncoder.encode(chunk)
  if (chunk instanceof Uint8Array) return chunk
  if (chunk instanceof ArrayBuffer) return new Uint8Array(chunk)
  if (ArrayBuffer.isView(chunk)) return new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength)
  return null
}

/**
 * 读取响应体，按 UTF-8 字节数执行上限；超过上限立即取消流并拒绝。
 * @returns {Promise<{ text: string, byteLength: number }>}
 */
async function readLimitedBody(response) {
  const headers = response.headers
  if (headers && typeof headers.get === 'function') {
    const declaredRaw = headers.get('content-length')
    if (declaredRaw !== null && declaredRaw !== undefined && declaredRaw !== '') {
      const declaredText = String(declaredRaw).trim()
      if (/^\d+$/.test(declaredText) && Number(declaredText) > MAX_RESPONSE_BYTES) {
        cancelBody(response)
        throw new TransportError('response-too-large', `response exceeds ${MAX_RESPONSE_BYTES} bytes`)
      }
    }
  }

  const chunks = []
  let total = 0
  const push = (chunk) => {
    const bytes = toBytes(chunk)
    if (bytes === null) throw new TransportError('request-failed', 'response read failed')
    total += bytes.byteLength
    if (total > MAX_RESPONSE_BYTES) {
      throw new TransportError('response-too-large', `response exceeds ${MAX_RESPONSE_BYTES} bytes`)
    }
    chunks.push(bytes)
  }

  const body = response.body
  if (body && typeof body.getReader === 'function') {
    const reader = body.getReader()
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (value !== undefined && value !== null) push(value)
      }
    } catch (error) {
      if (error instanceof TransportError) {
        try {
          await reader.cancel()
        } catch {
          // 取消失败不影响拒绝结果。
        }
      }
      throw error
    }
  } else if (body && typeof body[Symbol.asyncIterator] === 'function') {
    for await (const chunk of body) {
      if (chunk !== undefined && chunk !== null) push(chunk)
    }
  } else if (body === undefined || body === null) {
    if (typeof response.text === 'function') push(String(await response.text()))
  } else {
    throw new TransportError('request-failed', 'response read failed')
  }

  const merged = new Uint8Array(total)
  let offset = 0
  for (const bytes of chunks) {
    merged.set(bytes, offset)
    offset += bytes.byteLength
  }
  const text = new TextDecoder('utf-8', { fatal: false }).decode(merged)
  return { text, byteLength: total }
}

/**
 * 创建受限只读传输：每次 get 都先确认可信信号，再以固定只读参数发起一次 GET。
 * 任何 3xx/redirected 响应都拒绝；非 2xx、超时、取消、超限与底层异常均转换为 TransportError。
 * @param {{ fetchImpl?: Function }} [options]
 * @returns {{ get: (request: object) => Promise<{ status: number, text: string, byteLength: number }> }}
 */
export function createGetTransport(options = {}) {
  if (!isPlainObject(options)) throw new TypeError('createGetTransport options must be a plain object')
  // 必须显式注入 fetchImpl：传输层不回退到进程内的全局网络实现。
  const fetchImpl = options.fetchImpl
  if (typeof fetchImpl !== 'function') throw new TypeError('fetchImpl must be a function')

  async function get(request) {
    if (!isPlainObject(request)) throw new TransportError('invalid-request', 'request must be a plain object')
    for (const key of Object.keys(request)) {
      if (!REQUEST_KEYS.has(key)) throw new TransportError('invalid-request', 'request contains unsupported fields')
    }
    const timeoutMs = request.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : request.timeoutMs
    if (!Number.isInteger(timeoutMs) || timeoutMs < MIN_TIMEOUT_MS || timeoutMs > MAX_TIMEOUT_MS) {
      throw new TransportError('invalid-timeout', 'timeoutMs is outside the supported range')
    }
    const headers = normalizeRequestHeaders(request.headers)
    const callerSignal = request.signal
    if (callerSignal !== undefined && (callerSignal === null || typeof callerSignal !== 'object' || typeof callerSignal.addEventListener !== 'function' || typeof callerSignal.aborted !== 'boolean')) {
      throw new TransportError('invalid-request', 'signal must be an AbortSignal')
    }
    const trustedNow = () => {
      if (typeof request.trustedNetwork !== 'function') return false
      try {
        return request.trustedNetwork() === true
      } catch {
        return false
      }
    }
    if (!trustedNow()) throw new TransportError('network-untrusted', 'no trusted network signal')
    const url = buildRequestUrl(request.target, request.path)
    if (callerSignal && callerSignal.aborted) throw new TransportError('aborted', 'request aborted by caller')

    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, timeoutMs)
    const onCallerAbort = () => controller.abort()
    if (callerSignal) callerSignal.addEventListener('abort', onCallerAbort, { once: true })

    const failIfAborted = () => {
      if (callerSignal && callerSignal.aborted) throw new TransportError('aborted', 'request aborted by caller')
      if (timedOut) throw new TransportError('timeout', 'request timed out')
    }

    try {
      failIfAborted()
      let response
      try {
        response = await fetchImpl(url, {
          method: 'GET',
          headers,
          redirect: 'manual',
          credentials: 'omit',
          cache: 'no-store',
          referrerPolicy: 'no-referrer',
          signal: controller.signal,
        })
      } catch {
        // 不保留底层异常，避免把请求头或内部地址带入错误信息。
        failIfAborted()
        throw new TransportError('request-failed', 'request failed')
      }
      failIfAborted()
      if (response === null || typeof response !== 'object') {
        throw new TransportError('request-failed', 'request failed')
      }
      const status = response.status
      if (typeof status !== 'number' || !Number.isInteger(status)) {
        throw new TransportError('request-failed', 'request failed')
      }
      if (response.type === 'opaqueredirect' || response.redirected === true || (status >= 300 && status < 400)) {
        cancelBody(response)
        throw new TransportError('redirect-rejected', 'redirect responses are rejected')
      }
      if (status < 200 || status >= 300) {
        cancelBody(response)
        throw new TransportError('http-status', `HTTP status ${status}`)
      }
      let result
      try {
        result = await readLimitedBody(response)
      } catch (error) {
        if (error instanceof TransportError) throw error
        failIfAborted()
        throw new TransportError('request-failed', 'response read failed')
      }
      failIfAborted()
      if (!trustedNow()) throw new TransportError('network-untrusted', 'trusted network signal was lost')
      return { status, text: result.text, byteLength: result.byteLength }
    } finally {
      clearTimeout(timer)
      if (callerSignal) callerSignal.removeEventListener('abort', onCallerAbort)
    }
  }

  return { get }
}
