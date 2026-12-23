// A04 — legacy feature-state migration engine tests.
// All filesystem work happens in an isolated A04 home/tmp; the real profile is never read.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..', '..')
const base = path.join(repoRoot, '0-AI-WorkSpace', 'tests', 'quota-config', 'A04')
const homeDir = path.join(base, 'home')
const tmpDir = path.join(base, 'tmp')
fs.mkdirSync(homeDir, { recursive: true })
fs.mkdirSync(tmpDir, { recursive: true })
for (const key of ['HOME', 'USERPROFILE', 'DSH_HOME']) process.env[key] = homeDir
for (const key of ['TMP', 'TEMP', 'TMPDIR']) process.env[key] = tmpDir

const { createConfigStore } = await import('../src/config-store.js')
const { migrateLegacyFeatureState } = await import('../src/config-migration.js')
const { FEATURE_DEFS } = await import('../src/builtin-features.js')
const { createNotifySensitiveHandler } = await import('../src/features/dsh-notify-hub/src/sensitive.js')
const fixtureYaml = path.join(here, 'fixtures', 'js-yaml')

let passed = 0
const failures = []
async function test(name, fn) {
  try {
    await fn()
    passed++
    console.log('ok - ' + name)
  } catch (e) {
    failures.push({ name, error: e })
    console.log('FAIL - ' + name + '\n' + (e && e.stack ? e.stack : String(e)))
  }
}

let seq = 0
function makeProfile({ yaml = true } = {}) {
  const root = fs.mkdtempSync(path.join(tmpDir, 'profile-'))
  const profileDir = path.join(root, 'profiles', 'web')
  fs.mkdirSync(profileDir, { recursive: true })
  if (yaml) {
    fs.mkdirSync(path.join(profileDir, 'node_modules'), { recursive: true })
    fs.cpSync(fixtureYaml, path.join(profileDir, 'node_modules', 'js-yaml'), { recursive: true })
  }
  const patchFile = path.join(profileDir, 'cordis.patch.yml')
  const manifestFile = path.join(profileDir, 'package.json')
  fs.writeFileSync(patchFile, '[]\n')
  fs.writeFileSync(manifestFile, JSON.stringify({ name: 'dsh-profile-web', private: true, dependencies: { 'dsh-plugin-manager': 'link:root' }, devDependencies: {} }, null, 2) + '\n')
  fs.mkdirSync(path.join(profileDir, '.plugin-manager'), { recursive: true })
  return { root, profileDir, patchFile, manifestFile, stateFile: path.join(profileDir, '.plugin-manager', 'features.json'), pmDir: path.join(profileDir, '.plugin-manager') }
}
function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(obj, null, 2) + '\n')
}
function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')) }
function sha(buf) { return crypto.createHash('sha256').update(buf).digest('hex') }
function walkFiles(dir, rel = '') {
  const out = []
  if (!fs.existsSync(dir)) return out
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const childRel = rel ? rel + '/' + ent.name : ent.name
    const abs = path.join(dir, ent.name)
    if (ent.isSymbolicLink()) { out.push({ rel: childRel, symlink: true }); continue }
    if (ent.isDirectory()) out.push(...walkFiles(abs, childRel))
    else if (ent.isFile()) out.push({ rel: childRel })
  }
  return out
}
function snapshotTree(dir, { mtime = false } = {}) {
  const snap = {}
  for (const f of walkFiles(dir)) {
    const abs = path.join(dir, f.rel)
    if (f.symlink) {
      let target
      try { target = fs.readlinkSync(abs) } catch { target = fs.realpathSync.native(abs) }
      snap[f.rel] = { symlink: target }
      continue
    }
    const buf = fs.readFileSync(abs)
    const entry = { sha: sha(buf) }
    if (mtime) entry.mtimeMs = fs.statSync(abs).mtimeMs
    snap[f.rel] = entry
  }
  return snap
}
function scanForSecret(dir, secret) {
  const hits = []
  for (const f of walkFiles(dir)) {
    if (f.symlink) continue
    const abs = path.join(dir, f.rel)
    if (fs.readFileSync(abs).includes(Buffer.from(secret))) hits.push(f.rel)
  }
  return hits
}
function loadYaml(profile) {
  const req = createRequire(path.join(profile.profileDir, 'package.json'))
  const api = req('js-yaml')
  return api.default || api
}
const fixedNow = () => Date.UTC(2026, 0, 2, 3, 4, 5)
const baseArgs = (p, store, extra = {}) => ({ profileDir: p.profileDir, patchFile: p.patchFile, manifestFile: p.manifestFile, stateFile: p.stateFile, store, sensitive: {}, now: fixedNow, ...extra })

// ---------------------------------------------------------------- fresh
await test('fresh: writes v2 switches-only state, leaves patch/manifest untouched, rerun is zero-write', async () => {
  const p = makeProfile({ yaml: false })
  fs.rmSync(p.pmDir, { recursive: true, force: true })
  const store = createConfigStore({ profileDir: p.profileDir })
  const res = await migrateLegacyFeatureState(baseArgs(p, store))
  assert.equal(res.ok, true)
  assert.equal(res.migration, 'fresh')
  const doc = readJson(p.stateFile)
  assert.deepEqual(Object.keys(doc).sort(), ['switches', 'updatedAt', 'version'])
  assert.equal(doc.version, 2)
  assert.equal(doc.updatedAt, '2026-01-02T03:04:05.000Z')
  assert.equal(Object.keys(doc.switches).length, FEATURE_DEFS.length)
  assert.deepEqual(Object.keys(doc.switches), FEATURE_DEFS.map((d) => d.id))
  assert.ok(Object.values(doc.switches).every((v) => v === false))
  assert.equal(fs.readFileSync(p.patchFile, 'utf8'), '[]\n')
  assert.equal(readJson(p.manifestFile).dependencies['dsh-plugin-manager'], 'link:root')
  assert.equal(fs.existsSync(path.join(p.pmDir, 'config')), false)
  assert.equal(fs.existsSync(path.join(p.pmDir, 'migration-backups')), false)
  const snap = snapshotTree(p.root, { mtime: true })
  await new Promise((r) => setTimeout(r, 20))
  const res2 = await migrateLegacyFeatureState(baseArgs(p, store, { now: () => Date.UTC(2030, 0, 1) }))
  assert.equal(res2.ok, true)
  assert.equal(res2.migration, 'state-file')
  assert.deepEqual(res2.switches, doc.switches)
  assert.deepEqual(snapshotTree(p.root, { mtime: true }), snap)
})

