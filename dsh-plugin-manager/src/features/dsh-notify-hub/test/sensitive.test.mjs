// A06 — notify-hub sensitive handling: handler contract, host-side reference
// resolution, redacted status, placeholder-safe drafts, blocked legacy saves,
// and history left in place.
//
// Run only with isolated HOME/USERPROFILE/DSH_HOME/TMP/TEMP/TMPDIR.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const root = process.env.DSH_HOME || ''
assert.ok(root && path.resolve(root) !== path.resolve(os.homedir(), '.dsh'), 'DSH_HOME must be isolated before importing the host half')

const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const mod = (p) => import(new URL(p, import.meta.url).href)
const sensitive = await mod('../src/sensitive.js')
const host = await mod('../src/index.js')
const schemaMod = await mod('../../../../src/config-schema.js')
const { DEFAULT_FEATURE_SCHEMAS, migrateSensitiveSettings, validateSettings, redactSettings } = schemaMod

const REDACTED = '[redacted]'
const REF = 'credential:NOTIFY_HUB_ENV_API_KEY'
/** Child processes may be blocked by the sandbox (`spawn EPERM`); that is not a product failure. */
const spawnBlocked = (entry) => entry && entry.exitCode === null && /EPERM/.test(String(entry.error || ''))

let passed = 0
const failures = []
async function test(name, fn) {
  try { await fn(); passed += 1; console.log('ok - ' + name) }
  catch (error) { failures.push(name); console.error('FAIL - ' + name + '\n  ' + (error && error.stack || error)) }
}

// --- 1. handler contract -----------------------------------------------------
await test('isReference accepts only credential:<REF>', () => {
  const h = sensitive.createNotifySensitiveHandler()
  assert.equal(typeof h.isReference, 'function')
  assert.equal(typeof h.redact, 'function')
  assert.equal(typeof h.migrate, 'function')
  assert.equal(h.isReference('credential:NOTIFY_HUB_ENV_API_KEY'), true)
  assert.equal(h.isReference('credential:NOTIFY_HUB_X1'), true)
  // own namespace only: the DSH credentials service resolves env fallbacks, so
  // bare names, other features' names and malformed names are all refused
  for (const bad of ['credential:', 'credential:1ABC', 'credential:A-B', 'credential:A B', 'vault://x', 'AUTH123', '', null, undefined, 42, {}, ['credential:A'], 'credential:_X1', 'credential:OPENAI_API_KEY', 'credential:NOTIFY_HUB_', 'credential:NOTIFY_HUB_BAD-NAME', 'credential:NOTIFY_HUB_bad name', ' credential:NOTIFY_HUB_OK']) {
    assert.equal(h.isReference(bad), false, 'must reject ' + String(bad))
  }
})

await test('redact hides plaintext and reference names alike', () => {
  const h = sensitive.createNotifySensitiveHandler()
  const secret = 'PLAINTEXT_SECRET_d1'
  assert.equal(h.redact(secret, { featureId: 'notify-hub', field: 'env', key: 'API_KEY' }), REDACTED)
  assert.equal(h.redact(REF, { featureId: 'notify-hub', field: 'rules[0].email.pass' }), REDACTED)
  assert.equal(h.redact('', { field: 'env', key: 'E' }), '')
  assert.ok(!JSON.stringify(h.redact(secret, {})).includes(secret))
  assert.ok(!h.redact(REF, {}).includes('NOTIFY_HUB'))
})

await test('migrate without a synchronous secure backend fails closed (no fake reference, no plaintext copy)', () => {
  const h = sensitive.createNotifySensitiveHandler()
  const secret = 'PLAINTEXT_SECRET_d2'
  const r = h.migrate(secret, { featureId: 'notify-hub', field: 'env', key: 'API_KEY' })
  assert.equal(r.ok, false)
  assert.equal(r.value, undefined)
  assert.equal(r.error.code, 'secure-storage-unavailable')
  assert.ok(!JSON.stringify(r).includes(secret))
  assert.equal(h.migrate('', { field: 'env', key: 'API_KEY' }).ok, true)
  assert.equal(h.migrate(REF, { field: 'env', key: 'API_KEY' }).ok, true)
  assert.equal(h.migrate(null, { field: 'env' }).ok, true)
})

await test('migrate refuses foreign or malformed references instead of moving them into this namespace', () => {
  const writes = []
  const h = sensitive.createNotifySensitiveHandler({ vault: { set(name, value) { writes.push([name, value]); return true } } })
  for (const foreign of ['credential:OPENAI_API_KEY', 'credential:_X1', 'credential:NOTIFY_HUB_', 'credential:NOTIFY_HUB_BAD-NAME', 'credential:notify_hub_lower']) {
    const r = h.migrate(foreign, { featureId: 'notify-hub', field: 'env', key: 'API_KEY' })
    assert.equal(r.ok, false, foreign)
    assert.equal(r.value, undefined, 'no reference may be returned for ' + foreign)
    assert.equal(r.error.code, 'credential-reference-rejected')
    assert.ok(!JSON.stringify(r).includes(foreign))
  }
  assert.deepEqual(writes, [], 'a foreign reference must never be rewritten or stored as a plaintext')
})

