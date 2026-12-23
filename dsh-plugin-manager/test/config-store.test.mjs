import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  CONFIG_SCHEMA_VERSION,
  DEFAULT_FEATURE_SCHEMAS,
  FEATURE_IDS,
  RESOURCE_WHITELIST,
} from '../src/config-schema.js'
import {
  CONFIG_WRITE_RECEIPT,
  ConfigStoreError,
  EMPTY_REVISION,
  createConfigStore,
} from '../src/config-store.js'
import {
  defaultConfig,
  normalizeRule,
} from '../src/features/dsh-notify-hub/src/host-core.js'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'config-store-a02-'))
let profileSeq = 0

function freshProfile() {
  profileSeq += 1
  const dir = path.join(root, `profile-${profileSeq}`)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

function configDir(profile) {
  return path.join(profile, '.plugin-manager', 'config')
}

function configPath(profile, id) {
  return path.join(configDir(profile), `${id}.json`)
}

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex')
}

function revisionOf(bytes) {
  return `sha256:${sha256(bytes)}`
}

function makeDirLink(target, link) {
  fs.symlinkSync(path.resolve(target), link, process.platform === 'win32' ? 'junction' : 'dir')
}

function assertThrowsCode(fn, code) {
  let caught = null
  try {
    fn()
  } catch (error) {
    caught = error
  }
  assert.ok(caught, `expected synchronous error ${code}`)
  assert.equal(caught.code, code, `expected ${code}, got ${caught.code}: ${caught.message}`)
  return caught
}

async function assertRejectsCode(promise, code) {
  let caught = null
  try {
    await promise
  } catch (error) {
    caught = error
  }
  assert.ok(caught, `expected rejection ${code}`)
  assert.equal(caught.code, code, `expected ${code}, got ${caught.code}: ${caught.message}`)
  return caught
}

function noTempResidue(dir) {
  if (!fs.existsSync(dir)) return true
  return !fs.readdirSync(dir).some((name) => name.includes('.tmp-'))
}

function readAllFiles(dir) {
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...readAllFiles(full))
    else if (entry.isFile()) out.push(fs.readFileSync(full))
  }
  return out
}

const tests = []
function test(name, fn) {
  tests.push({ name, fn })
}

test('读取默认值不创建任何文件，非法 ID 与未知功能被拒绝', async () => {
  const profile = freshProfile()
  const store = createConfigStore({ profileDir: profile })
  const d = store.describe('terminal-font')
  assert.equal(d.source, 'default')
  assert.equal(d.exists, false)
  assert.equal(d.revision, EMPTY_REVISION)
  assert.equal(d.schemaVersion, 1)
  assert.equal(d.settings.monoFont, '0xProto Nerd Font Mono, 0xProto Nerd Font')
  assert.equal(d.settings.monoSizeAdjust, 88.6781)
  assert.deepEqual(d.overriddenKeys, [])
  assert.equal(d.refreshRequired, false)
  assert.equal(store.describe('dsh-terminal-font').id, 'terminal-font')
  assert.deepEqual(store.read('composer-history-recall').settings, {})
  assert.equal(fs.existsSync(path.join(profile, '.plugin-manager')), false, '只读不创建配置目录')

  for (const bad of ['../terminal-font', 'terminal-font/../x', 'terminal-font.json', '', 'Terminal-Font', 'dsh-', 'a b']) {
    assertThrowsCode(() => store.describe(bad), 'invalid-id')
  }
  assertThrowsCode(() => store.describe('no-such-feature'), 'unknown-feature')
  await assertRejectsCode(store.update('no-such-feature', {}, { expectedRevision: 'empty' }), 'unknown-feature')
  await assertRejectsCode(store.update('terminal-font', {}, {}), 'revision-required')

  const list = store.list()
  assert.equal(list.length, FEATURE_IDS.length)
  assert.ok(list.every((item) => item.ok === true && item.source === 'default'))
  assert.equal(fs.existsSync(path.join(profile, '.plugin-manager')), false, '列表不创建配置目录')
  assert.equal(CONFIG_SCHEMA_VERSION, 1)
})

test('首次更新原子创建版本化配置，校验字段并支持替换与空文件清理', async () => {
  const profile = freshProfile()
  const store = createConfigStore({ profileDir: profile })
  const id = 'sidebar-footer-stack'
  const target = configPath(profile, id)

  const created = await store.update(id, { gap: 8 }, { expectedRevision: EMPTY_REVISION })
  assert.equal(created.ok, true)
  assert.equal(created.changed, true)
  assert.equal(created.refreshRequired, true)
  assert.equal(created.source, 'file')
  assert.equal(created.exists, true)
  assert.match(created.revision, /^sha256:[0-9a-f]{64}$/)
  assert.deepEqual(created.settings, { enabled: true, gap: 8, stackSingle: false })
  assert.deepEqual(created.overriddenKeys, ['gap'])
  assert.equal(created.backup, null)
  const raw = fs.readFileSync(target)
  assert.equal(created.revision, revisionOf(raw))
  assert.deepEqual(JSON.parse(raw.toString('utf8')), {
    schemaVersion: 1,
    settings: { gap: 8 },
  })
  assert.equal(fs.readdirSync(configDir(profile)).filter((n) => n.includes('.tmp-')).length, 0)
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(target).mode & 0o777, 0o600, '配置落盘为受限权限')
  }

  const describe = store.describe(id)
  assert.equal(describe.revision, created.revision)
  assert.equal(describe.source, 'file')
  assert.deepEqual(describe.settings, created.settings)
  assert.equal(store.read(id).stored.gap, 8)
  // 返回投影是拷贝，可安全修改
  describe.settings.gap = 99
  assert.equal(store.describe(id).settings.gap, 8)

  const before = fs.readFileSync(target)
  const badPatches = [
    { bogus: 1 },
    { gap: '8' },
    { gap: 25 },
    { gap: 1.5 },
    { gap: NaN },
    { gap: Infinity },
    { gap: 8, stackSingle: 'yes' },
  ]
  for (const patch of badPatches) {
    await assertRejectsCode(store.update(id, patch, { expectedRevision: created.revision }), 'invalid-settings')
  }
  const protoPatch = JSON.parse('{"__proto__":{"polluted":true}}')
  await assertRejectsCode(store.update(id, protoPatch, { expectedRevision: created.revision }), 'invalid-settings')
  assert.equal({}.polluted, undefined)
  await assertRejectsCode(store.update(id, null, { expectedRevision: created.revision }), 'invalid-settings')
  await assertRejectsCode(store.update(id, [{ gap: 3 }], { expectedRevision: created.revision }), 'invalid-settings')
  assert.deepEqual(fs.readFileSync(target), before, '非法输入不改变有效配置')

  const stale = await assertRejectsCode(
    store.update(id, { stackSingle: true }, { expectedRevision: `sha256:${'0'.repeat(64)}` }),
    'revision-conflict',
  )
  assert.equal(stale.currentRevision, created.revision)
  assert.deepEqual(fs.readFileSync(target), before)

  const changed = await store.update(id, { stackSingle: true }, { expectedRevision: created.revision })
  assert.equal(changed.changed, true)
  assert.notEqual(changed.revision, created.revision)
  assert.equal(changed.backup.revision, created.revision)
  assert.equal(changed.backup.sha256, sha256(before))
  assert.deepEqual(fs.readFileSync(changed.backup.file), before)
  assert.deepEqual(JSON.parse(fs.readFileSync(target, 'utf8')).settings, { gap: 8, stackSingle: true })

  const replaced = await store.replace(id, { gap: 6 }, { expectedRevision: changed.revision })
  assert.deepEqual(replaced.settings, { enabled: true, gap: 6, stackSingle: false })
  assert.deepEqual(JSON.parse(fs.readFileSync(target, 'utf8')).settings, { gap: 6 })
  assert.deepEqual(replaced.overriddenKeys, ['gap'])

  await assertRejectsCode(store.replace(id, { unknown: true }, { expectedRevision: replaced.revision }), 'invalid-settings')
  await assertRejectsCode(store.replace(id, [], { expectedRevision: replaced.revision }), 'invalid-settings')

  const defaults = await store.replace(id, { gap: 4, enabled: true, stackSingle: false }, { expectedRevision: replaced.revision })
  assert.equal(defaults.exists, false)
  assert.equal(defaults.revision, EMPTY_REVISION)
  assert.equal(defaults.source, 'default')
  assert.equal(defaults.changed, true)
  assert.equal(fs.existsSync(target), false, '全为默认值时不留空文件')
})

