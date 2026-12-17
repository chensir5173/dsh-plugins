// Built-in feature controller tests: profile state migration, mount/unmount, settings bridge.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { FEATURE_DEFS, initBuiltinFeatures, featureSnapshot, setFeatureEnabled, setFeaturesEnabled, disposeBuiltinFeatures, getFeatureSettingsEnvelope, mutateFeatureSettings, __builtinStateForTests, __resetBuiltinForTests } from '../src/builtin-features.js'
let passed = 0; const failures = []
async function test(name, fn) { try { await fn(); passed++; console.log('ok -', name) } catch (e) { failures.push([name, e]); console.log('FAIL -', name, '::', e.message) } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-builtin-feat-'))
  const profileDir = path.join(root, 'profiles', 'web'); fs.mkdirSync(profileDir, { recursive: true })
  const realYaml = 'C:/Users/chenjunhao04/.dsh/profiles/web/node_modules/js-yaml'
  if (fs.existsSync(realYaml)) { fs.mkdirSync(path.join(profileDir, 'node_modules'), { recursive: true }); fs.cpSync(realYaml, path.join(profileDir, 'node_modules', 'js-yaml'), { recursive: true }) }
  const calls = { mounted: [], disposed: [] }
  const ctx = { get() { return null }, plugin(mod, config) { const id = mod && mod.name; calls.mounted.push([id, config]); return { state: 3, dispose: async () => { calls.disposed.push(id) } } }, logger: { warn() {}, debug() {}, error() {} } }
  const c = { profileDir, patchFile: path.join(profileDir, 'cordis.patch.yml'), manifestFile: path.join(profileDir, 'package.json'), profileName: 'web' }
  return { root, profileDir, c, ctx, calls }
}
function seedLegacy(fx) {
  const rows = [
    '- insert:', '    - id: notify-hub', '      name: dsh-notify-hub', '      config:', '        enabled: true', '        seeded: true',
    '- insert:', '    - id: esc-rewind', '      name: dsh-esc-rewind',
    '- id: esc-rewind', '  disabled: true',
    '- insert:', '    - id: some-official-row', '      name: "@deepseek-ai/other"',
  ].join('\n') + '\n'
  fs.writeFileSync(fx.c.patchFile, rows)
  fs.writeFileSync(fx.c.manifestFile, JSON.stringify({ name: 'web', devDependencies: { 'dsh-notify-hub': 'link:./old', 'dsh-esc-rewind': 'link:./old', keep: '1.0.0' }, dependencies: { '@deepseek-ai/dsh-mcp-manager': '0.3.0-rc.2' } }, null, 2) + '\n')
}
await test('fresh profile: all features default off, state file created, no profile rows/deps touched', async () => {
  const fx = fixture(); try { __resetBuiltinForTests(); const rep = await initBuiltinFeatures(fx.ctx, fx.c); assert.equal(rep.migration, 'fresh'); assert.equal(fx.calls.mounted.length, 0); const snap = featureSnapshot(); assert.equal(snap.data.features.length, 10); assert.ok(snap.data.features.every((f) => f.enabled === false && f.active === false)); assert.ok(fs.existsSync(path.join(fx.profileDir, '.plugin-manager', 'features.json'))) } finally { await disposeBuiltinFeatures(); fs.rmSync(fx.root, { recursive: true, force: true }) }
})
await test('legacy profile: active child rows imported as enabled, old rows/devDeps removed, official config preserved', async () => {
  const fx = fixture(); try { __resetBuiltinForTests(); seedLegacy(fx); const rep = await initBuiltinFeatures(fx.ctx, fx.c); assert.equal(rep.migration, 'legacy-imported'); const snap = featureSnapshot(); const by = Object.fromEntries(snap.data.features.map((f) => [f.id, f])); assert.equal(by['notify-hub'].enabled, true); assert.equal(by['notify-hub'].active, true); assert.equal(by['esc-rewind'].enabled, false); assert.equal(by['esc-rewind'].active, false); assert.deepEqual(fx.calls.mounted.map((x) => x[0]), ['dsh-notify-hub']); assert.equal(fx.calls.mounted[0][1].seeded, true, 'legacy config handed to feature'); const patch = fs.readFileSync(fx.c.patchFile, 'utf8'); assert.ok(!patch.includes('notify-hub')); assert.ok(!patch.includes('esc-rewind')); assert.ok(patch.includes('some-official-row'), 'unrelated row survives'); const pkg = JSON.parse(fs.readFileSync(fx.c.manifestFile, 'utf8')); assert.deepEqual(pkg.devDependencies, { keep: '1.0.0' }); assert.equal(pkg.dependencies['@deepseek-ai/dsh-mcp-manager'], '0.3.0-rc.2'); const state = JSON.parse(fs.readFileSync(path.join(fx.profileDir, '.plugin-manager', 'features.json'), 'utf8')); assert.equal(state.features['notify-hub'].enabled, true); assert.equal(state.features['notify-hub'].config.seeded, true); assert.equal(state.features['esc-rewind'].enabled, false); assert.ok(fs.readdirSync(fx.profileDir).some((f) => f.startsWith('cordis.patch.yml.bak-'))); assert.ok(fs.readdirSync(fx.profileDir).some((f) => f.startsWith('package.json.bak-'))) } finally { await disposeBuiltinFeatures(); fs.rmSync(fx.root, { recursive: true, force: true }) }
})
await test('state file wins on second start; enabled features mount again', async () => {
  const fx = fixture(); try { __resetBuiltinForTests(); seedLegacy(fx); await initBuiltinFeatures(fx.ctx, fx.c); const first = fx.calls.mounted.length; await disposeBuiltinFeatures(); fx.calls.disposed.length = 0; fx.calls.mounted.length = 0; __resetBuiltinForTests(); const rep = await initBuiltinFeatures(fx.ctx, fx.c); assert.equal(rep.migration, 'state-file'); assert.equal(fx.calls.mounted.length, first); assert.equal(featureSnapshot().data.features.find((f) => f.id === 'notify-hub').active, true) } finally { await disposeBuiltinFeatures(); fs.rmSync(fx.root, { recursive: true, force: true }) }
})
await test('setFeatureEnabled toggles live, persists, validates unknown ids', async () => {
  const fx = fixture(); try { __resetBuiltinForTests(); await initBuiltinFeatures(fx.ctx, fx.c); let snap = await setFeatureEnabled('esc-rewind', true); let esc = snap.data.features.find((f) => f.id === 'esc-rewind'); assert.equal(esc.enabled, true); assert.equal(esc.active, true); assert.ok(fx.calls.mounted.some((x) => x[0] === 'dsh-esc-rewind')); snap = await setFeatureEnabled('esc-rewind', false); esc = snap.data.features.find((f) => f.id === 'esc-rewind'); assert.equal(esc.enabled, false); assert.equal(esc.active, false); assert.ok(fx.calls.disposed.includes('dsh-esc-rewind')); await assert.rejects(() => setFeatureEnabled('nope', true), /unknown feature/) } finally { await disposeBuiltinFeatures(); fs.rmSync(fx.root, { recursive: true, force: true }) }
})
await test('setFeaturesEnabled batches enable/disable, persists once, ignores unknown ids', async () => {
  const fx = fixture()
  try {
    __resetBuiltinForTests(); await initBuiltinFeatures(fx.ctx, fx.c)
    let snap = await setFeaturesEnabled(['esc-rewind', 'notify-hub', 'unknown-id'], true)
    const by1 = Object.fromEntries(snap.data.features.map((f) => [f.id, f]))
    assert.equal(by1['esc-rewind'].enabled, true); assert.equal(by1['esc-rewind'].active, true)
    assert.equal(by1['notify-hub'].enabled, true); assert.equal(by1['notify-hub'].active, true)
    assert.equal(by1['terminal-font'].enabled, false); assert.equal(by1['terminal-font'].active, false)
    assert.ok(fx.calls.mounted.some((x) => x[0] === 'dsh-esc-rewind'))
    assert.ok(fx.calls.mounted.some((x) => x[0] === 'dsh-notify-hub'))
    let disk = JSON.parse(fs.readFileSync(path.join(fx.profileDir, '.plugin-manager', 'features.json'), 'utf8'))
    assert.equal(disk.features['esc-rewind'].enabled, true); assert.equal(disk.features['notify-hub'].enabled, true); assert.equal(disk.features['terminal-font'].enabled, false)
    fx.calls.disposed.length = 0
    snap = await setFeaturesEnabled(['esc-rewind', 'notify-hub'], false)
    const by2 = Object.fromEntries(snap.data.features.map((f) => [f.id, f]))
    assert.equal(by2['esc-rewind'].enabled, false); assert.equal(by2['esc-rewind'].active, false)
    assert.equal(by2['notify-hub'].enabled, false); assert.equal(by2['notify-hub'].active, false)
    assert.ok(fx.calls.disposed.includes('dsh-esc-rewind')); assert.ok(fx.calls.disposed.includes('dsh-notify-hub'))
    disk = JSON.parse(fs.readFileSync(path.join(fx.profileDir, '.plugin-manager', 'features.json'), 'utf8'))
    assert.equal(disk.features['esc-rewind'].enabled, false); assert.equal(disk.features['notify-hub'].enabled, false)
    const before = JSON.stringify(featureSnapshot())
    const noop = await setFeaturesEnabled(['does-not-exist'], true)
    assert.equal(JSON.stringify(noop), before, 'unknown ids are a no-op, never a fatal batch error')
    const empty = await setFeaturesEnabled(null, false)
    assert.equal(JSON.stringify(empty), before)
  } finally { await disposeBuiltinFeatures(); fs.rmSync(fx.root, { recursive: true, force: true }) }
})
await test('feature settings bridge: describe/update/replace persist and remount enabled feature', async () => {
  const fx = fixture(); try { __resetBuiltinForTests(); await initBuiltinFeatures(fx.ctx, fx.c); await setFeatureEnabled('notify-hub', true); const mountedBefore = fx.calls.mounted.length; let env = getFeatureSettingsEnvelope('notify-hub'); assert.equal(env.ok, true); assert.equal(env.value.namespaces[0].ns, 'notify-hub'); assert.deepEqual(env.value.namespaces[0].value, {}); let out = await mutateFeatureSettings('notify-hub', 'update', { enabled: false, env: { A: '1' } }); assert.equal(out.ok, true); assert.equal(out.value.value.env.A, '1'); assert.equal(fx.calls.mounted.length, mountedBefore + 1, 'enabled feature remounted with new config'); assert.equal(fx.calls.mounted.at(-1)[1].env.A, '1'); out = await mutateFeatureSettings('notify-hub', 'replace', { enabled: true }); assert.deepEqual(out.value.value, { enabled: true }); env = getFeatureSettingsEnvelope('notify-hub'); assert.equal(env.value.namespaces[0].value.enabled, true); const bad = await mutateFeatureSettings('missing', 'update', {}); assert.equal(bad.ok, false) } finally { await disposeBuiltinFeatures(); fs.rmSync(fx.root, { recursive: true, force: true }) }
})
console.log('\n' + passed + ' builtin-feature checks passed'); if (failures.length) { console.log(failures.length + ' failing'); process.exit(1) }
