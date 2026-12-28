// Generated single-client bundle contract: ONE module registration, embedded feature factories, panel wiring.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const src = fs.readFileSync(path.join(root, 'src', 'client.js'), 'utf8')
let passed = 0; const failures = []; const queue = []
function check(name, fn) { queue.push([name, fn]) }
check('generated bundle contains exactly one __ModuleLoader__.load registration (id dsh-plugin-manager)', () => {
  assert.equal((src.match(/^window\.__ModuleLoader__\.load\(\{$/gm) || []).length, 1)
  assert.ok(src.includes("id: 'dsh-plugin-manager'"))
})
check('all 10 built-in feature clients are embedded in the single bundle, without the removed quota guard', () => {
  const ids = ['agent-preset-manager','composer-history-recall','composer-provider-label','esc-rewind','model-alpha-sort','notify-hub','session-time-bucket','session-title-regenerate','sidebar-footer-stack','terminal-font']
  for (const id of ids) assert.ok(src.includes(JSON.stringify(id) + ': (require) => {'), id)
  assert.equal(ids.length, 10)
  assert.equal(src.includes(JSON.stringify('ai-quota-guard') + ': (require) => {'), false)
})
check('bundle materializes in the module-loader shim and apply registers settings section + private tab slot', async () => {
  const loaded = []; const window = { __DSH_TEST__: true, __ModuleLoader__: { load: (r) => loaded.push(r) } }
  new Function('window', 'document', src)(window, { createElement: () => ({}), head: { appendChild() {} } })
  assert.equal(loaded.length, 1); assert.equal(loaded[0].id, 'dsh-plugin-manager')
  const React = { createElement: () => null, useState: (v) => [v, () => {}], useEffect: () => {}, useCallback: (f) => f, useRef: (v) => ({ current: v }) }
  const mod = loaded[0].factory((name) => { if (name === 'react') return React; throw new Error('unexpected require ' + name) })
  assert.equal(typeof mod.apply, 'function')
  const registered = []; const fetches = []
  globalThis.fetch = async (url) => { fetches.push(String(url)); return { ok: true, json: async () => ({ ok: true, data: { features: [] } }) } }
  const ctx = { slots: { inject: (name, fn) => fn(), register: (options, component) => { registered.push({ options, component }); return () => {} } }, effect: (fn) => { const d = fn(); return d }, on: () => () => {}, inject: (names, fn) => fn({}), get: () => undefined }
  mod.apply(ctx)
  assert.equal(registered.length, 2)
  assert.equal(registered[0].options.name, 'settings.section'); assert.equal(registered[0].options.id, 'local-plugins'); assert.equal(registered[0].options.order, 16)
  assert.ok(registered[0].options.children['settings.localPlugins.tab'])
  assert.equal(registered[1].options.name, 'settings.localPlugins.tab'); assert.equal(registered[1].options.id, 'plugins')
  await new Promise((r) => setTimeout(r, 5)); assert.ok(fetches.some((u) => u === '/__dsh-plugin-manager/features'))
})

check('builtin features panel exposes select-all/clear-all + batch enable/disable helpers', () => {
  const window = { __DSH_TEST__: true, __ModuleLoader__: { load() {} } }
  new Function('window', 'document', src)(window, { createElement: () => ({}), head: { appendChild() {} } })
  assert.ok(src.includes("role: 'toolbar'") && src.includes("'全选'") && src.includes("'取消全选'"))
  assert.ok(src.includes('批量开启') && src.includes('批量关闭') && src.includes('set-features-enabled'))
  assert.match(src, /type: 'checkbox'/)
})
check('bundle is built from template; batchTargetsOf computes actionable selection per direction', () => {
  assert.ok(src.includes('function batchTargetsOf(features, selected, enabled)'))
  // evaluate the tiny pure helper directly from the generated bundle
  const m = src.match(/function batchTargetsOf\(features, selected, enabled\) \{[\s\S]*?\n    \}/)
  assert.ok(m, 'batchTargetsOf helper not found in generated bundle')
  const batchTargetsOf = new Function('return (' + m[0] + ')')()
  const list = [{ id: 'a', enabled: true }, { id: 'b', enabled: false }, { id: 'c', enabled: false }]
  assert.deepEqual(batchTargetsOf(list, { a: true, b: true, c: true }, true), ['b', 'c'], 'enable targets only selected disabled features')
  assert.deepEqual(batchTargetsOf(list, { a: true, b: true, c: true }, false), ['a'], 'disable targets only selected enabled features')
  assert.deepEqual(batchTargetsOf(list, { a: true }, true), [], 'already enabled selection needs no enable')
  assert.deepEqual(batchTargetsOf(list, {}, false), [], 'empty selection is a no-op')
})
check('client.js is up to date with template + features (run tools/build-builtin-client.mjs)', () => {
  const { spawnSync } = require('node:child_process')
  // Inherit stdio so the child check works both in normal terminals and in
  // sandboxes that deny anonymous pipe creation for grandchildren; the check
  // output stays in the test log and a non-zero/missing status still fails.
  const r = spawnSync(process.execPath, [path.join(root, 'tools', 'build-builtin-client.mjs'), '--check'], { stdio: 'inherit' })
  assert.equal(r.status, 0)
})
for (const [name, fn] of queue) { try { await fn(); passed++; console.log('ok -', name) } catch (e) { failures.push([name, e]); console.log('FAIL -', name, '::', e.message) } }
console.log('\n' + passed + ' bundle checks passed'); if (failures.length) { console.log(failures.length + ' failing'); process.exit(1) }