test('默认 schema 覆盖现有功能与新额度配置，金额使用整数分', async () => {
  assert.equal(FEATURE_IDS.length, 11)
  assert.deepEqual(Object.keys(DEFAULT_FEATURE_SCHEMAS).sort(), [...FEATURE_IDS].sort())
  assert.deepEqual(RESOURCE_WHITELIST['ai-quota-guard'], ['sources', 'calendars'])

  const profile = freshProfile()
  const store = createConfigStore({ profileDir: profile })
  const title = store.describe('session-title-regenerate').settings
  assert.equal(title.targetWords, 40)
  assert.equal(title.targetCjkCharacters, 60)
  assert.equal(title.maxInputBytes, 12288)
  assert.equal(title.thinking, false)
  assert.equal(title.reasoningEffort, 'off')
  assert.equal(title.maxOutputTokens, 512)
  assert.equal(title.timeoutMs, 30000)
  assert.equal(Object.hasOwn(title, 'provider'), false)

  assert.deepEqual(store.describe('model-alpha-sort').settings, {
    sortBy: 'name',
    direction: 'asc',
    collation: 'zh-CN',
    sortOnStartup: true,
    includeInherited: false,
  })
  assert.deepEqual(store.describe('composer-provider-label').settings, {
    providerAliases: { 'deepseek-official': 'office' },
    scope: 'all',
  })
  assert.deepEqual(store.describe('session-time-bucket').settings, { folded: [] })
  assert.deepEqual(store.describe('sidebar-footer-stack').settings, { enabled: true, gap: 4, stackSingle: false })
  assert.equal(store.describe('esc-rewind').settings.deleteOldOnRewind, false)
  assert.equal(store.describe('terminal-font').settings.monoSizeAdjust, 88.6781)
  assert.equal(store.describe('terminal-font').settings.cjkSizeAdjust, 109.9609)

  const notify = store.describe('notify-hub').settings
  assert.equal(notify.enabled, true)
  assert.equal(notify.seeded, false)
  assert.deepEqual(notify.env, {})
  assert.deepEqual(notify.rules, [])

  const quota = store.describe('ai-quota-guard').settings
  assert.equal(quota.monthlyBudgetCents, 500000)
  assert.equal(quota.dailyGuaranteeCents, 2000)
  assert.equal(quota.yellowBufferCents, 10000)
  assert.equal(quota.personalLimitCents, null)
  assert.deepEqual(quota.guaranteeModels, [])
  assert.equal(quota.showSidebar, true)
  assert.equal(quota.sessionPanelMode, 'compact')
  assert.equal(quota.showComposer, true)
  assert.equal(quota.alertsEnabled, true)

  const saved = await store.update('ai-quota-guard', {
    monthlyBudgetCents: 600000,
    personalLimitCents: 30000,
    guaranteeModels: ['model-a'],
  }, { expectedRevision: EMPTY_REVISION })
  assert.equal(saved.settings.monthlyBudgetCents, 600000)
  assert.equal(saved.settings.personalLimitCents, 30000)
  assert.deepEqual(saved.settings.guaranteeModels, ['model-a'])
  await assertRejectsCode(store.update('ai-quota-guard', { monthlyBudgetCents: 1.5 }, { expectedRevision: saved.revision }), 'invalid-settings')
  await assertRejectsCode(store.update('ai-quota-guard', { monthlyBudgetCents: -1 }, { expectedRevision: saved.revision }), 'invalid-settings')

  // 其它功能字段约束
  await assertRejectsCode(store.update('session-title-regenerate', { reasoningEffort: 'Bad!' }, { expectedRevision: EMPTY_REVISION }), 'invalid-settings')
  await assertRejectsCode(store.update('session-title-regenerate', { targetWords: 401 }, { expectedRevision: EMPTY_REVISION }), 'invalid-settings')
  await assertRejectsCode(store.update('session-title-regenerate', { thinking: 'true' }, { expectedRevision: EMPTY_REVISION }), 'invalid-settings')
  const p2 = freshProfile()
  const s2 = createConfigStore({ profileDir: p2 })
  const custom = await s2.update('session-title-regenerate', { provider: 'acme', model: 'acme-1', reasoningEffort: 'high' }, { expectedRevision: EMPTY_REVISION })
  assert.equal(custom.settings.provider, 'acme')
  assert.equal(custom.settings.model, 'acme-1')
  await assertRejectsCode(s2.update('session-title-regenerate', { provider: '' }, { expectedRevision: custom.revision }), 'invalid-settings')
})

test('损坏、未知版本和未知字段不自动重置且拒绝覆盖', async () => {
  const cases = [
    { name: 'invalid-json', content: '{"schemaVersion":1,"settings":', code: 'invalid-config' },
    { name: 'array-root', content: '[]', code: 'invalid-config' },
    { name: 'missing-version', content: '{"settings":{}}', code: 'invalid-config' },
    { name: 'future-version', content: '{"schemaVersion":2,"settings":{}}', code: 'unsupported-version' },
    { name: 'string-version', content: '{"schemaVersion":"1","settings":{}}', code: 'unsupported-version' },
    { name: 'extra-root-key', content: '{"schemaVersion":1,"settings":{},"extra":1}', code: 'invalid-config' },
    { name: 'settings-array', content: '{"schemaVersion":1,"settings":[]}', code: 'invalid-config' },
    { name: 'unknown-field', content: '{"schemaVersion":1,"settings":{"bogus":1}}', code: 'invalid-settings' },
    { name: 'bad-type', content: '{"schemaVersion":1,"settings":{"gap":"8"}}', code: 'invalid-settings' },
    { name: 'bad-bytes', content: Buffer.from([0xff, 0xfe, 0xfd, 0x00]), code: 'invalid-config' },
  ]

  for (const item of cases) {
    const profile = freshProfile()
    const target = configPath(profile, 'sidebar-footer-stack')
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, item.content)
    const original = fs.readFileSync(target)
    const store = createConfigStore({ profileDir: profile })
    assertThrowsCode(() => store.describe('sidebar-footer-stack'), item.code)
    assertThrowsCode(() => store.read('sidebar-footer-stack'), item.code)
    assertThrowsCode(() => store.reload('sidebar-footer-stack'), item.code)
    await assertRejectsCode(
      store.update('sidebar-footer-stack', { gap: 6 }, { expectedRevision: EMPTY_REVISION }),
      item.code,
    )
    await assertRejectsCode(
      store.importOnce('sidebar-footer-stack', { gap: 6 }, { expectedRevision: EMPTY_REVISION }),
      item.code,
    )
    await assertRejectsCode(
      store.reset('sidebar-footer-stack', { expectedRevision: EMPTY_REVISION }),
      item.code,
    )
    assert.deepEqual(fs.readFileSync(target), original, `${item.name}: 不覆盖坏配置`)
  }

  // 带 BOM 的合法手工文件可读
  const profile = freshProfile()
  const target = configPath(profile, 'sidebar-footer-stack')
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const bomBytes = Buffer.concat([
    Buffer.from([0xef, 0xbb, 0xbf]),
    Buffer.from('{"schemaVersion":1,"settings":{"gap":12}}', 'utf8'),
  ])
  fs.writeFileSync(target, bomBytes)
  const store = createConfigStore({ profileDir: profile })
  const described = store.describe('sidebar-footer-stack')
  assert.equal(described.settings.gap, 12)
  assert.equal(described.revision, revisionOf(bomBytes))
  const updated = await store.update('sidebar-footer-stack', { stackSingle: true }, { expectedRevision: described.revision })
  assert.equal(updated.settings.gap, 12)
  assert.equal(updated.settings.stackSingle, true)
})

test('拒绝 profile 内的链接与越界：配置、备份与资源路径', async () => {
  // .plugin-manager 入口为链接
  {
    const profile = freshProfile()
    const outside = path.join(root, 'outside-pm')
    fs.mkdirSync(outside, { recursive: true })
    makeDirLink(outside, path.join(profile, '.plugin-manager'))
    const store = createConfigStore({ profileDir: profile })
    assertThrowsCode(() => store.describe('terminal-font'), 'link-rejected')
    await assertRejectsCode(store.update('terminal-font', { enabled: false }, { expectedRevision: EMPTY_REVISION }), 'link-rejected')
    assert.equal(fs.existsSync(path.join(outside, 'config')), false)
  }

  // 功能配置文件为目录联接/符号链接
  {
    const profile = freshProfile()
    const outside = path.join(root, 'outside-file')
    fs.mkdirSync(outside, { recursive: true })
    const target = configPath(profile, 'terminal-font')
    fs.mkdirSync(path.dirname(target), { recursive: true })
    makeDirLink(outside, target)
    const store = createConfigStore({ profileDir: profile })
    assertThrowsCode(() => store.describe('terminal-font'), 'link-rejected')
    await assertRejectsCode(store.update('terminal-font', { enabled: false }, { expectedRevision: EMPTY_REVISION }), 'link-rejected')
    assert.equal(fs.readdirSync(outside).length, 0, '不向链接目标写入')
  }

  // config 目录为链接
  {
    const profile = freshProfile()
    const outside = path.join(root, 'outside-config')
    fs.mkdirSync(outside, { recursive: true })
    fs.mkdirSync(path.join(profile, '.plugin-manager'), { recursive: true })
    makeDirLink(outside, path.join(profile, '.plugin-manager', 'config'))
    const store = createConfigStore({ profileDir: profile })
    assertThrowsCode(() => store.describe('terminal-font'), 'link-rejected')
    await assertRejectsCode(store.update('terminal-font', { enabled: false }, { expectedRevision: EMPTY_REVISION }), 'link-rejected')
    assert.equal(fs.readdirSync(outside).length, 0)
  }

  // 配置目录内遗留的暂存文件被忽略
  {
    const profile = freshProfile()
    const target = configPath(profile, 'sidebar-footer-stack')
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, JSON.stringify({ schemaVersion: 1, settings: { gap: 8 } }))
    fs.writeFileSync(path.join(path.dirname(target), '.sidebar-footer-stack.json.tmp-stale'), '{"broken')
    const store = createConfigStore({ profileDir: profile })
    assert.equal(store.describe('sidebar-footer-stack').settings.gap, 8)
  }
})

