// Real-browser regression for the flat session row hover layout.
// The fixture mirrors the official DSH row structure and the dsh-ssh branch line;
// both stylesheets are reduced to the layout / visibility rules under test.
// No dependency: Node 24 WebSocket + fetch drive a temporary headless Chromium.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn, spawnSync } from 'node:child_process'
import { createServer as createNetServer } from 'node:net'
import { createServer as createHttpServer } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '../../../../..')
const BUNDLE_PATH = resolve(HERE, '../src/client.js')
const TEST_ROOT = resolve(REPO_ROOT, '0-AI-WorkSpace/tests/session-row-workspace-tail')
mkdirSync(TEST_ROOT, { recursive: true })

const FIXTURE_CSS = [
  ':root { --dsw-alias-label-primary:#e6edf3; --dsw-alias-label-secondary:#c2ceda; --dsw-alias-label-tertiary:#8fa3b8; --dsw-alias-label-caption:#72869a; --dsw-alias-interactive-bg-hover:rgba(255,255,255,.08); --dsw-radius-md:8px; --dsw-radius-sm:6px; --dsh-sidebar-label-gap:6px; --dsh-sidebar-row-padding:12px; --dsh-sidebar-paint-inset:0px; }',
  '* { box-sizing: border-box; }',
  'html, body { margin:0; padding:0; }',
  'body { padding:24px; background:#17212b; color:#e6edf3; font-family:"Segoe UI","Microsoft YaHei",sans-serif; }',
  '.tbRoot { width:360px; }',
  '.sectionHeader { display:flex; }',
  '.headerActions { display:flex; justify-content:flex-end; width:100%; height:24px; }',
  '.viewButton { width:24px; height:24px; }',
  '.listArea { margin-top:8px; }',
  '.tbWrapper { display:block; min-width:0; }',
  '.flatList { display:flex; flex-direction:column; gap:2px; }',
  '/* DSH client-ui-workspace Rows.module.css (rules used by the row). */',
  '.sessionRow { display:flex; align-items:center; gap:0; width:100%; height:32px; min-width:0; padding:0 8px; padding-inline-start:12px; border:0 solid transparent; border-radius:8px; background-clip:padding-box; cursor:pointer; color:var(--dsw-alias-label-primary); }',
  '.sessionRow .title { flex:1; min-width:0; margin:0 12px 0 6px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:14px; line-height:20px; }',
  '.slot { flex:none; display:inline-flex; align-items:center; justify-content:center; width:16px; height:20px; color:var(--dsw-alias-label-tertiary); }',
  '.dot { width:8px; height:8px; border-radius:50%; background:currentColor; }',
  '.rowResting { flex:none; display:inline-flex; align-items:center; gap:6px; color:var(--dsw-alias-label-tertiary); }',
  '.time { flex:none; margin-inline-end:-1px; color:var(--dsw-alias-label-tertiary); font-size:10px; line-height:16px; }',
  '.pinIndicator { display:inline-flex; flex:none; align-items:center; justify-content:center; width:16px; height:20px; margin-left:0; color:var(--dsw-alias-label-caption); }',
  '.rowActions { flex:none; display:none; align-items:center; gap:12px; margin-left:1px; }',
  '.rowQuickActions { display:contents; }',
  '.rowActions button { display:inline-flex; align-items:center; justify-content:center; flex:none; width:28px; height:28px; padding:0; border:0; border-radius:6px; background:transparent; color:var(--dsw-alias-label-secondary); }',
  '@media (hover: hover) {',
  '  .sessionRow:hover { background-color:var(--dsw-alias-interactive-bg-hover); }',
  '  .sessionRow:hover .rowActions, .sessionRow.menuOpen .rowActions, html[data-input-modality="keyboard"] .sessionRow:focus-within .rowActions { display:inline-flex; }',
  '  .sessionRow:hover .rowResting, .sessionRow.menuOpen .rowResting, html[data-input-modality="keyboard"] .sessionRow:focus-within .rowResting { display:none; }',
  '}',
  '.sessionRow.menuOpen { background-color:var(--dsw-alias-interactive-bg-hover); }',
  '/* dsh-ssh remote-projects.module.css (rules used by the branch line). */',
  '.sessionMetaLine { display:flex; align-items:center; gap:8px; flex:0 1 auto; max-width:40%; min-width:0; overflow:hidden; color:var(--dsw-alias-label-tertiary); font-size:11px; line-height:16px; font-weight:400; white-space:nowrap; }',
  '.sessionMetaLocal { max-width:38%; margin-inline:2px 4px; }',
  '.sessionMetaItem { display:inline-flex; align-items:center; gap:4px; flex:0 1 auto; min-width:0; }',
  '.sessionMetaItem svg { flex:none; }',
  '.sessionMetaText { min-width:0; overflow:hidden; text-overflow:ellipsis; }',
  '[data-dsh-ssh-session-meta-row][data-row-key^="session:"] > [data-dsh-ssh-session-title] { flex:1 1 0; min-width:min(50%,112px); }',
].join('\n')