await test('migrate with injected sync vault stores under a deterministic NOTIFY_HUB_* name', () => {
  const writes = []
  const vault = { set(name, value) { writes.push([name, value]); return true } }
  const h = sensitive.createNotifySensitiveHandler({ vault })
  const r1 = h.migrate('PLAINTEXT_SECRET_d3', { featureId: 'notify-hub', field: 'env', key: 'API_KEY' })
  const r2 = h.migrate('PLAINTEXT_SECRET_d4', { featureId: 'notify-hub', field: 'rules[0].email.pass' })
  const r3 = h.migrate('PLAINTEXT_SECRET_d5', { featureId: 'notify-hub', field: 'rules[1].env', key: 'TOKEN' })
  assert.ok(r1.ok && h.isReference(r1.value) && r1.value.startsWith('credential:NOTIFY_HUB_'))
  assert.ok(r2.ok && h.isReference(r2.value))
  assert.ok(r3.ok && h.isReference(r3.value))
  assert.equal(new Set([r1.value, r2.value, r3.value]).size, 3)
  assert.deepEqual(writes.map((w) => w[0]), [r1.value.slice(11), r2.value.slice(11), r3.value.slice(11)])
  assert.deepEqual(writes.map((w) => w[1]), ['PLAINTEXT_SECRET_d3', 'PLAINTEXT_SECRET_d4', 'PLAINTEXT_SECRET_d5'])
  // deterministic across calls
  assert.equal(h.migrate('x', { field: 'env', key: 'API_KEY' }).value, r1.value)
  // already a reference stays untouched, vault not called again
  assert.deepEqual(h.migrate(r1.value, { field: 'env', key: 'API_KEY' }), { ok: true, value: r1.value })
  assert.equal(writes.length, 4)
})

await test('migrate fails closed when the vault rejects or throws', () => {
  const h = sensitive.createNotifySensitiveHandler({ vault: { set() { throw new Error('PLAINTEXT_SECRET_d6') } } })
  const r = h.migrate('PLAINTEXT_SECRET_d6', { field: 'env', key: 'API_KEY' })
  assert.equal(r.ok, false)
  assert.equal(r.error.code, 'secure-storage-unavailable')
  assert.ok(!JSON.stringify(r).includes('PLAINTEXT_SECRET_d6'))
  const h2 = sensitive.createNotifySensitiveHandler({ vault: { set() { return false } } })
  assert.equal(h2.migrate('x', { field: 'env', key: 'API_KEY' }).ok, false)
})

// --- 2. A02 config-schema integration ---------------------------------------
await test('config-schema stays blocked on legacy plaintext and never copies it into validation errors', () => {
  const schema = DEFAULT_FEATURE_SCHEMAS['notify-hub']
  const h = sensitive.createNotifySensitiveHandler()
  const legacy = { enabled: true, seeded: true, env: { API_KEY: 'PLAINTEXT_SECRET_s1' }, rules: [] }
  let caught = null
  try { migrateSensitiveSettings(schema, legacy, { featureId: 'notify-hub', sensitive: h }) } catch (e) { caught = e }
  assert.ok(caught, 'legacy plaintext migration must fail without a secure backend')
  assert.equal(caught.code || caught.reason || caught.message, 'sensitive-migration-failed')
  assert.ok(!JSON.stringify(caught).includes('PLAINTEXT_SECRET_s1'))
  assert.ok(!String(caught.stack || caught.message).includes('PLAINTEXT_SECRET_s1'))
  // a reference-only config passes validation and is redacted to the fixed placeholder
  const migrated = { enabled: true, seeded: true, env: { API_KEY: REF }, rules: [] }
  assert.doesNotThrow(() => validateSettings(schema, migrated, { featureId: 'notify-hub', sensitive: h }))
  const view = redactSettings(schema, migrated, { featureId: 'notify-hub', sensitive: h })
  assert.equal(view.env.API_KEY, REDACTED)
  // plaintext is rejected outright on write
  assert.throws(
    () => validateSettings(schema, { enabled: true, seeded: true, env: { API_KEY: 'PLAINTEXT_SECRET_s2' }, rules: [] }, { featureId: 'notify-hub', sensitive: h }),
    (e) => e.code === 'sensitive-value-rejected' && !JSON.stringify(e).includes('PLAINTEXT_SECRET_s2'),
  )
})

// --- 3. pure draft/merge helpers -------------------------------------------
await test('mergeSensitiveDraft replaces placeholders with stored values per key / rule id / pass only', () => {
  const stored = {
    env: { API_KEY: REF, LEGACY: 'PLAINTEXT_SECRET_m1' },
    rules: [
      { id: 'r1', name: 'old', env: { T: 'credential:NOTIFY_HUB_R1_T' }, email: { pass: 'credential:NOTIFY_HUB_R1_PASS' } },
      { id: 'r2', name: 'gone', env: { X: 'credential:NOTIFY_HUB_R2_X' }, email: {} },
    ],
  }
  const incoming = {
    env: { API_KEY: REDACTED, LEGACY: REDACTED, NEW: 'credential:NOTIFY_HUB_NEW' },
    rules: [
      { id: 'r1', name: 'new', env: { T: REDACTED }, email: { pass: '', passConfigured: true } },
      { id: 'r3', name: 'fresh', env: { Z: REDACTED }, email: { pass: REDACTED } },
    ],
  }
  const merged = sensitive.mergeSensitiveDraft(stored, incoming)
  assert.equal(merged.env.API_KEY, REF)
  assert.equal(merged.env.LEGACY, 'PLAINTEXT_SECRET_m1')
  assert.equal(merged.env.NEW, 'credential:NOTIFY_HUB_NEW')
  assert.equal(merged.rules[0].name, 'new')
  assert.equal(merged.rules[0].env.T, 'credential:NOTIFY_HUB_R1_T')
  assert.equal(merged.rules[0].email.pass, 'credential:NOTIFY_HUB_R1_PASS', 'empty pass + passConfigured keeps stored pass')
  assert.equal(merged.rules[1].id, 'r3')
  assert.deepEqual(sensitive.unresolvedRedactedPaths(merged), ['rules[1].env.Z', 'rules[1].email.pass'])
  // inputs untouched
  assert.equal(incoming.env.API_KEY, REDACTED)
  assert.equal(incoming.rules[0].email.pass, '')
  // explicit clear stays cleared
  const cleared = sensitive.mergeSensitiveDraft(stored, { env: { API_KEY: '' }, rules: [{ id: 'r1', env: {}, email: { pass: '' } }] })
  assert.equal(cleared.env.API_KEY, '')
  assert.equal(cleared.rules[0].email.pass, '')
  assert.equal(cleared.rules[0].env.T, undefined)
  assert.deepEqual(sensitive.unresolvedRedactedPaths(cleared), [])
})