test('并发相同修订只成功一次，过期保存不覆盖新值', async () => {
  const profile = freshProfile()
  const a = createConfigStore({ profileDir: profile })
  const b = createConfigStore({ profileDir: profile })
  const id = 'sidebar-footer-stack'
  const target = configPath(profile, id)
  const r0 = await a.update(id, { gap: 8 }, { expectedRevision: EMPTY_REVISION })

  const results = await Promise.allSettled([
    a.update(id, { stackSingle: true }, { expectedRevision: r0.revision }),
    b.update(id, { enabled: false }, { expectedRevision: r0.revision }),
  ])
  const fulfilled = results.filter((item) => item.status === 'fulfilled')
  const rejected = results.filter((item) => item.status === 'rejected')
  assert.equal(fulfilled.length, 1, '同一修订只能有一个写入成功')
  assert.equal(rejected.length, 1)
  assert.equal(rejected[0].reason.code, 'revision-conflict')
  const winner = fulfilled[0].value
  const after = createConfigStore({ profileDir: profile }).describe(id)
  assert.equal(after.revision, winner.revision)
  assert.deepEqual(after.settings, winner.settings)
  assert.equal(after.settings.gap, 8)
  assert.ok(after.settings.stackSingle === true || after.settings.enabled === false)
  assert.notEqual(after.settings.stackSingle === true && after.settings.enabled === false, true, '不相容的两个写入不能同时生效')

  await assertRejectsCode(
    b.update(id, { gap: 9 }, { expectedRevision: r0.revision }),
    'revision-conflict',
  )
  assert.equal(createConfigStore({ profileDir: profile }).describe(id).revision, winner.revision)
  assert.equal(noTempResidue(path.dirname(target)), true)
  // 锁释放：后续用最新修订可写
  const next = await b.update(id, { gap: 9 }, { expectedRevision: winner.revision })
  assert.equal(next.settings.gap, 9)
  assert.equal(fs.existsSync(path.join(profile, '.plugin-manager', 'locks', `${id}.lock`)), false)
})

test('锁内指纹复查发现外部修改则中止，保留外部写入', async () => {
  const profile = freshProfile()
  const plain = createConfigStore({ profileDir: profile })
  const id = 'sidebar-footer-stack'
  const target = configPath(profile, id)
  const r0 = await plain.update(id, { gap: 8 }, { expectedRevision: EMPTY_REVISION })
  const externalBytes = Buffer.from(`${JSON.stringify({ schemaVersion: 1, settings: { gap: 12 } }, null, 2)}\n`, 'utf8')
  let fired = false
  const hooked = {
    ...fs,
    fsyncSync(fd) {
      if (!fired) {
        fired = true
        fs.writeFileSync(target, externalBytes)
      }
      return fs.fsyncSync(fd)
    },
  }
  const store = createConfigStore({ profileDir: profile, fs: hooked })
  const error = await assertRejectsCode(
    store.update(id, { stackSingle: true }, { expectedRevision: r0.revision }),
    'revision-conflict',
  )
  assert.equal(fired, true)
  assert.equal(error.currentRevision, revisionOf(externalBytes))
  assert.deepEqual(fs.readFileSync(target), externalBytes, '外部新值不被旧修订覆盖')
  assert.equal(noTempResidue(path.dirname(target)), true)
  assert.equal(store.describe(id).revision, r0.revision, '失败的写入不推进内存修订')
  assert.equal(createConfigStore({ profileDir: profile }).describe(id).settings.gap, 12)
})

test('磁盘锁被占用时超时失败，过期锁可回收', async () => {
  const profile = freshProfile()
  const store = createConfigStore({
    profileDir: profile,
    lockTimeoutMs: 80,
    lockRetryMs: 10,
    lockStaleMs: 60000,
  })
  const id = 'sidebar-footer-stack'
  const target = configPath(profile, id)
  const r0 = await store.update(id, { gap: 8 }, { expectedRevision: EMPTY_REVISION })
  const lockFile = path.join(profile, '.plugin-manager', 'locks', `${id}.lock`)
  fs.writeFileSync(lockFile, JSON.stringify({ pid: 1, at: new Date().toISOString() }))
  const before = fs.readFileSync(target)
  const error = await assertRejectsCode(
    store.update(id, { gap: 10 }, { expectedRevision: r0.revision }),
    'lock-timeout',
  )
  assert.equal(error.code, 'lock-timeout')
  assert.deepEqual(fs.readFileSync(target), before, '等锁超时不改配置')
  assert.equal(fs.existsSync(lockFile), true, '超时方不删除他人的锁')
  assert.equal(store.describe(id).revision, r0.revision)

  const staleTime = new Date(Date.now() - 120000)
  fs.utimesSync(lockFile, staleTime, staleTime)
  const r1 = await store.update(id, { gap: 10 }, { expectedRevision: r0.revision })
  assert.equal(r1.settings.gap, 10)
  assert.equal(fs.existsSync(lockFile), false)
  assert.equal(noTempResidue(path.dirname(target)), true)
})

test('备份失败中止写入并保留原值', async () => {
  const profile = freshProfile()
  const id = 'sidebar-footer-stack'
  const target = configPath(profile, id)
  let failBackups = false
  const hooked = {
    ...fs,
    openSync(p, ...args) {
      if (failBackups && String(p).includes('config-backups')) {
        const error = new Error('injected backup failure')
        error.code = 'EACCES'
        throw error
      }
      return fs.openSync(p, ...args)
    },
  }
  const store = createConfigStore({ profileDir: profile, fs: hooked })
  const r0 = await store.update(id, { gap: 8 }, { expectedRevision: EMPTY_REVISION })
  const before = fs.readFileSync(target)
  failBackups = true
  const error = await assertRejectsCode(
    store.update(id, { stackSingle: true }, { expectedRevision: r0.revision }),
    'backup-failed',
  )
  assert.equal(error.message, 'failed to back up existing config; write aborted')
  assert.deepEqual(fs.readFileSync(target), before, '未备份不覆盖')
  assert.equal(store.describe(id).revision, r0.revision)
  assert.equal(store.describe(id).settings.gap, 8)
  assert.equal(noTempResidue(path.dirname(target)), true)
  assert.equal(noTempResidue(path.join(profile, '.plugin-manager', 'config-backups')), true)

  failBackups = false
  const ok = await store.update(id, { stackSingle: true }, { expectedRevision: r0.revision })
  assert.equal(ok.settings.stackSingle, true)
  assert.equal(ok.backup.revision, r0.revision)
  // 备份损坏也视为备份失败
  let corruptBackup = false
  const corruptHook = {
    ...fs,
    readFileSync(p, ...args) {
      const out = fs.readFileSync(p, ...args)
      if (corruptBackup && String(p).includes('config-backups')) return Buffer.from('{"torn":')
      return out
    },
  }
  const store2 = createConfigStore({ profileDir: profile, fs: corruptHook })
  corruptBackup = true
  const before2 = fs.readFileSync(target)
  await assertRejectsCode(
    store2.update(id, { gap: 10 }, { expectedRevision: ok.revision }),
    'backup-failed',
  )
  assert.deepEqual(fs.readFileSync(target), before2)
  assert.equal(noTempResidue(path.dirname(target)), true)
})

test('刷盘失败或断电发生在替换前：旧值保留且清理暂存', async () => {
  const profile = freshProfile()
  const id = 'sidebar-footer-stack'
  const target = configPath(profile, id)
  const plain = createConfigStore({ profileDir: profile })
  const r0 = await plain.update(id, { gap: 8 }, { expectedRevision: EMPTY_REVISION })
  const dir = path.dirname(target)
  const tempFds = new Map()
  const hooked = {
    ...fs,
    openSync(p, ...args) {
      const fd = fs.openSync(p, ...args)
      if (String(p).startsWith(dir + path.sep) && path.basename(String(p)).includes('.tmp-')) {
        tempFds.set(fd, String(p))
      }
      return fd
    },
    fsyncSync(fd) {
      if (tempFds.has(fd)) {
        const error = new Error('injected power loss')
        error.code = 'EIO'
        throw error
      }
      return fs.fsyncSync(fd)
    },
  }
  const store = createConfigStore({ profileDir: profile, fs: hooked })
  const before = fs.readFileSync(target)
  await assertRejectsCode(
    store.update(id, { stackSingle: true }, { expectedRevision: r0.revision }),
    'write-failed',
  )
  assert.deepEqual(fs.readFileSync(target), before)
  assert.equal(store.describe(id).revision, r0.revision)
  assert.equal(store.describe(id).settings.stackSingle, false)
  assert.equal(noTempResidue(dir), true)
  assert.equal(createConfigStore({ profileDir: profile }).describe(id).revision, r0.revision)
})

test('原子替换后回读不一致则恢复旧值并报错', async () => {
  const profile = freshProfile()
  const id = 'sidebar-footer-stack'
  const target = configPath(profile, id)
  const plain = createConfigStore({ profileDir: profile })
  const r0 = await plain.update(id, { gap: 8 }, { expectedRevision: EMPTY_REVISION })
  const before = fs.readFileSync(target)
  let corrupted = false
  const hooked = {
    ...fs,
    renameSync(from, to) {
      fs.renameSync(from, to)
      if (!corrupted && path.resolve(String(to)) === target && path.basename(String(from)).includes('.tmp-')) {
        corrupted = true
        fs.writeFileSync(target, '{"schemaVersion":1,"settings":')
      }
    },
  }
  const store = createConfigStore({ profileDir: profile, fs: hooked })
  await assertRejectsCode(
    store.update(id, { stackSingle: true }, { expectedRevision: r0.revision }),
    'readback-mismatch',
  )
  assert.equal(corrupted, true)
  assert.deepEqual(fs.readFileSync(target), before, '回读失败恢复旧的有效内容')
  assert.equal(store.describe(id).revision, r0.revision)
  assert.equal(store.describe(id).settings.stackSingle, false)
  assert.equal(noTempResidue(path.dirname(target)), true)
  assert.equal(createConfigStore({ profileDir: profile }).describe(id).revision, r0.revision)
})

