// dsh-notify-hub — sensitive values: credential references, redaction and the
// handler A04's config center calls during migration/validation.
//
// Rules (A06 / task 2.5):
//   · Everything under `env` (global and per-rule) and `email.pass` is sensitive.
//     Stored values must be references `credential:<REF>`; the real secret is
//     resolved only in the host when a rule runs.
//   · A browser-facing view never carries plaintext. Migrated references stay
//     references (they are names, not secrets); legacy plaintext is replaced by
//     the fixed placeholder `[redacted]` and flagged via `unmigratedSecrets`.
//   · Migration only reports success when a synchronous secure backend actually
//     stored the value. Without one it fails closed; it never returns a fake
//     reference and never copies the plaintext elsewhere.
//
// No @deepseek-ai/* import and no node builtins: this module is imported both
// by the host half and (by path) from the manager's config store.

export const SENSITIVE_REDACTED = '[redacted]'
export const REFERENCE_PREFIX = 'credential:'
// Only this feature's dedicated namespace may ever be resolved. The DSH
// credentials service falls back to launch env, so a bare/foreign name could
// read (or write) a credential bound to another feature or the host itself.
export const REFERENCE_NAMESPACE = 'NOTIFY_HUB_'
const REFERENCE_RE = /^credential:(NOTIFY_HUB_[A-Za-z0-9_]+)$/
const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/
const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor'])

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Strict reference syntax: credential:<REF> where REF lives in NOTIFY_HUB_* only. */
export function isReference(value) {
  return typeof value === 'string' && REFERENCE_RE.test(value)
}

/** Anything that claims to be a reference — used to fail closed on malformed ones. */
export function isReferenceLike(value) {
  return typeof value === 'string' && value.startsWith(REFERENCE_PREFIX)
}

/** The credential name inside a valid reference, or null. */
export function referenceName(value) {
  const m = typeof value === 'string' ? REFERENCE_RE.exec(value) : null
  return m ? m[1] : null
}

/** Deterministic credential name for one sensitive config field. */
export function credentialNameFor(field, key) {
  const parts = []
  if (typeof field === 'string' && field) parts.push(field)
  if (key !== undefined && key !== null && String(key) !== '') parts.push(String(key))
  if (!parts.length) return ''
  const token = parts.join('_').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').toUpperCase()
  if (!token) return ''
  const name = 'NOTIFY_HUB_' + token
  return NAME_RE.test(name) ? name : ''
}

/**
 * Redact handler for the config schema. Empty stays empty (allowEmpty); every
 * other value becomes the fixed placeholder — neither plaintext nor the
 * reference name is echoed back to the browser.
 */
export function redact(value) {
  if (value === '') return ''
  return SENSITIVE_REDACTED
}

function unavailable() {
  return { ok: false, error: { code: 'secure-storage-unavailable' } }
}

/**
 * Migrate one plaintext value to a reference. `vault` is an *injected*
 * synchronous secure backend (`{ set(name, value) }`); the DSH credentials
 * service is async and lives behind the host context, so in production without
 * an injected backend this always fails closed. It never throws and never puts
 * the plaintext into its return value or error.
 */
function migrateValue(vault, plaintext, ctx) {
  if (plaintext === '' || plaintext === null || plaintext === undefined) return { ok: true, value: plaintext }
  if (isReference(plaintext)) return { ok: true, value: plaintext }
  // a foreign or malformed reference is never treated as plaintext, never moved
  // into our namespace and never echoed back
  if (isReferenceLike(plaintext)) return { ok: false, error: { code: 'credential-reference-rejected' } }
  if (typeof plaintext !== 'string') return { ok: false, error: { code: 'sensitive-value-invalid' } }
  const name = credentialNameFor(ctx && ctx.field, ctx && ctx.key)
  if (!name) return { ok: false, error: { code: 'sensitive-value-invalid' } }
  if (!vault || typeof vault.set !== 'function') return unavailable()
  let written
  try { written = vault.set(name, plaintext) } catch { return unavailable() }
  if (written === false || (written && typeof written === 'object' && written.ok === false)) return unavailable()
  return { ok: true, value: REFERENCE_PREFIX + name }
}

/**
 * The A06 handler contract consumed by A02/A04:
 *   { isReference(value), redact(value, ctx), migrate(plaintext, ctx) }
 * `options.vault` is the only way to make migrate succeed; it must be a
 * synchronous secure store adapter. Never pass a plaintext file adapter here.
 */
export function createNotifySensitiveHandler(options = {}) {
  const vault = options && typeof options === 'object' ? options.vault : null
  return {
    isReference,
    redact(value) { return redact(value) },
    migrate(plaintext, ctx) { return migrateValue(vault, plaintext, ctx) },
  }
}

function mergeEnvDraft(storedEnv, incomingEnv) {
  const out = {}
  if (!isPlainObject(incomingEnv)) return out
  const sEnv = isPlainObject(storedEnv) ? storedEnv : {}
  for (const key of Object.keys(incomingEnv)) {
    if (FORBIDDEN_KEYS.has(key)) continue
    const value = incomingEnv[key]
    if (value === SENSITIVE_REDACTED) {
      out[key] = Object.prototype.hasOwnProperty.call(sEnv, key) && typeof sEnv[key] === 'string'
        ? sEnv[key]
        : SENSITIVE_REDACTED
    } else {
      out[key] = value
    }
  }
  return out
}

