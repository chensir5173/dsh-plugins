// Build dsh-plugin-manager/src/client.js from src/client.template.js plus the
// feature client factories under src/features/*/src/client.js. No dependencies.
// Run: node dsh-plugin-manager/tools/build-builtin-client.mjs [--check]
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const templatePath = path.join(root, 'src', 'client.template.js')
const outPath = path.join(root, 'src', 'client.js')
const featuresDir = path.join(root, 'src', 'features')
function normalize(text) { return text.replace(/\r\n/g, '\n') }
function extractFactory(file, expectedId) {
  const src = normalize(fs.readFileSync(file, 'utf8'))
  const call = src.indexOf('window.__ModuleLoader__.load({')
  if (call < 0) throw new Error(file + ': missing __ModuleLoader__.load')
  const idMatch = src.slice(call).match(/id:\s*'([^']+)'/)
  if (!idMatch || idMatch[1] !== expectedId) throw new Error(file + ': id mismatch ' + (idMatch && idMatch[1]))
  const factoryAt = src.indexOf('factory:', call)
  if (factoryAt < 0) throw new Error(file + ': factory not found')
  // Accept both `factory: (require) => { ... }` and `factory: function (require) { ... }`.
  // Only the body is extracted; the generated bundle always wraps it in an arrow
  // factory, which is equivalent for these plain client modules (no `this` use).
  let brace = -1
  const afterFactory = factoryAt + 'factory:'.length
  const fnDecl = src.slice(afterFactory).match(/^\s*function\s*\(([^)]*)\)\s*\{/)
  if (fnDecl) {
    brace = afterFactory + fnDecl[0].length - 1
  } else {
    const arrow = src.indexOf('=>', afterFactory)
    if (arrow >= 0) brace = src.indexOf('{', arrow)
  }
  if (brace < 0) throw new Error(file + ': factory not found')
  // find the registration's closing by locating the final "  },\n})" before optional sourceURL
  let end = src.lastIndexOf('  },\n})')
  if (end < brace) end = src.lastIndexOf('  }\n})')
  if (end < brace) end = src.lastIndexOf('  },' + String.fromCharCode(10) + '});')
  if (end < brace) end = src.lastIndexOf('  }' + String.fromCharCode(10) + '});')
  if (end < brace) {
    // fallback: last "})" line
    end = src.lastIndexOf('})')
    while (end > brace && src[end - 1] !== '\n') end -= 1
    end = end - 1
  }
  const body = src.slice(brace + 1, end)
  // body ends with closing of factory function plus indent; the slice includes "return ... "
  return body.replace(/\n$/, '')
}
const tpl = normalize(fs.readFileSync(templatePath, 'utf8'))
const placeholder = '/*__DSH_FEATURE_FACTORIES__*/'
if (!tpl.includes(placeholder)) throw new Error('template placeholder missing')
const dirs = fs.readdirSync(featuresDir).filter((d) => fs.existsSync(path.join(featuresDir, d, 'src', 'client.js'))).sort()
const parts = []
for (const dir of dirs) {
  const id = dir.replace(/^dsh-/, '')
  const body = extractFactory(path.join(featuresDir, dir, 'src', 'client.js'), dir)
  parts.push('      ' + JSON.stringify(id) + ': (require) => {' + body + '\n      },')
}
const injected = '    const __BUILTIN_FEATURE_FACTORIES__ = {\n' + parts.join('\n') + '\n    }'
// Use a replacer function so `$` sequences in feature source (e.g. '$' in a
// currency symbol) are inserted literally instead of being treated as
// replacement patterns such as $' / $&.
const out = tpl.replace(placeholder, () => injected) + '\n//# sourceURL=/dsh-plugin-manager/src/client.js\n'
const check = process.argv.includes('--check')
if (check) {
  const cur = fs.existsSync(outPath) ? fs.readFileSync(outPath, 'utf8') : ''
  if (cur !== out) { console.error('client.js is stale: run node dsh-plugin-manager/tools/build-builtin-client.mjs'); process.exit(1) }
  console.log('client.js is up to date (' + dirs.length + ' built-in feature clients)')
} else {
  fs.writeFileSync(outPath, out)
  console.log('wrote ' + path.relative(process.cwd(), outPath) + ' (' + out.length + ' chars, ' + dirs.length + ' feature clients)')
}