const BRANCH_SVG = '<svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 3v10M4 8h5a3 3 0 0 0 3-3V3" fill="none" stroke="currentColor"></path></svg>'
const PIN_SVG = '<svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 2h6l-1 4 2 2H4l2-2z" fill="currentColor"></path></svg>'

/** 构造一行官方会话 DOM，并像 dsh-ssh 那样把分支行放在标题之后。 */
function sessionRow(id, opts) {
  const branch = opts.branch == null ? '' : '<span class="sessionMetaLine sessionMetaLocal" data-dsh-ssh-session-meta-line aria-hidden="true"><span class="sessionMetaItem" title="' + opts.branch + '" data-ssh-session-branch>' + BRANCH_SVG + '<span class="sessionMetaText">' + opts.branch + '</span></span></span>'
  const resting = opts.resting ? '<span class="rowResting"><span class="time timestamp">' + opts.time + '</span>' + (opts.pinned ? '<span class="pinIndicator" data-tb-pin-indicator aria-label="已固定">' + PIN_SVG + '</span>' : '') + '</span>' : ''
  const actions = opts.actions ? '<span class="rowActions" data-tb-actions><button type="button" data-tb-more aria-label="会话操作">⋯</button><span class="rowQuickActions"><button type="button" data-tb-archive aria-label="归档">▣</button><button type="button" data-tb-pin aria-label="' + (opts.pinned ? '取消固定' : '固定') + '">' + PIN_SVG + '</button></span></span>' : ''
  const metaAttrs = branch ? ' data-dsh-ssh-session-meta-row="1"' : ''
  return '<span class="tbWrapper" id="wrap-' + id + '"><div class="sessionRow" id="row-' + id + '" role="treeitem" aria-selected="false" tabindex="0" data-row-key="session:' + id + '"' + metaAttrs + '><span class="slot">' + (opts.blank ? '' : '<span class="dot"></span>') + '</span><span class="title" data-dsh-ssh-session-title>' + opts.title + '</span>' + branch + resting + actions + '</div></span>'
}

const FIXTURE_HTML = [
  '<div class="tbRoot" id="coreRoot">',
  '  <div class="sectionHeader"><div class="headerActions"><button type="button" id="viewOptions" class="viewButton" aria-label="视图选项">≡</button></div></div>',
  '  <div class="listArea"><div class="flatList" role="tree" id="flatTree">',
  sessionRow('s1', { title: '修复设置读取失败', branch: 'master', resting: true, time: '6分钟前', pinned: true, actions: true }),
  sessionRow('s2', { title: '新会话', blank: true }),
  sessionRow('s3', { title: '整理回归用例', branch: 'feature/workspace-tail', resting: true, time: '3小时前', pinned: false, actions: true }),
  '  </div></div>',
  '</div>',
].join('\n')