// --- 4. host integration -----------------------------------------------------
function makeCtx(credentials) {
  const regs = []
  const ctx = {
    get(name) {
      if (name === 'credentials') return credentials
      return undefined
    },
    inject() {},
    on() {},
    effect(fn) { try { fn() } catch {} },
  }
  ctx._regs = regs
  return ctx
}
function mount(credentials, config, hostContext) {
  const ctx = makeCtx(credentials)
  host.apply(ctx, config, hostContext)
  const hostObj = { register(reg) { ctx._regs.push(reg); return () => {} } }
  host.registerHttp(ctx, hostObj)
  assert.equal(ctx._regs.length, 1)
  return ctx._regs[0].handler
}
function http(handler, method, url, body) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body || {})
    let status = 200
    const req = {
      method, url,
      on(ev, cb) {
        if (ev === 'data' && payload) process.nextTick(() => cb(payload))
        if (ev === 'end') process.nextTick(() => cb())
        return req
      },
      destroy() {},
    }
    const res = {
      writeHead(s) { status = s },
      end(text) { try { resolve({ status, json: JSON.parse(String(text)) }) } catch (e) { reject(e) } },
    }
    Promise.resolve(handler(req, res)).catch(reject)
  })
}
const getStatus = async (handler) => (await http(handler, 'GET', '/__notify-hub/status')).json.data

const LEGACY_SCRIPT = 'PLAINTEXT_SECRET_legacy_script'
const LEGACY_EMAIL = 'PLAINTEXT_SECRET_legacy_email'
function legacyConfig() {
  return {
    enabled: true, seeded: true,
    env: { API_KEY: LEGACY_SCRIPT, EMPTY: '' },
    rules: [
      { id: 'script-1', name: 'script', enabled: false, command: 'echo', args: [], env: { RULE_TOKEN: 'PLAINTEXT_SECRET_legacy_rule' } },
      { id: 'mail-1', name: 'mail', enabled: false, channel: 'email', env: { SMTP_TOKEN: 'PLAINTEXT_SECRET_legacy_mail_env' }, email: { host: '127.0.0.1', port: 1, secure: false, user: 'u@example.com', pass: LEGACY_EMAIL, passEnv: '', from: 'u@example.com', to: 'v@example.com' } },
    ],
  }
}
function migratedConfig() {
  return {
    enabled: true, seeded: true,
    env: { API_KEY: REF },
    rules: [
      { id: 'script-1', name: 'script', enabled: false, command: 'echo', args: [], env: { RULE_TOKEN: 'credential:NOTIFY_HUB_RULE_TOKEN' } },
      { id: 'mail-1', name: 'mail', enabled: false, channel: 'email', env: { SMTP_TOKEN: 'credential:NOTIFY_HUB_SMTP_TOKEN' }, email: { host: '127.0.0.1', port: 1, secure: false, user: 'u@example.com', pass: 'credential:NOTIFY_HUB_MAIL_PASS', passEnv: '', from: 'u@example.com', to: 'v@example.com' } },
    ],
  }
}

await test('status redacts legacy plaintext everywhere, keeps empty values, and flags unmigrated secrets', async () => {
  const handler = mount(null, legacyConfig())
  const status = await getStatus(handler)
  const text = JSON.stringify(status)
  for (const secret of [LEGACY_SCRIPT, LEGACY_EMAIL, 'PLAINTEXT_SECRET_legacy_rule', 'PLAINTEXT_SECRET_legacy_mail_env']) {
    assert.ok(!text.includes(secret), 'status leaked ' + secret)
  }
  assert.equal(status.config.env.API_KEY, REDACTED)
  assert.equal(status.config.env.EMPTY, '')
  assert.equal(status.config.rules[0].env.RULE_TOKEN, REDACTED)
  assert.equal(status.config.rules[1].env.SMTP_TOKEN, REDACTED)
  assert.equal(status.config.rules[1].email.pass, '')
  assert.equal(status.config.unmigratedSecrets, true)
  assert.ok(!text.includes('NOTIFY_HUB_'))
  assert.equal(status.config.count, 2)
})

await test('status exposes references (never plaintext) for migrated config and no unmigrated flag', async () => {
  const handler = mount(null, migratedConfig())
  const status = await getStatus(handler)
  const text = JSON.stringify(status)
  assert.equal(status.config.env.API_KEY, REF)
  assert.equal(status.config.rules[0].env.RULE_TOKEN, 'credential:NOTIFY_HUB_RULE_TOKEN')
  assert.equal(status.config.rules[1].env.SMTP_TOKEN, 'credential:NOTIFY_HUB_SMTP_TOKEN')
  assert.equal(status.config.unmigratedSecrets, false)
  assert.equal(status.config.rules[1].email.pass, 'credential:NOTIFY_HUB_MAIL_PASS')
  assert.equal(status.config.rules[1].email.passConfigured, true)
  assert.ok(!text.includes(REDACTED), 'references are returned as-is, placeholders not needed when nothing is legacy')
})

// A05 rework: a test request may only reuse credential references that are
// stored at the exact same binding position. All positive runs below therefore
// store the rule first and send the browser-shaped view (or its refs) back.
const SCRIPT_STORED = {
  id: 'r-ref', name: 'ref', enabled: false, channel: 'script', command: 'echo', args: [],
  env: { API_KEY: REF }, timeoutMs: 10000,
}
function boundScriptConfig(rulePatch, configPatch) {
  return Object.assign({ enabled: true, seeded: true, env: {}, rules: [Object.assign({}, SCRIPT_STORED, rulePatch || {})] }, configPatch || {})
}