test('重载、单项重置与全量重置', async () => {
  const profile = freshProfile()
  const store = createConfigStore({ profileDir: profile })
  const id = 'sidebar-footer-stack'
  const target = configPath(profile, id)
  const r0 = await store.update(id, { gap: 8 }, { expectedRevision: EMPTY_REVISION })

  const manualText = `${JSON.stringify({ schemaVersion: 1, settings: { gap: 10, enabled: false } }, null, 2)}\n`
  const manualBytes = Buffer.from(manualText, 'utf8')
  fs.writeFileSync(target, manualBytes)
  assert.equal(store.describe(id).settings.gap, 8, '未重载时保持缓存')
  const r1 = store.reload(id)
  assert.equal(r1.revision, revisionOf(manualBytes))
  assert.equal(r1.settings.gap, 10)
  assert.equal(r1.settings.enabled, false)
  assert.deepEqual([...r1.overriddenKeys].sort(), ['enabled', 'gap'])
  const all = store.reload()
  assert.equal(all.length, FEATURE_IDS.length)
  assert.equal(all.find((item) => item.id === id).settings.gap, 10)

  await assertRejectsCode(store.reset(id, { field: 'no-such-field', expectedRevision: r1.revision }), 'invalid-settings')
  await assertRejectsCode(store.reset(id, { field: 'enabled', expectedRevision: r0.revision }), 'revision-conflict')
  const r2 = await store.reset(id, { field: 'gap', expectedRevision: r1.revision })
  assert.equal(r2.changed, true)
  assert.equal(r2.refreshRequired, true)
  assert.equal(r2.settings.gap, 4)
  assert.equal(r2.settings.enabled, false)
  assert.deepEqual(r2.overriddenKeys, ['enabled'])
  assert.equal(r2.backup.revision, r1.revision)
  assert.deepEqual(JSON.parse(fs.readFileSync(target, 'utf8')).settings, { enabled: false })

  const r3 = await store.reset(id, { field: 'gap', expectedRevision: r2.revision })
  assert.equal(r3.changed, false)
  assert.equal(r3.refreshRequired, false)
  assert.equal(r3.revision, r2.revision)
  assert.equal(r3.backup, null)

  const r4 = await store.reset(id, { expectedRevision: r2.revision })
  assert.equal(r4.changed, true)
  assert.equal(r4.exists, false)
  assert.equal(r4.source, 'default')
  assert.equal(r4.revision, EMPTY_REVISION)
  assert.deepEqual(r4.settings, { enabled: true, gap: 4, stackSingle: false })
  assert.equal(r4.backup.revision, r2.revision)
  assert.equal(fs.existsSync(target), false)

  const r5 = await store.reset(id, { expectedRevision: EMPTY_REVISION })
  assert.equal(r5.changed, false)
  assert.equal(r5.revision, EMPTY_REVISION)
  assert.equal(r5.refreshRequired, false)

  // 系统拒绝无效 profile
  assert.throws(() => createConfigStore({ profileDir: path.join(root, 'missing-profile') }), (error) => error instanceof ConfigStoreError && error.code === 'invalid-profile')
  assert.throws(() => createConfigStore({}), (error) => error instanceof ConfigStoreError && error.code === 'invalid-profile')
})

test('敏感字段默认阻止明文，脱敏投影不含引用，处理接口负责迁移', async () => {
  const secret = 'PlainSecret-XYZ-123'
  const profile = freshProfile()
  const store = createConfigStore({ profileDir: profile })
  const target = configPath(profile, 'notify-hub')

  const blocked = await assertRejectsCode(
    store.update('notify-hub', { env: { TOKEN: secret } }, { expectedRevision: EMPTY_REVISION }),
    'sensitive-value-rejected',
  )
  assert.ok(!String(blocked.message).includes(secret))
  assert.ok(!JSON.stringify(blocked).includes(secret))
  assert.equal(fs.existsSync(target), false)
  const blockedNested = await assertRejectsCode(
    store.update('notify-hub', { rules: [{ id: 'r1', env: { API_KEY: secret } }] }, { expectedRevision: EMPTY_REVISION }),
    'sensitive-value-rejected',
  )
  assert.ok(!JSON.stringify(blockedNested).includes(secret))
  assert.equal(fs.existsSync(target), false)
  const blockedImport = await assertRejectsCode(
    store.importOnce('notify-hub', { env: { TOKEN: secret } }, { expectedRevision: EMPTY_REVISION, source: 'legacy' }),
    'sensitive-migration-unsupported',
  )
  assert.ok(!JSON.stringify(blockedImport).includes(secret))
  assert.equal(fs.existsSync(target), false)

  const calls = []
  const handler = {
    isReference(value) {
      return typeof value === 'string' && value.startsWith('vault://')
    },
    redact(_value, ctx) {
      return `[redacted:${ctx.key || ctx.field}]`
    },
    migrate(plain, ctx) {
      calls.push({ plain, ctx })
      if (plain === 'FAIL-MIGRATE') return { ok: false, error: { code: 'x', message: `raw ${plain}` } }
      return { ok: true, value: `vault://${ctx.featureId}/${ctx.field}${ctx.key ? `/${ctx.key}` : ''}` }
    },
  }

  const withHandler = freshProfile()
  const s = createConfigStore({ profileDir: withHandler, sensitive: { 'notify-hub': handler } })
  const notifyTarget = configPath(withHandler, 'notify-hub')
  const r = await s.update('notify-hub', { env: { TOKEN: 'vault://notify-hub/env/TOKEN' } }, { expectedRevision: EMPTY_REVISION })
  assert.equal(r.ok, true)
  const raw = fs.readFileSync(notifyTarget, 'utf8')
  assert.ok(raw.includes('vault://notify-hub/env/TOKEN'))
  assert.ok(!raw.includes(secret))
  const described = s.describe('notify-hub')
  assert.equal(described.settings.env.TOKEN, '[redacted:TOKEN]')
  assert.ok(!JSON.stringify(described).includes('vault://'))
  assert.equal(s.read('notify-hub').settings.env.TOKEN, 'vault://notify-hub/env/TOKEN')
  described.settings.env.TOKEN = 'mutated'
  assert.equal(s.read('notify-hub').settings.env.TOKEN, 'vault://notify-hub/env/TOKEN', '脱敏投影不共享内部对象')

  await assertRejectsCode(
    s.update('notify-hub', { env: { TOKEN: 'other-plain-secret' } }, { expectedRevision: r.revision }),
    'sensitive-value-rejected',
  )

  const r2 = await s.update('notify-hub', {
    rules: [{ id: 'r1', name: 'Rule', enabled: true, env: { API_KEY: 'vault://notify-hub/rules[0].env/API_KEY' } }],
  }, { expectedRevision: r.revision })
  const raw2 = fs.readFileSync(notifyTarget, 'utf8')
  assert.ok(raw2.includes('vault://notify-hub/rules[0].env/API_KEY'))
  const redactedRule = s.describe('notify-hub').settings.rules[0]
  assert.equal(redactedRule.env.API_KEY, '[redacted:API_KEY]')
  assert.equal(redactedRule.enabled, true)
  assert.equal(redactedRule.triggers.turnEnd, true, '嵌套对象投影补真实默认值')
  assert.ok(!JSON.stringify(s.describe('notify-hub')).includes('vault://'))
  assert.equal(JSON.parse(raw2).settings.rules[0].name, 'Rule')

  // 一次性导入：明文在内存中经处理接口换成安全引用，所有落盘文件不含明文
  const migratedProfile = freshProfile()
  const sm = createConfigStore({ profileDir: migratedProfile, sensitive: { 'notify-hub': handler } })
  calls.length = 0
  const imported = await sm.importOnce('notify-hub', {
    env: { TOKEN: secret },
    rules: [{ id: 'r1', name: 'Rule', env: { API_KEY: 'PlainKey-456' } }],
  }, { expectedRevision: EMPTY_REVISION, source: 'legacy' })
  assert.equal(imported.ok, true)
  assert.equal(imported.changed, true)
  assert.equal(imported.settings.env.TOKEN, '[redacted:TOKEN]')
  assert.equal(imported.settings.rules[0].env.API_KEY, '[redacted:API_KEY]')
  assert.ok(calls.length >= 2)
  const migratedFiles = readAllFiles(migratedProfile)
  assert.ok(migratedFiles.length >= 1)
  for (const bytes of migratedFiles) {
    const text = bytes.toString('utf8')
    assert.ok(!text.includes(secret), '落盘不含凭据明文')
    assert.ok(!text.includes('PlainKey-456'), '落盘不含嵌套凭据明文')
  }
  const migratedRaw = fs.readFileSync(configPath(migratedProfile, 'notify-hub'), 'utf8')
  assert.ok(migratedRaw.includes('vault://notify-hub/env/TOKEN'))
  assert.ok(migratedRaw.includes('vault://notify-hub/rules[0].env/API_KEY'))

  // 处理接口失败：不落任何新配置与导入记录
  const failProfile = freshProfile()
  const sf = createConfigStore({ profileDir: failProfile, sensitive: { 'notify-hub': handler } })
  const failed = await assertRejectsCode(
    sf.importOnce('notify-hub', { env: { TOKEN: 'FAIL-MIGRATE' } }, { expectedRevision: EMPTY_REVISION, source: 'legacy' }),
    'sensitive-migration-failed',
  )
  assert.ok(!JSON.stringify(failed).includes('FAIL-MIGRATE'))
  assert.equal(fs.existsSync(configPath(failProfile, 'notify-hub')), false)
  assert.equal(fs.existsSync(path.join(failProfile, '.plugin-manager', 'config-imports')), false)

  // 处理接口返回非引用也拒绝
  const badProfile = freshProfile()
  const sb = createConfigStore({
    profileDir: badProfile,
    sensitive: { 'notify-hub': { isReference: handler.isReference, migrate: () => ({ ok: true, value: 'plain-return' }) } },
  })
  await assertRejectsCode(
    sb.importOnce('notify-hub', { env: { TOKEN: 'plain-input' } }, { expectedRevision: EMPTY_REVISION, source: 'legacy' }),
    'sensitive-migration-failed',
  )
  assert.equal(fs.existsSync(configPath(badProfile, 'notify-hub')), false)
  assert.equal(fs.existsSync(path.join(badProfile, '.plugin-manager', 'config-imports')), false)
})