function mergeRuleDraft(storedRule, incomingRule) {
  if (!isPlainObject(incomingRule)) return incomingRule
  const out = Object.assign({}, incomingRule)
  const stored = isPlainObject(storedRule) ? storedRule : {}
  if (isPlainObject(incomingRule.env)) out.env = mergeEnvDraft(stored.env, incomingRule.env)
  if (isPlainObject(incomingRule.email)) {
    const sEmail = isPlainObject(stored.email) ? stored.email : {}
    const incoming = incomingRule.email
    const pass = incoming.pass
    const placeholder = pass === SENSITIVE_REDACTED
    const blankCarry = (pass === '' || pass === null || pass === undefined) && incoming.passConfigured === true
    const outEmail = Object.assign({}, incoming)
    if ((placeholder || blankCarry) && typeof sEmail.pass === 'string' && sEmail.pass !== '') {
      outEmail.pass = sEmail.pass
    } else if (placeholder) {
      outEmail.pass = SENSITIVE_REDACTED
    }
    out.email = outEmail
  }
  return out
}

/**
 * Fill redacted placeholders in a browser/draft-shaped config from the stored
 * raw config. Host-internal: results can contain legacy plaintext and must
 * never be sent to a browser or written to logs. Explicit empty strings are
 * user clears, not placeholders. New rules are matched by id, never by index.
 */
export function mergeSensitiveDraft(stored, incoming) {
  const storedCfg = isPlainObject(stored) ? stored : {}
  const inc = isPlainObject(incoming) ? incoming : {}
  const out = Object.assign({}, inc)
  if (isPlainObject(inc.env)) out.env = mergeEnvDraft(storedCfg.env, inc.env)
  if (Array.isArray(inc.rules)) {
    const storedRules = Array.isArray(storedCfg.rules) ? storedCfg.rules : []
    out.rules = inc.rules.map((rule) => {
      const match = isPlainObject(rule) && typeof rule.id === 'string'
        ? storedRules.find((candidate) => isPlainObject(candidate) && candidate.id === rule.id)
        : undefined
      return mergeRuleDraft(match || {}, rule)
    })
  }
  return out
}

/** Paths of sensitive fields that still hold the redaction placeholder. */
export function unresolvedRedactedPaths(config) {
  const cfg = isPlainObject(config) ? config : {}
  const paths = []
  const env = isPlainObject(cfg.env) ? cfg.env : {}
  for (const key of Object.keys(env)) {
    if (env[key] === SENSITIVE_REDACTED) paths.push('env.' + key)
  }
  const rules = Array.isArray(cfg.rules) ? cfg.rules : []
  rules.forEach((rule, index) => {
    if (!isPlainObject(rule)) return
    const rEnv = isPlainObject(rule.env) ? rule.env : {}
    for (const key of Object.keys(rEnv)) {
      if (rEnv[key] === SENSITIVE_REDACTED) paths.push('rules[' + index + '].env.' + key)
    }
    if (isPlainObject(rule.email) && rule.email.pass === SENSITIVE_REDACTED) {
      paths.push('rules[' + index + '].email.pass')
    }
  })
  return paths
}

function passesConfigured(rule, rawGlobalEnv) {
  const email = isPlainObject(rule.email) ? rule.email : {}
  const direct = typeof email.pass === 'string' ? email.pass.trim() : ''
  if (direct) return true
  const key = typeof email.passEnv === 'string' ? email.passEnv.trim() : ''
  if (!key) return false
  const ruleEnv = isPlainObject(rule.env) ? rule.env : {}
  const value = Object.prototype.hasOwnProperty.call(ruleEnv, key) ? ruleEnv[key] : rawGlobalEnv[key]
  return typeof value === 'string' && value.length > 0
}

function redactEnv(rawEnv, onUnmigrated) {
  const out = {}
  const env = isPlainObject(rawEnv) ? rawEnv : {}
  for (const key of Object.keys(env)) {
    if (FORBIDDEN_KEYS.has(key)) continue
    const value = env[key]
    if (value === '' || value === null || value === undefined) { out[key] = ''; continue }
    if (isReference(value)) { out[key] = value; continue }
    out[key] = SENSITIVE_REDACTED
    onUnmigrated()
  }
  return out
}

/**
 * Browser-facing projection of a config. Migrated references are returned as
 * references (names, not secrets) so the form can round-trip them; legacy
 * plaintext becomes `[redacted]`/empty and never leaves the host. A single
 * boolean tells the UI that saved plaintext still needs migration.
 */
export function redactConfigForView(config) {
  const cfg = isPlainObject(config) ? config : {}
  const rawGlobalEnv = isPlainObject(cfg.env) ? cfg.env : {}
  let unmigrated = false
  const mark = () => { unmigrated = true }
  const env = redactEnv(rawGlobalEnv, mark)
  const rawRules = Array.isArray(cfg.rules) ? cfg.rules : []
  const rules = rawRules.map((rawRule) => {
    const rule = isPlainObject(rawRule) ? rawRule : {}
    const out = Object.assign({}, rule)
    out.env = redactEnv(rule.env, mark)
    const email = isPlainObject(rule.email) ? Object.assign({}, rule.email) : null
    if (email) {
      const pass = typeof email.pass === 'string' ? email.pass : ''
      if (pass && isReference(pass)) email.pass = pass
      else {
        if (pass) mark()
        email.pass = ''
      }
      email.passConfigured = passesConfigured(rule, rawGlobalEnv)
      out.email = email
    }
    return out
  })
  return {
    enabled: cfg.enabled === undefined ? true : cfg.enabled !== false,
    seeded: cfg.seeded === true,
    env,
    rules,
    count: rawRules.length,
    unmigratedSecrets: unmigrated,
  }
}