await test('script run resolves references only in the host and fails closed without a credential service', async () => {
  const rule = Object.assign({}, SCRIPT_STORED, {
    enabled: true, command: process.execPath,
    args: ['-e', "process.exit(process.env.API_KEY && !String(process.env.API_KEY).startsWith('credential:') && process.env.API_KEY === 'resolved-secret-value-1' ? 0 : 7)"],
  })
  const cfg = boundScriptConfig()
  // no credential service: must not spawn, must not pass the reference/plaintext through
  const hMissing = mount(null, cfg)
  const missing = await http(hMissing, 'POST', '/__notify-hub/test-run', { rule, env: {} })
  assert.equal(missing.status, 200, JSON.stringify(missing.json))
  assert.equal(missing.json.data.entry.status, 'error')
  assert.match(missing.json.data.entry.error, /安全存储|凭据/)
  assert.equal(missing.json.data.entry.exitCode, null)
  assert.ok(!JSON.stringify(missing.json).includes('resolved-secret-value-1'))

  // credentials service exists but does not resolve the reference: error, no literal fallback
  const seen = []
  const hUnresolved = mount({ async resolve(name) { seen.push(name); return undefined } }, cfg)
  const unresolved = await http(hUnresolved, 'POST', '/__notify-hub/test-run', { rule, env: {} })
  assert.equal(unresolved.json.data.entry.status, 'error')
  assert.match(unresolved.json.data.entry.error, /凭据/)
  assert.deepEqual(seen, ['NOTIFY_HUB_ENV_API_KEY'])

  // resolved in host: child receives the real value; no secret lands in status/history payloads
  const calls = []
  const creds = { async resolve(name) { calls.push(name); return { value: 'resolved-secret-value-1', source: 'credential' } } }
  const hOk = mount(creds, cfg)
  const ok = await http(hOk, 'POST', '/__notify-hub/test-run', { rule, env: {} })
  assert.deepEqual(calls, ['NOTIFY_HUB_ENV_API_KEY'])
  if (spawnBlocked(ok.json.data.entry)) {
    console.log('  (skip: spawn blocked by sandbox; credential resolution and fail-closed paths verified)')
  } else {
    assert.equal(ok.json.data.entry.status, 'ok', 'entry: ' + JSON.stringify(ok.json.data.entry))
    assert.equal(ok.json.data.entry.exitCode, 0)
  }
  assert.ok(!JSON.stringify(ok.json).includes('resolved-secret-value-1'), 'test-run response must not echo the resolved value')
  const status = await getStatus(hOk)
  assert.ok(!JSON.stringify(status).includes('resolved-secret-value-1'))
  const histPath = path.join(root, 'notify-hub-history.json')
  if (fs.existsSync(histPath)) assert.ok(!fs.readFileSync(histPath, 'utf8').includes('resolved-secret-value-1'))
})

await test('rule env and global env references override in the right order', async () => {
  const calls = []
  const creds = { async resolve(name) { calls.push(name); return { value: name === 'NOTIFY_HUB_GLOBAL_KEY' ? 'glob' : 'rule', source: 'credential' } } }
  const storedRule = Object.assign({}, SCRIPT_STORED, { id: 'r-order', name: 'order', env: { K: 'credential:NOTIFY_HUB_RULE_KEY' } })
  const cfg = { enabled: true, seeded: true, env: { K: 'credential:NOTIFY_HUB_GLOBAL_KEY' }, rules: [storedRule] }
  const h = mount(creds, cfg)
  const rule = Object.assign({}, storedRule, {
    enabled: true, command: process.execPath,
    args: ['-e', "process.exit(process.env.K === 'rule' ? 0 : 7)"], timeoutMs: 10000,
  })
  const r = await http(h, 'POST', '/__notify-hub/test-run', { rule, env: cfg.env })
  assert.equal(r.status, 200, JSON.stringify(r.json))
  assert.deepEqual(calls, ['NOTIFY_HUB_GLOBAL_KEY', 'NOTIFY_HUB_RULE_KEY'], 'global resolved before rule override')
  if (spawnBlocked(r.json.data.entry)) console.log('  (skip: spawn blocked by sandbox; override order verified via credential calls)')
  else assert.equal(r.json.data.entry.status, 'ok', JSON.stringify(r.json.data.entry))
})

await test('references outside the NOTIFY_HUB_* namespace are rejected before resolve and redacted in /status', async () => {
  const calls = []
  const creds = { async resolve(name) { calls.push(name); return { value: 'should-never-leak', source: 'credential' } } }
  const foreign = 'credential:OPENAI_API_KEY'
  const stored = Object.assign({}, SCRIPT_STORED, { env: { API_KEY: foreign } })
  const cfg = { enabled: true, seeded: true, env: { FOREIGN: foreign, OWN: 'credential:NOTIFY_HUB_ENV_OWN', FOREIGN_PASS: '' }, rules: [stored] }
  cfg.rules.push({ id: 'mail-legacy-foreign', name: 'm', enabled: false, channel: 'email', env: {}, email: { host: '127.0.0.1', port: 1, secure: false, user: 'u@example.com', pass: foreign, passEnv: '', from: 'u@example.com', to: 'v@example.com' } })
  const h = mount(creds, cfg)
  const status = await getStatus(h)
  const text = JSON.stringify(status)
  assert.equal(status.config.env.FOREIGN, REDACTED)
  assert.equal(status.config.env.OWN, 'credential:NOTIFY_HUB_ENV_OWN')
  assert.equal(status.config.rules[0].env.API_KEY, REDACTED)
  assert.equal(status.config.rules[1].email.pass, '')
  assert.equal(status.config.rules[1].email.passConfigured, true)
  assert.equal(status.config.unmigratedSecrets, true)
  assert.ok(!text.includes('OPENAI_API_KEY'), 'a foreign reference name is never echoed to the browser')
  // a stored foreign reference must not resolve — rejected at binding/namespace check
  const rule = Object.assign({}, stored, { enabled: true, command: process.execPath, args: ['-e', 'process.exit(0)'] })
  const r = await http(h, 'POST', '/__notify-hub/test-run', { rule, env: cfg.env })
  assert.equal(r.status, 400, JSON.stringify(r.json))
  assert.equal(r.json.ok, false)
  assert.match(r.json.error, /命名空间|凭据引用/)
  assert.ok(!JSON.stringify(r.json).includes('OPENAI_API_KEY'))
  assert.deepEqual(calls, [], 'foreign reference must never reach credentials.resolve')
  // malformed own-prefixed reference
  const badRule = Object.assign({}, rule, { env: { API_KEY: 'credential:NOTIFY_HUB_BAD-NAME' } })
  // it differs from the stored value → unbound; either message is a rejection
  const r2 = await http(h, 'POST', '/__notify-hub/test-run', { rule: badRule, env: cfg.env })
  assert.equal(r2.status, 400)
  assert.match(r2.json.error, /未绑定|命名空间|凭据引用/)
  assert.deepEqual(calls, [])
})