// ---------------------------------------------------------------- legacy mixed
await test('legacy mixed: new value wins, conflicts reported without values, backups redacted, cleanup complete, rerun zero-write', async () => {
  const p = makeProfile()
  const yaml = loadYaml(p)
  const patchDoc = [
    { id: 'dsh-plugin-manager', insert: [{ id: 'dsh-plugin-manager' }] },
    { insert: [
      { id: 'notify-hub', disabled: true, config: { enabled: true, seeded: true } },
      { id: 'esc-rewind', disabled: false, config: { deleteOldOnRewind: false } },
    ] },
    { id: 'esc-rewind', config: { deleteOldOnRewind: false } },
    { id: 'official-plugin', config: { keep: true } },
  ]
  fs.writeFileSync(p.patchFile, yaml.dump(patchDoc))
  writeJson(p.stateFile, {
    version: 1,
    updatedAt: '2025-12-01T00:00:00.000Z',
    features: {
      'model-alpha-sort': { enabled: true, config: { sortBy: 'name', direction: 'desc' } },
      'terminal-font': { enabled: true, config: { enabled: true, monoFont: 'Mono Test' } },
      'esc-rewind': { enabled: true, config: { deleteOldOnRewind: true } },
    },
  })
  const manifest = readJson(p.manifestFile)
  manifest.dependencies['left-pad'] = '1.0.0'
  delete manifest.dependencies['dsh-esc-rewind']
  manifest.devDependencies = { 'dsh-esc-rewind': 'file:old', 'dsh-notify-hub': 'link:old', 'dsh-terminal-font': '1.0.0', 'keep-dep': '2.0.0' }
  manifest.customField = { preserved: true }
  writeJson(p.manifestFile, manifest)
  const linkTarget = path.join(p.root, 'linked-notify')
  fs.mkdirSync(linkTarget, { recursive: true })
  const notifyLink = path.join(p.profileDir, 'node_modules', 'dsh-notify-hub')
  fs.symlinkSync(linkTarget, notifyLink, process.platform === 'win32' ? 'junction' : 'dir')

  const store = createConfigStore({ profileDir: p.profileDir })
  // A newer config file already exists for model-alpha-sort with sortBy=id (non-default).
  const upd = await store.update('model-alpha-sort', { sortBy: 'id' }, { expectedRevision: 'empty' })
  assert.equal(upd.ok, true, JSON.stringify(upd))
  const patchBeforeEngine = fs.readFileSync(p.patchFile)

  const res = await migrateLegacyFeatureState(baseArgs(p, store))
  assert.equal(res.ok, true, JSON.stringify(res))
  assert.equal(res.migration, 'legacy-imported')
  assert.deepEqual(res.rows, ['esc-rewind', 'notify-hub'])
  assert.deepEqual(res.keys, ['dsh-esc-rewind', 'dsh-notify-hub', 'dsh-terminal-font'])

  // v2 state: switches only; v1 wins switches entirely.
  const stateDoc = readJson(p.stateFile)
  assert.deepEqual(Object.keys(stateDoc).sort(), ['switches', 'updatedAt', 'version'])
  assert.equal(stateDoc.version, 2)
  assert.equal(stateDoc.updatedAt, '2026-01-02T03:04:05.000Z')
  assert.equal(stateDoc.switches['model-alpha-sort'], true)
  assert.equal(stateDoc.switches['terminal-font'], true)
  assert.equal(stateDoc.switches['esc-rewind'], true)
  assert.equal(stateDoc.switches['notify-hub'], false)
  assert.equal(stateDoc.switches['composer-history-recall'], false)

  // imported configs (stored values; defaults pruned by the store)
  assert.deepEqual(store.read('model-alpha-sort').stored, { sortBy: 'id', direction: 'desc' })
  assert.deepEqual(store.read('terminal-font').stored, { monoFont: 'Mono Test' })
  assert.deepEqual(store.read('esc-rewind').stored, { deleteOldOnRewind: true })
  assert.deepEqual(store.read('notify-hub').stored, { seeded: true })
  assert.equal(fs.existsSync(path.join(p.pmDir, 'config', 'composer-history-recall.json')), false)
  // ledger records accepted legacy fields
  assert.deepEqual(readJson(path.join(p.pmDir, 'config-imports', 'terminal-font.json')).fields.sort(), ['enabled', 'monoFont'])
  assert.deepEqual(readJson(path.join(p.pmDir, 'config-imports', 'model-alpha-sort.json')).fields.sort(), ['direction', 'sortBy'])

  // conflicts: new value chosen, discarded reported by source name, never values
  assert.ok(Array.isArray(res.conflicts))
  const cSort = res.conflicts.find((c) => c.id === 'model-alpha-sort' && c.field === 'sortBy')
  assert.ok(cSort, 'missing model-alpha-sort.sortBy conflict')
  assert.equal(cSort.chosen, 'config-file')
  assert.ok(cSort.discarded.includes('v1-state-file'))
  const cEsc = res.conflicts.find((c) => c.id === 'esc-rewind' && c.field === 'deleteOldOnRewind')
  assert.ok(cEsc, 'missing esc-rewind.deleteOldOnRewind conflict')
  assert.ok(cEsc.chosen === 'v1-state-file' || cEsc.chosen === 'legacy-rows')
  assert.ok(cEsc.discarded.length >= 1)
  assert.ok(!('value' in cSort) && !('chosenValue' in cSort) && !('discardedValues' in cSort))
  assert.equal(JSON.stringify(res.conflicts).includes('"desc"'), false)

  // patch: managed legacy rows removed, official rows untouched
  const patchAfter = yaml.load(fs.readFileSync(p.patchFile, 'utf8'))
  assert.deepEqual(patchAfter, [
    { id: 'dsh-plugin-manager', insert: [{ id: 'dsh-plugin-manager' }] },
    { id: 'official-plugin', config: { keep: true } },
  ])
  assert.notDeepEqual(fs.readFileSync(p.patchFile), patchBeforeEngine)

  // manifest: only known builtin feature deps removed, rest preserved
  const manifestAfter = readJson(p.manifestFile)
  assert.deepEqual(manifestAfter.dependencies, { 'dsh-plugin-manager': 'link:root', 'left-pad': '1.0.0' })
  assert.deepEqual(manifestAfter.devDependencies, { 'keep-dep': '2.0.0' })
  assert.deepEqual(manifestAfter.customField, { preserved: true })

  // symlink removed
  assert.throws(() => fs.lstatSync(notifyLink), /ENOENT/)

  // sanitized backups written
  assert.ok(res.backupDir && fs.existsSync(res.backupDir), 'missing backupDir')
  const backupFiles = fs.readdirSync(res.backupDir).sort()
  assert.deepEqual(backupFiles, ['cordis.patch.yml', 'features.json', 'manifest.json', 'package.json'])
  const backupV1 = readJson(path.join(res.backupDir, 'features.json'))
  assert.equal(backupV1.features['esc-rewind'].config.deleteOldOnRewind, true)
  const backupManifest = readJson(path.join(res.backupDir, 'manifest.json'))
  assert.equal(Array.isArray(backupManifest.files), true)
  for (const f of backupManifest.files) {
    const abs = path.join(res.backupDir, f.name)
    assert.equal(sha(fs.readFileSync(abs)), f.sha256, 'backup sha mismatch for ' + f.name)
  }
  const backupManifestPkg = readJson(path.join(res.backupDir, 'package.json'))
  assert.equal(backupManifestPkg.devDependencies['dsh-esc-rewind'], 'file:old')

  // rerun with a fresh store: zero writes, still state-file
  const snap = snapshotTree(p.root, { mtime: true })
  await new Promise((r) => setTimeout(r, 20))
  const store2 = createConfigStore({ profileDir: p.profileDir })
  const res2 = await migrateLegacyFeatureState(baseArgs(p, store2, { now: () => Date.UTC(2031, 5, 6) }))
  assert.equal(res2.ok, true)
  assert.equal(res2.migration, 'state-file')
  assert.deepEqual(res2.switches, stateDoc.switches)
  assert.deepEqual(snapshotTree(p.root, { mtime: true }), snap)
  assert.equal(fs.existsSync(path.join(p.pmDir, 'config', 'notify-hub.json')), true)
  assert.throws(() => fs.lstatSync(notifyLink), /ENOENT/)
})

// ---------------------------------------------------------------- sensitive
const SECRET = 'legacy-secret-A04-VALUE'
function sensitiveProfile() {
  const p = makeProfile({ yaml: false })
  fs.writeFileSync(p.patchFile, '[]\n')
  writeJson(p.stateFile, {
    version: 1,
    updatedAt: '2025-12-01T00:00:00.000Z',
    features: {
      'notify-hub': { enabled: true, config: { enabled: true, seeded: true, env: { SECRET_TOKEN: SECRET }, rules: [{ id: 'r1', name: 'rule one', env: { RULE_TOKEN: SECRET } }] } },
    },
  })
  return p
}
function makeFakeHandler({ fail = false } = {}) {
  return {
    isReference(v) { return typeof v === 'string' && v.startsWith('credential:') },
    redact() { return '[redacted]' },
    migrate(plain, info) {
      if (fail) return { ok: false, error: { code: 'secure-storage-unavailable' } }
      return { ok: true, value: 'credential:NOTIFY_' + String(info.key || 'X').toUpperCase() }
    },
  }
}