test('一次性导入只补缺失且不复活，重跑零写，损坏或记录失败不覆盖', async () => {
  // 首次导入、重跑、用户修改、重置后不复活
  {
    const profile = freshProfile()
    const store = createConfigStore({ profileDir: profile })
    const id = 'session-time-bucket'
    const target = configPath(profile, id)
    const r1 = await store.importOnce(id, { folded: ['today', 'last30'] }, { expectedRevision: EMPTY_REVISION, source: 'browser' })
    assert.equal(r1.ok, true)
    assert.equal(r1.changed, true)
    assert.equal(r1.refreshRequired, true)
    assert.deepEqual(r1.importedFields, ['folded'])
    assert.deepEqual(r1.skippedFields, [])
    assert.deepEqual(r1.settings, { folded: ['today', 'last30'] })
    const bytes1 = fs.readFileSync(target)
    assert.deepEqual(JSON.parse(bytes1.toString('utf8')), { schemaVersion: 1, settings: { folded: ['today', 'last30'] } })

    const r2 = await store.importOnce(id, { folded: ['today', 'last30'] }, { expectedRevision: r1.revision, source: 'browser' })
    assert.equal(r2.changed, false)
    assert.equal(r2.refreshRequired, false)
    assert.equal(r2.revision, r1.revision)
    assert.deepEqual(r2.importedFields, [])
    assert.deepEqual(r2.skippedFields, ['folded'])
    assert.deepEqual(fs.readFileSync(target), bytes1, '重跑零写')

    const r3 = await store.update(id, { folded: ['yesterday'] }, { expectedRevision: r1.revision })
    const bytes3 = fs.readFileSync(target)
    const r4 = await store.importOnce(id, { folded: ['today', 'last30'] }, { expectedRevision: r3.revision, source: 'browser' })
    assert.equal(r4.changed, false)
    assert.deepEqual(r4.skippedFields, ['folded'])
    assert.deepEqual(r4.settings, { folded: ['yesterday'] })
    assert.deepEqual(fs.readFileSync(target), bytes3)

    const r5 = await store.reset(id, { field: 'folded', expectedRevision: r3.revision })
    assert.equal(r5.exists, false)
    assert.equal(fs.existsSync(target), false)
    const r6 = await store.importOnce(id, { folded: ['today', 'last30'] }, { expectedRevision: r5.revision, source: 'browser' })
    assert.equal(r6.changed, false)
    assert.equal(r6.refreshRequired, false)
    assert.equal(r6.exists, false)
    assert.equal(r6.revision, EMPTY_REVISION)
    assert.deepEqual(r6.settings, { folded: [] })
    assert.equal(fs.existsSync(target), false, '重置后不被迟到偏好复活')
  }

  // 分字段导入：已迁移字段不被覆盖，新字段补齐
  {
    const profile = freshProfile()
    const store = createConfigStore({ profileDir: profile })
    const id = 'composer-provider-label'
    const a = await store.importOnce(id, { scope: 'provider' }, { expectedRevision: EMPTY_REVISION, source: 'browser' })
    assert.deepEqual(a.importedFields, ['scope'])
    assert.deepEqual(a.settings, { providerAliases: { 'deepseek-official': 'office' }, scope: 'provider' })
    assert.deepEqual(JSON.parse(fs.readFileSync(configPath(profile, id), 'utf8')).settings, { scope: 'provider' })
    const b = await store.importOnce(id, { scope: 'all', providerAliases: { acme: 'Acme' } }, { expectedRevision: a.revision, source: 'browser' })
    assert.equal(b.changed, true)
    assert.deepEqual(b.importedFields, ['providerAliases'])
    assert.deepEqual(b.skippedFields, ['scope'])
    assert.deepEqual(b.settings, { providerAliases: { acme: 'Acme' }, scope: 'provider' })
  }

  // 已有用户新值时跳过导入，但记为已迁移；重置后仍不复活
  {
    const profile = freshProfile()
    const store = createConfigStore({ profileDir: profile })
    const id = 'session-time-bucket'
    const u = await store.update(id, { folded: ['today'] }, { expectedRevision: EMPTY_REVISION })
    const i1 = await store.importOnce(id, { folded: ['last30'] }, { expectedRevision: u.revision, source: 'browser' })
    assert.equal(i1.changed, false)
    assert.equal(i1.revision, u.revision)
    assert.deepEqual(i1.importedFields, [])
    assert.deepEqual(i1.skippedFields, ['folded'])
    assert.deepEqual(i1.settings, { folded: ['today'] })
    const rs = await store.reset(id, { field: 'folded', expectedRevision: u.revision })
    const i2 = await store.importOnce(id, { folded: ['last30'] }, { expectedRevision: rs.revision, source: 'browser' })
    assert.equal(i2.changed, false)
    assert.equal(i2.exists, false)
    assert.equal(fs.existsSync(configPath(profile, id)), false)
  }

  // 损坏配置阻止导入且不改写
  {
    const profile = freshProfile()
    const store = createConfigStore({ profileDir: profile })
    const id = 'session-time-bucket'
    const target = configPath(profile, id)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, '{"schemaVersion":1,"settings":')
    const corrupt = fs.readFileSync(target)
    await assertRejectsCode(
      store.importOnce(id, { folded: ['today'] }, { expectedRevision: EMPTY_REVISION, source: 'browser' }),
      'invalid-config',
    )
    assert.deepEqual(fs.readFileSync(target), corrupt)
    assert.equal(fs.existsSync(path.join(profile, '.plugin-manager', 'config-imports')), false)
  }

  // 导入记录写入失败：回滚已写配置
  {
    const profile = freshProfile()
    const hooked = {
      ...fs,
      openSync(p, ...args) {
        if (String(p).includes('config-imports')) {
          const error = new Error('injected import ledger failure')
          error.code = 'EACCES'
          throw error
        }
        return fs.openSync(p, ...args)
      },
    }
    const store = createConfigStore({ profileDir: profile, fs: hooked })
    const id = 'session-time-bucket'
    await assertRejectsCode(
      store.importOnce(id, { folded: ['today'] }, { expectedRevision: EMPTY_REVISION, source: 'browser' }),
      'write-failed',
    )
    assert.equal(fs.existsSync(configPath(profile, id)), false, '记录失败时回滚新配置')
    assert.equal(store.describe(id).exists, false)
    assert.equal(noTempResidue(configDir(profile)), true)
  }

  // 已有配置被导入更新后记录失败：恢复旧值
  {
    const profile = freshProfile()
    let failLedger = false
    const hooked = {
      ...fs,
      openSync(p, ...args) {
        if (failLedger && String(p).includes('config-imports')) {
          const error = new Error('injected import ledger failure')
          error.code = 'EACCES'
          throw error
        }
        return fs.openSync(p, ...args)
      },
    }
    const store = createConfigStore({ profileDir: profile, fs: hooked })
    const id = 'composer-provider-label'
    const a = await store.importOnce(id, { scope: 'provider' }, { expectedRevision: EMPTY_REVISION, source: 'browser' })
    const before = fs.readFileSync(configPath(profile, id))
    failLedger = true
    await assertRejectsCode(
      store.importOnce(id, { providerAliases: { acme: 'Acme' } }, { expectedRevision: a.revision, source: 'browser' }),
      'write-failed',
    )
    assert.deepEqual(fs.readFileSync(configPath(profile, id)), before)
    assert.equal(createConfigStore({ profileDir: profile }).describe(id).revision, a.revision)
    assert.equal(noTempResidue(configDir(profile)), true)
  }

  // 损坏的导入记录 fail closed
  {
    const profile = freshProfile()
    const store = createConfigStore({ profileDir: profile })
    const importFile = path.join(profile, '.plugin-manager', 'config-imports', 'session-time-bucket.json')
    fs.mkdirSync(path.dirname(importFile), { recursive: true })
    fs.writeFileSync(importFile, '{broken')
    await assertRejectsCode(
      store.importOnce('session-time-bucket', { folded: ['today'] }, { expectedRevision: EMPTY_REVISION, source: 'browser' }),
      'invalid-import-state',
    )
    assert.equal(fs.existsSync(configPath(profile, 'session-time-bucket')), false)
  }
})