await test('a test request cannot inject or rebind references at unapproved positions', async () => {
  const calls = []
  const creds = { async resolve(name) { calls.push(name); return { value: 'resolved-value-injection', source: 'credential' } } }
  const h = mount(creds, migratedConfig())
  const view = await getStatus(h)
  assert.equal(view.config.unmigratedSecrets, false)
  const sent = view.config.rules[0]
  const storedRuleForReq = Object.assign({}, sent, { command: process.execPath, args: ['-e', 'process.exit(0)'], enabled: true })
  // sanity: the stored refs at their own positions are accepted and resolved (global first, then rule)
  const okRes = await http(h, 'POST', '/__notify-hub/test-run', { rule: storedRuleForReq, env: view.config.env })
  assert.equal(okRes.status, 200, JSON.stringify(okRes.json))
  assert.deepEqual(calls.slice().sort(), ['NOTIFY_HUB_ENV_API_KEY', 'NOTIFY_HUB_RULE_TOKEN'])
  calls.length = 0
  // 1) rule env ref moved to another key
  let r = await http(h, 'POST', '/__notify-hub/test-run', { rule: Object.assign({}, storedRuleForReq, { env: { OTHER_TOKEN: 'credential:NOTIFY_HUB_RULE_TOKEN' } }), env: view.config.env })
  assert.equal(r.status, 400); assert.match(r.json.error, /未绑定/); assert.deepEqual(calls, [])
  // 2) global env injects a ref at a key with no stored binding
  r = await http(h, 'POST', '/__notify-hub/test-run', { rule: storedRuleForReq, env: { API_KEY: 'credential:NOTIFY_HUB_ENV_API_KEY', INJECTED: 'credential:NOTIFY_HUB_ENV_API_KEY' } })
  assert.equal(r.status, 400); assert.match(r.json.error, /未绑定/); assert.deepEqual(calls, [])
  // 2b) global env points an existing key at a different (own-namespace) credential
  r = await http(h, 'POST', '/__notify-hub/test-run', { rule: storedRuleForReq, env: { API_KEY: 'credential:NOTIFY_HUB_ENV_OTHER' } })
  assert.equal(r.status, 400); assert.match(r.json.error, /未绑定/); assert.deepEqual(calls, [])
  // 3) brand-new rule id carrying refs (even though names/keys match an existing rule)
  const fresh = Object.assign({}, storedRuleForReq, { id: 'brand-new-rule' })
  r = await http(h, 'POST', '/__notify-hub/test-run', { rule: fresh, env: view.config.env })
  assert.equal(r.status, 400); assert.match(r.json.error, /未绑定/); assert.deepEqual(calls, [])
  // 4) brand-new email rule with a ref pass
  const freshMail = { id: 'brand-new-mail', name: 'm', enabled: true, channel: 'email', env: {}, email: { host: '127.0.0.1', port: 1, secure: false, user: 'u@example.com', pass: 'credential:NOTIFY_HUB_MAIL_PASS', from: 'u@example.com', to: 'v@example.com' } }
  r = await http(h, 'POST', '/__notify-hub/test-email', { rule: freshMail, env: {} })
  assert.equal(r.status, 400); assert.match(r.json.error, /未绑定/); assert.deepEqual(calls, [])
  // 5) brand-new rule with passEnv alone is refused before any lookup
  const freshPassEnv = Object.assign({}, freshMail, { email: Object.assign({}, freshMail.email, { pass: '', passEnv: 'API_KEY' }) })
  r = await http(h, 'POST', '/__notify-hub/test-email', { rule: freshPassEnv, env: view.config.env })
  assert.equal(r.status, 400); assert.match(r.json.error, /passEnv|环境变量绑定/); assert.deepEqual(calls, [])
  assert.ok(!JSON.stringify(r.json).includes('resolved-value-injection'))
})