await test('sensitive: missing handler blocks whole migration, leaves every original byte untouched, leaks nothing', async () => {
  const p = sensitiveProfile()
  const before = snapshotTree(p.root)
  const store = createConfigStore({ profileDir: p.profileDir })
  const res = await migrateLegacyFeatureState(baseArgs(p, store))
  assert.equal(res.ok, false)
  assert.equal(res.migration, 'blocked')
  assert.ok(res.error, 'missing error')
  assert.ok(['sensitive-migration-unsupported', 'sensitive-migration-failed'].includes(res.error.code), res.error.code)
  assert.equal(res.error.featureId, 'notify-hub')
  assert.equal(JSON.stringify(res).includes(SECRET), false, 'report leaks secret')
  assert.equal(res.error.message.includes(SECRET), false, 'error message leaks secret')
  assert.deepEqual(snapshotTree(p.root), before)
  assert.equal(fs.existsSync(path.join(p.pmDir, 'config')), false)
  assert.equal(fs.existsSync(path.join(p.pmDir, 'migration-backups')), false)
  assert.equal(fs.existsSync(path.join(p.pmDir, 'config-imports')), false)
  assert.equal((store.read('notify-hub').stored.env || {}).SECRET_TOKEN, undefined)
})

await test('sensitive: handler migrate {ok:false} blocks; handler without migrate blocks', async () => {
  for (const handler of [makeFakeHandler({ fail: true }), { isReference: () => false, redact: () => '[redacted]' }]) {
    const p = sensitiveProfile()
    const before = snapshotTree(p.root)
    const store = createConfigStore({ profileDir: p.profileDir, sensitive: { 'notify-hub': handler } })
    const res = await migrateLegacyFeatureState(baseArgs(p, store, { sensitive: { 'notify-hub': handler } }))
    assert.equal(res.ok, false)
    assert.equal(res.migration, 'blocked')
    assert.ok(['sensitive-migration-unsupported', 'sensitive-migration-failed'].includes(res.error.code), res.error.code)
    assert.equal(JSON.stringify(res).includes(SECRET), false)
    assert.deepEqual(snapshotTree(p.root), before)
  }
})

await test('sensitive: handler converts plaintext to reference; no plaintext in config/state/backup anywhere', async () => {
  const p = sensitiveProfile()
  const handler = makeFakeHandler()
  const store = createConfigStore({ profileDir: p.profileDir, sensitive: { 'notify-hub': handler } })
  const res = await migrateLegacyFeatureState(baseArgs(p, store, { sensitive: { 'notify-hub': handler } }))
  assert.equal(res.ok, true, JSON.stringify(res))
  assert.equal(res.migration, 'legacy-imported')
  const stored = store.read('notify-hub').stored
  assert.equal(stored.env.SECRET_TOKEN, 'credential:NOTIFY_SECRET_TOKEN')
  assert.equal(stored.rules[0].env.RULE_TOKEN, 'credential:NOTIFY_RULE_TOKEN')
  assert.equal(readJson(p.stateFile).switches['notify-hub'], true)
  const configText = fs.readFileSync(path.join(p.pmDir, 'config', 'notify-hub.json'), 'utf8')
  assert.equal(configText.includes(SECRET), false)
  assert.equal(configText.includes('credential:NOTIFY_SECRET_TOKEN'), true)
  assert.deepEqual(scanForSecret(p.root, SECRET), [])
  const backupV1 = readJson(path.join(res.backupDir, 'features.json'))
  assert.equal(backupV1.features['notify-hub'].config.env.SECRET_TOKEN, '[redacted]')
  assert.equal(backupV1.features['notify-hub'].config.rules[0].env.RULE_TOKEN, '[redacted]')
  assert.equal(SCAN_CACHE(p).includes(SECRET), false)
  // describe is redacted too
  const described = store.describe('notify-hub')
  assert.equal(described.settings.env.SECRET_TOKEN, '[redacted]')
  assert.equal(JSON.stringify(described).includes('credential:NOTIFY_SECRET_TOKEN'), false)
  assert.equal(JSON.stringify(described).includes(SECRET), false)
})
function SCAN_CACHE(p) { return walkFiles(p.root).map((f) => fs.readFileSync(path.join(p.root, f.rel), 'utf8')).join('\n') }

// ---------------------------------------------------------------- rollback: mid-import failure
await test('failure mid-import: earlier imported configs+ledgers, patch, manifest, symlink restored; rerun after fix succeeds', async () => {
  const p = makeProfile()
  const yaml = loadYaml(p)
  fs.writeFileSync(p.patchFile, yaml.dump([
    { id: 'official-plugin', config: { keep: true } },
    { insert: [{ id: 'notify-hub', disabled: true, config: { seeded: true } }] },
  ]))
  writeJson(p.stateFile, {
    version: 1,
    updatedAt: '2025-12-01T00:00:00.000Z',
    features: {
      'esc-rewind': { enabled: true, config: { deleteOldOnRewind: true } },
      'model-alpha-sort': { enabled: true, config: { direction: 'desc' } },
      'terminal-font': { enabled: true, config: { monoFont: 'Mono Test' } },
    },
  })
  const manifest = readJson(p.manifestFile)
  manifest.dependencies['dsh-notify-hub'] = '1.0.0'
  writeJson(p.manifestFile, manifest)
  const linkTarget = path.join(p.root, 'linked-notify')
  fs.mkdirSync(linkTarget, { recursive: true })
  fs.writeFileSync(path.join(linkTarget, 'marker.txt'), 'ok')
  const notifyLink = path.join(p.profileDir, 'node_modules', 'dsh-notify-hub')
  fs.symlinkSync(linkTarget, notifyLink, process.platform === 'win32' ? 'junction' : 'dir')
  // Make the third import (terminal-font) fail by corrupting its ledger.
  const ledgerDir = path.join(p.pmDir, 'config-imports')
  fs.mkdirSync(ledgerDir, { recursive: true })
  fs.writeFileSync(path.join(ledgerDir, 'terminal-font.json'), '{"broken":')

  const before = snapshotTree(p.root)
  const store = createConfigStore({ profileDir: p.profileDir })
  const res = await migrateLegacyFeatureState(baseArgs(p, store))
  assert.equal(res.ok, false, JSON.stringify(res))
  assert.equal(res.migration, 'blocked')
  assert.equal(res.error.code, 'invalid-import-state')
  assert.equal(res.error.featureId, 'terminal-font')
  assert.equal(res.rollbackFailed, false, JSON.stringify(res.rollbackErrors || []))
  // full rollback: every original file byte identical, symlink restored, no stray configs
  assert.deepEqual(snapshotTree(p.root), before)
  assert.equal(readJson(p.stateFile).version, 1)
  assert.equal(fs.existsSync(path.join(notifyLink, 'marker.txt')), true)
  assert.equal(walkFiles(p.root).some((f) => f.symlink && f.rel.endsWith('node_modules/dsh-notify-hub')), true)
  assert.equal(fs.existsSync(path.join(p.pmDir, 'config', 'esc-rewind.json')), false)
  assert.equal(fs.existsSync(path.join(p.pmDir, 'config', 'model-alpha-sort.json')), false)
  assert.equal(fs.existsSync(path.join(ledgerDir, 'esc-rewind.json')), false)
  assert.equal(fs.existsSync(path.join(ledgerDir, 'model-alpha-sort.json')), false)
  assert.equal(store.read('esc-rewind').stored.deleteOldOnRewind, undefined)
  // store cache reflects restored files
  assert.equal(store.reload('esc-rewind').source, 'default')

  // fix the problem and rerun: migration now completes
  fs.rmSync(path.join(ledgerDir, 'terminal-font.json'), { force: true })
  const store2 = createConfigStore({ profileDir: p.profileDir })
  const res2 = await migrateLegacyFeatureState(baseArgs(p, store2))
  assert.equal(res2.ok, true, JSON.stringify(res2))
  assert.equal(res2.migration, 'legacy-imported')
  assert.equal(readJson(p.stateFile).version, 2)
  assert.deepEqual(store2.read('esc-rewind').stored, { deleteOldOnRewind: true })
  assert.deepEqual(store2.read('terminal-font').stored, { monoFont: 'Mono Test' })
  assert.deepEqual(readJson(p.manifestFile).dependencies, { 'dsh-plugin-manager': 'link:root' })
  assert.throws(() => fs.lstatSync(notifyLink), /ENOENT/)
  // third run zero-write
  const snap = snapshotTree(p.root, { mtime: true })
  const res3 = await migrateLegacyFeatureState(baseArgs(p, createConfigStore({ profileDir: p.profileDir })))
  assert.equal(res3.ok, true)
  assert.equal(res3.migration, 'state-file')
  assert.deepEqual(snapshotTree(p.root, { mtime: true }), snap)
})