test('资源仅白名单：合法 JSON 枚举、坏项隔离、大小与数量上限', async () => {
  const profile = freshProfile()
  const store = createConfigStore({
    profileDir: profile,
    resourceLimits: {
      sources: { maxFiles: 4, maxBytes: 128 },
      calendars: { maxFiles: 4, maxBytes: 128 },
    },
  })
  const empty = store.listResources('ai-quota-guard', 'sources')
  assert.deepEqual(empty, { id: 'ai-quota-guard', resource: 'sources', items: [], errors: [] })
  assert.equal(fs.existsSync(path.join(profile, '.plugin-manager')), false, '只读资源枚举不创建目录')

  const sourcesDir = path.join(configDir(profile), 'ai-quota-guard', 'sources')
  fs.mkdirSync(sourcesDir, { recursive: true })
  const goodText = JSON.stringify({ id: 'good', amount: 12 })
  fs.writeFileSync(path.join(sourcesDir, 'good.json'), goodText)
  fs.writeFileSync(path.join(sourcesDir, 'broken.json'), '{bad')
  fs.writeFileSync(path.join(sourcesDir, 'big.json'), 'x'.repeat(200))
  fs.writeFileSync(path.join(sourcesDir, 'ignore.txt'), 'not-json')
  const outside = path.join(profile, 'outside-resource')
  fs.mkdirSync(outside, { recursive: true })
  fs.writeFileSync(path.join(outside, 'leak.json'), JSON.stringify({ id: 'leak' }))
  makeDirLink(outside, path.join(sourcesDir, 'link.json'))

  const listed = store.listResources('ai-quota-guard', 'sources')
  assert.deepEqual(listed.items.map((item) => item.name), ['good.json'])
  assert.deepEqual(listed.items[0].value, { id: 'good', amount: 12 })
  assert.equal(listed.items[0].text, goodText)
  assert.equal(listed.items[0].size, Buffer.byteLength(goodText))
  assert.deepEqual(
    listed.errors.map((item) => [item.name, item.code]).sort(),
    [
      ['big.json', 'resource-too-large'],
      ['broken.json', 'invalid-json'],
      ['link.json', 'link-rejected'],
    ].sort(),
  )

  const one = store.readResource('ai-quota-guard', 'sources', 'good.json')
  assert.equal(one.name, 'good.json')
  assert.equal(one.text, goodText)
  assert.deepEqual(one.value, { id: 'good', amount: 12 })
  assertThrowsCode(() => store.readResource('ai-quota-guard', 'sources', 'broken.json'), 'invalid-json')
  assertThrowsCode(() => store.readResource('ai-quota-guard', 'sources', 'big.json'), 'resource-too-large')
  assertThrowsCode(() => store.readResource('ai-quota-guard', 'sources', 'link.json'), 'link-rejected')
  assertThrowsCode(() => store.readResource('ai-quota-guard', 'sources', 'missing.json'), 'resource-not-found')
  assertThrowsCode(() => store.readResource('ai-quota-guard', 'sources', '../sources/good.json'), 'invalid-resource-path')
  assertThrowsCode(() => store.readResource('ai-quota-guard', 'sources', '..\\x.json'), 'invalid-resource-path')
  assertThrowsCode(() => store.readResource('ai-quota-guard', 'sources', 'ignore.txt'), 'invalid-resource-path')
  assertThrowsCode(() => store.readResource('ai-quota-guard', 'sources', ''), 'invalid-resource-path')
  assertThrowsCode(() => store.readResource('ai-quota-guard', 'secrets', 'good.json'), 'resource-not-allowed')
  assertThrowsCode(() => store.listResources('ai-quota-guard', 'secrets'), 'resource-not-allowed')
  assertThrowsCode(() => store.listResources('ai-quota-guard', '../sources'), 'resource-not-allowed')
  assertThrowsCode(() => store.listResources('terminal-font', 'sources'), 'resource-not-allowed')
  assert.deepEqual(store.listResources('ai-quota-guard', 'calendars'), {
    id: 'ai-quota-guard',
    resource: 'calendars',
    items: [],
    errors: [],
  })
})

test('资源枚举限制文件数量并拒绝资源目录链接', async () => {
  // 数量上限
  {
    const profile = freshProfile()
    const store = createConfigStore({
      profileDir: profile,
      resourceLimits: { sources: { maxFiles: 2, maxBytes: 1024 } },
    })
    const sourcesDir = path.join(configDir(profile), 'ai-quota-guard', 'sources')
    fs.mkdirSync(sourcesDir, { recursive: true })
    for (const name of ['c.json', 'a.json', 'b.json']) {
      fs.writeFileSync(path.join(sourcesDir, name), JSON.stringify({ id: name }))
    }
    const listed = store.listResources('ai-quota-guard', 'sources')
    assert.deepEqual(listed.items.map((item) => item.name), ['a.json', 'b.json'])
    assert.ok(listed.errors.some((item) => item.code === 'resource-too-many'))
  }

  // sources 目录为链接（目录联接）
  {
    const profile = freshProfile()
    const featureDir = path.join(configDir(profile), 'ai-quota-guard')
    fs.mkdirSync(featureDir, { recursive: true })
    const outside = path.join(root, 'outside-sources')
    fs.mkdirSync(outside, { recursive: true })
    fs.writeFileSync(path.join(outside, 'good.json'), JSON.stringify({ id: 'outside' }))
    makeDirLink(outside, path.join(featureDir, 'sources'))
    const store = createConfigStore({ profileDir: profile })
    assertThrowsCode(() => store.listResources('ai-quota-guard', 'sources'), 'link-rejected')
    assertThrowsCode(() => store.readResource('ai-quota-guard', 'sources', 'good.json'), 'link-rejected')
  }

  // 功能资源目录整体为链接
  {
    const profile = freshProfile()
    const outside = path.join(root, 'outside-feature')
    fs.mkdirSync(path.join(outside, 'sources'), { recursive: true })
    fs.writeFileSync(path.join(outside, 'sources', 'good.json'), JSON.stringify({ id: 'outside' }))
    fs.mkdirSync(configDir(profile), { recursive: true })
    makeDirLink(outside, path.join(configDir(profile), 'ai-quota-guard'))
    const store = createConfigStore({ profileDir: profile })
    assertThrowsCode(() => store.listResources('ai-quota-guard', 'sources'), 'link-rejected')
    assertThrowsCode(() => store.readResource('ai-quota-guard', 'sources', 'good.json'), 'link-rejected')
  }
})

test('列表对损坏项隔离，扩展 schema 只影响当前实例', async () => {
  const profile = freshProfile()
  const store = createConfigStore({ profileDir: profile })
  const brokenTarget = configPath(profile, 'esc-rewind')
  fs.mkdirSync(path.dirname(brokenTarget), { recursive: true })
  fs.writeFileSync(brokenTarget, '{oops')
  const list = store.list()
  const bad = list.find((item) => item.id === 'esc-rewind')
  assert.equal(bad.ok, false)
  assert.equal(bad.error.code, 'invalid-config')
  assert.equal(list.find((item) => item.id === 'terminal-font').ok, true)
  assertThrowsCode(() => store.describe('esc-rewind'), 'invalid-config')

  const other = createConfigStore({ profileDir: profile })
  assert.equal(Object.hasOwn(other.describe('composer-history-recall').settings, 'pinned'), false, '扩展只影响当前实例')
  store.extendFeatureSchema('composer-history-recall', { fields: { pinned: { type: 'boolean', default: false } } })
  assert.equal(store.describe('composer-history-recall').settings.pinned, false)
  const r = await store.update('composer-history-recall', { pinned: true }, { expectedRevision: EMPTY_REVISION })
  assert.deepEqual(r.settings, { pinned: true })
  assert.deepEqual(JSON.parse(fs.readFileSync(configPath(profile, 'composer-history-recall'), 'utf8')), {
    schemaVersion: 1,
    settings: { pinned: true },
  })

  await assertRejectsCode(other.update('composer-history-recall', { pinned: true }, { expectedRevision: EMPTY_REVISION }), 'invalid-settings')

  const extended = createConfigStore({
    profileDir: freshProfile(),
    schemas: { 'composer-history-recall': { fields: { pinned: { type: 'boolean', default: true } } } },
  })
  assert.equal(extended.describe('composer-history-recall').settings.pinned, true)

  assertThrowsCode(() => store.extendFeatureSchema('not-a-feature', { fields: {} }), 'unknown-feature')
  assertThrowsCode(() => store.extendFeatureSchema('composer-history-recall', { fields: { 'bad-key': { type: 'string' } } }), 'invalid-schema')
  assertThrowsCode(() => store.extendFeatureSchema('composer-history-recall', { fields: { good: { type: 'unsupported-type' } } }), 'invalid-schema')
})