/** 在页面内创建可订阅的会话/工作区快照，加载生产 bundle 并应用插件。 */
function installFixture(args) {
  document.head.innerHTML = '<style id="fixture-style">' + args.css + '</style>'
  document.body.innerHTML = args.html
  // The plugin only owns the flat + recently-updated view, exactly like DSH's own view store.
  localStorage.setItem('dsh.workspace.view.v5', JSON.stringify({ groupBy: 'flat', orderBy: 'updated' }))
  const MIN = 60000
  const HOUR = 3600000
  const now = args.now
  const sessions = {
    ids: ['s1', 's2', 's3'],
    byId: {
      s1: { title: '修复设置读取失败', displayTitle: '修复设置读取失败', updatedAt: now - 6 * MIN, origin: 'user' },
      s2: { blank: true, title: '', updatedAt: now - 1000, origin: 'user' },
      s3: { title: '整理回归用例', displayTitle: '整理回归用例', updatedAt: now - 3 * HOUR, origin: 'user' },
    },
    current: 's2',
  }
  const workspaces = {
    items: [
      { title: 'dsh-plugins', sessionIds: ['s1'] },
      { title: '另一个很长的工作区名称-alpha', sessionIds: ['s3'] },
    ],
    archivedSessionIds: [],
  }
  const subscribers = { sessions: [], workspaces: [] }
  const listOf = (state, kind) => ({
    getSnapshot() { return state },
    subscribe(fn) { subscribers[kind].push(fn); return () => {} },
  })
  const services = {
    sessions: { list: listOf(sessions, 'sessions') },
    workspaces: { list: listOf(workspaces, 'workspaces') },
  }
  const listeners = new Map()
  const ctx = {
    get(name) { return services[name] || null },
    inject(names, callback) {
      callback({ get(name) { return names.indexOf(name) >= 0 ? services[name] || null : null } })
      return () => {}
    },
    effect(fn) { const cleanup = fn(); return typeof cleanup === 'function' ? cleanup : () => {} },
    on(name, fn) { if (!listeners.has(name)) listeners.set(name, []); listeners.get(name).push(fn); return () => {} },
  }
  window.__DSH_TEST__ = true
  window.__ModuleLoader__ = {
    load(desc) {
      window.__tbDescriptor = desc
      window.__tbExports = desc.factory(() => { throw new Error('unexpected runtime require') })
    },
  }
  const script = document.createElement('script')
  script.textContent = args.bundle
  document.head.appendChild(script)
  if (!window.__tbExports || !window.__sessionTimeBucketTest) throw new Error('bundle did not initialize test hooks')

  /** 读取一个会话行的渲染态、几何位置和真实 DOM 归属。 */
  function read(id) {
    const row = document.getElementById('row-' + id)
    if (!row) return null
    const cs = (el) => getComputedStyle(el)
    const rect = (el) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }
    }
    const readEl = (el) => {
      if (!el) return { exists: false, rendered: false, rect: null, rects: 0, display: null, visibility: null, text: null, scrollWidth: 0, clientWidth: 0, overflow: null, textOverflow: null }
      const s = cs(el)
      return {
        exists: true, rendered: el.getClientRects().length > 0 && s.visibility !== 'hidden', rect: rect(el), rects: el.getClientRects().length,
        display: s.display, visibility: s.visibility, text: el.textContent.trim(), scrollWidth: el.scrollWidth, clientWidth: el.clientWidth,
        overflow: s.overflow, textOverflow: s.textOverflow, whiteSpace: s.whiteSpace, fontSize: s.fontSize, color: s.color,
      }
    }
    const title = row.querySelector(':scope > [class*="title"]')
    const resting = row.querySelector(':scope > [class*="rowResting"]')
    const line = row.querySelector(':scope > [data-dsh-ssh-session-meta-line]')
    const ws = row.querySelector('[data-dsh-time-bucket-ws]')
    const time = row.querySelector('[class*="timestamp"]')
    const actions = row.querySelector('[data-tb-actions]')
    const more = row.querySelector('[data-tb-more]')
    const archive = row.querySelector('[data-tb-archive]')
    const pin = row.querySelector('[data-tb-pin]')
    const indicator = row.querySelector('[data-tb-pin-indicator]')
    const branch = line ? line.querySelector('[data-ssh-session-branch]') : null
    const styleEl = document.getElementById('dsh-session-time-bucket-style')
    return {
      id, marker: row.getAttribute('data-dsh-time-bucket-ws-row'), className: row.className,
      hovered: row.matches(':hover'), focusWithin: row.matches(':focus-within'), focused: document.activeElement === row,
      row: readEl(row), title: readEl(title), titleMarginLeft: title ? cs(title).marginLeft : null, titleMarginRight: title ? cs(title).marginRight : null,
      resting: readEl(resting), ws: readEl(ws), time: readEl(time), line: readEl(line), actions: readEl(actions),
      more: readEl(more), archive: readEl(archive), pinAction: readEl(pin), pinIndicator: readEl(indicator),
      wsParentIsResting: !!ws && !!resting && ws.parentElement === resting,
      wsFirstInResting: !!ws && !!resting && resting.firstElementChild === ws,
      lineParentIsRow: !!line && line.parentElement === row,
      lineDirectAfterTitle: !!line && !!title && line.previousElementSibling === title,
      branchText: branch ? branch.textContent.trim() : null,
      branchInsideLine: !!branch && !!line && line.contains(branch),
      restingOrder: resting ? Array.from(resting.children).map((n) => n.hasAttribute('data-dsh-time-bucket-ws') ? 'workspace' : (n.hasAttribute('data-tb-pin-indicator') ? 'indicator' : (String(n.className).indexOf('timestamp') >= 0 ? 'time' : 'other'))) : [],
      pluginStylePresent: !!styleEl,
      pluginStyleText: styleEl ? styleEl.textContent : '',
      allWorkspaces: document.querySelectorAll('[data-dsh-time-bucket-ws]').length,
      allMarkedRows: document.querySelectorAll('[data-dsh-time-bucket-ws-row]').length,
    }
  }

  window.__tbHarness = {
    ctx, services, sessions, workspaces, subscribers,
    read,
    notify(kind) { for (const fn of subscribers[kind].slice()) fn() },
    removeRestingChildren(id) {
      const resting = document.querySelector('#row-' + id + ' > .rowResting')
      if (!resting) throw new Error('missing resting')
      resting.replaceChildren(...Array.from(resting.children).filter((n) => !n.hasAttribute('data-dsh-time-bucket-ws')))
    },
    moveBranchLine(id) {
      const row = document.getElementById('row-' + id)
      const title = row.querySelector(':scope > .title')
      const line = row.querySelector(':scope > [data-dsh-ssh-session-meta-line]')
      if (!line || !title) throw new Error('missing branch line')
      line.remove()
      title.after(line)
    },
    setView(groupBy, orderBy) { localStorage.setItem('dsh.workspace.view.v5', JSON.stringify({ groupBy, orderBy })) },
    setSearch(open) {
      const old = document.getElementById('fixtureSearch')
      if (old) old.remove()
      if (open) { const node = document.createElement('div'); node.id = 'fixtureSearch'; node.className = 'searchExpanded'; document.getElementById('coreRoot').appendChild(node) }
    },
    focusRow(id) { const row = document.getElementById('row-' + id); row.focus(); return document.activeElement === row },
  }
  window.__tbExports.apply(ctx)
  return {
    hoverMedia: matchMedia('(hover: hover)').matches,
    initialOrder: Array.from(document.getElementById('flatTree').children).map((n) => n.id),
    hooksReady: !!window.__sessionTimeBucketTest,
  }
}