// ---------------------------------------------------------------- rollback: final state switch fails
await test('failure at final state switch (renameSync throws): everything rolled back; plain rerun succeeds', async () => {
  const p = makeProfile()
  const yaml = loadYaml(p)
  fs.writeFileSync(p.patchFile, yaml.dump([
    { id: 'official-plugin', config: { keep: true } },
    { insert: [{ id: 'esc-rewind', disabled: false, config: { deleteOldOnRewind: true } }] },
  ]))
  writeJson(p.stateFile, {
    version: 1,
    updatedAt: '2025-12-01T00:00:00.000Z',
    features: {
      'esc-rewind': { enabled: true, config: { deleteOldOnRewind: true } },
      'terminal-font': { enabled: true, config: { monoFont: 'Mono Test' } },
    },
  })
  const manifest = readJson(p.manifestFile)
  manifest.devDependencies = { 'dsh-esc-rewind': '1.0.0' }
  writeJson(p.manifestFile, manifest)
  const before = snapshotTree(p.root)

  let failedOnce = false
  const wrapped = new Proxy(fs, {
    get(target, prop) {
      if (prop === 'renameSync') {
        return (from, to) => {
          if (!failedOnce && path.resolve(String(to)) === path.resolve(p.stateFile)) {
            failedOnce = true
            throw new Error('injected rename failure')
          }
          return target.renameSync(from, to)
        }
      }
      const v = target[prop]
      return typeof v === 'function' ? v.bind(target) : v
    },
  })
  const store = createConfigStore({ profileDir: p.profileDir, fs: wrapped })
  const res = await migrateLegacyFeatureState(baseArgs(p, store, { fsImpl: wrapped }))
  assert.equal(failedOnce, true, 'rename hook was not reached')
  assert.equal(res.ok, false, JSON.stringify(res))
  assert.equal(res.migration, 'blocked')
  assert.ok(res.error && res.error.code, 'missing error code')
  assert.equal(res.rollbackFailed, false, JSON.stringify(res.rollbackErrors || []))
  assert.deepEqual(snapshotTree(p.root), before)
  assert.equal(readJson(p.stateFile).version, 1)
  assert.equal(fs.existsSync(path.join(p.pmDir, 'config', 'esc-rewind.json')), false)
  assert.equal(fs.existsSync(path.join(p.pmDir, 'config', 'terminal-font.json')), false)
  assert.equal(fs.existsSync(path.join(p.pmDir, 'config-imports', 'terminal-font.json')), false)
  // no leftover temp files
  const leftovers = walkFiles(p.pmDir).map((f) => f.rel).filter((r) => r.includes('.tmp'))
  assert.deepEqual(leftovers, [])

  const store2 = createConfigStore({ profileDir: p.profileDir })
  const res2 = await migrateLegacyFeatureState(baseArgs(p, store2))
  assert.equal(res2.ok, true, JSON.stringify(res2))
  assert.equal(res2.migration, 'legacy-imported')
  assert.deepEqual(res2.rows, ['esc-rewind'])
  assert.deepEqual(res2.keys, ['dsh-esc-rewind'])
  assert.deepEqual(store2.read('esc-rewind').stored, { deleteOldOnRewind: true })
  assert.deepEqual(store2.read('terminal-font').stored, { monoFont: 'Mono Test' })
  const patchAfter = yaml.load(fs.readFileSync(p.patchFile, 'utf8'))
  assert.deepEqual(patchAfter, [{ id: 'official-plugin', config: { keep: true } }])
})

// ---------------------------------------------------------------- corrupt / unknown states
await test('corrupt JSON / unknown version / invalid v2 are blocked and never reset', async () => {
  const cases = [
    { name: 'corrupt-json', content: '{"version": 2, "switches": {', code: 'invalid-feature-state' },
    { name: 'unknown-version', content: JSON.stringify({ version: 9, switches: {} }) + '\n', code: 'unsupported-state-version' },
    { name: 'v2-extra-key', content: JSON.stringify({ version: 2, updatedAt: '2026-01-01T00:00:00.000Z', switches: {}, config: {} }) + '\n', code: 'invalid-feature-state' },
    { name: 'v2-unknown-id', content: JSON.stringify({ version: 2, updatedAt: '2026-01-01T00:00:00.000Z', switches: { 'no-such-feature': true } }) + '\n', code: 'invalid-feature-state' },
    { name: 'v2-non-boolean-switch', content: JSON.stringify({ version: 2, updatedAt: '2026-01-01T00:00:00.000Z', switches: { 'esc-rewind': 'yes' } }) + '\n', code: 'invalid-feature-state' },
  ]
  for (const tc of cases) {
    const p = makeProfile({ yaml: false })
    fs.writeFileSync(p.stateFile, tc.content)
    const before = snapshotTree(p.root)
    const store = createConfigStore({ profileDir: p.profileDir })
    const res = await migrateLegacyFeatureState(baseArgs(p, store))
    assert.equal(res.ok, false, tc.name)
    assert.equal(res.migration, 'blocked', tc.name)
    assert.equal(res.error.code, tc.code, tc.name + ': ' + JSON.stringify(res.error))
    assert.deepEqual(snapshotTree(p.root), before, tc.name + ' mutated files')
    assert.equal(fs.existsSync(path.join(p.pmDir, 'config')), false, tc.name)
    assert.equal(fs.readFileSync(p.stateFile, 'utf8'), tc.content, tc.name)
  }
})

await test('v1 with unknown feature or bad shape is blocked before any change', async () => {
  const cases = [
    { version: 1, updatedAt: 'x', features: { 'no-such-feature': { enabled: true, config: {} } } },
    { version: 1, updatedAt: 'x', features: { 'esc-rewind': { enabled: 'yes', config: {} } } },
    { version: 1, updatedAt: 'x', features: { 'esc-rewind': { enabled: true, config: { deleteOldOnRewind: 'not-bool' } } } },
    { version: 1, updatedAt: 'x', features: { 'esc-rewind': { enabled: true, config: {}, surprise: 1 } } },
    { version: 1, updatedAt: 'x', features: { 'esc-rewind': { enabled: true } } },
  ]
  for (const doc of cases) {
    const p = makeProfile({ yaml: false })
    writeJson(p.stateFile, doc)
    const manifestBefore = fs.readFileSync(p.manifestFile)
    const store = createConfigStore({ profileDir: p.profileDir })
    const res = await migrateLegacyFeatureState(baseArgs(p, store))
    assert.equal(res.ok, false, JSON.stringify(doc))
    assert.equal(res.migration, 'blocked')
    assert.ok(res.error && res.error.code, JSON.stringify(res))
    assert.equal(fs.readFileSync(p.stateFile, 'utf8'), JSON.stringify(doc, null, 2) + '\n')
    assert.deepEqual(fs.readFileSync(p.manifestFile), manifestBefore)
    assert.equal(fs.existsSync(path.join(p.pmDir, 'config')), false)
  }
})

// ---------------------------------------------------------------- rework: surgical YAML
const SURGICAL_SRC = [
  '# header comment must survive',
  '# second header line',
  '- id: dsh-plugin-manager',
  '  insert:',
  '    - id: dsh-plugin-manager',
  '',
  '# unrelated section',
  '- id: official-plugin',
  '  config:',
  '    keep: true',
  '    apiToken: "UNRELATED-PATCH-SECRET-1" # inline comment stays',
  '- insert:',
  '  # managed items only',
  '  - id: esc-rewind',
  '    disabled: false',
  '    config: {deleteOldOnRewind: true} # managed flow stays in backup only',
  '  - id: notify-hub',
  '    disabled: true',
  '    config: {seeded: true}',
  '- insert:',
  '  - id: official-inserted',
  '    config:',
  '      note: "kept # not a comment"',
  '  # managed item inside a mixed row',
  '  - id: terminal-font',
  '    disabled: true',
  '    config: {enabled: false, monoFont: "Patch Font"}',
  '  - id: official-inserted-2',
  '    disabled: false',
  '- id: model-alpha-sort',
  '  config: {sortBy: id, direction: desc}',
  '- id: official-plugin-2',
  '  config: {x: 1}',
  '',
].join('\n')
const SURGICAL_EXPECTED = [
  '# header comment must survive',
  '# second header line',
  '- id: dsh-plugin-manager',
  '  insert:',
  '    - id: dsh-plugin-manager',
  '',
  '# unrelated section',
  '- id: official-plugin',
  '  config:',
  '    keep: true',
  '    apiToken: "UNRELATED-PATCH-SECRET-1" # inline comment stays',
  '- insert:',
  '  - id: official-inserted',
  '    config:',
  '      note: "kept # not a comment"',
  '  # managed item inside a mixed row',
  '  - id: official-inserted-2',
  '    disabled: false',
  '- id: official-plugin-2',
  '  config: {x: 1}',
  '',
].join('\n')