test('配置写入失败时错误对象不携带敏感明文与底层细节', async () => {
  const profile = freshProfile()
  const store = createConfigStore({ profileDir: profile })
  const secret = 'Sensitive-Value-98765'
  const error = await assertRejectsCode(
    store.update('notify-hub', { rules: 'not-array', env: { TOKEN: secret } }, { expectedRevision: EMPTY_REVISION }),
    'invalid-settings',
  )
  assert.ok(!JSON.stringify(error).includes(secret))
  assert.ok(!String(error.stack).includes(secret))
  const error2 = await assertRejectsCode(
    store.update('notify-hub', { rules: [{ id: 'r', env: { K: secret } }] }, { expectedRevision: EMPTY_REVISION }),
    'sensitive-value-rejected',
  )
  assert.ok(!JSON.stringify(error2).includes(secret))
  assert.ok(!String(error2.stack).includes(secret))
})

test('序列化后超限在备份与暂存前拒绝，旧值、备份与可读性保持不变', async () => {
  const profile = freshProfile()
  const store = createConfigStore({ profileDir: profile })
  const target = configPath(profile, 'notify-hub')
  const backupRoot = path.join(profile, '.plugin-manager', 'config-backups', 'notify-hub')
  const bigRules = Array.from({ length: 100 }, (_, i) => ({
    id: `r${i}`,
    precondition: 'x'.repeat(8000),
    env: {},
  }))

  const first = await assertRejectsCode(
    store.update('notify-hub', { rules: bigRules }, { expectedRevision: EMPTY_REVISION }),
    'config-too-large',
  )
  assert.ok(!JSON.stringify(first).includes('xxxxxxxxxx'), '错误对象不携带配置正文')
  assert.equal(fs.existsSync(target), false, '拒绝写入时不留下目标文件')
  assert.equal(fs.existsSync(backupRoot), false, '拒绝发生在备份之前')
  assert.equal(fs.existsSync(configDir(profile)), false, '拒绝发生在建目录与暂存之前')

  const seeded = await store.update('notify-hub', {
    rules: [{ id: 'small', name: 'Small' }],
  }, { expectedRevision: EMPTY_REVISION })
  assert.equal(seeded.ok, true)
  const bytesBefore = fs.readFileSync(target)
  const backupsBefore = fs.existsSync(backupRoot) ? fs.readdirSync(backupRoot).length : 0

  const blocked = await assertRejectsCode(
    store.update('notify-hub', { rules: bigRules }, { expectedRevision: seeded.revision }),
    'config-too-large',
  )
  assert.ok(!JSON.stringify(blocked).includes('xxxxxxxxxx'))
  assert.deepEqual(fs.readFileSync(target), bytesBefore, '旧字节逐字节不变')
  const backupsAfter = fs.existsSync(backupRoot) ? fs.readdirSync(backupRoot).length : 0
  assert.equal(backupsAfter, backupsBefore, '拒绝发生在备份之前，不产生新备份')
  assert.equal(noTempResidue(configDir(profile)), true, '无暂存残留')
  assert.equal(store.describe('notify-hub').revision, seeded.revision)

  const fresh = createConfigStore({ profileDir: profile })
  const reread = fresh.describe('notify-hub')
  assert.equal(reread.revision, seeded.revision)
  assert.equal(reread.settings.rules.length, 1)
  assert.equal(reread.settings.rules[0].id, 'small')

  // 自定义较小上限时同样在任何目录/备份/暂存之前拒绝。
  const tinyProfile = freshProfile()
  const tiny = createConfigStore({ profileDir: tinyProfile, maxConfigBytes: 64 })
  await assertRejectsCode(
    tiny.update('ai-quota-guard', { monthlyBudgetCents: 123 }, { expectedRevision: EMPTY_REVISION }),
    'config-too-large',
  )
  assert.equal(fs.existsSync(configDir(tinyProfile)), false)
  assert.equal(fs.existsSync(path.join(tinyProfile, '.plugin-manager', 'config-backups')), false)
})

test('资源枚举与单文件读取采用同一文件名规则', async () => {
  const profile = freshProfile()
  const dir = path.join(profile, '.plugin-manager', 'config', 'ai-quota-guard', 'sources')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'good.json'), '{"ok":1}')
  fs.writeFileSync(path.join(dir, 'b-2.json'), '{"ok":2}')
  const badNames = ['bad name.json', '-bad.json', 'bad!.json']
  for (const name of [...badNames, '.hidden.json', 'upper.JSON', 'data.txt']) {
    fs.writeFileSync(path.join(dir, name), '{}')
  }
  const store = createConfigStore({ profileDir: profile })
  const listed = store.listResources('ai-quota-guard', 'sources')
  assert.deepEqual(listed.items.map((item) => item.name), ['b-2.json', 'good.json'])
  assert.deepEqual(
    listed.errors.map((entry) => [entry.name, entry.code]).sort(),
    badNames.map((name) => [name, 'invalid-resource-path']).sort(),
  )
  for (const item of listed.items) {
    const single = store.readResource('ai-quota-guard', 'sources', item.name)
    assert.equal(single.name, item.name)
    assert.deepEqual(single.value, item.value)
  }
  for (const name of [...badNames, '.hidden.json', 'upper.JSON', `${'a'.repeat(251)}.json`]) {
    assertThrowsCode(
      () => store.readResource('ai-quota-guard', 'sources', name),
      'invalid-resource-path',
    )
  }
  // 255 字符仍是合法文件名（仅因不存在而 resource-not-found）。
  assertThrowsCode(
    () => store.readResource('ai-quota-guard', 'sources', `${'a'.repeat(250)}.json`),
    'resource-not-found',
  )
})

test('notify-hub 真实归一化结构与默认值兼容，pass 仅允许空值或安全引用', async () => {
  const profile = freshProfile()
  const store = createConfigStore({ profileDir: profile })
  const target = configPath(profile, 'notify-hub')

  const first = await store.update('notify-hub', { rules: [{ id: 'r2' }] }, { expectedRevision: EMPTY_REVISION })
  assert.equal(first.ok, true)
  assert.deepEqual(first.settings, {
    ...defaultConfig(),
    rules: [normalizeRule({ id: 'r2' })],
  })
  assert.deepEqual(
    first.settings.rules[0],
    normalizeRule({ id: 'r2' }),
    '最小规则投影与真实 normalizeRule 完全一致（含 channel/email/triggers 默认）',
  )

  const realRule = normalizeRule({
    id: 'r-mail',
    name: '邮件告警',
    enabled: true,
    channel: 'email',
    email: {
      host: 'smtp.example.test',
      port: 465,
      secure: true,
      starttls: true,
      user: 'sender@example.test',
      pass: '',
      passEnv: 'MAIL_PASS',
      from: 'sender@example.test',
      to: 'ops@example.test',
      subject: '',
      body: '',
      allowInsecureTls: false,
    },
    triggers: { turnEnd: false, approval: true, question: false },
    precondition: 'page-closed',
    debounceMs: 0,
    timeoutMs: 1000,
    env: { EMPTY: '' },
    shell: false,
  })
  const second = await store.update('notify-hub', { rules: [realRule] }, { expectedRevision: first.revision })
  assert.equal(second.ok, true)
  assert.deepEqual(store.describe('notify-hub').settings.rules[0], realRule)
  const fresh = createConfigStore({ profileDir: profile })
  assert.deepEqual(fresh.describe('notify-hub').settings.rules[0], realRule)
  assert.equal(fresh.read('notify-hub').settings.rules[0].email.pass, '')
  assert.equal(fresh.read('notify-hub').settings.rules[0].env.EMPTY, '')

  const secret = 'PassPlain-9X'
  for (const badValues of [
    { rules: [{ id: 'r3', channel: 'email', email: { pass: secret } }] },
    { rules: [{ id: 'r4', env: { API_KEY: secret } }] },
    { env: { API_KEY: secret } },
  ]) {
    const err = await assertRejectsCode(
      store.update('notify-hub', badValues, { expectedRevision: second.revision }),
      'sensitive-value-rejected',
    )
    assert.ok(!JSON.stringify(err).includes(secret))
  }
  assert.equal(store.describe('notify-hub').revision, second.revision)

  // 无处理接口时，导入明文 pass 也必须被拒且不落任何文件。
  const blockedProfile = freshProfile()
  const blockedStore = createConfigStore({ profileDir: blockedProfile })
  const blocked = await assertRejectsCode(
    blockedStore.importOnce('notify-hub', {
      rules: [normalizeRule({ id: 'r-legacy', channel: 'email', email: { ...realRule.email, pass: secret } })],
    }, { expectedRevision: EMPTY_REVISION, source: 'legacy' }),
    'sensitive-migration-unsupported',
  )
  assert.ok(!JSON.stringify(blocked).includes(secret))
  assert.equal(fs.existsSync(configPath(blockedProfile, 'notify-hub')), false)
  assert.equal(fs.existsSync(path.join(blockedProfile, '.plugin-manager', 'config-backups')), false)
  assert.equal(fs.existsSync(path.join(blockedProfile, '.plugin-manager', 'config-imports')), false)

  const handler = {
    isReference(value) {
      return typeof value === 'string' && value.startsWith('vault://')
    },
    redact(_value, ctx) {
      return `[redacted:${ctx.key || ctx.field}]`
    },
    migrate(_plain, ctx) {
      return { ok: true, value: `vault://${ctx.field}${ctx.key ? `/${ctx.key}` : ''}` }
    },
  }
  const withHandler = freshProfile()
  const hs = createConfigStore({ profileDir: withHandler, sensitive: { 'notify-hub': handler } })
  const h0 = await hs.update('notify-hub', { rules: [realRule] }, { expectedRevision: EMPTY_REVISION })
  assert.equal(h0.ok, true)
  const refRule = normalizeRule({
    ...realRule,
    email: { ...realRule.email, pass: 'vault://notify-hub/rules[0].email.pass' },
  })
  const hr = await hs.update('notify-hub', { rules: [refRule] }, { expectedRevision: h0.revision })
  assert.equal(hr.ok, true)
  const raw = fs.readFileSync(configPath(withHandler, 'notify-hub'), 'utf8')
  assert.ok(raw.includes('vault://notify-hub/rules[0].email.pass'))
  assert.equal(hs.describe('notify-hub').settings.rules[0].email.pass, '[redacted:rules[0].email.pass]')
  assert.ok(!JSON.stringify(hs.describe('notify-hub')).includes('vault://'))
  assert.equal(hs.read('notify-hub').settings.rules[0].email.pass, 'vault://notify-hub/rules[0].email.pass')

  const nestedPlain = 'AnotherPlain-77'
  const rejected = await assertRejectsCode(
    hs.update('notify-hub', {
      rules: [normalizeRule({ ...realRule, email: { ...realRule.email, pass: nestedPlain } })],
    }, { expectedRevision: hr.revision }),
    'sensitive-value-rejected',
  )
  assert.ok(!JSON.stringify(rejected).includes(nestedPlain))
  assert.equal(hs.describe('notify-hub').revision, hr.revision)

  // 一次性导入：真实规则内的明文 pass/env 经处理接口换成引用，任何落盘文件均不含明文。
  const migratedProfile = freshProfile()
  const ms = createConfigStore({ profileDir: migratedProfile, sensitive: { 'notify-hub': handler } })
  const envSecret = 'EnvPlain-88'
  const imported = await ms.importOnce('notify-hub', {
    rules: [normalizeRule({
      ...realRule,
      email: { ...realRule.email, pass: secret },
      env: { SMTP_TOKEN: envSecret },
    })],
  }, { expectedRevision: EMPTY_REVISION, source: 'legacy' })
  assert.equal(imported.ok, true)
  assert.equal(imported.settings.rules[0].email.pass, '[redacted:rules[0].email.pass]')
  assert.equal(imported.settings.rules[0].env.SMTP_TOKEN, '[redacted:SMTP_TOKEN]')
  for (const bytes of readAllFiles(migratedProfile)) {
    const text = bytes.toString('utf8')
    assert.ok(!text.includes(secret), '落盘文件不含 pass 明文')
    assert.ok(!text.includes(envSecret), '落盘文件不含 env 明文')
  }
  const migratedRaw = fs.readFileSync(configPath(migratedProfile, 'notify-hub'), 'utf8')
  assert.ok(migratedRaw.includes('vault://rules[0].email.pass'))
  assert.ok(migratedRaw.includes('vault://rules[0].env/SMTP_TOKEN'))
  assert.deepEqual(ms.read('notify-hub').settings.rules[0].email.pass, 'vault://rules[0].email.pass')
})