class Cdp {
  constructor(url) { this.url = url; this.next = 1; this.pending = new Map(); this.ws = null }
  /** 连接页面调试端点并分发响应。 */
  async connect() {
    const ws = new WebSocket(this.url)
    this.ws = ws
    await new Promise((resolveOpen, rejectOpen) => {
      const timer = setTimeout(() => rejectOpen(new Error('CDP WebSocket open timeout')), 10000)
      ws.addEventListener('open', () => { clearTimeout(timer); resolveOpen() }, { once: true })
      ws.addEventListener('error', () => { clearTimeout(timer); rejectOpen(new Error('CDP WebSocket connection failed')) }, { once: true })
    })
    ws.addEventListener('message', (event) => {
      let message
      try { message = JSON.parse(String(event.data)) } catch { return }
      if (!message.id) return
      const pending = this.pending.get(message.id)
      if (!pending) return
      this.pending.delete(message.id)
      clearTimeout(pending.timer)
      if (message.error) pending.reject(new Error(message.error.message || JSON.stringify(message.error)))
      else pending.resolve(message.result)
    })
  }
  /** 发送一条 CDP 命令并等待对应 id 的响应。 */
  send(method, params = {}) {
    const id = this.next++
    return new Promise((resolveSend, rejectSend) => {
      const timer = setTimeout(() => { this.pending.delete(id); rejectSend(new Error('CDP timeout: ' + method)) }, 10000)
      this.pending.set(id, { resolve: resolveSend, reject: rejectSend, timer })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }
  /** 在页面上下文求值；异常与 rejected promise 都作为测试失败抛出。 */
  async evaluate(expression) {
    const out = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true })
    if (out.exceptionDetails) {
      const detail = out.exceptionDetails.exception && out.exceptionDetails.exception.description
      throw new Error('page evaluation failed: ' + (detail || out.exceptionDetails.text))
    }
    return out.result ? out.result.value : undefined
  }
  close() { try { this.ws && this.ws.close() } catch {} }
}

/** 选择本机真实 Chromium 浏览器，不用任何模拟 DOM。 */
function findBrowser() {
  const candidates = [process.env.DSH_TEST_BROWSER, process.env.CHROME_PATH]
  if (process.platform === 'win32') {
    candidates.push('C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe')
  } else if (process.platform === 'darwin') {
    candidates.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge')
  } else {
    candidates.push('/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge')
  }
  return candidates.find((p) => p && existsSync(p)) || null
}

/** 提供只有空壳文档的 127.0.0.1 origin：让浏览器 local-storage 与真实 DSH 页面一样基于 HTTP，而不是 opaque about:blank。 */
async function startFixtureOrigin() {
  const server = createHttpServer((req, res) => {
    if (req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end('<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>workspace-tail fixture</title></head><body></body></html>')
    } else { res.writeHead(404); res.end() }
  })
  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen)
    server.listen(0, '127.0.0.1', resolveListen)
  })
  return {
    url: 'http://127.0.0.1:' + server.address().port + '/',
    close: () => new Promise((resolveClose) => { server.close(() => resolveClose()); if (typeof server.closeAllConnections === 'function') server.closeAllConnections() }),
  }
}

/** 启动隔离的无头浏览器并取得页面级 CDP 连接。 */
/** 取得本机空闲调试端口；不给 Chrome 管道 stdout/stderr，避免受限环境的 pipe EPERM。 */
function getFreePort() {
  return new Promise((resolvePort, rejectPort) => {
    const server = createNetServer()
    server.unref()
    server.once('error', rejectPort)
    server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => resolvePort(port)) })
  })
}