for (const [label, eol] of [['LF', '\n'], ['CRLF', '\r\n']]) {
  await test(`surgical YAML (${label}): managed rows/items removed, unrelated comments/flow/bytes preserved exactly`, async () => {
    const p = makeProfile()
    const yaml = loadYaml(p)
    fs.writeFileSync(p.patchFile, SURGICAL_SRC.replace(/\n/g, eol))
    writeJson(p.stateFile, {
      version: 1,
      updatedAt: '2025-12-01T00:00:00.000Z',
      features: {
        'esc-rewind': { enabled: true, config: { deleteOldOnRewind: true } },
        'notify-hub': { enabled: false, config: { seeded: true } },
        'terminal-font': { enabled: false, config: { enabled: false, monoFont: 'V1 Font' } },
        'model-alpha-sort': { enabled: true, config: { sortBy: 'id', direction: 'desc' } },
      },
    })
    const manifestBefore = fs.readFileSync(p.manifestFile)
    const store = createConfigStore({ profileDir: p.profileDir })
    const res = await migrateLegacyFeatureState(baseArgs(p, store))
    assert.equal(res.ok, true, JSON.stringify(res))
    assert.equal(res.migration, 'legacy-imported')
    assert.deepEqual([...res.rows].sort(), ['esc-rewind', 'model-alpha-sort', 'notify-hub', 'terminal-font'])
    assert.equal(fs.readFileSync(p.patchFile, 'utf8'), SURGICAL_EXPECTED.replace(/\n/g, eol))
    // semantic parse agrees with the raw-byte expectation
    const parsedAfter = yaml.load(fs.readFileSync(p.patchFile, 'utf8'))
    assert.equal(parsedAfter.some((row) => row && row.id === 'model-alpha-sort'), false)
    assert.equal(parsedAfter.some((row) => row && Array.isArray(row.insert) && row.insert.some((it) => ['esc-rewind', 'notify-hub', 'terminal-font'].includes(it.id))), false)
    assert.deepEqual(fs.readFileSync(p.manifestFile), manifestBefore)
    assert.deepEqual(store.read('terminal-font').stored, { enabled: false, monoFont: 'V1 Font' })
    assert.deepEqual(store.read('notify-hub').stored, { seeded: true })
    assert.deepEqual(store.read('model-alpha-sort').stored, { sortBy: 'id', direction: 'desc' })
    // backup patch contains only the sanitized managed rows (no unrelated content)
    const backupPatchText = fs.readFileSync(path.join(res.backupDir, 'cordis.patch.yml'), 'utf8')
    assert.equal(backupPatchText.includes('UNRELATED-PATCH-SECRET-1'), false)
    assert.equal(backupPatchText.includes('official'), false)
    const backupPatch = yaml.load(backupPatchText)
    assert.deepEqual(backupPatch, [
      { insert: [{ id: 'esc-rewind', disabled: false, config: { deleteOldOnRewind: true } }, { id: 'notify-hub', disabled: true, config: { seeded: true } }] },
      { insert: [{ id: 'terminal-font', disabled: true, config: { enabled: false, monoFont: 'Patch Font' } }] },
      { id: 'model-alpha-sort', config: { sortBy: 'id', direction: 'desc' } },
    ])
    // backup has no package.json here because no managed dependency was removed
    assert.equal(fs.existsSync(path.join(res.backupDir, 'package.json')), false)
  })
}

await test('unlocatable patch layouts block before any write (flow list / mixed flow insert)', async () => {
  const yamlCases = [
    (yaml) => yaml.dump([
      { id: 'official-plugin', config: { keep: true, token: 'UNRELATED-FLOW-SECRET-1' } },
      { insert: [{ id: 'esc-rewind', disabled: false, config: { deleteOldOnRewind: true } }] },
    ], { flowLevel: 0 }),
    (yaml) => [
      '- id: official-plugin',
      '  config: {keep: true}',
      '- insert: [{id: official-inserted}, {id: esc-rewind, disabled: false, config: {deleteOldOnRewind: true}}]',
      '',
    ].join('\n'),
  ]
  for (const makePatch of yamlCases) {
    const p = makeProfile()
    const yaml = loadYaml(p)
    fs.writeFileSync(p.patchFile, makePatch(yaml))
    writeJson(p.stateFile, { version: 1, updatedAt: 'x', features: { 'esc-rewind': { enabled: true, config: { deleteOldOnRewind: true } } } })
    const before = snapshotTree(p.root)
    const store = createConfigStore({ profileDir: p.profileDir })
    const res = await migrateLegacyFeatureState(baseArgs(p, store))
    assert.equal(res.ok, false, JSON.stringify(res))
    assert.equal(res.migration, 'blocked')
    assert.equal(res.error.code, 'patch-unlocatable', JSON.stringify(res.error))
    assert.deepEqual(snapshotTree(p.root), before)
    assert.equal(fs.existsSync(path.join(p.pmDir, 'config')), false)
    assert.equal(fs.existsSync(path.join(p.pmDir, 'migration-backups')), false)
    assert.equal(JSON.stringify(res).includes('UNRELATED-FLOW-SECRET-1'), false)
  }
})