test('importOnce 写入收据在锁内记录精确 before/after 与本次备份、目录，且不可枚举不外泄', async () => {
  const profile = freshProfile()
  const store = createConfigStore({ profileDir: profile })
  // The stored config already overrides a different field; the imported monoFont is new, so
  // importOnce writes the merged config (backup + ledger) rather than skipping the field.
  const first = await store.update('terminal-font', { enabled: false }, { expectedRevision: EMPTY_REVISION })
  assert.equal(first.ok, true)
  const oldBytes = fs.readFileSync(configPath(profile, 'terminal-font'))
  const oldRev = first.revision

  const res = await store.importOnce('terminal-font', { monoFont: 'Imported Font' }, { expectedRevision: oldRev, source: 'legacy-migration' })
  assert.equal(res.ok, true)
  const receipt = res[CONFIG_WRITE_RECEIPT]
  assert.ok(receipt, 'result must carry the write receipt under CONFIG_WRITE_RECEIPT')
  assert.equal(receipt.featureId, 'terminal-font')
  const newBytes = fs.readFileSync(configPath(profile, 'terminal-font'))

  // non-enumerable: absent from JSON, Object.keys and object spread
  assert.equal(Object.keys(res).includes(String(CONFIG_WRITE_RECEIPT)), false)
  assert.equal(JSON.stringify(res).includes('receipt'), false)
  assert.equal(JSON.parse(JSON.stringify(res))[String(CONFIG_WRITE_RECEIPT)], undefined)
  assert.equal(Object.prototype.propertyIsEnumerable.call(res, CONFIG_WRITE_RECEIPT), false)

  // exact writes: backup (ours), config before/after, ledger
  const byKind = (kind) => receipt.writes.filter((w) => w.kind === kind)
  assert.equal(byKind('backup').length, 1)
  assert.equal(byKind('config').length, 1)
  assert.equal(byKind('ledger').length, 1)
  const backup = byKind('backup')[0]
  assert.equal(backup.path, path.join(profile, '.plugin-manager', 'config-backups', 'terminal-font', res.backup.name))
  assert.equal(backup.before, null)
  assert.ok(Buffer.isBuffer(backup.after) && backup.after.equals(oldBytes))
  assert.ok(fs.readFileSync(backup.path).equals(oldBytes))
  const config = byKind('config')[0]
  assert.equal(config.path, configPath(profile, 'terminal-font'))
  assert.ok(Buffer.isBuffer(config.before) && config.before.equals(oldBytes))
  assert.ok(Buffer.isBuffer(config.after) && config.after.equals(newBytes))
  assert.ok(!config.before.equals(config.after))
  const ledger = byKind('ledger')[0]
  const ledgerFile = path.join(profile, '.plugin-manager', 'config-imports', 'terminal-font.json')
  assert.equal(ledger.path, ledgerFile)
  assert.equal(ledger.before, null)
  assert.ok(Buffer.isBuffer(ledger.after) && ledger.after.equals(fs.readFileSync(ledgerFile)))
  // directories created inside this call (not the pre-existing config/locks dirs)
  assert.ok(receipt.dirs.includes(path.join(profile, '.plugin-manager', 'config-imports')), JSON.stringify(receipt.dirs))
  assert.ok(receipt.dirs.includes(path.join(profile, '.plugin-manager', 'config-backups')), JSON.stringify(receipt.dirs))
  assert.ok(receipt.dirs.includes(path.join(profile, '.plugin-manager', 'config-backups', 'terminal-font')), JSON.stringify(receipt.dirs))
  assert.equal(receipt.dirs.includes(path.join(profile, '.plugin-manager', 'config')), false)
})

test('importOnce 中途失败时抛出的错误同样携带锁内收据，且 store 自身已回滚到旧值', async () => {
  const profile = freshProfile()
  const baseStore = createConfigStore({ profileDir: profile })
  const first = await baseStore.update('terminal-font', { enabled: false }, { expectedRevision: EMPTY_REVISION })
  assert.equal(first.ok, true)
  const oldBytes = fs.readFileSync(configPath(profile, 'terminal-font'))
  const ledgerFile = path.join(profile, '.plugin-manager', 'config-imports', 'terminal-font.json')
  const hookFs = new Proxy(fs, {
    get(target, prop) {
      if (prop === 'renameSync') {
        return (from, to) => {
          if (path.resolve(String(to)) === path.resolve(ledgerFile)) throw Object.assign(new Error('injected ledger rename failure'), { code: 'EIO' })
          return target.renameSync(from, to)
        }
      }
      const v = target[prop]
      return typeof v === 'function' ? v.bind(target) : v
    },
  })
  const store = createConfigStore({ profileDir: profile, fs: hookFs })
  let caught = null
  try {
    await store.importOnce('terminal-font', { monoFont: 'Imported Font' }, { expectedRevision: first.revision, source: 'legacy-migration' })
  } catch (error) {
    caught = error
  }
  assert.ok(caught, 'importOnce must reject when the ledger cannot be written')
  assert.equal(caught.code, 'write-failed')
  assert.equal(caught.rollbackFailed, false)
  const receipt = caught[CONFIG_WRITE_RECEIPT]
  assert.ok(receipt, 'thrown error must carry the write receipt under CONFIG_WRITE_RECEIPT')
  assert.equal(Object.prototype.propertyIsEnumerable.call(caught, CONFIG_WRITE_RECEIPT), false)
  const config = receipt.writes.filter((w) => w.kind === 'config')
  assert.equal(config.length, 1)
  assert.ok(config[0].before.equals(oldBytes))
  assert.ok(Buffer.isBuffer(config[0].after) && !config[0].after.equals(oldBytes))
  assert.ok(fs.readFileSync(configPath(profile, 'terminal-font')).equals(oldBytes), 'store restored the previous config bytes')
  const ledger = receipt.writes.filter((w) => w.kind === 'ledger')
  assert.equal(ledger.length, 1)
  assert.equal(ledger[0].before, null)
  assert.ok(Buffer.isBuffer(ledger[0].after))
  assert.equal(fs.existsSync(ledgerFile), false, 'ledger write did not land')
})

let failed = 0
for (const item of tests) {
  try {
    await item.fn()
    console.log(`ok - ${item.name}`)
  } catch (error) {
    failed += 1
    console.error(`not ok - ${item.name}`)
    console.error(error && error.stack ? error.stack : error)
  }
}

try {
  fs.rmSync(root, { recursive: true, force: true })
} catch {
  // 清理夹具失败不影响测试结论
}

if (failed > 0) {
  console.error(`${failed} of ${tests.length} tests failed`)
  process.exit(1)
}
console.log(`# ${tests.length} tests passed`)