await test('test requests cannot redirect a stored credential: channel and SMTP target are enforced', async () => {
  const calls = []
  const creds = { async resolve(name) { calls.push(name); return { value: 'resolved-secret-target-xyz', source: 'credential' } } }
  const h = mount(creds, migratedConfig())
  const view = await getStatus(h)
  const base = Object.assign({}, view.config.rules[1], { enabled: true })
  // sanity: the unchanged stored target passes and resolves only email.pass (socket refuses port 1 quickly)
  let r = await http(h, 'POST', '/__notify-hub/test-email', { rule: base, env: view.config.env })
  assert.equal(r.status, 200, JSON.stringify(r.json))
  // the browser also sends the stored global env refs; all three are stored bindings
  assert.deepEqual(calls.slice().sort(), ['NOTIFY_HUB_ENV_API_KEY', 'NOTIFY_HUB_MAIL_PASS', 'NOTIFY_HUB_SMTP_TOKEN'])
  assert.ok(calls.includes('NOTIFY_HUB_MAIL_PASS'))
  assert.ok(!JSON.stringify(r.json).includes('resolved-secret-target-xyz'))
  calls.length = 0
  for (const [field, value] of [['host', '127.0.0.2'], ['port', 2525], ['secure', true], ['user', 'attacker@example.com']]) {
    const email = Object.assign({}, base.email, { [field]: value })
    r = await http(h, 'POST', '/__notify-hub/test-email', { rule: Object.assign({}, base, { email }), env: view.config.env })
    assert.equal(r.status, 400, field + ': ' + JSON.stringify(r.json))
    assert.match(r.json.error, /邮件目标/)
    assert.deepEqual(calls, [], field + ' must not resolve any credential')
  }
  // passEnv cannot be introduced on a rule with no stored passEnv binding
  let email = Object.assign({}, base.email, { passEnv: 'NOTIFY_STOLEN' })
  r = await http(h, 'POST', '/__notify-hub/test-email', { rule: Object.assign({}, base, { email }), env: view.config.env })
  assert.equal(r.status, 400); assert.match(r.json.error, /passEnv|环境变量绑定/); assert.deepEqual(calls, [])
  // channel cannot be switched away from the stored binding (both endpoints, both directions)
  const scriptView = view.config.rules[0]
  const asEmail = Object.assign({}, scriptView, { channel: 'email', email: { host: '127.0.0.1', port: 1, secure: false, user: 'u@example.com', pass: '', passEnv: '', from: 'u@example.com', to: 'v@example.com' } })
  r = await http(h, 'POST', '/__notify-hub/test-email', { rule: asEmail, env: view.config.env })
  assert.equal(r.status, 400); assert.match(r.json.error, /通道|凭据/); assert.deepEqual(calls, [])
  r = await http(h, 'POST', '/__notify-hub/test-run', { rule: asEmail, env: view.config.env })
  assert.equal(r.status, 400); assert.match(r.json.error, /通道|凭据/); assert.deepEqual(calls, [])
  const mailAsScript = Object.assign({}, base, { channel: 'script', command: process.execPath, args: ['-e', 'process.exit(0)'] })
  r = await http(h, 'POST', '/__notify-hub/test-run', { rule: mailAsScript, env: view.config.env })
  assert.equal(r.status, 400); assert.match(r.json.error, /通道/); assert.deepEqual(calls, [])
  // a stored rule that never had an email password may still change SMTP fields in a draft test (no credential is involved)
  const noPass = migratedConfig()
  noPass.rules[1].email.pass = ''
  noPass.rules[1].env = {}
  noPass.env = {}
  const hNoPass = mount(creds, noPass)
  const viewNoPass = await getStatus(hNoPass)
  const draftNoPass = Object.assign({}, viewNoPass.config.rules[1], { enabled: true, email: Object.assign({}, viewNoPass.config.rules[1].email, { host: '127.0.0.1', port: 1 }) })
  r = await http(hNoPass, 'POST', '/__notify-hub/test-email', { rule: draftNoPass, env: viewNoPass.config.env })
  assert.equal(r.status, 200, 'target change without a stored credential is not a binding violation: ' + JSON.stringify(r.json))
  assert.deepEqual(calls, [])
})

await test('email.passEnv compatibility only reads this feature\'s own env maps, never the host process env', async () => {
  const previous = process.env.HOST_ONLY_SMTP_PASS
  process.env.HOST_ONLY_SMTP_PASS = 'HOST_ENV_SECRET_should_not_be_used'
  try {
    const calls = []
    const creds = { async resolve(name) { calls.push(name); return { value: 'resolved-smtp-pass-xyz', source: 'credential' } } }
    const baseRule = { id: 'mail-passenv', name: 'mail', enabled: false, channel: 'email', env: {}, email: { host: '127.0.0.1', port: 1, secure: false, user: 'u@example.com', pass: '', passEnv: 'HOST_ONLY_SMTP_PASS', from: 'u@example.com', to: 'v@example.com' } }
    // (a) the host process env alone must not authenticate the SMTP session
    const hHostOnly = mount(creds, { enabled: true, seeded: true, env: {}, rules: [Object.assign({}, baseRule)] })
    let r = await http(hHostOnly, 'POST', '/__notify-hub/test-email', { rule: Object.assign({}, baseRule, { enabled: true }), env: {} })
    assert.equal(r.status, 200, JSON.stringify(r.json))
    assert.equal(r.json.data.entry.status, 'error', 'passEnv must not fall back to process.env')
    assert.match(r.json.data.entry.error, /passEnv|授权码环境变量/)
    assert.deepEqual(calls, [])
    assert.ok(!JSON.stringify(r.json).includes('HOST_ENV_SECRET_should_not_be_used'))

    // (b) the same binding works when the value is stored (as a reference) in this feature's env map
    const cfg2 = { enabled: true, seeded: true, env: { MAIL_SMTP_PASS: 'credential:NOTIFY_HUB_SMTP_RELAY' }, rules: [Object.assign({}, baseRule, { email: Object.assign({}, baseRule.email, { passEnv: 'MAIL_SMTP_PASS' }) })] }
    const h2 = mount(creds, cfg2)
    const view = await getStatus(h2)
    assert.equal(view.config.unmigratedSecrets, false)
    const rule = Object.assign({}, view.config.rules[0], { enabled: true })
    r = await http(h2, 'POST', '/__notify-hub/test-email', { rule, env: view.config.env })
    assert.equal(r.status, 200, JSON.stringify(r.json))
    assert.deepEqual(calls, ['NOTIFY_HUB_SMTP_RELAY'])
    // loopback port 1 refuses quickly: not a config error, and the secret never leaks
    assert.notEqual(r.json.data.entry.status, 'error', JSON.stringify(r.json.data.entry))
    assert.ok(!JSON.stringify(r.json).includes('resolved-smtp-pass-xyz'))
    assert.ok(!JSON.stringify(r.json).includes('HOST_ENV_SECRET_should_not_be_used'))

    // (c) clearing the passEnv binding in a test request is itself a binding change: refused before any resolve
    calls.length = 0
    rule.email = Object.assign({}, rule.email, { passEnv: '' })
    r = await http(h2, 'POST', '/__notify-hub/test-email', { rule, env: view.config.env })
    assert.equal(r.status, 400, JSON.stringify(r.json))
    assert.match(r.json.error, /passEnv|环境变量绑定/)
    assert.deepEqual(calls, [])
  } finally {
    if (previous === undefined) delete process.env.HOST_ONLY_SMTP_PASS
    else process.env.HOST_ONLY_SMTP_PASS = previous
  }
})