// ---------------------------------------------------------------- rework: minimal sanitized backups + unknown legacy keys
await test('backups contain only sanitized managed items, never unrelated YAML/manifest values or scripts', async () => {
  const UNRELATED_YAML = 'UNRELATED-PATCH-SECRET-9f3a'
  const UNRELATED_PKG = 'UNRELATED-MANIFEST-SECRET-77c1'
  const p = makeProfile()
  const yaml = loadYaml(p)
  fs.writeFileSync(p.patchFile, [
    '# keep this comment',
    '- id: official-plugin',
    '  config:',
    '    keep: true',
    `    apiToken: "${UNRELATED_YAML}" # unrelated inline comment`,
    '- insert:',
    '  - id: esc-rewind',
    '    disabled: false',
    '    config: {deleteOldOnRewind: true}',
    '- id: notify-hub',
    '  config:',
    '    seeded: true',
    '',
  ].join('\n'))
  writeJson(p.stateFile, {
    version: 1,
    updatedAt: '2025-12-01T00:00:00.000Z',
    features: {
      'esc-rewind': { enabled: true, config: { deleteOldOnRewind: true } },
      'terminal-font': { enabled: false, config: { monoFont: 'Mono Test' } },
    },
  })
  const manifest = readJson(p.manifestFile)
  manifest.devDependencies = { 'dsh-esc-rewind': 'file:old', 'keep-dep': '2.0.0' }
  manifest.dependencies['dsh-terminal-font'] = '1.2.3'
  manifest.dependencies['left-pad'] = '1.0.0'
  manifest.publishConfig = { token: UNRELATED_PKG }
  manifest.scripts = { postinstall: 'echo unrelated-script-must-not-be-copied' }
  writeJson(p.manifestFile, manifest)
  const handler = makeFakeHandler()
  const store = createConfigStore({ profileDir: p.profileDir, sensitive: { 'notify-hub': handler } })
  const res = await migrateLegacyFeatureState(baseArgs(p, store, { sensitive: { 'notify-hub': handler } }))
  assert.equal(res.ok, true, JSON.stringify(res))
  assert.deepEqual(fs.readdirSync(res.backupDir).sort(), ['cordis.patch.yml', 'features.json', 'manifest.json', 'package.json'])
  const allBackupText = fs.readdirSync(res.backupDir).map((n) => fs.readFileSync(path.join(res.backupDir, n), 'utf8')).join('\n')
  for (const forbidden of [UNRELATED_YAML, UNRELATED_PKG, 'unrelated-script-must-not-be-copied', 'official-plugin', 'keep-dep', 'left-pad', 'keep this comment']) {
    assert.equal(allBackupText.includes(forbidden), false, 'backup leaked unrelated content: ' + forbidden)
  }
  // Backup YAML: only managed rows, redacted.
  const backupPatch = yaml.load(fs.readFileSync(path.join(res.backupDir, 'cordis.patch.yml'), 'utf8'))
  assert.deepEqual(backupPatch, [
    { insert: [{ id: 'esc-rewind', disabled: false, config: { deleteOldOnRewind: true } }] },
    { id: 'notify-hub', config: { seeded: true } },
  ])
  // Backup package.json: only the managed dependencies removed by this migration.
  assert.deepEqual(readJson(path.join(res.backupDir, 'package.json')), {
    dependencies: { 'dsh-terminal-font': '1.2.3' },
    devDependencies: { 'dsh-esc-rewind': 'file:old' },
  })
  // Backup features.json: only known v1 features, redacted.
  const backupV1 = readJson(path.join(res.backupDir, 'features.json'))
  assert.deepEqual(Object.keys(backupV1.features).sort(), ['esc-rewind', 'terminal-font'])
  assert.deepEqual(backupV1.features['esc-rewind'], { enabled: true, config: { deleteOldOnRewind: true } })
  const meta = readJson(path.join(res.backupDir, 'manifest.json'))
  assert.equal(meta.files.every((f) => f.sanitized === true), true)
  // Real files after migration: unrelated original content preserved, managed removed.
  const patchAfterText = fs.readFileSync(p.patchFile, 'utf8')
  assert.equal(patchAfterText.includes('UNRELATED-PATCH-SECRET-9f3a'), true)
  assert.equal(patchAfterText.includes('# keep this comment'), true)
  const manifestAfter = readJson(p.manifestFile)
  assert.equal(manifestAfter.publishConfig.token, UNRELATED_PKG)
  assert.equal(manifestAfter.scripts.postinstall, 'echo unrelated-script-must-not-be-copied')
  assert.equal(manifestAfter.devDependencies['keep-dep'], '2.0.0')
  assert.equal(manifestAfter.dependencies['left-pad'], '1.0.0')
  assert.equal(manifestAfter.dependencies['dsh-terminal-font'], undefined)
  assert.equal(manifestAfter.devDependencies['dsh-esc-rewind'], undefined)
})

await test('unknown legacy settings in v1 or patch are rejected at preflight, never dropped; original files untouched', async () => {
  // v1 unknown key
  {
    const p = makeProfile({ yaml: false })
    writeJson(p.stateFile, {
      version: 1,
      updatedAt: '2025-12-01T00:00:00.000Z',
      features: {
        'model-alpha-sort': { enabled: true, config: { sortBy: 'name', direction: 'desc', legacyUnknown: 'KEEP-ME-V1' } },
        'terminal-font': { enabled: true, config: { enabled: true, monoFont: 'Mono Test' } },
      },
    })
    const before = snapshotTree(p.root)
    const store = createConfigStore({ profileDir: p.profileDir })
    const res = await migrateLegacyFeatureState(baseArgs(p, store))
    assert.equal(res.ok, false, JSON.stringify(res))
    assert.equal(res.migration, 'blocked')
    assert.equal(res.error.code, 'invalid-settings')
    assert.equal(res.error.featureId, 'model-alpha-sort')
    assert.equal(res.error.field, 'legacyUnknown')
    assert.equal(JSON.stringify(res).includes('KEEP-ME-V1'), false)
    assert.deepEqual(snapshotTree(p.root), before)
    assert.equal(fs.existsSync(path.join(p.pmDir, 'config')), false)
    assert.equal(fs.existsSync(path.join(p.pmDir, 'migration-backups')), false)
  }
  // patch-managed row unknown key
  {
    const p = makeProfile()
    const yaml = loadYaml(p)
    fs.writeFileSync(p.patchFile, [
      '- id: official-plugin',
      '  config: {keep: true}',
      '- insert:',
      '  - id: esc-rewind',
      '    disabled: false',
      '    config: {deleteOldOnRewind: true, surprise: "BAD-PATCH-VALUE"}',
      '',
    ].join('\n'))
    writeJson(p.stateFile, { version: 1, updatedAt: 'x', features: { 'terminal-font': { enabled: true, config: { monoFont: 'Mono Test' } } } })
    const before = snapshotTree(p.root)
    const store = createConfigStore({ profileDir: p.profileDir })
    const res = await migrateLegacyFeatureState(baseArgs(p, store))
    assert.equal(res.ok, false, JSON.stringify(res))
    assert.equal(res.migration, 'blocked')
    assert.equal(res.error.code, 'invalid-settings')
    assert.equal(res.error.featureId, 'esc-rewind')
    assert.equal(res.error.field, 'surprise')
    assert.equal(JSON.stringify(res).includes('BAD-PATCH-VALUE'), false)
    assert.deepEqual(snapshotTree(p.root), before)
    assert.equal(fs.existsSync(path.join(p.pmDir, 'config')), false)
    assert.equal(fs.existsSync(path.join(p.pmDir, 'migration-backups')), false)
  }
})

await test('legacy notify-hub display-only email.passConfigured is ignored during migration; other unknown fields and non-boolean values stay blocked', async () => {
  const sensitive = { 'notify-hub': createNotifySensitiveHandler() }
  // v1.0 feature state persisted the normalized status view. Its display-only
  // passConfigured marker must not block migration or enter the new config.
  {
    const p = makeProfile({ yaml: false })
    writeJson(p.stateFile, {
      version: 1,
      updatedAt: '2025-12-01T00:00:00.000Z',
      features: {
        'notify-hub': {
          enabled: true,
          config: {
            seeded: true,
            rules: [{
              id: 'sample-notify',
              email: { pass: 'credential:NOTIFY_HUB_SAMPLE_PASS', passConfigured: true },
            }],
          },
        },
      },
    })
    const store = createConfigStore({ profileDir: p.profileDir, sensitive })
    const res = await migrateLegacyFeatureState(baseArgs(p, store, { sensitive }))
    assert.equal(res.ok, true, JSON.stringify(res))
    const migrated = store.read('notify-hub').stored
    assert.equal(Object.prototype.hasOwnProperty.call(migrated.rules[0].email, 'passConfigured'), false)
    assert.equal(migrated.rules[0].email.pass, 'credential:NOTIFY_HUB_SAMPLE_PASS')
    assert.equal(readJson(path.join(res.backupDir, 'features.json')).features['notify-hub'].config.rules[0].email.passConfigured, true, 'legacy backup keeps the original display marker')
    assert.equal(readJson(p.stateFile).version, 2)
  }
  // Only the boolean marker is recognized as the old view-only field.
  for (const extra of [{ passConfigured: 'true' }, { surprise: true }]) {
    const p = makeProfile({ yaml: false })
    writeJson(p.stateFile, {
      version: 1,
      updatedAt: '2025-12-01T00:00:00.000Z',
      features: {
        'notify-hub': {
          enabled: true,
          config: { seeded: true, rules: [{ id: 'sample-notify', email: { pass: '', ...extra } }] },
        },
      },
    })
    const snapshot = snapshotTree(p.root)
    const store = createConfigStore({ profileDir: p.profileDir, sensitive })
    const res = await migrateLegacyFeatureState(baseArgs(p, store, { sensitive }))
    assert.equal(res.ok, false, JSON.stringify(res))
    assert.equal(res.error.code, 'invalid-settings')
    assert.equal(res.error.featureId, 'notify-hub')
    assert.equal(res.error.field, 'rules[0].email.' + Object.keys(extra)[0])
    assert.deepEqual(snapshotTree(p.root), snapshot, 'blocked migration must not write anything')
  }
})