/** 启动隔离的无头浏览器并取得页面级 CDP 连接。 */
async function startBrowser(browserPath) {
  const profileDir = mkdtempSync(join(TEST_ROOT, 'chrome-profile-'))
  const port = await getFreePort()
  const args = [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--metrics-recording-only', '--mute-audio',
    '--remote-debugging-port=' + port, '--user-data-dir=' + profileDir, '--window-size=480,720', 'about:blank',
  ]
  const child = spawn(browserPath, args, { stdio: 'ignore', windowsHide: true })
  let exited = false
  let exitInfo = 'running'
  const exitPromise = new Promise((resolveExit) => child.once('exit', (code, signal) => { exited = true; exitInfo = String(code) + '/' + String(signal); resolveExit() }))
  const stopChild = async () => {
    if (!exited) { try { child.kill() } catch {}; await Promise.race([exitPromise, delay(1000)]) }
    if (!exited && process.platform === 'win32') {
      try { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }) } catch {}
      await Promise.race([exitPromise, delay(1500)])
    }
  }
  try {
    let page = null
    const deadline = Date.now() + 15000
    while (!page && Date.now() < deadline) {
      if (exited) throw new Error('browser exited before DevTools was ready: ' + exitInfo)
      try {
        const pages = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()
        page = pages.find((entry) => entry.type === 'page' && entry.webSocketDebuggerUrl) || null
      } catch {}
      if (!page) await delay(100)
    }
    if (!page) throw new Error('browser DevTools target timeout on port ' + port + '; process=' + exitInfo)
    const cdp = new Cdp(page.webSocketDebuggerUrl)
    await cdp.connect()
    await cdp.send('Runtime.enable')
    const close = async () => {
      cdp.close()
      await stopChild()
      await delay(100)
      try { rmSync(profileDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }) } catch {}
    }
    return { child, cdp, close }
  } catch (error) {
    await stopChild()
    await delay(100)
    try { rmSync(profileDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }) } catch {}
    throw error
  }
}

/** 等两帧，让 observer 微任务、样式重算和布局都稳定。 */
async function nextPaint(cdp) {
  await cdp.evaluate('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))')
}
/** 把真实鼠标移到坐标并等待布局稳定。 */
async function hoverAt(cdp, x, y) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', pointerType: 'mouse' })
  await nextPaint(cdp)
}
/** 把鼠标移出所有行。 */
async function hoverAway(cdp) {
  await hoverAt(cdp, 470, 700)
}