await test('test-run merges redacted placeholders from the stored raw config without sending plaintext to the browser', async () => {
  const handler = mount(null, legacyConfig())
  const status = await getStatus(handler)
  // Browser only has placeholder view. It sends back the placeholder env/rule for a legacy script rule (disabled; make it runnable via test-run).
  const viewRule = status.config.rules[0]
  const sentRule = Object.assign({}, viewRule, { enabled: true, command: process.execPath, args: ['-e', "process.exit(process.env.RULE_TOKEN && !process.env.RULE_TOKEN.startsWith('credential:') && process.env.RULE_TOKEN === 'PLAINTEXT_SECRET_legacy_rule' && process.env.API_KEY === 'PLAINTEXT_SECRET_legacy_script' ? 0 : 7)"] })
  // note: secret literals live only in this test's outbound stub rule args, never in stored config
  const r = await http(handler, 'POST', '/__notify-hub/test-run', { rule: sentRule, env: status.config.env })
  assert.equal(r.status, 200, JSON.stringify(r.json))
  if (spawnBlocked(r.json.data.entry)) console.log('  (skip: spawn blocked by sandbox; placeholder merge verified up to spawn)')
  else {
    assert.equal(r.json.data.entry.status, 'ok', JSON.stringify(r.json.data.entry))
    assert.equal(r.json.data.entry.exitCode, 0)
  }
  assert.ok(!JSON.stringify(r.json).includes('PLAINTEXT_SECRET_legacy'), 'response echoes no legacy plaintext')

  // unresolved placeholder in a brand-new env key must fail closed, never pass '[redacted]' as the value
  const fresh = Object.assign({}, viewRule, { enabled: true, command: process.execPath, args: ['-e', 'process.exit(process.env.BRAND_NEW === "[redacted]" ? 0 : 7)'], env: { BRAND_NEW: REDACTED } })
  const r2 = await http(handler, 'POST', '/__notify-hub/test-run', { rule: fresh, env: {} })
  assert.equal(r2.status, 200, JSON.stringify(r2.json))
  assert.equal(r2.json.data.entry.status, 'error')
  assert.match(r2.json.data.entry.error, /脱敏|占位/)
})

await test('email run resolves email.pass reference before any socket; unresolved pass fails without network', async () => {
  const storedRule = {
    id: 'mail-test', name: 'mail', enabled: false, channel: 'email', env: {}, timeoutMs: 1000,
    email: { host: '127.0.0.1', port: 1, secure: false, starttls: false, user: 'u@example.com', pass: 'credential:NOTIFY_HUB_MAIL_PASS', passEnv: '', from: 'u@example.com', to: 'v@example.com', subject: 's', body: 'b' },
  }
  const cfg = { enabled: true, seeded: true, env: {}, rules: [storedRule] }
  const rule = Object.assign({}, storedRule, { enabled: true })
  const hMissing = mount(null, cfg)
  const r1 = await http(hMissing, 'POST', '/__notify-hub/test-email', { rule, env: {} })
  assert.equal(r1.status, 200, JSON.stringify(r1.json))
  assert.equal(r1.json.data.entry.status, 'error')
  assert.match(r1.json.data.entry.error, /安全存储|凭据/)

  const calls = []
  const creds = { async resolve(name) { calls.push(name); return name === 'NOTIFY_HUB_MAIL_PASS' ? { value: 'resolved-smtp-pass-xyz', source: 'credential' } : { value: 'other', source: 'credential' } } }
  const hOk = mount(creds, cfg)
  const r2 = await http(hOk, 'POST', '/__notify-hub/test-email', { rule, env: {} })
  assert.equal(r2.status, 200, JSON.stringify(r2.json))
  // loopback port 1 refuses the connection quickly: we only assert the pass was resolved and no secret leaked
  assert.deepEqual(calls, ['NOTIFY_HUB_MAIL_PASS'])
  assert.notEqual(r2.json.data.entry.status, 'error', JSON.stringify(r2.json.data.entry))
  assert.ok(!JSON.stringify(r2.json).includes('resolved-smtp-pass-xyz'))
})