// ---------------------------------------------------------------- rework: rollback preserves concurrent writes
await test('rollback at state switch keeps concurrent config updates and unrelated concurrent edits; rerun succeeds', async () => {
  const p = makeProfile()
  const yaml = loadYaml(p)
  fs.writeFileSync(p.patchFile, yaml.dump([
    { id: 'official-plugin', config: { keep: true } },
    { insert: [{ id: 'esc-rewind', disabled: false, config: { deleteOldOnRewind: true } }] },
  ]))
  writeJson(p.stateFile, {
    version: 1,
    updatedAt: '2025-12-01T00:00:00.000Z',
    features: {
      'esc-rewind': { enabled: true, config: { deleteOldOnRewind: true } },
      'terminal-font': { enabled: true, config: { monoFont: 'Mono Test' } },
    },
  })
  const notes = path.join(p.pmDir, 'notes')
  fs.mkdirSync(notes, { recursive: true })
  fs.writeFileSync(path.join(notes, 'concurrent.txt'), 'before\n')
  const patchOriginal = fs.readFileSync(p.patchFile)
  const manifestOriginal = fs.readFileSync(p.manifestFile)
  const store = createConfigStore({ profileDir: p.profileDir })
  const pre = await store.update('notify-hub', { enabled: false, seeded: false }, { expectedRevision: 'empty' })
  assert.equal(pre.ok, true, JSON.stringify(pre))

  let hookFired = false
  const hookFs = new Proxy(fs, {
    get(target, prop) {
      if (prop === 'renameSync') {
        return (from, to) => {
          if (!hookFired && path.resolve(String(to)) === path.resolve(p.stateFile)) {
            hookFired = true
            throw new Error('injected rename failure at state switch')
          }
          return target.renameSync(from, to)
        }
      }
      const v = target[prop]
      return typeof v === 'function' ? v.bind(target) : v
    },
  })
  const inner = createConfigStore({ profileDir: p.profileDir })
  let injected = false
  const concurrent = {}
  const storeProxy = {
    read: (id) => inner.read(id),
    reload: (id) => inner.reload(id),
    async importOnce(id, values, opts) {
      const res = await inner.importOnce(id, values, opts)
      if (!injected && id === 'terminal-font') {
        injected = true
        const other = createConfigStore({ profileDir: p.profileDir })
        const n = other.read('notify-hub')
        const nUpd = await other.update('notify-hub', { enabled: false, seeded: true }, { expectedRevision: n.revision })
        assert.equal(nUpd.ok, true, JSON.stringify(nUpd))
        const e = other.read('esc-rewind')
        const eUpd = await other.update('esc-rewind', { deleteOldOnRewind: false }, { expectedRevision: e.revision })
        assert.equal(eUpd.ok, true, JSON.stringify(eUpd))
        concurrent.diskNotify = fs.readFileSync(path.join(p.pmDir, 'config', 'notify-hub.json'), 'utf8')
        concurrent.diskEsc = fs.existsSync(path.join(p.pmDir, 'config', 'esc-rewind.json'))
        fs.writeFileSync(path.join(notes, 'concurrent.txt'), 'after-concurrent-edit\n')
      }
      return res
    },
  }
  const res = await migrateLegacyFeatureState(baseArgs(p, storeProxy, { fsImpl: hookFs }))
  assert.equal(hookFired, true, 'rename hook was not reached')
  assert.equal(injected, true, 'concurrent injection did not run')
  assert.equal(res.ok, false, JSON.stringify(res))
  assert.equal(res.migration, 'blocked')
  assert.equal(res.error.code, 'state-switch-failed')
  assert.equal(res.rollbackFailed, false, JSON.stringify(res.rollbackErrors || []))
  assert.ok(res.skippedConcurrent.includes('esc-rewind.json'), JSON.stringify(res.skippedConcurrent))
  // concurrent update to notify-hub (pre-existing config, not imported by us) survives intact
  const notifyStored = readJson(path.join(p.pmDir, 'config', 'notify-hub.json')).settings
  assert.deepEqual(notifyStored, { enabled: false, seeded: true })
  // the concurrent update set esc-rewind back to its default, so the store pruned/deleted the file
  assert.equal(concurrent.diskEsc, false)
  // our imported esc-rewind file was concurrently rewritten to defaults/deleted → rollback must not resurrect it
  assert.equal(fs.existsSync(path.join(p.pmDir, 'config', 'esc-rewind.json')), false)
  // our terminal-font import was untouched by others → rolled back
  assert.equal(fs.existsSync(path.join(p.pmDir, 'config', 'terminal-font.json')), false)
  assert.equal(fs.existsSync(path.join(p.pmDir, 'config-imports', 'terminal-font.json')), false)
  // unrelated concurrent edit preserved
  assert.equal(fs.readFileSync(path.join(notes, 'concurrent.txt'), 'utf8'), 'after-concurrent-edit\n')
  // state still v1, patch/manifest still original bytes
  assert.equal(readJson(p.stateFile).version, 1)
  assert.deepEqual(fs.readFileSync(p.patchFile), patchOriginal)
  assert.deepEqual(fs.readFileSync(p.manifestFile), manifestOriginal)
  assert.equal(fs.existsSync(path.join(p.pmDir, 'migration-backups')), false)
  assert.equal(walkFiles(p.pmDir).some((f) => f.rel.includes('.tmp')), false)

  // plain rerun (fresh store) completes; notify-hub keeps the newer concurrent value
  const store2 = createConfigStore({ profileDir: p.profileDir })
  const res2 = await migrateLegacyFeatureState(baseArgs(p, store2))
  assert.equal(res2.ok, true, JSON.stringify(res2))
  assert.equal(res2.migration, 'legacy-imported')
  assert.equal(readJson(p.stateFile).version, 2)
  assert.deepEqual(store2.read('esc-rewind').stored, { deleteOldOnRewind: true })
  assert.deepEqual(store2.read('terminal-font').stored, { monoFont: 'Mono Test' })
  assert.deepEqual(store2.read('notify-hub').stored, { enabled: false, seeded: true })
  assert.equal(fs.readFileSync(path.join(notes, 'concurrent.txt'), 'utf8'), 'after-concurrent-edit\n')
})

await test('write-before-recheck: a profile file changed concurrently is detected and never overwritten; our writes roll back', async () => {
  const p = makeProfile()
  fs.writeFileSync(p.patchFile, [
    '# header',
    '- id: official-plugin',
    '  config: {keep: true}',
    '- insert:',
    '  - id: esc-rewind',
    '    disabled: false',
    '    config: {deleteOldOnRewind: true}',
    '',
  ].join('\n'))
  writeJson(p.stateFile, {
    version: 1,
    updatedAt: '2025-12-01T00:00:00.000Z',
    features: {
      'esc-rewind': { enabled: true, config: { deleteOldOnRewind: true } },
      'terminal-font': { enabled: true, config: { monoFont: 'Mono Test' } },
    },
  })
  const manifestOriginal = fs.readFileSync(p.manifestFile)
  const inner = createConfigStore({ profileDir: p.profileDir })
  let appended = false
  const storeProxy = {
    read: (id) => inner.read(id),
    reload: (id) => inner.reload(id),
    async importOnce(id, values, opts) {
      const res = await inner.importOnce(id, values, opts)
      if (!appended) {
        appended = true
        fs.appendFileSync(p.patchFile, '# concurrent edit appended by someone else\n')
      }
      return res
    },
  }
  const res = await migrateLegacyFeatureState(baseArgs(p, storeProxy))
  assert.equal(appended, true)
  assert.equal(res.ok, false, JSON.stringify(res))
  assert.equal(res.migration, 'blocked')
  assert.equal(res.error.code, 'concurrent-modification')
  assert.equal(res.rollbackFailed, false, JSON.stringify(res.rollbackErrors || []))
  // the concurrent edit is preserved byte-for-byte; our own config writes are rolled back
  assert.equal(fs.readFileSync(p.patchFile, 'utf8').endsWith('# concurrent edit appended by someone else\n'), true)
  assert.equal(fs.existsSync(path.join(p.pmDir, 'config', 'esc-rewind.json')), false)
  assert.equal(fs.existsSync(path.join(p.pmDir, 'config', 'terminal-font.json')), false)
  assert.equal(fs.existsSync(path.join(p.pmDir, 'config-imports', 'terminal-font.json')), false)
  assert.deepEqual(fs.readFileSync(p.manifestFile), manifestOriginal)
  assert.equal(readJson(p.stateFile).version, 1)
  assert.equal(fs.existsSync(path.join(p.pmDir, 'migration-backups')), false)
})