async function main() {
  const browserPath = findBrowser()
  if (!browserPath) {
    if (process.env.DSH_TEST_BROWSER_REQUIRED === '1') throw new Error('no Chromium browser found for workspace-tail browser regression')
    process.stdout.write('SKIP - no Chromium browser (set DSH_TEST_BROWSER to enable workspace-tail real-browser regression)\n')
    return
  }
  const browser = await startBrowser(browserPath)
  let fixtureOrigin = null
  let passed = 0
  const check = async (name, fn) => { await fn(); passed += 1; process.stdout.write('ok  - ' + name + '\n') }
  try {
    const { cdp } = browser
    fixtureOrigin = await startFixtureOrigin()
    const nav = await cdp.send('Page.navigate', { url: fixtureOrigin.url })
    if (nav.errorText) throw new Error('fixture navigation failed: ' + nav.errorText)
    let loaded = false
    for (const until = Date.now() + 5000; Date.now() < until;) {
      const pageState = await cdp.evaluate('({ href: location.href, ready: document.readyState })')
      if (pageState.ready === 'complete' && pageState.href === fixtureOrigin.url) { loaded = true; break }
      await delay(50)
    }
    assert.equal(loaded, true, 'fixture must be served from a real local HTTP origin')
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 480, height: 720, deviceScaleFactor: 1, mobile: false })
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'hover', value: 'hover' }] })
    const bundle = readFileSync(BUNDLE_PATH, 'utf8')
    const setupExpr = '(' + installFixture.toString() + ')(' + JSON.stringify({ css: FIXTURE_CSS, html: FIXTURE_HTML, bundle, now: Date.now() }) + ')'
    const setup = await cdp.evaluate(setupExpr)
    assert.equal(setup.hooksReady, true)
    assert.equal(setup.hoverMedia, true, 'headless Chromium must report (hover: hover) for the official media-query contract')
    await nextPaint(cdp)
    const read = async (id) => ({ ...(await cdp.evaluate('window.__tbHarness.read(' + JSON.stringify(id) + ')')), width: 360 })
    const readAll = async () => ({
      s1: await read('s1'), s2: await read('s2'), s3: await read('s3'),
      harness: await cdp.evaluate('({ allWorkspaces: document.querySelectorAll("[data-dsh-time-bucket-ws]").length, allMarkedRows: document.querySelectorAll("[data-dsh-time-bucket-ws-row]").length, order: Array.from(document.getElementById("flatTree").children).map((n) => n.id || n.getAttribute("data-dsh-time-bucket-group")), style: !!document.getElementById("dsh-session-time-bucket-style") })'),
    })
    const mouseToRow = async (id) => {
      const r = await cdp.evaluate('(() => { const r = document.getElementById("row-' + id + '").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()')
      await hoverAt(cdp, r.x, r.y)
    }

    await check('default: workspace sits at the tail before time; branch line is hidden, official DOM untouched', async () => {
      const r = await read('s1')
      assert.equal(r.marker, '1')
      assert.equal(r.title.text, '修复设置读取失败', 'title text must not carry the workspace prefix')
      assert.equal(r.ws.exists, true)
      assert.equal(r.ws.text, '[dsh-plugins]')
      assert.equal(r.wsParentIsResting, true, 'workspace span must live inside the official rowResting')
      assert.equal(r.wsFirstInResting, true)
      assert.deepEqual(r.restingOrder, ['workspace', 'time', 'indicator'])
      assert.equal(r.ws.rendered, true)
      assert.equal(r.time.rendered, true)
      assert.equal(r.ws.rect.right <= r.time.rect.left + 0.5, true, 'workspace must render before relative time')
      assert.equal(r.title.rect.right <= r.ws.rect.left + 0.5, true, 'title must render before workspace')
      assert.equal(r.line.rendered, false, 'the third-party branch line is hidden while resting')
      assert.equal(r.line.display, 'none')
      assert.equal(r.branchText, 'master', 'branch text stays owned by dsh-ssh')
      assert.equal(r.branchInsideLine, true)
      assert.equal(r.lineParentIsRow, true)
      assert.equal(r.lineDirectAfterTitle, true, 'workspace enhancement must not move the branch line')
      assert.equal(r.actions.rendered, false)
      assert.equal(r.more.rendered, false)
      assert.equal(r.archive.rendered, false)
      assert.equal(r.pinAction.rendered, false)
      assert.equal(r.pluginStylePresent, true)
      assert.ok(r.pluginStyleText.indexOf('data-dsh-ssh-session-meta-line') >= 0)
      assert.ok(r.pluginStyleText.indexOf('@media (hover: hover)') >= 0)
    })

    await check('default: blank row has no workspace marker; a long workspace directory truncates inside the row', async () => {
      const blank = await read('s2')
      assert.equal(blank.marker, null)
      assert.equal(blank.ws.exists, false)
      assert.equal(blank.title.text, '新会话')
      assert.equal(blank.pluginStylePresent, true)
      const long = await read('s3')
      assert.equal(long.marker, '1')
      assert.equal(long.ws.rendered, true)
      assert.equal(long.ws.text, '[另一个很长的工作区名称-alpha]')
      assert.equal(long.wsParentIsResting, true)
      assert.equal(long.wsFirstInResting, true)
      assert.equal(long.ws.textOverflow, 'ellipsis')
      assert.ok(long.ws.scrollWidth > long.ws.clientWidth, 'long workspace label must ellipsize instead of widening the row')
      assert.ok(long.ws.rect.right <= long.time.rect.left + 0.5)
      assert.ok(long.ws.rect.left >= long.title.rect.right - 0.5)
      assert.ok(long.row.scrollWidth <= long.row.clientWidth + 1, 'enhanced resting row must not overflow horizontally')
      assert.equal(long.line.rendered, false)
      assert.equal(long.branchText, 'feature/workspace-tail')
    })

    await check('hover: resting workspace/time hide; branch and official more/archive/pin become visible', async () => {
      await hoverAway(cdp)
      await mouseToRow('s1')
      const r = await read('s1')
      assert.equal(r.hovered, true, 'real mouse must produce :hover')
      assert.equal(r.resting.display, 'none')
      assert.equal(r.resting.rendered, false)
      assert.equal(r.ws.rendered, false, 'workspace directory hides on hover')
      assert.equal(r.time.rendered, false, 'relative time hides with official resting cell')
      assert.equal(r.line.rendered, true, 'dsh-ssh branch line is revealed on hover')
      assert.equal(r.line.display, 'flex')
      assert.equal(r.branchText, 'master')
      assert.equal(r.branchInsideLine, true)
      assert.equal(r.actions.rendered, true)
      assert.equal(r.more.rendered, true, 'official more menu trigger is exposed')
      assert.equal(r.archive.rendered, true, 'official archive action is exposed')
      assert.equal(r.pinAction.rendered, true, 'official pin/unpin action is exposed')
      assert.ok(r.more.rect.left >= r.line.rect.right - 1, 'branch is laid out before the action strip')
      assert.ok(r.line.rect.right <= r.more.rect.left + 1)
      assert.ok(r.pinAction.rect.right <= r.row.rect.right + 0.5)
      assert.ok(r.more.rect.right <= r.archive.rect.left + 0.5)
      assert.ok(r.archive.rect.right <= r.pinAction.rect.left + 0.5)
      assert.equal(r.title.text, '修复设置读取失败')
      assert.equal(r.pinIndicator.rendered, false, 'resting pin indicator follows official resting cell')
    })

    await check('hover leave and switch rows: previous row restores, the hovered row switches independently', async () => {
      await hoverAway(cdp)
      let s1 = await read('s1')
      let s3 = await read('s3')
      assert.equal(s1.hovered, false)
      assert.equal(s1.ws.rendered, true)
      assert.equal(s1.time.rendered, true)
      assert.equal(s1.line.rendered, false)
      assert.equal(s1.actions.rendered, false)
      assert.equal(s1.pinIndicator.rendered, true)
      assert.equal(s3.ws.rendered, true)
      assert.equal(s3.line.rendered, false)
      await mouseToRow('s3')
      s1 = await read('s1')
      s3 = await read('s3')
      assert.equal(s1.ws.rendered, true)
      assert.equal(s1.time.rendered, true)
      assert.equal(s1.line.rendered, false)
      assert.equal(s3.hovered, true)
      assert.equal(s3.ws.rendered, false)
      assert.equal(s3.time.rendered, false)
      assert.equal(s3.line.rendered, true)
      assert.equal(s3.branchText, 'feature/workspace-tail')
      assert.equal(s3.actions.rendered, true)
      assert.ok(s3.archive.rect.right <= s3.row.rect.right + 0.5)
    })

    await check('keyboard modality: focus-within exposes branch and actions; mouse focus and blur keep official gating', async () => {
      await hoverAway(cdp)
      await cdp.evaluate('document.getElementById("row-s1").blur(); document.documentElement.removeAttribute("data-input-modality"); document.getElementById("row-s1").focus(); window.__focusMouse = document.activeElement === document.getElementById("row-s1")')
      await nextPaint(cdp)
      let r = await read('s1')
      assert.equal(r.focused, true)
      assert.equal(r.focusWithin, true)
      assert.equal(r.resting.rendered, true, 'focus without keyboard modality must not trigger the keyboard-only official rule')
      assert.equal(r.ws.rendered, true)
      assert.equal(r.line.rendered, false)
      assert.equal(r.actions.rendered, false)
      await cdp.evaluate('document.getElementById("row-s1").blur(); document.documentElement.setAttribute("data-input-modality", "keyboard"); document.getElementById("row-s1").focus()')
      await nextPaint(cdp)
      r = await read('s1')
      assert.equal(r.focused, true)
      assert.equal(r.hovered, false)
      assert.equal(r.focusWithin, true)
      assert.equal(r.resting.rendered, false)
      assert.equal(r.ws.rendered, false)
      assert.equal(r.time.rendered, false)
      assert.equal(r.line.rendered, true)
      assert.equal(r.branchText, 'master')
      assert.equal(r.more.rendered, true)
      assert.equal(r.archive.rendered, true)
      assert.equal(r.pinAction.rendered, true)
      await cdp.evaluate('document.getElementById("row-s1").blur(); document.documentElement.removeAttribute("data-input-modality")')
      await nextPaint(cdp)
      r = await read('s1')
      assert.equal(r.resting.rendered, true)
      assert.equal(r.ws.rendered, true)
      assert.equal(r.line.rendered, false)
      assert.equal(r.actions.rendered, false)
    })

    await check('menuOpen: actions and branch stay pinned open without hover, then restore when the menu closes', async () => {
      await hoverAway(cdp)
      await cdp.evaluate('document.getElementById("row-s1").classList.add("menuOpen")')
      await nextPaint(cdp)
      let r = await read('s1')
      assert.equal(r.hovered, false)
      assert.equal(r.className.includes('menuOpen'), true)
      assert.equal(r.resting.rendered, false)
      assert.equal(r.ws.rendered, false)
      assert.equal(r.line.rendered, true)
      assert.equal(r.actions.rendered, true)
      assert.equal(r.more.rendered, true)
      assert.equal(r.archive.rendered, true)
      assert.equal(r.pinAction.rendered, true)
      await cdp.evaluate('document.getElementById("row-s1").classList.remove("menuOpen")')
      await nextPaint(cdp)
      r = await read('s1')
      assert.equal(r.resting.rendered, true)
      assert.equal(r.ws.rendered, true)
      assert.equal(r.time.rendered, true)
      assert.equal(r.line.rendered, false)
      assert.equal(r.actions.rendered, false)
    })

    await check('core/third-party DOM mutations: lost workspace node and branch line re-anchor without moving the branch', async () => {
      await hoverAway(cdp)
      await cdp.evaluate('window.__tbHarness.removeRestingChildren("s1")')
      await nextPaint(cdp)
      let r = await read('s1')
      assert.equal(r.ws.exists, true, 'MutationObserver restores the workspace span after core rerender')
      assert.equal(r.wsFirstInResting, true)
      assert.deepEqual(r.restingOrder, ['workspace', 'time', 'indicator'])
      assert.equal(r.allWorkspaces, 2)
      await cdp.evaluate('window.__tbHarness.moveBranchLine("s1")')
      await nextPaint(cdp)
      r = await read('s1')
      assert.equal(r.lineParentIsRow, true)
      assert.equal(r.lineDirectAfterTitle, true)
      assert.equal(r.branchText, 'master')
      assert.equal(r.line.rendered, false)
      assert.equal(r.ws.rendered, true)
      assert.equal(r.allWorkspaces, 2)
      await mouseToRow('s1')
      r = await read('s1')
      assert.equal(r.line.rendered, true)
      assert.equal(r.branchText, 'master')
      assert.equal(r.ws.rendered, false)
      await hoverAway(cdp)
    })

    await check('search guard and workspace membership change clean up, then restore only mapped rows', async () => {
      await hoverAway(cdp)
      await cdp.evaluate('window.__tbHarness.setSearch(true)')
      await nextPaint(cdp)
      let r = await read('s1')
      assert.equal(r.marker, null)
      assert.equal(r.ws.exists, false)
      assert.equal(r.pluginStylePresent, false)
      assert.equal(r.line.rendered, true, 'removing our marker restores the third-party branch line')
      assert.equal(r.time.rendered, true)
      assert.equal(r.actions.rendered, false)
      assert.equal((await read('s3')).ws.exists, false)
      await cdp.evaluate('window.__tbHarness.setSearch(false)')
      await nextPaint(cdp)
      r = await read('s1')
      assert.equal(r.marker, '1')
      assert.equal(r.ws.rendered, true)
      assert.equal(r.line.rendered, false)
      assert.equal(r.pluginStylePresent, true)
      await cdp.evaluate('window.__tbHarness.savedS1 = window.__tbHarness.sessions.byId.s1; delete window.__tbHarness.sessions.byId.s1; window.__tbHarness.sessions.ids = window.__tbHarness.sessions.ids.filter((id) => id !== "s1"); window.__tbHarness.notify("sessions")')
      await nextPaint(cdp)
      r = await read('s1')
      assert.equal(r.marker, null, 'unmapped row loses its workspace marker')
      assert.equal(r.ws.exists, false)
      assert.equal(r.line.rendered, true, 'unmapped row gets its original branch line back')
      assert.equal(r.time.rendered, true)
      assert.equal(r.actions.rendered, false)
      assert.equal((await read('s3')).ws.rendered, true)
      await cdp.evaluate('window.__tbHarness.sessions.byId.s1 = window.__tbHarness.savedS1; window.__tbHarness.sessions.ids = ["s1", "s2", "s3"]; window.__tbHarness.notify("sessions")')
      await nextPaint(cdp)
      r = await read('s1')
      assert.equal(r.marker, '1')
      assert.equal(r.ws.rendered, true)
      assert.equal(r.line.rendered, false)
    })

    await check('exit flat-updated mode: all injected nodes/styles removed, branch visible, official wrapper order restored', async () => {
      await hoverAway(cdp)
      await cdp.evaluate('window.__tbHarness.setView("workspace", "updated"); window.__tbHarness.notify("sessions")')
      await nextPaint(cdp)
      const state = await cdp.evaluate('({ allWorkspaces: document.querySelectorAll("[data-dsh-time-bucket-ws]").length, allMarkedRows: document.querySelectorAll("[data-dsh-time-bucket-ws-row]").length, style: !!document.getElementById("dsh-session-time-bucket-style"), order: Array.from(document.getElementById("flatTree").children).map((n) => n.id), headers: document.querySelectorAll("[data-dsh-time-bucket-group]").length })')
      assert.equal(state.allWorkspaces, 0)
      assert.equal(state.allMarkedRows, 0)
      assert.equal(state.style, false)
      assert.equal(state.headers, 0)
      assert.deepEqual(state.order, ['wrap-s1', 'wrap-s2', 'wrap-s3'], 'core row order snapshot must be restored')
      const r = await read('s1')
      assert.equal(r.ws.exists, false)
      assert.equal(r.marker, null)
      assert.equal(r.line.rendered, true, 'third-party branch returns to its resting visible state')
      assert.equal(r.time.rendered, true)
      assert.equal(r.actions.rendered, false)
      assert.equal(r.title.text, '修复设置读取失败')
      assert.equal(r.titleMarginLeft, '6px', 'official title left gap must be restored exactly')
      assert.equal(r.titleMarginRight, '12px', 'official title right margin must be untouched')
    })
  } finally {
    await browser.close()
    if (fixtureOrigin) await fixtureOrigin.close()
  }
  process.stdout.write(String(passed) + '/' + String(passed) + ' browser checks passed\n')
}

main().catch((error) => { console.error('FAIL - workspace-tail real-browser regression:', error && error.stack ? error.stack : error); process.exitCode = 1 })