await test('status reads config and revision from ONE store.read snapshot, never a mixed pair', async () => {
  const snapSettings = {
    enabled: true, seeded: true,
    env: { API_KEY: REF, LEGACY: 'SNAP_PLAINTEXT_SECRET_zz' },
    rules: [{ id: 'r-live', name: 'from-A', enabled: true, channel: 'script', command: 'echo', args: [], env: { RULE_TOKEN: 'credential:NOTIFY_HUB_RULE_TOKEN' } }],
  }
  const store = {
    seen: [],
    read(ns) {
      this.seen.push(ns)
      return { revision: 'sha256:abc123', settings: JSON.parse(JSON.stringify(snapSettings)), stored: {} }
    },
  }
  const mounted = migratedConfig()
  mounted.rules[0].name = 'old'
  const handler = mount(null, mounted, { store, profileDir: '/isolated/tmp', featureId: 'notify-hub' })
  const status = await getStatus(handler)
  assert.equal(status.revision, 'sha256:abc123')
  assert.deepEqual(store.seen, ['notify-hub'])
  // the view comes from the SAME snapshot as the revision, not the stale mounted config
  assert.equal(status.config.rules[0].name, 'from-A')
  assert.equal(status.config.env.API_KEY, REF)
  // raw snapshot secrets are projected, never returned raw
  assert.equal(status.config.env.LEGACY, REDACTED)
  assert.equal(status.config.unmigratedSecrets, true)
  assert.ok(!JSON.stringify(status).includes('SNAP_PLAINTEXT_SECRET_zz'))

  // describe-only store: no reliable same-snapshot read → revision absent (writes refused)
  const legacyHandler = mount(null, migratedConfig(), { store: { async describe() { return { revision: 'sha256:latest' } } } })
  const legacyStatus = await getStatus(legacyHandler)
  assert.equal(Object.prototype.hasOwnProperty.call(legacyStatus, 'revision'), false)
  assert.equal(legacyStatus.config.env.API_KEY, REF)
  assert.ok(!JSON.stringify(legacyStatus).includes('PLAINTEXT'))

  // a failing read or a read without settings must not crash / fabricate a revision
  for (const badStore of [
    { read() { throw new Error('store down') } },
    { read() { return { revision: 'rev-only' } } },
    { read() { return { settings: snapSettings } } },
    { read() { return { revision: '', settings: snapSettings } } },
  ]) {
    const h = mount(null, migratedConfig(), { store: badStore })
    const st = await getStatus(h)
    assert.equal(Object.prototype.hasOwnProperty.call(st, 'revision'), false)
    assert.equal(st.config.env.API_KEY, REF)
  }
})

await test('test endpoints merge and authorize against the same saved snapshot as /status', async () => {
  const calls = []
  const creds = { async resolve(name) { calls.push(name); return { value: 'resolved-snapshot-secret', source: 'credential' } } }
  const mounted = { enabled: true, seeded: true, env: { API_KEY: REF }, rules: [{ id: 'r-ref', name: 'old', enabled: false, channel: 'script', command: 'echo', args: [], env: {} }] }
  const live = {
    enabled: true, seeded: true, env: { API_KEY: REF },
    rules: [{ id: 'r-ref', name: 'from-A', enabled: false, channel: 'script', command: process.execPath, args: ['-e', 'process.exit(0)'], env: { RULE_TOKEN: 'credential:NOTIFY_HUB_RULE_TOKEN' } }],
  }
  const store = { read() { return { revision: 'sha256:s1', settings: JSON.parse(JSON.stringify(live)) } } }
  const handler = mount(creds, mounted, { store, profileDir: '/isolated/tmp', featureId: 'notify-hub' })
  const candidate = {
    id: 'r-ref', name: 'from-A', enabled: true, channel: 'script', command: process.execPath, args: ['-e', 'process.exit(0)'],
    env: { RULE_TOKEN: 'credential:NOTIFY_HUB_RULE_TOKEN' },
  }
  const r = await http(handler, 'POST', '/__notify-hub/test-run', { rule: candidate, env: { API_KEY: REF } })
  assert.equal(r.status, 200, JSON.stringify(r.json))
  // both the global and the rule-env reference resolve → binding came from the snapshot rule
  assert.deepEqual(Array.from(new Set(calls)).sort(), ['NOTIFY_HUB_ENV_API_KEY', 'NOTIFY_HUB_RULE_TOKEN'])
  assert.ok(!JSON.stringify(r.json).includes('resolved-snapshot-secret'))

  // stale mounted view would have allowed REF, but the saved snapshot moved the binding → reject
  calls.length = 0
  const moved = JSON.parse(JSON.stringify(live))
  moved.env.API_KEY = 'credential:NOTIFY_HUB_OTHER'
  const movedStore = { read() { return { revision: 'sha256:s2', settings: moved } } }
  const h2 = mount(creds, mounted, { store: movedStore, profileDir: '/isolated/tmp', featureId: 'notify-hub' })
  const r2 = await http(h2, 'POST', '/__notify-hub/test-run', { rule: candidate, env: { API_KEY: REF } })
  assert.equal(r2.status, 400, JSON.stringify(r2.json))
  assert.deepEqual(calls, [])
})

await test('history is left in place: loading a legacy file never moves, rewrites or creates the new file', async () => {
  const legacyName = path.join(root, 'idle-hook-history.json')
  const newName = path.join(root, 'notify-hub-history.json')
  const before = JSON.stringify({ version: 1, runtime: {}, entries: [{ id: 'old-entry', ruleId: 'old', ruleName: 'old rule', status: 'ok', startedAt: 1 }] })
  try { fs.rmSync(newName, { force: true }) } catch {}
  fs.writeFileSync(legacyName, before)
  const handler = mount(null, { enabled: true, seeded: true, env: {}, rules: [] })
  const status = await getStatus(handler)
  assert.equal(path.resolve(status.history.file), path.resolve(legacyName), 'legacy history stays the active history file in place')
  assert.equal(fs.readFileSync(legacyName, 'utf8'), before, 'legacy history file must be byte-identical')
  assert.equal(fs.readFileSync(legacyName, 'utf8').includes('PLAINTEXT_SECRET'), false)
  assert.equal(fs.existsSync(newName), false, 'no new history file is created by a read/status pass')
})

console.log('\n' + passed + ' passed, ' + failures.length + ' failed')
if (failures.length) { console.error('failed: ' + failures.join(' | ')); process.exit(1) }