await test('late concurrent writer after importOnce releases its lock: rollback trusts only our own write receipt and keeps concurrent config and backups', async () => {
  const p = makeProfile()
  const yaml = loadYaml(p)
  fs.writeFileSync(p.patchFile, yaml.dump([
    { id: 'official-plugin', config: { keep: true } },
    { insert: [{ id: 'esc-rewind', disabled: false, config: { deleteOldOnRewind: true } }] },
  ]))
  writeJson(p.stateFile, {
    version: 1,
    updatedAt: '2025-12-01T00:00:00.000Z',
    features: {
      'esc-rewind': { enabled: true, config: { deleteOldOnRewind: true } },
      'terminal-font': { enabled: true, config: { monoFont: 'Mono Test' } },
      'model-alpha-sort': { enabled: true, config: { direction: 'desc' } },
    },
  })
  const patchOriginal = fs.readFileSync(p.patchFile)
  const stateOriginal = fs.readFileSync(p.stateFile)
  const notes = path.join(p.pmDir, 'notes')
  fs.mkdirSync(notes, { recursive: true })
  fs.writeFileSync(path.join(notes, 'concurrent.txt'), 'before\n')
  // Another writer stored notify-hub before the migration starts; it is not a legacy-managed config.
  const preStore = createConfigStore({ profileDir: p.profileDir })
  const pre = await preStore.update('notify-hub', { enabled: false, seeded: false }, { expectedRevision: 'empty' })
  assert.equal(pre.ok, true, JSON.stringify(pre))

  let stateSwitchAttempts = 0
  const hookFs = new Proxy(fs, {
    get(target, prop) {
      if (prop === 'renameSync') {
        return (from, to) => {
          if (path.resolve(String(to)) === path.resolve(p.stateFile)) {
            stateSwitchAttempts++
            throw new Error('injected rename failure at state switch')
          }
          return target.renameSync(from, to)
        }
      }
      const v = target[prop]
      return typeof v === 'function' ? v.bind(target) : v
    },
  })
  const inner = createConfigStore({ profileDir: p.profileDir })
  let injected = false
  const during = {}
  const storeProxy = {
    read: (id) => inner.read(id),
    reload: (id) => inner.reload(id),
    async importOnce(id, values, opts) {
      const res = await inner.importOnce(id, values, opts)
      // inner.importOnce has released its lock here. A different writer saves
      // terminal-font right now, before this wrapper hands the result back.
      if (!injected && id === 'terminal-font') {
        injected = true
        const other = createConfigStore({ profileDir: p.profileDir })
        const n = other.read('notify-hub')
        const nUpd = await other.update('notify-hub', { enabled: false, seeded: true }, { expectedRevision: n.revision })
        assert.equal(nUpd.ok, true, JSON.stringify(nUpd))
        const e = other.read('esc-rewind')
        const eUpd = await other.update('esc-rewind', { deleteOldOnRewind: false }, { expectedRevision: e.revision })
        assert.equal(eUpd.ok, true, JSON.stringify(eUpd))
        const t = other.read('terminal-font')
        const tUpd = await other.update('terminal-font', { monoFont: 'Concurrent Font' }, { expectedRevision: t.revision })
        assert.equal(tUpd.ok, true, JSON.stringify(tUpd))
        fs.writeFileSync(path.join(notes, 'concurrent.txt'), 'after-concurrent-edit\n')
        fs.writeFileSync(path.join(p.pmDir, 'concurrent-patch-note.txt'), 'concurrent file\n')
        during.notify = readJson(path.join(p.pmDir, 'config', 'notify-hub.json')).settings
        during.terminal = readJson(path.join(p.pmDir, 'config', 'terminal-font.json')).settings
        during.escExists = fs.existsSync(path.join(p.pmDir, 'config', 'esc-rewind.json'))
      }
      return res
    },
  }

  const res = await migrateLegacyFeatureState(baseArgs(p, storeProxy, { fsImpl: hookFs }))
  assert.equal(injected, true, 'concurrent injection did not run')
  assert.ok(stateSwitchAttempts > 0, 'state switch rename hook was not reached')
  assert.equal(res.ok, false, JSON.stringify(res))
  assert.equal(res.migration, 'blocked')
  assert.equal(res.error.code, 'state-switch-failed')
  assert.equal(res.rollbackFailed, false, JSON.stringify(res.rollbackErrors || []))
  assert.ok(res.skippedConcurrent.includes('esc-rewind.json'), JSON.stringify(res.skippedConcurrent))

  const stored = (id) => {
    const file = path.join(p.pmDir, 'config', id + '.json')
    return fs.existsSync(file) ? readJson(file).settings : null
  }
  // The concurrent writer's terminal-font value (non-default) must survive, along with its backup.
  assert.deepEqual(during.terminal, { monoFont: 'Concurrent Font' })
  assert.deepEqual(stored('terminal-font'), { monoFont: 'Concurrent Font' })
  const tfBackups = fs.readdirSync(path.join(p.pmDir, 'config-backups', 'terminal-font'))
  assert.equal(tfBackups.filter((n) => n.endsWith('.json')).length, 1)
  assert.deepEqual(readJson(path.join(p.pmDir, 'config-backups', 'terminal-font', tfBackups.find((n) => n.endsWith('.json')))).settings, { monoFont: 'Mono Test' })
  // Concurrent notify-hub save and the store backup it created both survive.
  assert.deepEqual(stored('notify-hub'), { enabled: false, seeded: true })
  assert.equal(fs.readdirSync(path.join(p.pmDir, 'config-backups', 'notify-hub')).filter((n) => n.endsWith('.json')).length, 1)
  // Concurrent default-update deleted our imported esc-rewind config; it is not resurrected and the
  // backup the other writer created for that update stays as well.
  assert.equal(stored('esc-rewind'), null)
  assert.equal(fs.readdirSync(path.join(p.pmDir, 'config-backups', 'esc-rewind')).filter((n) => n.endsWith('.json')).length, 1)
  // Our own writes (model-alpha-sort config and ledger) are rolled back completely.
  assert.equal(stored('model-alpha-sort'), null)
  assert.equal(fs.existsSync(path.join(p.pmDir, 'config-imports', 'model-alpha-sort.json')), false)
  // Concurrent notes survive; original legacy originals and v1 state are restored byte-for-byte.
  assert.equal(fs.readFileSync(path.join(notes, 'concurrent.txt'), 'utf8'), 'after-concurrent-edit\n')
  assert.equal(fs.readFileSync(path.join(p.pmDir, 'concurrent-patch-note.txt'), 'utf8'), 'concurrent file\n')
  assert.deepEqual(fs.readFileSync(p.patchFile), patchOriginal)
  assert.deepEqual(fs.readFileSync(p.stateFile), stateOriginal)
  assert.equal(fs.existsSync(path.join(p.pmDir, 'migration-backups')), false)
  assert.equal(walkFiles(p.pmDir).some((f) => f.rel.includes('.tmp')), false)

  // A plain rerun converges: concurrent values win, rolled-back fields are imported again.
  const rerunStore = createConfigStore({ profileDir: p.profileDir })
  const res2 = await migrateLegacyFeatureState(baseArgs(p, rerunStore))
  assert.equal(res2.ok, true, JSON.stringify(res2))
  assert.equal(res2.migration, 'legacy-imported')
  assert.equal(readJson(p.stateFile).version, 2)
  assert.deepEqual(stored('terminal-font'), { monoFont: 'Concurrent Font' })
  assert.deepEqual(stored('notify-hub'), { enabled: false, seeded: true })
  assert.deepEqual(stored('esc-rewind'), { deleteOldOnRewind: true })
  assert.deepEqual(stored('model-alpha-sort'), { direction: 'desc' })
})

console.log(`\nconfig-migration: ${passed} passed, ${failures.length} failed`)
if (failures.length) {
  for (const f of failures) console.error('FAILED:', f.name)
  process.exitCode = 1
}
