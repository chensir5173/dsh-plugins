// dsh-plugin-manager: CLIENT half — Settings > 本地插件 panel.
//
// Registers a top-level settings.section ('local-plugins', order 16, between
// the built-in 插件(15) and the mcp-manager(18) sections) and renders every
// dsh-* sibling found under the repo root with its live profile state. All
// data/actions go to the host half's /__dsh-plugin-manager/* HTTP endpoints.
//
// Activation semantics surfaced here:
//   · 主开关 on  → activate (auto pnpm declares the devDependency as a
//     relative `link:` into this profile's own node_modules copy, retires any
//     leftover workspace anchor, then writes the canonical row)
//   · 主开关 off → disable (keeps the row, sets disabled, live-stops the host)
//   · 移除       → delete row + drop devDependency
//   · 一键接管/迁移 → migrate the legacy per-plugin layout to manager-owned
//   · host rows go live immediately via DSH patch HMR; client-side UI of the
//     toggled plugin enters/leaves __DSH_BOOT__ only after a page reload, so
//     the panel shows a 「刷新页面使界面生效」 hint + button (never auto-reloads).
//
// Bundle format (client-modules protocol): classic script registering a factory
// via window.__ModuleLoader__.load({ id, factory }); the factory receives the
// module-table `require` (react is a seeded word) and returns { apply, inject }.
// No JSX — plain React.createElement + inline styles on --dsw-* tokens.
window.__ModuleLoader__.load({
  id: 'dsh-plugin-manager',
  factory: (require) => {
    'use strict'
        const __BUILTIN_FEATURE_FACTORIES__ = {
      "agent-preset-manager": (require) => {
    'use strict'
    const React = require('react')
    const { useCallback, useEffect, useRef, useState } = React

    // --- copy ---------------------------------------------------------------
    const NS = 'dshAgentPresetManager'
    const zhDict = {
      nav: 'Agent 预设',
      intro: '从本地目录加载 agent preset，并在运行期声明到当前 DSH 会话。旧版 .agent-presets 目录会被兼容读取并可以迁移到新目录。',
      refresh: '刷新',
      busy: '处理中…',
      create: '新增预设',
      createHint: '从内置 standard 预设的插件清单快速起一个预设，随后可在下方编辑它的组合。',
      import: '导入目录',
      importHint: '把一个已经存在的预设目录复制进预设库（不改动原目录）。',
      migrate: '迁移旧目录',
      migrateHint: '把 ~/.dsh/.agent-presets 下的旧预设复制到新目录 agent-presets。',
      remove: '删除',
      save: '保存',
      cancel: '取消',
      confirm: '确认',
      edit: '编辑组合',
      collapse: '收起',
      idLabel: '预设 id',
      idPlaceholder: '只能是小写字母、数字、短横线或下划线',
      pathLabel: '目录路径',
      pathPlaceholder: '例如 C:\\presets\\my-preset',
      nameLabel: '显示名称',
      descriptionLabel: '说明',
      orderLabel: '顺序 order',
      runtimeOk: '运行期声明可用',
      runtimeOff: '当前 DSH 版本不支持运行期声明，只能查看与编辑',
      libraryCurrent: '新目录',
      libraryLegacy: '旧目录',
      empty: '预设库还是空的：可以「新增预设」或「导入目录」。',
      emptyFiltered: '没有符合筛选条件的预设。',
      filterAll: '全部',
      filterEnabled: '已启用',
      filterDisabled: '未启用',
      filterBroken: '有问题',
      rows: '插件行',
      rowsUnit: '行',
      stateEnabled: '已启用',
      stateDisabled: '未启用',
      stateInvalid: '组合有问题',
      stateFailed: '声明未生效',
      stateMissing: '目录不存在',
      stateConflict: '新旧目录重名',
      statusLegacyPrefix: '旧目录优先：',
      shadowed: '两个目录里都有这个 id，旧目录优先',
      created: '已创建 {id}',
      saved: '已保存 {id}',
      removed: '已删除 {id}',
      imported: '已导入 {id}',
      migrated: '已迁移 {n} 个预设',
      nothingToMigrate: '旧目录里没有可迁移的预设。',
      enableFailed: '启用失败',
      saveFailed: '保存失败',
      loadFailed: '读取状态失败',
      removeConfirm: '删除会移除声明并删除磁盘上的预设目录，不可撤销。确定删除 {id}？',
      migrateConfirm: '将把旧目录里的 {n} 个预设复制到新目录（原目录保留）。继续？',
      importConfirm: '将复制目录到 {target}。继续？',
      needId: '请先填写预设 id。',
      needPath: '请先填写目录路径。',
      noBackup: '（无备份）',
      backupAt: '备份：{file}',
      reloadHint: '启用/停用会立刻作用于宿主；面板显示的启用状态以 DSH 记录的为准。',
      problem: '问题',
      copied: '已复制',
      copy: '复制路径',
      legacyBadge: '旧目录',
      hostUnavailable: '宿主服务不可用',
      close: '关闭',
    }
    const enDict = {
      nav: 'Agent presets',
      intro: 'Load agent presets from local directories and declare them to the running DSH session. The legacy .agent-presets directory is still read and can be migrated.',
      refresh: 'Refresh',
      busy: 'Working…',
      create: 'New preset',
      createHint: 'Seeds a preset from the built-in standard plugin list; edit its composition below.',
      import: 'Import directory',
      importHint: 'Copies an existing preset directory into the preset library (the source stays untouched).',
      migrate: 'Migrate old library',
      migrateHint: 'Copies presets from ~/.dsh/.agent-presets into the current agent-presets directory.',
      remove: 'Delete',
      save: 'Save',
      cancel: 'Cancel',
      confirm: 'Confirm',
      edit: 'Edit composition',
      collapse: 'Collapse',
      idLabel: 'Preset id',
      idPlaceholder: 'lowercase letters, digits, dash or underscore',
      pathLabel: 'Directory',
      pathPlaceholder: 'e.g. C:\\presets\\my-preset',
      nameLabel: 'Display name',
      descriptionLabel: 'Description',
      orderLabel: 'Order',
      runtimeOk: 'Runtime declaration available',
      runtimeOff: 'This DSH build has no agent-preset registry: view and edit only',
      libraryCurrent: 'Current',
      libraryLegacy: 'Legacy',
      empty: 'The preset library is empty: create a preset or import a directory.',
      emptyFiltered: 'No preset matches the filter.',
      filterAll: 'All',
      filterEnabled: 'Enabled',
      filterDisabled: 'Disabled',
      filterBroken: 'Problems',
      rows: 'Plugin rows',
      rowsUnit: 'rows',
      stateEnabled: 'Enabled',
      stateDisabled: 'Disabled',
      stateInvalid: 'Broken composition',
      stateFailed: 'Declaration inactive',
      stateMissing: 'Directory missing',
      stateConflict: 'Duplicate in both libraries',
      statusLegacyPrefix: 'Legacy wins: ',
      shadowed: 'This id exists in both libraries; the legacy one wins',
      created: 'Created {id}',
      saved: 'Saved {id}',
      removed: 'Deleted {id}',
      imported: 'Imported {id}',
      migrated: 'Migrated {n} presets',
      nothingToMigrate: 'Nothing to migrate in the legacy library.',
      enableFailed: 'Enable failed',
      saveFailed: 'Save failed',
      loadFailed: 'Could not read the state',
      removeConfirm: 'Deleting removes the declaration and the directory on disk. Delete {id}?',
      migrateConfirm: 'Copies {n} presets into the current library (the old directory stays). Continue?',
      importConfirm: 'Copies the directory to {target}. Continue?',
      needId: 'Fill in the preset id first.',
      needPath: 'Fill in the directory first.',
      noBackup: '(no backup)',
      backupAt: 'Backup: {file}',
      reloadHint: 'Enabling acts on the host immediately; the panel shows what DSH recorded.',
      problem: 'Problem',
      copied: 'Copied',
      copy: 'Copy path',
      legacyBadge: 'legacy',
      hostUnavailable: 'Host service unavailable',
      close: 'Close',
    }

    /**
     * 功能作用：取文案（中文优先，英文兜底），并把 {name} 占位符替换成 values 里的值。
     * 参数：
     *   key: string -- 文案键
     *   values: object -- 可选占位符
     * 返回值：string
     * 调用样例：t('removed', { id: 'mine' })
     */
    function t(key, values) {
      const dict = zhDict[key] === undefined ? enDict : zhDict
      let text = dict[key] === undefined ? key : dict[key]
      if (values) {
        for (const name of Object.keys(values)) text = text.split('{' + name + '}').join(String(values[name]))
      }
      return text
    }
    void NS

    // --- styles -------------------------------------------------------------
    const S = {
      root: { display: 'flex', flexDirection: 'column', gap: 12, padding: '4px 0 24px', fontSize: 13, color: 'var(--dsw-alias-label-primary)' },
      intro: { fontSize: 12, lineHeight: '18px', color: 'var(--dsw-alias-label-tertiary)' },
      toolbar: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
      spacer: { flex: 1 },
      button: { font: 'inherit', cursor: 'pointer', color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-layer-1)', border: '.5px solid var(--dsw-alias-border-l3)', borderRadius: 8, padding: '4px 12px', fontSize: 12 },
      buttonPrimary: { background: 'var(--dsw-alias-label-primary)', color: 'var(--dsw-alias-bg-layer-3)', border: 'none' },
      buttonDanger: { color: 'var(--dsw-alias-status-error, #d4380d)', borderColor: 'var(--dsw-alias-status-error, #d4380d)' },
      buttonDisabled: { opacity: 0.5, cursor: 'default' },
      input: { font: 'inherit', color: 'inherit', background: 'var(--dsw-alias-bg-layer-1)', border: '.5px solid var(--dsw-alias-border-l3)', borderRadius: 4, padding: '6px 8px', minWidth: 200 },
      textarea: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12, lineHeight: '18px', color: 'inherit', background: 'var(--dsw-alias-bg-layer-1)', border: '.5px solid var(--dsw-alias-border-l3)', borderRadius: 8, padding: 10, minHeight: 220, width: '100%', boxSizing: 'border-box', resize: 'vertical' },
      card: { border: '.5px solid var(--dsw-alias-border-l4)', background: 'var(--dsw-alias-bg-layer-3)', borderRadius: 14, padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10 },
      cardHead: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' },
      cardTitle: { fontSize: 13, fontWeight: 600 },
      cardId: { fontSize: 12, color: 'var(--dsw-alias-label-tertiary)', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' },
      cardMeta: { fontSize: 12, lineHeight: '18px', color: 'var(--dsw-alias-label-tertiary)' },
      cardActions: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
      tag: { fontSize: 11, lineHeight: '16px', padding: '1px 8px', borderRadius: 999, border: '.5px solid var(--dsw-alias-border-l3)', color: 'var(--dsw-alias-label-secondary)' },
      tagOn: { color: 'var(--dsw-alias-label-primary)', borderColor: 'var(--dsw-alias-label-primary)' },
      tagWarn: { color: 'var(--dsw-alias-status-warning, #d48806)', borderColor: 'var(--dsw-alias-status-warning, #d48806)' },
      tagBad: { color: 'var(--dsw-alias-status-error, #d4380d)', borderColor: 'var(--dsw-alias-status-error, #d4380d)' },
      banner: { border: '.5px solid var(--dsw-alias-border-l4)', background: 'var(--dsw-alias-bg-layer-3)', borderRadius: 12, padding: '10px 14px', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 },
      bannerWarn: { borderColor: 'var(--dsw-alias-status-warning, #d48806)' },
      bannerBad: { borderColor: 'var(--dsw-alias-status-error, #d4380d)' },
      bannerGood: { borderColor: 'var(--dsw-alias-status-success, #52c41a)' },
      error: { fontSize: 12, color: 'var(--dsw-alias-status-error, #d4380d)', whiteSpace: 'pre-wrap' },
      problems: { margin: 0, paddingLeft: 18, fontSize: 12, lineHeight: '18px', color: 'var(--dsw-alias-label-tertiary)' },
      form: { display: 'flex', flexDirection: 'column', gap: 8, border: '.5px solid var(--dsw-alias-border-l3)', borderRadius: 12, padding: '12px 14px' },
      field: { display: 'flex', flexDirection: 'column', gap: 4 },
      fieldLabel: { fontSize: 12, color: 'var(--dsw-alias-label-tertiary)' },
      // toggle 形态：38×22 轨道 + 18 圆点（位移 38-4-18=16px）。开启态用品牌色，
      // 与 dsh-plugin-manager 的开关保持一致；圆点用 label-primary-foreground 而不是
      // #fff，浅色主题下才不会与轨道糊成一片。
      switch: { boxSizing: 'border-box', width: 38, height: 22, borderRadius: 11, padding: 2, background: 'var(--dsw-alias-border-l3)', cursor: 'pointer', border: 'none', flex: 'none', display: 'inline-flex', alignItems: 'center', transition: 'background .15s ease' },
      switchOn: { background: 'var(--dsw-alias-brand-primary)' },
      knob: { boxSizing: 'border-box', display: 'block', width: 18, height: 18, borderRadius: '50%', background: 'var(--dsw-alias-label-primary-foreground, #fff)', boxShadow: '0 1px 2px rgba(0, 0, 0, .35)', transition: 'transform .15s ease', transform: 'translateX(0)' },
      knobOn: { transform: 'translateX(16px)' },
      mono: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12, wordBreak: 'break-all' },
      pre: { margin: 0, padding: 8, background: 'var(--dsw-alias-bg-layer-1)', borderRadius: 8, fontSize: 12, overflowX: 'auto' },
      hidden: { display: 'none' },
      muted: { color: 'var(--dsw-alias-label-tertiary)', fontSize: 12 },
    }

    // --- host api -----------------------------------------------------------
    const API = '/__dsh-agent-presets'
    // The row this plugin contributes inside the core「本地插件」settings page.
    // The page itself belongs to dsh-plugin-manager (settings.section), so this
    // client only fills the tab slot it opened.
    const TAB_SLOT = 'settings.localPlugins.tab'
    const TAB_ID = 'agent-presets'
    const TAB_ORDER = 20

    /**
     * 功能作用：调用宿主半区的 JSON 端点。无论是 200 还是 4xx，服务端都把结果对象放在
     *           JSON 体里（{ ok, error, ... }），所以这里只在网络层失败时抛错。
     * 参数：
     *   action: string -- 端点名（state / set-enabled / create / save / remove / import / migrate）
     *   body: object|null -- POST 体；null 表示 GET
     *   query: object|null -- 可选查询串（GET 用，例如 /file?id=mine）
     * 返回值：Promise<object> -- 服务端 JSON
     * 调用样例：
     *   const state = await call('state', null)
     */
    async function call(action, body, query) {
      const options = { headers: { accept: 'application/json' } }
      if (body !== null && body !== undefined) {
        options.method = 'POST'
        options.headers['content-type'] = 'application/json'
        options.body = JSON.stringify(body)
      }
      let url = API + '/' + action
      if (query) {
        const parts = []
        for (const key of Object.keys(query)) parts.push(encodeURIComponent(key) + '=' + encodeURIComponent(String(query[key])))
        url += '?' + parts.join('&')
      }
      const response = await fetch(url, options)
      let payload = null
      try {
        payload = await response.json()
      } catch {
        payload = null
      }
      if (!payload || typeof payload !== 'object') {
        return { ok: false, error: t('hostUnavailable') + ' (HTTP ' + response.status + ')' }
      }
      return payload
    }

    // === CLIENT_PART_TWO ===

    /** 功能作用：把各种状态值映射成中文标签键。 */
    const STATE_TEXT = {
      enabled: 'stateEnabled',
      disabled: 'stateDisabled',
      invalid: 'stateInvalid',
      failed: 'stateFailed',
      missing: 'stateMissing',
      conflict: 'stateConflict',
    }
    const FILTERS = ['all', 'enabled', 'disabled', 'broken']

    /** 功能作用：合并两个样式对象（后者覆盖前者）。参数：base/extra。返回值：object。 */
    function merge(base, extra) {
      return extra ? Object.assign({}, base, extra) : base
    }

    /** 功能作用：状态对应的 tag 样式。参数：preset。返回值：样式对象或 null。 */
    function tagStyleOf(preset) {
      if (preset.status === 'invalid' || preset.status === 'failed') return S.tagBad
      if (preset.status === 'missing' || preset.status === 'conflict') return S.tagWarn
      if (preset.enabled) return S.tagOn
      return null
    }

    /** 功能作用：状态行文本（含体检问题的计数）。参数：preset。返回值：string。 */
    function statusTextOf(preset) {
      let text = t(STATE_TEXT[preset.status] || 'stateDisabled')
      if (preset.verdict && preset.verdict.level && preset.verdict.level !== 'ok') {
        text += ' / ' + t('problem') + ' ' + preset.verdictCounts.unavailable + '+' + preset.verdictCounts.suspect
      }
      return text
    }

    /** 功能作用：一行摘要（库、行数、启用状态）。参数：preset。返回值：string。 */
    function metaOf(preset) {
      const bits = []
      bits.push(preset.legacy ? t('libraryLegacy') : t('libraryCurrent'))
      if (typeof preset.rowCount === 'number') bits.push(preset.rowCount + ' ' + t('rowsUnit'))
      bits.push(preset.enabled ? t('stateEnabled') : t('stateDisabled'))
      return bits.join(' · ')
    }

    /** 功能作用：体检问题折成最多 3 行摘录。参数：problems。返回值：string[]。 */
    function problemLines(problems) {
      const list = Array.isArray(problems) ? problems : []
      const lines = list.slice(0, 3).map((row) => (row && row.rowId ? row.rowId + ' — ' : '') + ((row && row.reason) || ''))
      if (list.length > lines.length) lines.push('… +' + (list.length - lines.length))
      return lines
    }

    // 功能作用：开关滑块。参数：props = { on, disabled, busy, onToggle, title }。返回值：React 元素。
    // 语义用 role="switch" + aria-checked（旧版用的 aria-pressed 是按钮语义，读屏会念成「按下」）。
    function Toggle(props) {
      const disabled = Boolean(props.disabled || props.busy)
      return React.createElement('button', {
        type: 'button',
        role: 'switch',
        'aria-checked': props.on ? 'true' : 'false',
        title: props.title || '',
        disabled: disabled,
        onClick: () => { if (!disabled) props.onToggle() },
        style: merge(S.switch, props.on ? S.switchOn : null, disabled ? S.buttonDisabled : null),
      }, React.createElement('span', { style: merge(S.knob, props.on ? S.knobOn : null) }))
    }

    /** 功能作用：组合编辑器（读取 agent.cordis.yml 原文，编辑后保存）。参数：props = { preset, busy, onSave, onClose }。 */
    function Editor(props) {
      const preset = props.preset
      const [text, setText] = useState('')
      const [loaded, setLoaded] = useState(false)
      const [loadError, setLoadError] = useState('')
      useEffect(() => {
        let alive = true
        setLoaded(false)
        setLoadError('')
        // GET /file hands back the composition text (the panel cannot read the
        // file itself). A failed read stays visible instead of saving an empty
        // composition over a preset that still works.
        call('file', null, { id: preset.id })
          .then((payload) => {
            if (!alive) return
            if (payload.ok && typeof payload.text === 'string') setText(payload.text)
            else setLoadError(payload.error || t('loadFailed'))
            setLoaded(true)
          })
          .catch(() => { if (alive) { setLoadError(t('loadFailed')); setLoaded(true) } })
        return () => { alive = false }
      }, [preset.id])
      return React.createElement('div', { style: S.form },
        React.createElement('div', { style: S.cardHead },
          React.createElement('span', { style: S.cardTitle }, t('edit')),
          React.createElement('span', { style: S.cardId }, preset.dir),
        ),
        loadError ? React.createElement('div', { style: S.error }, loadError) : null,
        loaded
          ? React.createElement('textarea', {
              style: S.textarea,
              value: text,
              spellCheck: false,
              onChange: (event) => setText(event.target.value),
            })
          : React.createElement('div', { style: S.muted }, loadError ? loadError : t('busy')),
        React.createElement('div', { style: S.cardActions },
          React.createElement('button', {
            type: 'button',
            style: merge(S.button, S.buttonPrimary, props.busy || !loaded ? S.buttonDisabled : null),
            disabled: props.busy || !loaded,
            onClick: () => props.onSave(preset.id, text),
          }, t('save')),
          React.createElement('button', { type: 'button', style: S.button, onClick: () => props.onClose() }, t('cancel')),
        ),
      )
    }

    /** 功能作用：单个预设卡片。参数：props = { preset, runtimeOk, busy, onToggle, onEdit, editing, onSave, onCloseEdit, onRemove }。 */
    function PresetCard(props) {
      const preset = props.preset
      const busy = Boolean(props.busy)
      const problems = Array.isArray(preset.problems) ? preset.problems : []
      const broken = preset.status === 'invalid' || preset.status === 'failed'
      const toggleDisabled = busy || !props.runtimeOk
      return React.createElement('div', { style: S.card },
        React.createElement('div', { style: S.cardHead },
          React.createElement('span', { style: S.cardTitle }, preset.name || preset.id),
          React.createElement('span', { style: S.cardId }, preset.id),
          React.createElement('span', { style: merge(S.tag, preset.legacy ? S.tagWarn : null) },
            preset.legacy ? t('legacyBadge') : t('libraryCurrent')),
          React.createElement('span', { style: merge(S.tag, tagStyleOf(preset)) }, statusTextOf(preset)),
          preset.shadowed ? React.createElement('span', { style: merge(S.tag, S.tagBad) }, t('shadowed')) : null,
          preset.status === 'conflict' ? React.createElement('span', { style: S.tagWarn }, t('stateConflict')) : null,
          React.createElement('span', { style: S.spacer }),
          React.createElement(Toggle, {
            on: Boolean(preset.enabled),
            disabled: toggleDisabled,
            busy: busy,
            title: props.runtimeOk ? '' : t('runtimeOff'),
            onToggle: () => props.onToggle(preset.id, !preset.enabled),
          }),
        ),
        React.createElement('div', { style: S.cardMeta }, metaOf(preset)),
        preset.description ? React.createElement('div', { style: S.cardMeta }, preset.description) : null,
        React.createElement('div', { style: S.mono }, preset.dir),
        preset.metadataError
          ? React.createElement('div', { style: S.error }, t('problem') + ': ' + preset.metadataError)
          : null,
        preset.compositionError
          ? React.createElement('div', { style: S.error }, t('problem') + ': ' + ((preset.compositionError && preset.compositionError.message) || preset.compositionError))
          : null,
        problems.length
          ? React.createElement('ul', { style: S.problems },
              problemLines(problems).map((line, index) => React.createElement('li', { key: index }, line)),
            )
          : null,
        React.createElement('div', { style: S.cardActions },
          React.createElement('button', {
            type: 'button',
            style: S.button,
            onClick: () => (props.editing ? props.onCloseEdit() : props.onEdit(preset.id)),
          }, props.editing ? t('collapse') : t('edit')),
          React.createElement('button', {
            type: 'button',
            style: merge(S.button, broken || busy ? null : S.buttonDanger),
            disabled: busy,
            onClick: () => props.onRemove(preset),
          }, t('remove')),
        ),
        props.editing
          ? React.createElement(Editor, { preset: preset, busy: busy, onSave: props.onSave, onClose: props.onCloseEdit })
          : null,
      )
    }

    /** 功能作用：导入确认卡。参数：props = { draft, onConfirm, onCancel, busy }。 */
    function ImportPanel(props) {
      const draft = props.draft
      const broken = draft.status === 'invalid'
      return React.createElement('div', { style: S.form },
        React.createElement('div', { style: S.cardTitle }, t('importConfirm', { target: draft.targetDir || '' })),
        React.createElement('div', { style: S.cardMeta }, metaOf(draft)),
        broken
          ? React.createElement('div', { style: S.error }, t('stateInvalid') + ': ' + ((draft.compositionError && draft.compositionError.message) || ''))
          : null,
        React.createElement('div', { style: S.cardActions },
          React.createElement('button', {
            type: 'button',
            style: merge(S.button, S.buttonPrimary, props.busy || broken ? S.buttonDisabled : null),
            disabled: props.busy || broken,
            onClick: () => props.onConfirm(),
          }, t('confirm')),
          React.createElement('button', { type: 'button', style: S.button, onClick: () => props.onCancel() }, t('cancel')),
        ),
      )
    }

    /** 功能作用：迁移确认卡。参数：props = { plans, skipped, onConfirm, onCancel, busy }。 */
    function MigratePanel(props) {
      const plans = Array.isArray(props.plans) ? props.plans : []
      const skipped = Array.isArray(props.skipped) ? props.skipped : []
      return React.createElement('div', { style: S.form },
        React.createElement('div', { style: S.cardTitle }, t('migrate')),
        plans.length === 0
          ? React.createElement('div', { style: S.muted }, t('nothingToMigrate'))
          : React.createElement('ul', { style: S.problems },
              plans.map((plan, index) => React.createElement('li', { key: index },
                (plan.id || '') + ' -> ' + (plan.targetDir || '') + (plan.conflict ? ' · ' + t('stateConflict') : '')),
              )),
        skipped.length ? React.createElement('div', { style: S.muted }, 'skipped: ' + skipped.length) : null,
        React.createElement('div', { style: S.cardActions },
          React.createElement('button', {
            type: 'button',
            style: merge(S.button, S.buttonPrimary, props.busy || plans.length === 0 ? S.buttonDisabled : null),
            disabled: props.busy || plans.length === 0,
            onClick: () => props.onConfirm(),
          }, t('confirm')),
          React.createElement('button', { type: 'button', style: S.button, onClick: () => props.onCancel() }, t('cancel')),
        ),
      )
    }

    /** 功能作用：新增预设表单。参数：props = { busy, submit(id), close() }。 */
    function CreatePanel(props) {
      const [id, setId] = useState('')
      const [error, setError] = useState('')
      return React.createElement('div', { style: S.form },
        React.createElement('div', { style: S.cardTitle }, t('create')),
        React.createElement('div', { style: S.muted }, t('createHint')),
        React.createElement('div', { style: S.field },
          React.createElement('span', { style: S.fieldLabel }, t('idLabel')),
          React.createElement('input', {
            style: S.input,
            value: id,
            spellCheck: false,
            placeholder: t('idPlaceholder'),
            onChange: (event) => setId(event.target.value),
          }),
        ),
        error ? React.createElement('div', { style: S.error }, error) : null,
        React.createElement('div', { style: S.cardActions },
          React.createElement('button', {
            type: 'button',
            style: merge(S.button, S.buttonPrimary, props.busy ? S.buttonDisabled : null),
            disabled: props.busy,
            onClick: () => {
              const value = id.trim()
              if (!value) { setError(t('needId')); return }
              setError('')
              props.submit(value)
            },
          }, t('create')),
          React.createElement('button', { type: 'button', style: S.button, onClick: () => props.close() }, t('cancel')),
        ),
      )
    }

    /** 功能作用：导入表单（第一步采集目录路径，第二步弹确认卡）。参数：props = { busy, submit(path), close() }。 */
    function ImportForm(props) {
      const [dir, setDir] = useState('')
      const [error, setError] = useState('')
      return React.createElement('div', { style: S.form },
        React.createElement('div', { style: S.cardTitle }, t('import')),
        React.createElement('div', { style: S.muted }, t('importHint')),
        React.createElement('div', { style: S.field },
          React.createElement('span', { style: S.fieldLabel }, t('pathLabel')),
          React.createElement('input', {
            style: S.input,
            value: dir,
            spellCheck: false,
            placeholder: t('pathPlaceholder'),
            onChange: (event) => setDir(event.target.value),
          }),
        ),
        error ? React.createElement('div', { style: S.error }, error) : null,
        React.createElement('div', { style: S.cardActions },
          React.createElement('button', {
            type: 'button',
            style: merge(S.button, S.buttonPrimary, props.busy ? S.buttonDisabled : null),
            disabled: props.busy,
            onClick: () => {
              const value = dir.trim()
              if (!value) { setError(t('needPath')); return }
              setError('')
              props.submit(value)
            },
          }, t('import')),
          React.createElement('button', { type: 'button', style: S.button, onClick: () => props.close() }, t('cancel')),
        ),
      )
    }

    /** 功能作用：面板根组件，持有全部状态并驱动宿主端点。参数：props = { ctx }。 */
    function AgentPresetsPanel() {
      const [state, setState] = useState(null)
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const [busy, setBusy] = useState('')
      const [filter, setFilter] = useState('all')
      const [editing, setEditing] = useState('')
      const [form, setForm] = useState('')
      const [draft, setDraft] = useState(null)
      const [plans, setPlans] = useState(null)
      const aliveRef = useRef(true)
      useEffect(() => {
        aliveRef.current = true
        return () => { aliveRef.current = false }
      }, [])

      const load = useCallback(async () => {
        setBusy('state')
        try {
          const payload = await call('state', null)
          if (!aliveRef.current) return
          if (payload.ok) { setState(payload); setError('') } else { setError(payload.error || t('loadFailed')) }
        } finally {
          if (aliveRef.current) setBusy('')
        }
      }, [])
      useEffect(() => { load() }, [load])

      const submit = useCallback(async (action, body, okKey, values) => {
        setBusy(action)
        try {
          const payload = await call(action, body)
          if (!aliveRef.current) return payload
          if (payload.state) setState(payload.state)
          if (payload.ok) {
            setError('')
            setNotice(okKey ? t(okKey, values || {}) : '')
          } else {
            setError(payload.error || t('loadFailed'))
            setNotice('')
          }
          return payload
        } finally {
          if (aliveRef.current) setBusy('')
        }
      }, [])

      const runtimeOk = Boolean(state && state.runtime && state.runtime.supported)
      const presets = (state && Array.isArray(state.presets) ? state.presets : []).filter((preset) => {
        if (filter === 'enabled') return Boolean(preset.enabled)
        if (filter === 'disabled') return !preset.enabled
        if (filter === 'broken') return Boolean(preset.problems && preset.problems.length) || (preset.status !== 'enabled' && preset.status !== 'disabled')
        return true
      })

      const onToggle = (id, enabled) => submit('set-enabled', { id: id, enabled: enabled }, null, null)
      const onEdit = (id) => { setEditing(id) }
      const onSave = (id, text) => { submit('save', { id: id, text: text }, 'saved', { id: id }).then((payload) => { if (payload && payload.ok) setEditing('') }) }
      const onRemove = (preset) => {
        if (!window.confirm(t('removeConfirm', { id: preset.id }))) return
        submit('remove', { id: preset.id, confirm: true }, 'removed', { id: preset.id }).then((payload) => {
          if (payload && payload.ok && payload.warning) setNotice(payload.warning)
        })
      }
      const onCreate = (id) => { submit('create', { id: id }, 'created', { id: id }).then((payload) => { if (payload && payload.ok) setForm('') }) }
      const onImport = (sourceDir) => { submit('import', { sourceDir: sourceDir }, null, null).then((payload) => { if (payload && payload.ok) { setForm(''); setDraft(payload) } }) }
      const onMigrate = () => { submit('migrate', {}, null, null).then((payload) => { if (payload && payload.ok) setPlans(payload) }) }

      return React.createElement('div', { style: S.root },
        React.createElement('div', { style: S.intro }, t('intro')),
        state
          ? React.createElement('div', { style: merge(S.banner, runtimeOk ? null : S.bannerWarn) },
              React.createElement('span', null, runtimeOk ? t('runtimeOk') : t('runtimeOff')),
              React.createElement('span', { style: S.spacer }),
              React.createElement('span', { style: S.muted }, (state.home || '') + ' · ' + ((state.enabled && state.enabled.length) || 0) + ' / ' + ((state.presets && state.presets.length) || 0)),
            )
          : null,
        React.createElement('div', { style: S.toolbar },
          React.createElement('button', { type: 'button', style: S.button, onClick: () => load() }, t('refresh')),
          React.createElement('button', { type: 'button', style: merge(S.button, form === 'create' || busy ? S.buttonDisabled : null), disabled: Boolean(busy), onClick: () => { setForm(form === 'create' ? '' : 'create') } }, t('create')),
          React.createElement('button', { type: 'button', style: merge(S.button, busy ? S.buttonDisabled : null), disabled: Boolean(busy), onClick: () => { setForm(form === 'import' ? '' : 'import') } }, t('import')),
          React.createElement('button', { type: 'button', style: merge(S.button, busy ? S.buttonDisabled : null), disabled: Boolean(busy), onClick: () => onMigrate() }, t('migrate')),
          React.createElement('span', { style: S.spacer }),
          busy ? React.createElement('span', { style: S.muted }, t('busy')) : null,
          FILTERS.map((key) => React.createElement('button', {
            key: key,
            type: 'button',
            style: merge(S.button, filter === key ? S.buttonPrimary : null),
            onClick: () => setFilter(key),
          }, t(key === 'all' ? 'filterAll' : key === 'enabled' ? 'filterEnabled' : key === 'disabled' ? 'filterDisabled' : 'filterBroken')))),
        error ? React.createElement('div', { style: merge(S.banner, S.bannerBad) },
          React.createElement('span', { style: S.error }, error),
          React.createElement('span', { style: S.spacer }),
          React.createElement('button', { type: 'button', style: S.button, onClick: () => setError('') }, t('close')),
        ) : null,
        (() => {
          // A damaged or unreadable enabled-set store is reported by the host in
          // state.errors; the panel stays usable (read-only) and says why.
          const storageErrors = state && Array.isArray(state.errors)
            ? state.errors.filter((row) => typeof row === 'string' && row !== '')
            : []
          return storageErrors.length
            ? React.createElement('div', { style: merge(S.banner, S.bannerBad) },
                React.createElement('span', { style: S.error }, storageErrors.join(' ')),
              )
            : null
        })(),
        notice ? React.createElement('div', { style: merge(S.banner, S.bannerGood) },
          React.createElement('span', null, notice),
          React.createElement('span', { style: S.spacer }),
          React.createElement('button', { type: 'button', style: S.button, onClick: () => setNotice('') }, t('close')),
        ) : null,
        form === 'create' ? React.createElement(CreatePanel, { busy: Boolean(busy), submit: onCreate, close: () => setForm('') }) : null,
        form === 'import' ? React.createElement(ImportForm, { busy: Boolean(busy), submit: onImport, close: () => setForm('') }) : null,
        draft ? React.createElement(ImportPanel, {
          draft: draft,
          busy: Boolean(busy),
          onConfirm: () => { submit('import', { sourceDir: draft.sourceDir, id: draft.id, confirm: true }, 'imported', { id: draft.id }).then((payload) => { if (payload && payload.ok) setDraft(null) }) },
          onCancel: () => setDraft(null),
        }) : null,
        plans ? React.createElement(MigratePanel, {
          plans: plans.plans,
          skipped: plans.skipped,
          busy: Boolean(busy),
          onConfirm: () => { submit('migrate', { confirm: true }, 'migrated', { n: (plans.plans || []).length }).then((payload) => { if (payload && payload.ok) setPlans(null) }) },
          onCancel: () => setPlans(null),
        }) : null,
        state && presets.length === 0
          ? React.createElement('div', { style: S.muted }, presets.length === 0 && filter !== 'all' ? t('emptyFiltered') : t('empty'))
          : null,
        presets.map((preset) => React.createElement(PresetCard, {
          key: preset.id,
          preset: preset,
          runtimeOk: runtimeOk,
          busy: busy === preset.id,
          editing: editing === preset.id,
          onToggle: onToggle,
          onEdit: onEdit,
          onCloseEdit: () => setEditing(''),
          onSave: onSave,
          onRemove: onRemove,
        })),
      )
    }

    /** 功能作用：把面板挂进核心「本地插件」设置页的 tab 槽。参数：ctx 为客户端插件上下文。返回值：无。 */
    function apply(ctx) {
      ctx.slots.inject(TAB_SLOT, () => ctx.slots.register({
        name: TAB_SLOT,
        id: TAB_ID,
        order: TAB_ORDER,
        label: () => t('nav'),
      }, AgentPresetsPanel))
    }

    return { apply: apply, inject: ['slots'] }
      },
      "ai-quota-guard": (require) => {
    'use strict';
    const React = require('react');
    const h = React.createElement;

    const API = '/__dsh-ai-quota-guard';
    const SETTINGS_API = '/__dsh-plugin-manager/feature-settings';
    const FEATURE_ID = 'ai-quota-guard';
    const PLUGIN_HEADER = 'x-dsh-plugin';
    const PLUGIN_VALUE = 'dsh-ai-quota-guard';
    const SETTINGS_NS = 'ai-quota-guard';
    const BINDING_DIGEST_PATTERN = /^[0-9a-f]{64}$/;
    const STYLE_ELEMENT_ID = 'dsh-ai-quota-guard-styles';

    // Styling lives with the feature so the packaged client stays self-contained. All selectors
    // are scoped to .dshq; colors, borders and radii follow the host's light/dark theme tokens.
    const QUOTA_STYLES = `
      .dshq {
        --dshq-text: var(--dsw-alias-label-primary, #20242c);
        --dshq-muted: var(--dsw-alias-label-secondary, #5d6573);
        --dshq-faint: color-mix(in srgb, var(--dsw-alias-label-tertiary, #858d9b) 78%, var(--dsw-alias-label-primary, #20242c));
        --dshq-border: var(--dsw-alias-border-l3, rgba(115, 125, 145, .26));
        --dshq-line: var(--dsw-alias-border-l2, rgba(115, 125, 145, .16));
        --dshq-surface: var(--dsw-alias-bg-layer-3, #f7f8fb);
        --dshq-well: color-mix(in srgb, var(--dshq-text) 5%, transparent);
        --dshq-business: var(--dsw-alias-state-business-primary, #4268e8);
        --dshq-success: var(--dsw-alias-state-success-primary, #1a9162);
        --dshq-warn: var(--dsw-alias-state-warn-primary, #b87912);
        --dshq-error: var(--dsw-alias-state-error-primary, #d34a4a);
        --dshq-tone-text: var(--dshq-business-text);
        --dshq-business-text: color-mix(in srgb, var(--dshq-business) 42%, var(--dshq-text));
        --dshq-success-text: color-mix(in srgb, var(--dshq-success) 42%, var(--dshq-text));
        --dshq-warn-text: color-mix(in srgb, var(--dshq-warn) 38%, var(--dshq-text));
        --dshq-error-text: color-mix(in srgb, var(--dshq-error) 42%, var(--dshq-text));
        --dshq-mono: var(--ds-font-family-code, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);
        box-sizing: border-box;
        color: var(--dshq-text);
        font-family: inherit;
        font-size: 13px;
        line-height: 1.5;
        -webkit-font-smoothing: antialiased;
      }
      .dshq *, .dshq *::before, .dshq *::after { box-sizing: border-box; }
      .dshq button, .dshq input, .dshq textarea { font-family: inherit; }
      .dshq .dshq-tone-green, .dshq.dshq-tone-green { --dshq-tone: var(--dshq-success); --dshq-tone-text: var(--dshq-success-text); }
      .dshq .dshq-tone-yellow, .dshq.dshq-tone-yellow { --dshq-tone: var(--dshq-warn); --dshq-tone-text: var(--dshq-warn-text); }
      .dshq .dshq-tone-red, .dshq.dshq-tone-red { --dshq-tone: var(--dshq-error); --dshq-tone-text: var(--dshq-error-text); }
      .dshq.dshq-tone-idle { --dshq-tone: var(--dshq-muted); --dshq-tone-text: var(--dshq-muted); }

      .dshq-settings {
        width: 100%;
        max-width: 840px;
        margin: 0 auto;
        padding: 4px 0 32px;
        display: flex;
        flex-direction: column;
        gap: 14px;
      }
      .dshq-overview {
        position: relative;
        isolation: isolate;
        overflow: hidden;
        padding: 20px 22px 20px;
        border: 1px solid var(--dshq-border);
        border-radius: var(--dsw-radius-xl, 18px);
        background: var(--dshq-surface);
        background-image: radial-gradient(130% 150% at 100% 0%, color-mix(in srgb, var(--dshq-tone, var(--dshq-business)) 13%, transparent) 0%, transparent 55%);
      }
      .dshq-overview::after {
        content: "";
        position: absolute;
        z-index: -1;
        right: 34px;
        top: -76px;
        width: 196px;
        height: 196px;
        border-radius: 50%;
        border: 1px solid var(--dshq-line);
        opacity: .7;
        pointer-events: none;
      }
      .dshq-overview-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; }
      .dshq-eyebrow { margin: 0 0 3px; color: var(--dshq-faint); font-size: 12px; font-weight: 650; line-height: 1.5; letter-spacing: .09em; }
      .dshq-title { margin: 0; color: var(--dshq-text); font-size: 20px; font-weight: 650; line-height: 1.3; letter-spacing: -.01em; }
      .dshq-badge {
        flex: none;
        display: inline-flex;
        align-items: center;
        gap: 7px;
        padding: 4px 10px 4px 9px;
        border: 1px solid var(--dshq-line);
        border-radius: 999px;
        background: color-mix(in srgb, var(--dshq-surface) 74%, transparent);
        color: var(--dshq-muted);
        font-size: 12px;
        font-weight: 600;
        line-height: 1.45;
        white-space: nowrap;
      }
      .dshq-badge-dot { width: 7px; height: 7px; flex: none; border-radius: 50%; background: var(--dshq-tone, var(--dshq-business)); box-shadow: 0 0 0 3px color-mix(in srgb, var(--dshq-tone, var(--dshq-business)) 17%, transparent); }
      .dshq-budget-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 10px; margin-top: 16px; }
      .dshq-budget-card {
        --dshq-tone: var(--dshq-business);
        padding: 13px 15px 12px;
        border: 1px solid var(--dshq-line);
        border-radius: var(--dsw-radius-lg, 12px);
        background: color-mix(in srgb, var(--dshq-well) 78%, var(--dshq-surface));
      }
      .dshq-budget-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
      .dshq-budget-name { min-width: 0; color: var(--dshq-muted); font-size: 12px; font-weight: 550; line-height: 1.45; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .dshq-budget-tag { flex: none; color: var(--dshq-tone-text); font-size: 12px; font-weight: 650; line-height: 1.45; }
      .dshq-budget-main { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; margin-top: 5px; }
      .dshq-budget-caption { color: var(--dshq-faint); font-size: 12px; }
      .dshq-budget-value { color: var(--dshq-text); font-size: 28px; font-weight: 650; line-height: 1.2; letter-spacing: -.03em; font-variant-numeric: tabular-nums; white-space: nowrap; }
      .dshq-budget-status { margin: 4px 0 0; color: var(--dshq-muted); font-size: 12px; line-height: 1.5; }
      .dshq-tone-red .dshq-budget-value { color: var(--dshq-error-text); }
      .dshq-meter { position: relative; width: 100%; height: 6px; margin-top: 11px; overflow: hidden; border-radius: 999px; background: color-mix(in srgb, var(--dshq-muted) 16%, transparent); }
      .dshq-meter-fill { display: block; height: 100%; min-width: 0; border-radius: inherit; background: var(--dshq-tone, var(--dshq-business)); transition: width .24s ease; }
      .dshq-meter-foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 6px; color: var(--dshq-faint); font-size: 12px; line-height: 1.5; }
      .dshq-meter-foot strong { color: var(--dshq-muted); font-weight: 600; font-variant-numeric: tabular-nums; }
      .dshq-empty { display: flex; align-items: flex-start; gap: 12px; margin-top: 16px; padding: 14px 15px; border: 1px solid var(--dshq-line); border-radius: var(--dsw-radius-lg, 12px); background: var(--dshq-well); }
      .dshq-empty-mark { flex: none; width: 34px; height: 34px; display: inline-flex; align-items: center; justify-content: center; border-radius: 10px; background: color-mix(in srgb, var(--dshq-business) 10%, transparent); color: var(--dshq-business); }
      .dshq-empty-mark::before { content: ""; width: 14px; height: 14px; border: 1.5px solid currentColor; border-radius: 50%; box-shadow: inset 0 0 0 3px var(--dshq-well); }
      .dshq-empty-title { margin: 0; color: var(--dshq-text); font-size: 13px; font-weight: 600; line-height: 1.5; }
      .dshq-empty-copy { margin: 2px 0 0; color: var(--dshq-muted); font-size: 12px; line-height: 1.65; }
      .dshq-loading { color: var(--dshq-muted); padding: 20px 22px; }

      .dshq-card { overflow: hidden; border: 1px solid var(--dshq-border); border-radius: var(--dsw-radius-xl, 16px); background: var(--dshq-surface); }
      .dshq-card-head { display: flex; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; gap: 10px 16px; padding: 17px 20px 14px; }
      .dshq-heading-cluster { display: flex; align-items: flex-start; gap: 11px; min-width: 0; }
      .dshq-index { flex: none; display: inline-flex; align-items: center; justify-content: center; min-width: 29px; height: 24px; margin-top: 1px; padding: 0 6px; border-radius: 7px; background: var(--dshq-well); color: var(--dshq-faint); font-family: var(--dshq-mono); font-size: 12px; font-weight: 600; letter-spacing: .02em; }
      .dshq-card-title { margin: 0; color: var(--dshq-text); font-size: 14px; font-weight: 600; line-height: 1.45; }
      .dshq-card-desc { margin: 3px 0 0; color: var(--dshq-muted); font-size: 12px; line-height: 1.6; }
      .dshq-meta { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 6px; max-width: 100%; }
      .dshq-meta-chip { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 3px 8px; border-radius: 6px; background: var(--dshq-well); color: var(--dshq-faint); font-size: 12px; line-height: 1.55; }
      .dshq-card-body { padding: 17px 20px 19px; border-top: 1px solid var(--dshq-line); }
      .dshq-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 15px 18px; }
      .dshq-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
      .dshq-field-label { display: flex; align-items: baseline; gap: 6px; color: var(--dshq-text); font-size: 13px; font-weight: 500; line-height: 1.5; }
      .dshq-field-optional { color: var(--dshq-faint); font-size: 12px; font-weight: 400; }
      .dshq-input-box { position: relative; display: flex; align-items: center; }
      .dshq-currency { position: absolute; left: 11px; color: var(--dshq-faint); font-size: 12px; pointer-events: none; }
      .dshq-input, .dshq-textarea { width: 100%; margin: 0; border: 1px solid var(--dshq-border); border-radius: 9px; background: var(--dshq-well); color: var(--dshq-text); font-size: 13px; line-height: 1.5; outline: none; transition: border-color .15s, background .15s, box-shadow .15s; }
      .dshq-input { height: 36px; padding: 0 11px; }
      .dshq-input-money { padding-left: 25px; font-variant-numeric: tabular-nums; }
      .dshq-input::placeholder, .dshq-textarea::placeholder { color: var(--dshq-faint); opacity: .82; }
      .dshq-input:focus, .dshq-textarea:focus { border-color: var(--dshq-business); background: var(--dshq-surface); box-shadow: 0 0 0 3px color-mix(in srgb, var(--dshq-business) 14%, transparent); }
      .dshq-select-field { margin-bottom: 16px; padding-bottom: 16px; border-bottom: 1px solid var(--dshq-line); }
      .dshq-select { width: 100%; height: 36px; margin: 0; padding: 0 10px; border: 1px solid var(--dshq-border); border-radius: 9px; background: var(--dshq-well); color: var(--dshq-text); font-family: inherit; font-size: 13px; line-height: 1.5; outline: none; cursor: pointer; }
      .dshq-select:focus { border-color: var(--dshq-business); background: var(--dshq-surface); box-shadow: 0 0 0 3px color-mix(in srgb, var(--dshq-business) 14%, transparent); }
      .dshq-field-hint { margin: 0; color: var(--dshq-faint); font-size: 12px; line-height: 1.55; }
      .dshq-field-block { margin-top: 17px; padding-top: 17px; border-top: 1px solid var(--dshq-line); }
      .dshq-field-block .dshq-field-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
      .dshq-textarea { display: block; min-height: 86px; padding: 9px 11px; resize: vertical; font-family: var(--dshq-mono); font-size: 12px; line-height: 1.65; }

      .dshq-switch-list { display: flex; flex-direction: column; }
      .dshq-switch-row { display: flex; align-items: center; justify-content: space-between; gap: 18px; padding: 12px 0; cursor: pointer; }
      .dshq-switch-row:first-child { padding-top: 0; }
      .dshq-switch-row:last-child { padding-bottom: 0; }
      .dshq-switch-row + .dshq-switch-row { border-top: 1px solid var(--dshq-line); }
      .dshq-switch-copy { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
      .dshq-switch-title { color: var(--dshq-text); font-size: 13px; font-weight: 500; line-height: 1.55; }
      .dshq-switch-desc { color: var(--dshq-faint); font-size: 12px; line-height: 1.6; }
      .dshq-switch { position: relative; flex: none; display: inline-flex; width: 36px; height: 20px; }
      .dshq-switch input { position: absolute; z-index: 1; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
      .dshq-switch-track { position: absolute; inset: 0; border-radius: 999px; background: var(--dshq-border); transition: background .16s ease; pointer-events: none; }
      .dshq-switch-track::after { content: ""; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: #fff; box-shadow: 0 1px 2px rgba(0, 0, 0, .18); transition: transform .16s ease; }
      .dshq-switch input:checked + .dshq-switch-track { background: var(--dshq-business); }
      .dshq-switch input:checked + .dshq-switch-track::after { transform: translateX(16px); }
      .dshq-switch input:focus-visible + .dshq-switch-track { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dshq-business)); outline-offset: 2px; }
      .dshq-switch input:disabled + .dshq-switch-track { opacity: .45; }

      .dshq-form-footer { display: flex; align-items: center; flex-wrap: wrap; gap: 9px; margin-top: 18px; padding-top: 16px; border-top: 1px solid var(--dshq-line); }
      .dshq-action-row { margin-top: 0; padding: 3px 3px 0; border-top: 0; }
      .dshq-footer-copy { flex: 1; min-width: 155px; margin: 0; color: var(--dshq-faint); font-size: 12px; line-height: 1.55; }
      .dshq-button { appearance: none; -webkit-appearance: none; display: inline-flex; align-items: center; justify-content: center; height: 34px; margin: 0; padding: 0 14px; border: 1px solid transparent; border-radius: 9px; cursor: pointer; font-size: 13px; font-weight: 550; line-height: 1; white-space: nowrap; transition: background .15s, border-color .15s, opacity .15s; }
      .dshq-button:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dshq-business)); outline-offset: 1px; }
      .dshq-button:disabled { opacity: .42; cursor: default; }
      .dshq-button-primary { background: var(--dsw-alias-label-primary, #20242c); color: var(--dsw-alias-bg-layer-3, #fff); }
      .dshq-button-primary:hover:not(:disabled) { opacity: .88; }
      .dshq-button-secondary { border-color: var(--dshq-border); background: var(--dshq-well); color: var(--dshq-text); }
      .dshq-button-secondary:hover:not(:disabled), .dshq-button-ghost:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover, var(--dshq-well)); }
      .dshq-button-ghost { height: 30px; padding: 0 10px; background: transparent; color: var(--dshq-muted); }
      .dshq-button-danger { height: 30px; padding: 0 11px; border-color: color-mix(in srgb, var(--dshq-error) 28%, var(--dshq-line)); background: transparent; color: var(--dshq-error-text); }
      .dshq-button-danger:hover:not(:disabled) { background: color-mix(in srgb, var(--dshq-error) 9%, transparent); }
      .dshq-message { display: flex; align-items: flex-start; gap: 8px; margin: 12px 0 0; padding: 9px 11px; border: 1px solid var(--dshq-line); border-radius: 9px; background: var(--dshq-well); color: var(--dshq-muted); font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
      .dshq-settings > .dshq-message { margin: 0; }
      .dshq-card-body > .dshq-message:first-child { margin-top: 0; }
      .dshq-message::before { content: ""; flex: none; width: 6px; height: 6px; margin-top: 6px; border-radius: 50%; background: currentColor; }
      .dshq-message-error { border-color: color-mix(in srgb, var(--dshq-error) 35%, var(--dshq-line)); background: color-mix(in srgb, var(--dshq-error) 7%, var(--dshq-surface)); color: var(--dshq-error-text); }
      .dshq-message-success { color: var(--dshq-text); }
      .dshq-message-success::before { background: var(--dshq-success); }
      .dshq-message-info::before { background: var(--dshq-business); }

      .dshq-auth-list { display: flex; flex-direction: column; gap: 9px; }
      .dshq-auth-row { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 12px; padding: 12px 13px; border: 1px solid var(--dshq-line); border-radius: 11px; background: var(--dshq-well); }
      .dshq-auth-main { flex: 1; min-width: 180px; display: flex; flex-direction: column; gap: 5px; }
      .dshq-auth-title { display: flex; align-items: center; flex-wrap: wrap; gap: 7px; color: var(--dshq-text); font-size: 13px; font-weight: 600; line-height: 1.5; }
      .dshq-auth-pill { display: inline-flex; align-items: center; padding: 1px 7px; border: 1px solid var(--dshq-line); border-radius: 999px; color: var(--dshq-faint); font-size: 12px; font-weight: 550; line-height: 1.55; white-space: nowrap; }
      .dshq-auth-pill.is-authorized { border-color: color-mix(in srgb, var(--dshq-success) 28%, var(--dshq-line)); background: color-mix(in srgb, var(--dshq-success) 8%, transparent); color: var(--dshq-success-text); }
      .dshq-binding-digest, .dsh-quota-binding-digest { display: block; max-width: 100%; padding: 4px 7px; border-radius: 6px; background: color-mix(in srgb, var(--dshq-text) 4%, transparent); color: var(--dshq-faint); font-family: var(--dshq-mono); font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; word-break: break-all; }
      .dshq-empty-inline { margin: 0; padding: 12px 13px; border: 1px dashed var(--dshq-line); border-radius: 10px; color: var(--dshq-muted); font-size: 12px; line-height: 1.6; }

      .dshq-modal { position: fixed; z-index: 10040; inset: 0; width: min(470px, calc(100vw - 32px)); height: fit-content; max-height: calc(100dvh - 40px); margin: auto; padding: 22px; overflow: auto; border: 1px solid var(--dshq-border); border-radius: var(--dsw-radius-xl, 18px); background: var(--dshq-surface); color: var(--dshq-text); box-shadow: 0 0 0 100vmax rgba(15, 18, 28, .44), var(--dsw-elevation-panel, 0 18px 48px rgba(0, 0, 0, .24)); }
      .dshq-modal-kicker { margin: 0 0 4px; color: var(--dshq-business-text); font-size: 12px; font-weight: 650; letter-spacing: .06em; }
      .dshq-modal-title { margin: 0; color: var(--dshq-text); font-size: 16px; font-weight: 600; line-height: 1.45; overflow-wrap: anywhere; }
      .dshq-modal-source { margin-top: 9px; color: var(--dshq-muted); font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
      .dshq-modal .dshq-binding-digest { margin-top: 10px; padding: 10px 11px; line-height: 1.75; }
      .dshq-modal-copy { margin: 13px 0 0; color: var(--dshq-muted); font-size: 12px; line-height: 1.7; }
      .dshq-modal-actions { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 8px; margin-top: 18px; }

      .dshq-footnote { display: flex; align-items: flex-start; gap: 7px; padding: 0 3px; color: var(--dshq-faint); font-size: 12px; line-height: 1.6; }
      .dshq-footnote-mark { flex: none; width: 5px; height: 5px; margin-top: 6px; border-radius: 50%; background: var(--dshq-border); }

      .dshq-session-panel { width: 100%; min-width: 0; display: flex; flex-direction: column; gap: 8px; padding: 2px 0; color: var(--dshq-text); font-size: 12px; }
      .dshq-panel-toolbar { display: flex; align-items: center; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
      .dshq-segmented { display: inline-flex; align-items: center; gap: 2px; padding: 2px; border: 1px solid var(--dshq-line); border-radius: 9px; background: var(--dshq-well); }
      .dshq-segment { appearance: none; min-height: 24px; padding: 2px 8px; border: 0; border-radius: 6px; background: transparent; color: var(--dshq-muted); font-size: 12px; line-height: 1.4; cursor: pointer; }
      .dshq-segment:hover { background: var(--dshq-surface); color: var(--dshq-text); }
      .dshq-segment.is-active { background: var(--dshq-surface); color: var(--dshq-text); font-weight: 600; box-shadow: 0 1px 2px rgba(0, 0, 0, .08); }
      .dshq-segment:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dshq-business)); outline-offset: 1px; }
      .dshq-segment:disabled { cursor: default; opacity: .6; }
      .dshq-panel-rows { display: flex; flex-direction: column; gap: 7px; }
      .dshq-panel-source { --dshq-tone: var(--dshq-business); min-width: 0; border: 1px solid var(--dshq-line); border-radius: 11px; background: var(--dshq-well); }
      .dshq-panel-source-detailed { padding: 10px 11px; }
      .dshq-panel-source-compact { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; padding: 8px 10px; }
      .dshq-panel-source-compact .dshq-mini-label { flex: 1 1 100px; }
      .dshq-panel-figure { display: inline-flex; align-items: baseline; gap: 5px; margin-left: auto; }
      .dshq-panel-caption { color: var(--dshq-faint); font-size: 12px; line-height: 1.4; }
      .dshq-panel-free { color: var(--dshq-text); font-size: 14px; font-weight: 650; line-height: 1.4; font-variant-numeric: tabular-nums; white-space: nowrap; }
      .dshq-panel-source-compact.dshq-tone-red .dshq-panel-free { color: var(--dshq-error-text); }
      .dshq-panel-ratio { flex: none; padding: 2px 6px; border-radius: 6px; background: color-mix(in srgb, var(--dshq-tone) 9%, transparent); color: var(--dshq-tone-text); font-size: 12px; font-weight: 600; line-height: 1.5; font-variant-numeric: tabular-nums; white-space: nowrap; }
      .dshq-panel-source .dshq-meter { height: 4px; margin-top: 8px; }
      .dshq-panel-error { padding: 6px 8px; border-radius: 8px; background: color-mix(in srgb, var(--dshq-error) 8%, transparent); color: var(--dshq-error-text); font-size: 12px; line-height: 1.5; }
      .dshq-panel-unavailable { display: flex; flex-direction: column; gap: 3px; padding: 9px 10px; border: 1px solid var(--dshq-line); border-radius: 11px; background: var(--dshq-well); }
      .dshq-panel-unavailable-title { color: var(--dshq-text); font-size: 13px; font-weight: 600; line-height: 1.5; }
      .dshq-panel-unavailable-detail { color: var(--dshq-muted); font-size: 12px; line-height: 1.55; overflow-wrap: anywhere; }
      .dshq-mini-top { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
      .dshq-mini-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dshq-text); font-size: 12px; font-weight: 600; line-height: 1.5; }
      .dshq-mini-status { flex: none; max-width: 64%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dshq-tone-text); font-size: 12px; font-weight: 600; line-height: 1.5; font-variant-numeric: tabular-nums; }
      .dshq-mini-meta { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 8px; margin-top: 6px; color: var(--dshq-muted); font-size: 12px; line-height: 1.55; }
      .dshq-mini-times { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 1px 8px; margin-top: 3px; color: var(--dshq-faint); font-size: 12px; line-height: 1.55; }
      .dshq-refresh { align-self: stretch; width: 100%; height: 30px; border: 1px solid var(--dshq-line); border-radius: 9px; background: transparent; color: var(--dshq-muted); cursor: pointer; font-size: 12px; }
      .dshq-refresh:hover { background: var(--dshq-well); color: var(--dshq-text); }
      .dshq-refresh:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dshq-business)); outline-offset: 1px; }

      .dshq-composer { --dshq-tone: var(--dshq-business); --dshq-tone-text: var(--dshq-business-text); display: inline-flex; align-items: center; gap: 8px; min-width: 0; max-width: 360px; padding: 4px 10px 4px 9px; border: 1px solid var(--dshq-line); border-radius: 10px; background: var(--dshq-well); font-size: 12px; line-height: 1.4; }
      .dshq-composer-dot { flex: none; width: 6px; height: 6px; border-radius: 50%; background: var(--dshq-tone); }
      .dshq-composer-copy { min-width: 0; display: flex; flex-direction: column; gap: 1px; }
      .dshq-composer-top { display: flex; align-items: baseline; flex-wrap: wrap; gap: 2px 6px; min-width: 0; }
      .dshq-composer-label { max-width: 120px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dshq-text); font-weight: 600; }
      .dshq-composer-status { color: var(--dshq-muted); white-space: nowrap; font-variant-numeric: tabular-nums; }
      .dshq-composer-detail { display: flex; flex-wrap: wrap; gap: 0 8px; color: var(--dshq-faint); font-size: 12px; line-height: 1.45; white-space: nowrap; }

      .dshq-overlay { position: fixed; z-index: 10030; top: 26px; right: 24px; display: flex; flex-direction: column; align-items: stretch; gap: 11px; width: min(390px, calc(100vw - 32px)); pointer-events: none; }
      .dshq-alert-dialog { pointer-events: auto; padding: 18px 18px 16px; border: 1px solid color-mix(in srgb, var(--dshq-error) 32%, var(--dshq-border)); border-radius: var(--dsw-radius-xl, 16px); background: var(--dshq-surface); color: var(--dshq-text); box-shadow: var(--dsw-elevation-panel, 0 14px 36px rgba(0, 0, 0, .2)); }
      .dshq-alert-head { display: flex; align-items: flex-start; gap: 10px; }
      .dshq-alert-mark { flex: none; width: 26px; height: 26px; display: inline-flex; align-items: center; justify-content: center; border-radius: 8px; background: color-mix(in srgb, var(--dshq-error) 12%, transparent); color: var(--dshq-error-text); font-size: 14px; font-weight: 700; line-height: 1; }
      .dshq-alert-heading { min-width: 0; }
      .dshq-alert-title { margin: 0; color: var(--dshq-text); font-size: 14px; font-weight: 650; line-height: 1.5; overflow-wrap: anywhere; }
      .dshq-alert-source { margin-top: 1px; color: var(--dshq-faint); font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
      .dshq-alert-metrics { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-top: 13px; }
      .dshq-alert-metric { min-width: 0; padding: 9px 10px; border-radius: 9px; background: var(--dshq-well); }
      .dshq-alert-metric-label { display: block; color: var(--dshq-faint); font-size: 12px; line-height: 1.5; }
      .dshq-alert-metric-value { display: block; margin-top: 2px; color: var(--dshq-text); font-size: 16px; font-weight: 650; line-height: 1.4; font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .dshq-alert-metric.is-error .dshq-alert-metric-value { color: var(--dshq-error-text); }
      .dshq-alert-details { display: flex; flex-direction: column; gap: 4px; margin-top: 11px; padding: 0 2px; }
      .dshq-alert-details > div { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; color: var(--dshq-muted); font-size: 12px; line-height: 1.6; }
      .dshq-alert-details strong { color: var(--dshq-text); font-weight: 550; font-variant-numeric: tabular-nums; }
      .dshq-alert-explain { margin: 12px 0 0; padding: 9px 10px; border-left: 2px solid var(--dshq-tone, var(--dshq-error)); border-radius: 0 7px 7px 0; background: var(--dshq-well); color: var(--dshq-muted); font-size: 12px; line-height: 1.65; }
      .dshq-alert-dismiss { width: 100%; height: 32px; margin-top: 13px; }

      @media (max-width: 560px) {
        .dshq-overview { padding: 17px 16px; }
        .dshq-card-head { padding: 15px 16px 12px; }
        .dshq-card-body { padding: 15px 16px 17px; }
        .dshq-meta { justify-content: flex-start; padding-left: 38px; }
      }
      @media (max-width: 430px) {
        .dshq-fields { grid-template-columns: minmax(0, 1fr); gap: 13px; }
        .dshq-overview-head { flex-wrap: wrap; gap: 9px; }
        .dshq-footer-copy { flex-basis: 100%; }
        .dshq-modal { padding: 18px; }
        .dshq-overlay { top: 12px; right: 12px; }
      }
      @media (prefers-reduced-motion: reduce) {
        .dshq-meter-fill, .dshq-switch-track, .dshq-switch-track::after, .dshq-input, .dshq-textarea, .dshq-button { transition: none; }
      }
    `;

    function ensureQuotaStyles() {
      if (typeof document === 'undefined' || !document || !document.head || typeof document.createElement !== 'function') return;
      let el = typeof document.getElementById === 'function' ? document.getElementById(STYLE_ELEMENT_ID) : null;
      if (!el && typeof document.querySelector === 'function') {
        el = document.querySelector('style[data-dsh-quota-styles="true"]');
      }
      if (!el) {
        el = document.createElement('style');
        el.id = STYLE_ELEMENT_ID;
        if (typeof el.setAttribute === 'function') el.setAttribute('data-dsh-quota-styles', 'true');
        if (!el.id) el.id = STYLE_ELEMENT_ID;
        document.head.appendChild(el);
      }
      el.textContent = QUOTA_STYLES;
    }
    function removeQuotaStyles() {
      if (typeof document === 'undefined' || !document || !document.head || typeof document.getElementById !== 'function') return;
      const el = document.getElementById(STYLE_ELEMENT_ID);
      if (el && el.parentNode === document.head && typeof document.head.removeChild === 'function') {
        document.head.removeChild(el);
      }
    }

    // ------------------------------------------------------------------ module state
    const state = {
      snapshot: null,
      // Allowlisted host "unavailable" health (sleeping/unconfigured) kept separate from the
      // trusted snapshot. It never carries sources, budgets, amounts or a trusted flag.
      health: null,
      alerts: [],
      error: null,
      online: true,
      // Last structurally valid display choice reported by the host. Kept only for the
      // visibility choice so the panel does not vanish while data is unavailable.
      panelMode: null,
      generation: 0,
      monitor: false,
      timer: null,
      pollAbort: null,
      pollToken: 0,
      snapshotSeq: 0,
      claimAbort: null,
      refreshAbort: null,
      refreshToken: 0,
      authAbort: null,
      authEpoch: 0,
      authToken: 0,
      authPending: null,
      refreshing: false,
      claiming: false,
      claimToken: 0,
      claimSignature: null,
      claimedSignature: null,
      dismissed: new Map(),
      now: function () { return Date.now() },
    };
    const listeners = new Set();

    function emit() {
      listeners.forEach(function (fn) { try { fn() } catch (_) { /* listener must not break monitor */ } });
    }
    function getNow() {
      try {
        const v = state.now()
        return typeof v === 'number' ? v : Date.parse(v)
      } catch (_) { return NaN }
    }
    function getSnapshot() {
      return {
        state: state.snapshot,
        health: state.health ? copyUnavailableHealth(state.health) : null,
        alerts: state.alerts.slice(),
        error: state.error,
        online: state.online,
        panelMode: state.panelMode,
        claiming: state.claiming,
      };
    }

    // ------------------------------------------------------------------ host availability
    // The real host answers GET /state with HTTP 200 and {ok:false, phase:'sleeping', reason,
    // gaps, trusted:false} while it has no transport / trusted network / credentials / store.
    // That is a normal "not ready yet" state, not a failed HTTP read. Only an allowlisted,
    // side-effect-free summary of those codes is retained; anything else is treated as an error.
    const HEALTH_CODE_PATTERN = /^[a-z][a-z0-9-]{0,63}$/;
    function safeHealthCode(value) {
      return typeof value === 'string' && HEALTH_CODE_PATTERN.test(value) ? value : null;
    }
    function copyUnavailableHealth(health) {
      const copy = { phase: health.phase, reason: health.reason, gaps: health.gaps.slice() };
      if (Number.isFinite(health.normalIntervalMs) && health.normalIntervalMs > 0) copy.normalIntervalMs = health.normalIntervalMs;
      return copy;
    }
    function parseUnavailableHealth(value) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
      if (value.ok !== false) return null;
      if (value.phase !== 'sleeping' && value.phase !== 'unconfigured') return null;
      if (value.error !== undefined) return null;
      if (value.trusted === true) return null;
      let reason = null;
      if (value.reason !== undefined && value.reason !== null) {
        reason = safeHealthCode(value.reason);
        if (!reason) return null;
      }
      const gaps = [];
      if (value.gaps !== undefined) {
        if (!Array.isArray(value.gaps)) return null;
        for (const gap of value.gaps) {
          const code = safeHealthCode(gap);
          if (!code) return null;
          if (gaps.indexOf(code) === -1) gaps.push(code);
        }
      }
      if (!reason && gaps.length === 0) return null;
      const health = { phase: value.phase, reason: reason, gaps: gaps };
      const interval = Number(value.normalIntervalMs);
      if (Number.isFinite(interval) && interval > 0 && interval <= 3600000) health.normalIntervalMs = interval;
      return health;
    }
    const UNAVAILABLE_COPY = {
      'transport-unavailable': { title: '尚未接入额度服务', detail: '额度查询通道尚未接入，接入后才会显示可用额度与进度；当前不会显示任何金额或进度。' },
      'network-signal-unavailable': { title: '等待受控网络接入', detail: '受控网络尚未就绪，接入前不会查询额度或显示金额。' },
      'network-untrusted': { title: '等待受控网络', detail: '当前网络不在受控范围内，恢复受控网络后才会读取额度；当前不会显示任何金额。' },
      'capability-unavailable': { title: '等待接入额度查询', detail: '额度查询能力尚未就绪，当前不会显示任何金额或进度。' },
      'credential-unavailable': { title: '等待额度凭据接入', detail: '额度查询凭据尚未就绪，接入前不会显示金额或发起费用查询。' },
      'credentials-unavailable': { title: '等待额度凭据接入', detail: '额度查询凭据尚未就绪，接入前不会显示金额或发起费用查询。' },
      'not-configured': { title: '尚未接入额度数据源', detail: '完成额度数据源接入与授权后，这里会显示可用额度与预算进度。' },
      'source-unavailable': { title: '尚未接入额度数据源', detail: '额度数据源尚未接入，完成接入与授权后这里会显示可用额度与预算进度。' },
      'no-data-source': { title: '尚未接入额度数据源', detail: '额度数据源尚未接入，完成接入与授权后这里会显示可用额度与预算进度。' },
      'feature-disabled': { title: '额度守护已停用', detail: '在功能管理中启用额度守护后会恢复读取，当前不会显示金额。' },
      'store-unavailable': { title: '额度服务暂不可用', detail: '宿主额度存储尚未接入或尚未就绪，稍后会自动重试，也可以手动刷新。' },
      'profile-unavailable': { title: '额度服务暂不可用', detail: '宿主配置文件尚未接入或尚未就绪，稍后会自动重试，也可以手动刷新。' },
      'host-unavailable': { title: '额度服务暂不可用', detail: '宿主额度服务尚未接入或尚未就绪，稍后会自动重试，也可以手动刷新。' },
      'disposed': { title: '额度守护已停止', detail: '额度查询已停止，重新启用或刷新后会恢复读取。' },
    };
    function describeUnavailable(health) {
      const candidates = [];
      if (health.reason) candidates.push(health.reason);
      for (const gap of health.gaps) candidates.push(gap);
      for (const code of candidates) {
        if (Object.prototype.hasOwnProperty.call(UNAVAILABLE_COPY, code)) return UNAVAILABLE_COPY[code];
      }
      return { title: '等待接入额度服务', detail: '额度服务尚未接入或正在准备中，稍后会自动重试，也可以手动刷新；当前不会显示任何金额或进度。' };
    }
    function acceptUnavailableHealth(health) {
      state.snapshotSeq += 1;
      state.snapshot = null;
      state.alerts = [];
      clearTimer();
      invalidateClaims();
      invalidateAuth();
      state.health = copyUnavailableHealth(health);
      state.error = null;
      scheduleNext(health);
      emit();
    }
    function subscribe(fn) {
      listeners.add(fn);
      return function () { listeners.delete(fn) };
    }
    function useQuotaSnapshot() {
      const pair = React.useState(0);
      const setTick = pair[1];
      React.useEffect(function () {
        const fn = function () { setTick(function (n) { return n + 1 }) };
        listeners.add(fn);
        return function () { listeners.delete(fn) };
      }, []);
      return getSnapshot();
    }

    // ------------------------------------------------------------------ formatting / pure helpers
    function beijingDay(ms) {
      return new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 10);
    }
    function isRedacted(value) {
      return value === '[redacted]' || value === '***' || value === '<redacted>' || value === 'REDACTED';
    }
    function formatMoney(cents, currency) {
      const n = Number(cents);
      if (!Number.isFinite(n)) return '—';
      const cur = typeof currency === 'string' && currency ? currency : 'CNY';
      const symbol = cur === 'CNY' || cur === 'RMB' ? '¥' : cur === 'USD' ? '$' : cur === 'EUR' ? '€' : cur + ' ';
      const abs = Math.abs(Math.round(n));
      const frac = String(abs % 100).padStart(2, '0');
      const whole = String(Math.floor(abs / 100));
      return (n < 0 ? '-' : '') + symbol + whole + '.' + frac;
    }
    // Convert a user-entered yuan string to integer cents without floating point.
    function yuanToCents(value) {
      if (typeof value !== 'string') return null;
      const text = value.trim();
      if (!/^\d{1,12}(\.\d{1,2})?$/.test(text)) return null;
      const parts = text.split('.');
      const whole = Number(parts[0]);
      const frac = parts.length > 1 ? Number((parts[1] + '00').slice(0, 2)) : 0;
      const cents = whole * 100 + frac;
      if (!Number.isSafeInteger(cents)) return null;
      return cents;
    }
    function centsToYuanInput(cents) {
      const n = Number(cents);
      if (!Number.isFinite(n)) return '';
      if (Math.round(n) % 100 === 0) return String(Math.round(n) / 100);
      return (Math.round(n) / 100).toFixed(2);
    }
    function parseModelsText(text) {
      const out = [];
      const seen = new Set();
      String(text == null ? '' : text).split(/[\s,，;；]+/).forEach(function (part) {
        const item = part.trim();
        if (!item || seen.has(item)) return;
        seen.add(item);
        out.push(item);
      });
      return out;
    }
    function formatClock(iso) {
      if (typeof iso !== 'string' || !iso) return '—';
      const t = Date.parse(iso);
      if (!Number.isFinite(t)) return '—';
      return new Date(t + 8 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ');
    }
    function formatRatio(budget) {
      const monthly = Number(budget.monthlyBudgetCents);
      const remaining = Number(budget.effectiveRemainingCents);
      if (!(monthly > 0) || !Number.isFinite(remaining)) return '—';
      const ratio = Math.max(0, Math.min(1, remaining / monthly)) * 100;
      return ratio.toFixed(1) + '%';
    }
    function ratioNumber(budget) {
      const text = formatRatio(budget);
      return text.endsWith('%') ? Number(text.slice(0, -1)) : null;
    }
    const PANEL_MODES = ['compact', 'detailed', 'hidden'];
    function validPanelMode(value) {
      return PANEL_MODES.indexOf(value) >= 0 ? value : null;
    }
    // Old hosts only sent display.sidebar. Keep reading that shape for one release; the current
    // host always projects display.panelMode, including the compatibility showSidebar field.
    function panelModeOf(display) {
      if (!display || typeof display !== 'object') return 'compact';
      const mode = validPanelMode(display.panelMode);
      if (mode) return mode;
      return display.sidebar === false ? 'hidden' : 'detailed';
    }
    function rememberPanelMode(host) {
      if (!host || typeof host !== 'object') return;
      const display = host.display;
      if (!display || typeof display !== 'object') return;
      const mode = validPanelMode(display.panelMode);
      if (mode) {
        state.panelMode = mode;
      } else if (typeof display.sidebar === 'boolean') {
        state.panelMode = display.sidebar === false ? 'hidden' : 'detailed';
      }
    }

    // Fail-closed projection of one source budget at read time. Amounts are never recomputed.
    function validateBudget(hostState, source, nowMs) {
      if (!hostState || typeof hostState !== 'object') return null;
      if (hostState.ok !== true || hostState.trusted !== true || hostState.phase !== 'active') return null;
      if (!source || typeof source !== 'object' || source.authorized !== true) return null;
      if (isRedacted(source.label)) return null;
      const b = source.budget;
      if (!b || typeof b !== 'object') return null;
      if (b.usable !== true || b.stale === true || b.trustworthy !== true) return null;
      if (b.level !== 'green' && b.level !== 'yellow' && b.level !== 'red') return null;
      const now = Number(nowMs);
      if (!Number.isFinite(now)) return null;
      const snap = Date.parse(b.snapshotAsOf);
      const comp = Date.parse(b.computedAt);
      if (!Number.isFinite(snap) || !Number.isFinite(comp)) return null;
      if (snap > now || comp > now) return null;
      const staleAfter = Number(b.staleAfterMs) > 0 ? Number(b.staleAfterMs) : Number(hostState.staleAfterMs);
      if (!Number.isFinite(staleAfter) || staleAfter <= 0) return null;
      if (now - snap > staleAfter || now - comp > staleAfter) return null;
      if (typeof hostState.today !== 'string' || !hostState.today) return null;
      if (hostState.today !== beijingDay(now)) return null;
      if (b.today !== hostState.today) return null;
      if (typeof b.period !== 'string' || b.period !== hostState.today.slice(0, 7)) return null;
      for (const key of ['freeCents', 'gapCents', 'safetyLineCents', 'effectiveRemainingCents', 'monthlyBudgetCents']) {
        if (typeof b[key] !== 'number' || !Number.isFinite(b[key])) return null;
      }
      if (typeof b.currency !== 'string' || !b.currency) return null;
      return b;
    }
    function validEntries(hostState, nowMs) {
      if (!hostState || !Array.isArray(hostState.sources)) return [];
      const out = [];
      hostState.sources.forEach(function (source) {
        const budget = validateBudget(hostState, source, nowMs);
        if (budget) out.push({ source: source, budget: budget });
      });
      return out;
    }
    function statusLine(budget) {
      if (budget.level === 'green') return '可自由支配 ' + formatMoney(budget.freeCents, budget.currency);
      if (budget.level === 'yellow') return '接近安全线 · 可支配 ' + formatMoney(budget.freeCents, budget.currency);
      return '缺口 ' + formatMoney(Math.abs(budget.gapCents), budget.currency);
    }

    // ------------------------------------------------------------------ monitor
    function clearTimer() {
      if (state.timer !== null) {
        try { clearTimeout(state.timer) } catch (_) { /* ignore */ }
        state.timer = null;
      }
    }
    function scheduleNext(hostState) {
      clearTimer();
      if (!state.monitor || state.online === false || !hostState || typeof hostState !== 'object') return;
      let delay = Number(hostState.normalIntervalMs);
      if (!(delay > 0)) delay = 300000;
      const near = Number(hostState.nearIntervalMs);
      if (near > 0 && Array.isArray(hostState.sources) && hostState.sources.some(function (s) {
        return s && (s.status === 'near' || s.status === 'low' || s.pending === true || s.refreshing === true);
      })) delay = near;
      const timerAt = Date.parse(hostState.timerAt);
      if (Number.isFinite(timerAt)) {
        const until = timerAt - getNow();
        if (until > 0 && until < delay) delay = until;
      }
      delay = Math.max(1000, delay);
      state.timer = setTimeout(function () {
        state.timer = null;
        if (state.monitor && state.online !== false) void pollState();
      }, delay);
      if (state.timer && typeof state.timer.unref === 'function') state.timer.unref();
    }
    function invalidateAuth() {
      state.authEpoch += 1;
      state.authPending = null;
      if (state.authAbort && typeof state.authAbort.abort === 'function') {
        try { state.authAbort.abort() } catch (_) { /* ignore */ }
      }
      state.authAbort = null;
    }
    // The busy flag is derived from the module pending token, scoped to the connection generation
    // and auth epoch. Once either changes (offline, reset, untrusted/state failure), old operations
    // are no longer busy and their finally blocks cannot clear a newer operation.
    function authBusyNow() {
      const op = state.authPending;
      return !!op && op.epoch === state.authEpoch && op.gen === state.generation && state.online !== false;
    }
    function beginAuthOp() {
      const op = { token: ++state.authToken, epoch: state.authEpoch, gen: state.generation };
      state.authPending = op;
      emit();
      return op;
    }
    function isCurrentAuthOp(op) {
      return !!op && state.authPending === op && op.epoch === state.authEpoch && op.gen === state.generation && state.online !== false;
    }
    function endAuthOp(op) {
      if (op && state.authPending === op) {
        state.authPending = null;
        emit();
      }
    }
    // Disabling or clearing alerts voids every claim issued earlier. A later re-enable starts a
    // brand new claim token; old completions/finally blocks can neither land nor clear its claiming.
    function invalidateClaims() {
      state.claimToken += 1;
      if (state.claimAbort && typeof state.claimAbort.abort === 'function') {
        try { state.claimAbort.abort() } catch (_) { /* ignore */ }
      }
      state.claimAbort = null;
      state.claiming = false;
      state.claimSignature = null;
      state.claimedSignature = null;
    }
    function goOffline() {
      state.online = false;
      state.generation += 1;
      state.snapshotSeq += 1;
      clearTimer();
      abortInFlight();
      invalidateAuth();
      state.snapshot = null;
      state.alerts = [];
      state.claiming = false;
      state.refreshing = false;
      state.claimToken += 1;
      state.claimSignature = null;
      state.claimedSignature = null;
      state.refreshToken += 1;
      state.health = null;
      state.error = 'offline';
      emit();
    }
    function abortInFlight() {
      for (const key of ['pollAbort', 'claimAbort', 'refreshAbort', 'authAbort']) {
        const ctrl = state[key];
        if (ctrl && typeof ctrl.abort === 'function') {
          try { ctrl.abort() } catch (_) { /* ignore */ }
        }
        state[key] = null;
      }
    }
    function goOnline() {
      state.online = true;
      state.error = null;
      emit();
      if (state.monitor) void pollState();
    }
    function isDocumentVisible() {
      return typeof document !== 'undefined' && !!document && document.visibilityState === 'visible';
    }
    function onVisibilityChange() {
      if (!isDocumentVisible()) return;
      if (!state.monitor || state.online === false) return;
      void pollState();
    }
    function bindVisibility() {
      if (state.docListening) return;
      if (typeof document === 'undefined' || !document || typeof document.addEventListener !== 'function') return;
      state.docListening = true;
      state.onVisibilityChange = onVisibilityChange;
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    function unbindVisibility() {
      if (!state.docListening) return;
      if (typeof document !== 'undefined' && document && typeof document.removeEventListener === 'function') {
        document.removeEventListener('visibilitychange', state.onVisibilityChange);
      }
      state.docListening = false;
      state.onVisibilityChange = null;
    }
    function bindWindow() {
      if (!state.listening && typeof window !== 'undefined' && window && typeof window.addEventListener === 'function') {
        state.listening = true;
        state.onOffline = goOffline;
        state.onOnline = goOnline;
        window.addEventListener('offline', goOffline);
        window.addEventListener('online', goOnline);
      }
      bindVisibility();
    }
    function unbindWindow() {
      if (state.listening) {
        if (typeof window !== 'undefined' && window && typeof window.removeEventListener === 'function') {
          window.removeEventListener('offline', state.onOffline);
          window.removeEventListener('online', state.onOnline);
        }
        state.listening = false;
        state.onOffline = null;
        state.onOnline = null;
      }
      unbindVisibility();
    }
    function startMonitor() {
      ensureQuotaStyles();
      state.online = !(typeof navigator !== 'undefined' && navigator && navigator.onLine === false);
      state.monitor = true;
      bindWindow();
      void pollState();
      return stopMonitor;
    }
    function stopMonitor() {
      removeQuotaStyles();
      state.monitor = false;
      clearTimer();
      unbindWindow();
      abortInFlight();
      state.claiming = false;
      state.claimSignature = null;
      state.claimedSignature = null;
    }
    function reset() {
      stopMonitor();
      state.generation += 1;
      state.authEpoch += 1;
      state.snapshotSeq = 0;
      state.refreshToken = 0;
      state.authToken = 0;
      state.authPending = null;
      state.snapshot = null;
      state.health = null;
      state.alerts = [];
      state.dismissed.clear();
      state.dismissedDay = null;
      state.error = null;
      state.claiming = false;
      state.claimToken += 1;
      state.claimSignature = null;
      state.claimedSignature = null;
      state.online = true;
      state.panelMode = null;
      state.timer = null;
      state.pollAbort = null;
      state.pollToken = 0;
      state.claimAbort = null;
      state.refreshAbort = null;
      state.authAbort = null;
      state.refreshing = false;
      state.listening = false;
      state.onOffline = null;
      state.onOnline = null;
      state.docListening = false;
      state.onVisibilityChange = null;
      listeners.clear();
      emit();
    }
    function setNow(now) {
      if (typeof now === 'function') state.now = now;
      else if (typeof now === 'number' && Number.isFinite(now)) state.now = function () { return now };
    }

    // A claim is an old response until proven otherwise: the alert is rendered only if the
    // CURRENT trusted snapshot still says the same source is red with the same gap/free amounts.
    // A red budget is arithmetically consistent when free <= 0 and gap === -free. In particular
    // 0.00 free / 0.00 gap is a real red breach (the safety line itself), not "no alert".
    function isConsistentRedBudget(budget) {
      if (!budget || typeof budget !== 'object') return false;
      if (budget.level !== 'red') return false;
      if (typeof budget.gapCents !== 'number' || !Number.isFinite(budget.gapCents) || budget.gapCents < 0) return false;
      if (typeof budget.freeCents !== 'number' || !Number.isFinite(budget.freeCents) || budget.freeCents > 0) return false;
      return budget.gapCents === -budget.freeCents;
    }
    function redAlertSignature(hostState) {
      if (!hostState || typeof hostState !== 'object' || !Array.isArray(hostState.sources)) return '';
      const parts = [];
      hostState.sources.forEach(function (source) {
        if (!source || typeof source.id !== 'string' || !source.id || source.authorized !== true) return;
        const budget = source.budget;
        if (!isConsistentRedBudget(budget)) return;
        if (typeof budget.currency !== 'string' || !budget.currency) return;
        parts.push([source.id, budget.gapCents, budget.freeCents, budget.currency].join(':'));
      });
      parts.sort();
      if (parts.length === 0) return '';
      return String(hostState.today || '') + '|' + parts.join('|');
    }
    function validAlert(alert, responseToday, hostState) {
      if (!alert || typeof alert !== 'object') return false;
      if (state.alertsEnabled === false) return false;
      if (!hostState || typeof hostState !== 'object' || hostState.alertsEnabled === false) return false;
      if (!Array.isArray(hostState.sources)) return false;
      if (alert.level !== 'red') return false;
      if (typeof alert.sourceId !== 'string' || !alert.sourceId) return false;
      if (typeof alert.today !== 'string' || !alert.today) return false;
      if (alert.today !== responseToday) return false;
      if (!hostState || hostState.today !== alert.today) return false;
      if (typeof alert.period !== 'string' || alert.period !== alert.today.slice(0, 7)) return false;
      if (typeof alert.gapCents !== 'number' || !Number.isFinite(alert.gapCents)) return false;
      if (typeof alert.freeCents !== 'number' || !Number.isFinite(alert.freeCents)) return false;
      const source = hostState.sources.find(function (s) { return s && s.id === alert.sourceId });
      if (!source || source.authorized !== true) return false;
      if (validateBudget(hostState, source, getNow()) === null) return false;
      const budget = source.budget;
      if (!isConsistentRedBudget(budget)) return false;
      if (typeof budget.gapCents !== 'number' || !Number.isFinite(budget.gapCents)) return false;
      if (typeof budget.freeCents !== 'number' || !Number.isFinite(budget.freeCents)) return false;
      // Amounts in a late claim response must match the current budget; the overlay also renders
      // from the current budget, never from stale claim fields.
      if (alert.gapCents !== budget.gapCents) return false;
      if (alert.freeCents !== budget.freeCents) return false;
      if (typeof alert.currency !== 'string' || !alert.currency) return false;
      if (typeof budget.currency !== 'string' || !budget.currency) return false;
      if (alert.currency !== budget.currency) return false;
      return true;
    }
    function alertKey(alert) {
      return [alert.sourceId, alert.today, alert.period, alert.level, alert.reason, alert.gapCents].join('|');
    }
    function doClaim(gen) {
      if (gen !== state.generation) return Promise.resolve();
      const host = state.snapshot;
      if (!host || host.ok !== true || host.trusted !== true || host.phase !== 'active') return Promise.resolve();
      if (state.alertsEnabled === false || host.alertsEnabled === false) return Promise.resolve();
      // Background tabs still refresh their snapshot but never consume alerts; only a proven
      // visible document may POST /alerts/claim. Hidden/undeclared is neither unknown nor recovery.
      if (!isDocumentVisible()) return Promise.resolve();
      if (state.claiming) return Promise.resolve();
      const signature = redAlertSignature(host);
      if (!signature) return Promise.resolve();
      if (state.claimedSignature === signature) return Promise.resolve();
      state.claiming = true;
      state.claimSignature = signature;
      state.claimedSignature = signature;
      const token = ++state.claimToken;
      emit();
      let claimCtrl = null;
      try { if (typeof AbortController === 'function') claimCtrl = new AbortController() } catch (_) { claimCtrl = null }
      state.claimAbort = claimCtrl;
      return fetch(API + '/alerts/claim', {
        method: 'POST',
        headers: { 'content-type': 'application/json', [PLUGIN_HEADER]: PLUGIN_VALUE },
        body: '{}',
        signal: claimCtrl ? claimCtrl.signal : undefined,
      }).then(function (res) { return res.json().catch(function () { return null }).then(function (json) { return { res: res, json: json } }) }).then(function (out) {
        if (gen !== state.generation) return;
        if (state.claimToken !== token) return;
        if (!out.res.ok || !out.json || out.json.ok !== true) {
          state.error = (out.json && out.json.error && out.json.error.code) || 'claim-failed';
          if (state.claimedSignature === signature) state.claimedSignature = null;
          return;
        }
        const hostState = state.snapshot;
        if (!hostState || hostState.trusted !== true || hostState.ok !== true) return;
        // Re-check alertsEnabled at the moment the claim lands: a refresh/poll may have disabled alerts while this claim was in flight.
        if (state.alertsEnabled === false || hostState.alertsEnabled === false) return;
        const today = typeof out.json.today === 'string' ? out.json.today : hostState.today;
        const incoming = Array.isArray(out.json.alerts) ? out.json.alerts : [];
        const producedAt = getNow();
        if (!Number.isFinite(producedAt)) return;
        const fresh = [];
        incoming.forEach(function (alert) {
          if (!validAlert(alert, today, hostState)) return;
          const key = alertKey(alert);
          if (state.dismissed.has(key) && state.dismissed.get(key) === alert.today) return;
          fresh.push(alert);
        });
        if (fresh.length === 0) {
          // An empty/mismatched/dismissed claim response is not proof that the red interval has
          // been consumed for this client; allow a later poll to claim again.
          if (state.claimedSignature === signature) state.claimedSignature = null;
          return;
        }
        const merged = state.alerts.slice();
        const seen = new Set(merged.map(alertKey));
        fresh.forEach(function (alert) {
          const key = alertKey(alert);
          if (!seen.has(key)) { seen.add(key); merged.push(alert) }
        });
        state.alerts = merged;
        emit();
      }).catch(function () {
        /* claim failure never shows stale or made-up alerts */
        if (gen === state.generation && state.claimToken === token && state.claimedSignature === signature) state.claimedSignature = null;
      }).then(function () {
        if (gen === state.generation && state.claimToken === token) {
          state.claiming = false;
          if (state.claimAbort === claimCtrl) state.claimAbort = null;
          emit();
        }
      });
    }

    function acceptHostState(host) {
      // Every accepted host state advances the snapshot sequence. Polls capture the sequence at
      // issue time and are accepted only if no newer read or strong completion happened since.
      state.snapshotSeq += 1;
      state.health = null;
      if (!host || typeof host !== 'object' || host.ok !== true || host.trusted !== true || host.phase !== 'active') {
        state.snapshot = null;
        state.alerts = [];
        clearTimer();
        state.error = 'untrusted';
        invalidateClaims();
        invalidateAuth();
        emit();
        return false;
      }
      state.snapshot = host;
      state.error = null;
      state.alertsEnabled = host.alertsEnabled !== false;
      if (state.dismissedDay !== host.today) {
        state.dismissed.clear();
        state.dismissedDay = host.today;
      }
      // A dismissed alert stays suppressed across unknown/stale/offline/revoked observations.
      // Only THIS accepted, trusted, fresh snapshot proving the same source recovered to a
      // usable non-stale trustworthy green/yellow budget clears that source's dismissed entries.
      validEntries(host, getNow()).forEach(function (entry) {
        if (entry.budget.level !== 'green' && entry.budget.level !== 'yellow') return;
        const prefix = entry.source.id + '|';
        Array.from(state.dismissed.keys()).forEach(function (key) {
          if (key.indexOf(prefix) === 0) state.dismissed.delete(key);
        });
      });
      if (host.alertsEnabled === false) {
        state.alerts = [];
        invalidateClaims();
      } else {
        const nextSignature = redAlertSignature(host);
        if (state.claiming && state.claimSignature !== nextSignature) {
          // The red set moved on (for example the source recovered to green): void the in-flight
          // claim so its late response/finally can neither land an old gap nor clear the new claim.
          invalidateClaims();
        }
        if (!state.claiming && state.claimedSignature !== null && state.claimedSignature !== nextSignature) {
          // Leaving a red interval (or moving to a different red amount) ends the dedupe window;
          // only the same still-current red interval suppresses repeated visible claims.
          state.claimedSignature = null;
        }
        state.alerts = state.alerts.filter(function (alert) {
          return alert && alert.today === host.today && !state.dismissed.has(alertKey(alert)) && validAlert(alert, host.today, host);
        });
      }
      scheduleNext(host);
      emit();
      if (host.alertsEnabled !== false) void doClaim(state.generation);
      return true;
    }

    function hostErrorCode(json) {
      const raw = json && typeof json === 'object' ? json.error : undefined;
      if (typeof raw === 'string') return safeHealthCode(raw);
      if (raw && typeof raw === 'object') return safeHealthCode(raw.code);
      return null;
    }
    function failStateRead(code) {
      state.snapshot = null;
      state.health = null;
      state.alerts = [];
      clearTimer();
      state.snapshotSeq += 1;
      invalidateClaims();
      invalidateAuth();
      state.error = code || 'state-failed';
      emit();
    }
    function pollState() {
      if (state.online === false) return Promise.resolve(getSnapshot());
      const gen = state.generation;
      const token = ++state.pollToken;
      const seq = ++state.snapshotSeq;
      if (state.pollAbort) { try { state.pollAbort.abort() } catch (_) { /* ignore */ } }
      let ctrl = null;
      try { if (typeof AbortController === 'function') ctrl = new AbortController() } catch (_) { ctrl = null }
      const owner = ctrl || {};
      state.pollAbort = owner;
      const signal = ctrl ? ctrl.signal : undefined;
      const request = fetch(API + '/state', {
        method: 'GET',
        headers: { [PLUGIN_HEADER]: PLUGIN_VALUE },
        cache: 'no-store',
        signal: signal,
      });
      return request.then(function (res) {
        return res.json().catch(function () { return null }).then(function (json) { return { res: res, json: json } });
      }).then(function (out) {
        if (gen !== state.generation || token !== state.pollToken || seq !== state.snapshotSeq) return getSnapshot();
        const res = out.res;
        const json = out.json;
        if (!res.ok) {
          const status = Number.isFinite(res.status) && res.status >= 100 && res.status <= 599 ? res.status : null;
          failStateRead(hostErrorCode(json) || (status ? 'http-' + status : 'state-failed'));
          return getSnapshot();
        }
        if (!json || typeof json !== 'object') {
          failStateRead('invalid-json');
          return getSnapshot();
        }
        const host = json.state && typeof json.state === 'object' && typeof json.state.phase === 'string' ? json.state : json;
        rememberPanelMode(host);
        const health = parseUnavailableHealth(host);
        if (health) {
          acceptUnavailableHealth(health);
          return getSnapshot();
        }
        if (json.ok === false) {
          failStateRead(hostErrorCode(json) || 'state-failed');
          return getSnapshot();
        }
        acceptHostState(host);
        return getSnapshot();
      }).catch(function (err) {
        if (gen !== state.generation || token !== state.pollToken || seq !== state.snapshotSeq) return getSnapshot();
        if (err && err.name === 'AbortError') return getSnapshot();
        failStateRead('network');
        return getSnapshot();
      }).then(function (value) {
        if (state.pollAbort === owner) state.pollAbort = null;
        return value;
      });
    }

    function refreshNow(reason) {
      const gen = state.generation;
      const host = state.snapshot;
      if (state.online === false || !host || host.ok !== true || host.trusted !== true || host.phase !== 'active') {
        return Promise.resolve({ ok: false, error: { code: 'no-trusted-state' } });
      }
      if (state.refreshing) return Promise.resolve({ ok: false, error: { code: 'busy' } });
      state.refreshing = true;
      const token = ++state.refreshToken;
      // A refresh is a strong read: starting it and completing it (success or failure) advance the
      // snapshot sequence, rejecting every poll issued before that barrier.
      state.snapshotSeq += 1;
      let refreshCtrl = null;
      try { if (typeof AbortController === 'function') refreshCtrl = new AbortController() } catch (_) { refreshCtrl = null }
      state.refreshAbort = refreshCtrl;
      return fetch(API + '/refresh', {
        method: 'POST',
        headers: { 'content-type': 'application/json', [PLUGIN_HEADER]: PLUGIN_VALUE },
        body: JSON.stringify({ reason: reason || 'manual' }),
        signal: refreshCtrl ? refreshCtrl.signal : undefined,
      }).then(function (res) {
        return res.json().catch(function () { return null }).then(function (json) { return { res: res, json: json } });
      }).then(function (out) {
        if (gen !== state.generation || state.refreshToken !== token) return { ok: false, error: { code: 'stale-response' } };
        if (!out.res.ok || !out.json || out.json.ok !== true) {
          const raw = out.json && out.json.error;
          const code = typeof raw === 'string' ? raw : (raw && raw.code) || 'refresh-failed';
          // Knowing the fresh state failed: drop the old snapshot/display instead of presenting stale numbers.
          state.snapshot = null;
          state.health = null;
          state.alerts = [];
          state.error = code;
          clearTimer();
          state.snapshotSeq += 1;
          invalidateClaims();
          invalidateAuth();
          emit();
          return { ok: false, error: (raw && typeof raw === 'object') ? raw : { code: code } };
        }
        const next = out.json.state;
        if (!acceptHostState(next)) {
          return { ok: false, error: { code: 'untrusted' } };
        }
        return { ok: true, result: out.json.result, state: state.snapshot };
      }).catch(function (err) {
        if (gen !== state.generation || state.refreshToken !== token) return { ok: false, error: { code: 'stale-response' } };
        const aborted = err && err.name === 'AbortError';
        state.snapshot = null;
        state.health = null;
        state.alerts = [];
        state.error = aborted ? 'aborted' : 'network';
        clearTimer();
        state.snapshotSeq += 1;
        invalidateClaims();
        invalidateAuth();
        emit();
        return { ok: false, error: { code: aborted ? 'aborted' : 'network', message: String(err && err.message ? err.message : err) } };
      }).then(function (result) {
        if (state.refreshToken === token) {
          if (state.refreshAbort === refreshCtrl) state.refreshAbort = null;
          state.refreshing = false;
        }
        return result;
      });
    }

    // Explicit overview retry for the unavailable/error placeholder. It re-reads GET /state
    // (never posts /refresh without a trusted active snapshot) and keeps the existing timers.
    function retryQuotaRead() {
      if (state.online === false) return Promise.resolve(getSnapshot());
      return pollState();
    }

    function dismissAlert(alert) {
      if (!alert) return;
      const key = alertKey(alert);
      state.dismissed.set(key, alert.today);
      state.alerts = state.alerts.filter(function (a) { return alertKey(a) !== key });
      emit();
    }

    // Explicit re-read requested from the authorization dialog. It is a real GET /state that
    // participates in the snapshot sequence: a successful read supersedes older polls, while a
    // failed read leaves the frozen dialog/digest untouched so the user can retry deliberately.
    function rereadStateForAuth() {
      if (state.online === false) return Promise.resolve({ ok: false, code: 'offline' });
      const gen = state.generation;
      const token = ++state.pollToken;
      const seq = ++state.snapshotSeq;
      if (state.pollAbort && typeof state.pollAbort.abort === 'function') {
        try { state.pollAbort.abort() } catch (_) { /* ignore */ }
      }
      let ctrl = null;
      try { if (typeof AbortController === 'function') ctrl = new AbortController() } catch (_) { ctrl = null }
      const owner = ctrl || {};
      state.pollAbort = owner;
      return fetch(API + '/state', {
        method: 'GET',
        headers: { [PLUGIN_HEADER]: PLUGIN_VALUE },
        cache: 'no-store',
        signal: ctrl ? ctrl.signal : undefined,
      }).then(function (res) {
        return res.json().catch(function () { return null }).then(function (json) { return { res: res, json: json } });
      }).then(function (out) {
        if (gen !== state.generation || token !== state.pollToken || seq !== state.snapshotSeq) return { ok: false, code: 'stale-response' };
        if (!out.res.ok || !out.json || out.json.ok === false) {
          const code = (out.json && out.json.error && out.json.error.code) || 'state-failed';
          failRereadClosed(code);
          return { ok: false, code: code };
        }
        const host = out.json.state && typeof out.json.state === 'object' && typeof out.json.state.phase === 'string' ? out.json.state : out.json;
        if (!host || typeof host !== 'object' || host.ok !== true || host.trusted !== true || host.phase !== 'active') {
          failRereadClosed('untrusted');
          return { ok: false, code: 'untrusted' };
        }
        if (!acceptHostState(host)) return { ok: false, code: 'untrusted' };
        return { ok: true, state: state.snapshot };
      }).catch(function (err) {
        if (gen !== state.generation || token !== state.pollToken || seq !== state.snapshotSeq) return { ok: false, code: 'stale-response' };
        const aborted = err && err.name === 'AbortError';
        const code = aborted ? 'aborted' : 'network';
        failRereadClosed(code);
        return { ok: false, code: code, message: String(err && err.message ? err.message : err) };
      }).then(function (result) {
        if (state.pollAbort === owner) state.pollAbort = null;
        return result;
      });
    }
    // A failed explicit re-read is treated like any other failed state read: old numbers, rows and
    // alerts are dropped and in-flight claims are voided. The authorization epoch is deliberately
    // NOT advanced so the frozen confirmation stays visible for a deliberate retry.
    function failRereadClosed(code) {
      state.snapshot = null;
      state.health = null;
      state.alerts = [];
      clearTimer();
      state.snapshotSeq += 1;
      invalidateClaims();
      state.error = code || 'state-failed';
      emit();
    }

    // ------------------------------------------------------------------ settings view
    function formFromSettings(settings) {
      const s = settings && typeof settings === 'object' ? settings : {};
      return {
        monthlyBudget: centsToYuanInput(s.monthlyBudgetCents),
        dailyGuarantee: centsToYuanInput(s.dailyGuaranteeCents),
        yellowBuffer: centsToYuanInput(s.yellowBufferCents),
        personalLimit: s.personalLimitCents === null || s.personalLimitCents === undefined ? '' : centsToYuanInput(s.personalLimitCents),
        guaranteeModels: Array.isArray(s.guaranteeModels) ? s.guaranteeModels.join('\n') : '',
        sessionPanelMode: validPanelMode(s.sessionPanelMode) || 'compact',
        showComposer: s.showComposer !== false,
        alertsEnabled: s.alertsEnabled !== false,
      };
    }
    function parseForm(form) {
      const errors = [];
      function money(label, raw, allowEmpty) {
        const text = String(raw == null ? '' : raw).trim();
        if (allowEmpty && text === '') return null;
        const cents = yuanToCents(text);
        if (cents === null) { errors.push(label + ' 金额格式无效（最多两位小数）'); return null }
        return cents;
      }
      const out = {
        monthlyBudgetCents: money('月预算', form.monthlyBudget, false),
        dailyGuaranteeCents: money('当日保底', form.dailyGuarantee, false),
        yellowBufferCents: money('黄色缓冲', form.yellowBuffer, false),
        personalLimitCents: money('个人上限', form.personalLimit, true),
        guaranteeModels: parseModelsText(form.guaranteeModels),
        sessionPanelMode: validPanelMode(form.sessionPanelMode) || 'compact',
        showComposer: form.showComposer === true,
        alertsEnabled: form.alertsEnabled === true,
      };
      if (out.monthlyBudgetCents !== null && out.monthlyBudgetCents <= 0) errors.push('月预算必须大于 0');
      if (out.personalLimitCents !== null && out.personalLimitCents <= 0) errors.push('个人上限必须大于 0 或留空');
      if (!validPanelMode(form.sessionPanelMode)) errors.push('会话面板显示方式无效');
      return { value: out, errors: errors };
    }
    function buildPatch(form, baseForm) {
      const next = parseForm(form);
      if (next.errors.length > 0) return { patch: null, errors: next.errors };
      const base = parseForm(baseForm);
      const patch = {};
      const k = next.value;
      const b = base.value;
      ['monthlyBudgetCents', 'dailyGuaranteeCents', 'yellowBufferCents', 'personalLimitCents'].forEach(function (key) {
        if (k[key] !== b[key]) patch[key] = k[key];
      });
      if (JSON.stringify(k.guaranteeModels) !== JSON.stringify(b.guaranteeModels)) patch.guaranteeModels = k.guaranteeModels;
      ['sessionPanelMode', 'showComposer', 'alertsEnabled'].forEach(function (key) {
        if (k[key] !== b[key]) patch[key] = k[key];
      });
      return { patch: patch, errors: [] };
    }
    function requestErrorText(error, fallback) {
      if (error && typeof error === 'object') {
        const code = error.code ? '[' + error.code + '] ' : '';
        let msg = error.message || '';
        if (error.code === 'revision-conflict') {
          msg = msg || '配置修订已被其他窗口更新，当前草稿未保存；请重新加载后再保存。';
          if (error.currentRevision) msg += '（当前修订 ' + error.currentRevision + '）';
        }
        return code + (msg || fallback || '保存失败');
      }
      return fallback || '保存失败';
    }

    function QuotaSettingsSection() {
      const envPair = React.useState(null);
      const env = envPair[0];
      const setEnv = envPair[1];
      const formPair = React.useState(null);
      const form = formPair[0];
      const setForm = formPair[1];
      const basePair = React.useState(null);
      const baseForm = basePair[0];
      const setBaseForm = basePair[1];
      const statusPair = React.useState({ busy: false, error: '', notice: '', refreshRequired: false });
      const status = statusPair[0];
      const setStatus = statusPair[1];
      const snap = useQuotaSnapshot();
      const authConfirmPair = React.useState(null);
      const authConfirm = authConfirmPair[0];
      const setAuthConfirm = authConfirmPair[1];
      const authStatusPair = React.useState({ busy: false, error: '', notice: '', needsReconfirm: false });
      const authStatus = authStatusPair[0];
      const setAuthStatus = authStatusPair[1];

      const load = React.useCallback(function (manual) {
        setStatus(function (s) { return Object.assign({}, s, { busy: true, error: '', notice: '' }) });
        return fetch(SETTINGS_API + '?id=' + FEATURE_ID, { method: 'GET', cache: 'no-store' }).then(function (res) {
          return res.json().catch(function () { return null }).then(function (json) { return { res: res, json: json } });
        }).then(function (out) {
          if (!out.res.ok || !out.json || out.json.ok !== true) {
            const err = out.json && out.json.error ? out.json.error : { code: 'load-failed', message: 'HTTP ' + out.res.status };
            setStatus(function (s) { return Object.assign({}, s, { busy: false, error: requestErrorText(err, '读取配置失败'), notice: '' }) });
            return;
          }
          const value = out.json.value || {};
          const nextForm = formFromSettings(value.settings);
          setEnv(value);
          setForm(nextForm);
          setBaseForm(Object.assign({}, nextForm));
          setStatus(function (s) {
            return Object.assign({}, s, { busy: false, error: '', notice: manual ? '已重新载入已保存的配置' : '', refreshRequired: value.refreshRequired === true });
          });
        }).catch(function (err) {
          setStatus(function (s) { return Object.assign({}, s, { busy: false, error: requestErrorText({ code: 'network', message: String(err && err.message ? err.message : err) }, '读取配置失败'), notice: '' }) });
        });
      }, []);
      React.useEffect(function () { void load(false) }, [load]);

      function updateField(name, value) {
        setForm(function (prev) { return Object.assign({}, prev, { [name]: value }) });
      }

      function postAction(action, body, successNotice) {
        if (status.busy || !env) return Promise.resolve();
        setStatus(function (s) { return Object.assign({}, s, { busy: true, error: '', notice: '' }) });
        return fetch(SETTINGS_API, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(Object.assign({ id: FEATURE_ID, action: action }, body)),
        }).then(function (res) {
          return res.json().catch(function () { return null }).then(function (json) { return { res: res, json: json } });
        }).then(function (out) {
          if (!out.res.ok || !out.json || out.json.ok !== true) {
            const err = out.json && out.json.error ? out.json.error : { code: 'write-failed', message: 'HTTP ' + out.res.status };
            // Conflict: keep the user's draft, the old baseline, and the error; never retry or reload automatically.
            setStatus(function (s) { return Object.assign({}, s, { busy: false, error: requestErrorText(err), notice: '' }) });
            return;
          }
          const value = out.json.value || {};
          const nextForm = formFromSettings(value.settings);
          const refreshRequired = value.refreshRequired === true;
          setEnv(value);
          setForm(nextForm);
          setBaseForm(Object.assign({}, nextForm));
          setStatus(function (s) {
            return Object.assign({}, s, { busy: false, error: '', notice: successNotice + (refreshRequired ? '（已生效，界面建议刷新）' : ''), refreshRequired: refreshRequired });
          });
        }).catch(function (err) {
          setStatus(function (s) { return Object.assign({}, s, { busy: false, error: requestErrorText({ code: 'network', message: String(err && err.message ? err.message : err) }), notice: '' }) });
        });
      }

      function save() {
        if (status.busy || !form || !baseForm || !env) return Promise.resolve();
        const built = buildPatch(form, baseForm);
        if (built.errors && built.errors.length > 0) {
          setStatus(function (s) { return Object.assign({}, s, { error: built.errors.join('；'), notice: '' }) });
          return Promise.resolve();
        }
        if (!built.patch || Object.keys(built.patch).length === 0) {
          setStatus(function (s) { return Object.assign({}, s, { error: '', notice: '没有未保存的修改' }) });
          return Promise.resolve();
        }
        return postAction('update', { patch: built.patch, expectedRevision: env.revision }, '已保存');
      }
      function resetAll() {
        if (status.busy || !env) return Promise.resolve();
        return postAction('reset', { expectedRevision: env.revision }, '已恢复默认配置');
      }
      function reload() {
        if (status.busy) return Promise.resolve();
        return load(true);
      }

      function openAuthorize(sourceId) {
        if (authBusyNow()) return;
        const host = state.snapshot;
        if (state.online === false || !host || host.ok !== true || host.trusted !== true || host.phase !== 'active') return;
        const src = Array.isArray(host.sources) ? host.sources.find(function (x) { return x && x.id === sourceId }) : null;
        if (!src || src.authorized === true) return;
        const digest = typeof src.bindingDigest === 'string' ? src.bindingDigest : '';
        if (!BINDING_DIGEST_PATTERN.test(digest)) {
          setAuthStatus({ busy: false, error: '[binding-digest-unavailable] 当前来源缺少可确认的声明摘要', notice: '', needsReconfirm: false });
          return;
        }
        // Freeze exactly what the user is looking at now: source, label, digest and the auth epoch.
        setAuthConfirm({ sourceId: sourceId, label: String(src.label || sourceId), bindingDigest: digest, epoch: state.authEpoch });
        setAuthStatus({ busy: false, error: '', notice: '', needsReconfirm: false });
      }
      function closeAuthDialog() {
        if (authBusyNow()) return;
        setAuthConfirm(null);
        setAuthStatus({ busy: false, error: '', notice: '', needsReconfirm: false });
      }
      function confirmAuthorize(conf) {
        if (!conf || authBusyNow()) return Promise.resolve();
        if (conf.epoch !== state.authEpoch || state.online === false) return Promise.resolve();
        const gen = state.generation;
        let ctrl = null;
        try { if (typeof AbortController === 'function') ctrl = new AbortController() } catch (_) { ctrl = null }
        state.authAbort = ctrl;
        const op = beginAuthOp();
        setAuthStatus({ busy: true, error: '', notice: '', needsReconfirm: false });
        return fetch(API + '/authorize', {
          method: 'POST',
          headers: { 'content-type': 'application/json', [PLUGIN_HEADER]: PLUGIN_VALUE },
          body: JSON.stringify({ sourceId: conf.sourceId, expectedBinding: conf.bindingDigest }),
          signal: ctrl ? ctrl.signal : undefined,
        }).then(function (res) {
          return res.json().catch(function () { return null }).then(function (json) { return { res: res, json: json } });
        }).then(function (out) {
          if (!isCurrentAuthOp(op) || gen !== state.generation || conf.epoch !== state.authEpoch) return;
          if (!out.res.ok || !out.json || out.json.ok !== true) {
            const raw = out.json && out.json.error;
            const code = typeof raw === 'string' ? raw : (raw && raw.code) || 'authorization-failed';
            const needsReconfirm = code === 'binding-mismatch' || code === 'expected-binding-required';
            const message = needsReconfirm
              ? '[binding-mismatch] 数据源声明已变化，原确认未生效；请重新读取摘要并再次确认。'
              : '[' + code + '] 授权失败，请稍后重试。';
            // Never substitute the background digest or retry automatically: the user must reconfirm explicitly.
            setAuthStatus({ busy: false, error: message, notice: '', needsReconfirm: needsReconfirm });
            return;
          }
          const accepted = acceptHostState(out.json.state);
          if (!accepted) {
            setAuthConfirm(null);
            setAuthStatus({ busy: false, error: '[untrusted] 授权回包状态不可信，已清空显示。', notice: '', needsReconfirm: false });
            return;
          }
          setAuthConfirm(null);
          setAuthStatus({ busy: false, error: '', notice: '授权成功，已刷新数据源状态。', needsReconfirm: false });
        }).catch(function (err) {
          if (!isCurrentAuthOp(op) || gen !== state.generation || conf.epoch !== state.authEpoch) return;
          if (err && err.name === 'AbortError') return;
          setAuthStatus({ busy: false, error: '[network] 授权请求失败：' + String(err && err.message ? err.message : err), notice: '', needsReconfirm: false });
        }).then(function () {
          if (state.authAbort === ctrl) state.authAbort = null;
          endAuthOp(op);
        });
      }
      function revokeSource(sourceId) {
        if (authBusyNow() || state.online === false) return Promise.resolve();
        const gen = state.generation;
        const epoch = state.authEpoch;
        let ctrl = null;
        try { if (typeof AbortController === 'function') ctrl = new AbortController() } catch (_) { ctrl = null }
        state.authAbort = ctrl;
        const op = beginAuthOp();
        setAuthStatus({ busy: true, error: '', notice: '', needsReconfirm: false });
        return fetch(API + '/revoke', {
          method: 'POST',
          headers: { 'content-type': 'application/json', [PLUGIN_HEADER]: PLUGIN_VALUE },
          body: JSON.stringify({ sourceId: sourceId }),
          signal: ctrl ? ctrl.signal : undefined,
        }).then(function (res) {
          return res.json().catch(function () { return null }).then(function (json) { return { res: res, json: json } });
        }).then(function (out) {
          if (!isCurrentAuthOp(op) || gen !== state.generation || epoch !== state.authEpoch) return;
          if (!out.res.ok || !out.json || out.json.ok !== true) {
            const raw = out.json && out.json.error;
            const code = typeof raw === 'string' ? raw : (raw && raw.code) || 'revoke-failed';
            setAuthStatus({ busy: false, error: '[' + code + '] 撤销授权失败，请稍后重试。', notice: '', needsReconfirm: false });
            return;
          }
          setAuthConfirm(null);
          if (acceptHostState(out.json.state)) {
            setAuthStatus({ busy: false, error: '', notice: '已撤销授权，相关额度显示已清除。', needsReconfirm: false });
          } else {
            setAuthStatus({ busy: false, error: '', notice: '', needsReconfirm: false });
          }
        }).catch(function (err) {
          if (!isCurrentAuthOp(op) || gen !== state.generation || epoch !== state.authEpoch) return;
          if (err && err.name === 'AbortError') return;
          setAuthStatus({ busy: false, error: '[network] 撤销授权失败：' + String(err && err.message ? err.message : err), notice: '', needsReconfirm: false });
        }).then(function () {
          if (state.authAbort === ctrl) state.authAbort = null;
          endAuthOp(op);
        });
      }
      function rereadForAuth(conf) {
        if (!conf || authBusyNow() || state.online === false) return Promise.resolve();
        if (conf.epoch !== state.authEpoch) return Promise.resolve();
        const op = beginAuthOp();
        setAuthStatus({ busy: true, error: '', notice: '', needsReconfirm: true });
        return rereadStateForAuth().then(function (out) {
          if (!isCurrentAuthOp(op) || op.epoch !== state.authEpoch || op.gen !== state.generation) return;
          if (!out || out.ok !== true) {
            const code = (out && out.code) || 'state-failed';
            // Keep the frozen digest and the dialog; only an explicit retry may read again.
            setAuthStatus({ busy: false, error: '[' + code + '] 重新读取数据源状态失败，未更换当前摘要；请稍后重试。', notice: '', needsReconfirm: true });
            return;
          }
          const fresh = state.snapshot;
          const src = fresh && Array.isArray(fresh.sources) ? fresh.sources.find(function (x) { return x && x.id === conf.sourceId }) : null;
          if (!src) {
            setAuthStatus({ busy: false, error: '[source-not-found] 重新读取后未找到该数据源，未更换当前摘要。', notice: '', needsReconfirm: true });
            return;
          }
          if (src.authorized === true) {
            setAuthConfirm(null);
            setAuthStatus({ busy: false, error: '', notice: '数据源已授权，无需再次确认。', needsReconfirm: false });
            return;
          }
          const digest = typeof src.bindingDigest === 'string' ? src.bindingDigest : '';
          if (!BINDING_DIGEST_PATTERN.test(digest)) {
            setAuthStatus({ busy: false, error: '[binding-digest-unavailable] 重新读取后来源仍缺少可确认的声明摘要。', notice: '', needsReconfirm: true });
            return;
          }
          // Only a successful fresh read replaces what the user sees; they must still confirm explicitly.
          setAuthConfirm({ sourceId: conf.sourceId, label: String(src.label || conf.sourceId), bindingDigest: digest, epoch: state.authEpoch });
          setAuthStatus({ busy: false, error: '', notice: '', needsReconfirm: false });
        }).catch(function (err) {
          if (!isCurrentAuthOp(op) || op.epoch !== state.authEpoch || op.gen !== state.generation) return;
          setAuthStatus({ busy: false, error: '[network] 重新读取数据源状态失败，未更换当前摘要：' + String(err && err.message ? err.message : err), notice: '', needsReconfirm: true });
        }).then(function () {
          endAuthOp(op);
        });
      }

      const hostSnap = snap.state;
      const authBusy = authBusyNow();
      const snapshotTrusted = state.online !== false && !!hostSnap && hostSnap.ok === true && hostSnap.trusted === true && hostSnap.phase === 'active';
      // The frozen confirmation is independent from the live snapshot: a failed re-read clears
      // the snapshot but must keep the frozen basis and error visible until an explicit retry.
      const activeConf = authConfirm && authConfirm.epoch === state.authEpoch ? authConfirm : null;
      const authSources = snapshotTrusted && Array.isArray(hostSnap.sources)
        ? hostSnap.sources.filter(function (s) { return s && typeof s.id === 'string' && s.id })
        : [];

      const budgetEntries = validEntries(hostSnap, getNow());
      const authorizedSources = authSources.filter(function (s) { return s.authorized === true });
      // Host-reported healthy unavailability is kept apart from trusted budgets. It is only used
      // for the empty overview placeholder; every other surface still requires a trusted snapshot.
      const unavailableHealth = !hostSnap && state.online !== false ? (snap.health || null) : null;
      const readErrorCode = safeHealthCode(state.error) || safeHealthCode(snap.error) || 'state-failed';
      let overviewTone = 'idle';
      let overviewState = 'loading';
      let overviewText = '正在读取额度';
      let overviewDetail = '';
      let overviewReason = null;
      if (state.online === false) {
        overviewState = 'offline';
        overviewText = '已离线 · 暂停查询';
        overviewDetail = '恢复连接并取得新的可信快照后，额度与进度会重新显示。';
      } else if (unavailableHealth) {
        overviewState = 'unavailable';
        overviewReason = unavailableHealth.reason || unavailableHealth.gaps[0] || null;
        const copy = describeUnavailable(unavailableHealth);
        overviewText = copy.title;
        overviewDetail = copy.detail;
      } else if (!hostSnap && state.error === 'untrusted') {
        overviewState = 'untrusted';
        overviewText = '额度状态不可信';
        overviewDetail = '宿主返回的额度状态未通过可信校验，已隐藏所有金额与进度；可稍后重试读取。';
      } else if (!hostSnap && state.error) {
        overviewState = 'error';
        overviewReason = readErrorCode;
        overviewText = '额度读取失败';
        overviewDetail = '读取宿主额度状态失败（' + readErrorCode + '）。已隐藏所有金额与进度，请检查额度服务后重试。';
      } else if (!hostSnap) {
        overviewState = 'loading';
        overviewText = '正在读取额度';
        overviewDetail = '正在读取宿主返回的额度状态。';
      } else if (!snapshotTrusted) {
        overviewState = 'untrusted';
        overviewText = '额度状态不可信';
        overviewDetail = '宿主返回的额度状态未通过可信校验，已隐藏所有金额与进度；可稍后重试读取。';
      } else if (budgetEntries.some(function (entry) { return entry.budget.level === 'red' })) {
        overviewTone = 'red';
        overviewState = 'red';
        overviewText = '已触预警';
      } else if (budgetEntries.some(function (entry) { return entry.budget.level === 'yellow' })) {
        overviewTone = 'yellow';
        overviewState = 'yellow';
        overviewText = '接近安全线';
      } else if (budgetEntries.length > 0) {
        overviewTone = 'green';
        overviewState = 'green';
        overviewText = '额度充足';
      } else if (authSources.length === 0) {
        overviewState = 'unconfigured';
        overviewText = '尚未配置数据源';
      } else if (authorizedSources.length === 0) {
        overviewState = 'unauthorized';
        overviewText = '等待数据源授权';
      } else {
        overviewState = 'awaiting-budget';
        overviewText = '等待可信额度';
      }

      if (budgetEntries.length === 0 && !overviewDetail) {
        if (authSources.length === 0) {
          overviewDetail = '声明并配置额度数据源后，这里会显示可用额度与有效预算进度。';
        } else if (authorizedSources.length === 0) {
          overviewDetail = '核对下方数据源声明摘要并完成授权，随后会显示额度进度。';
        } else {
          overviewDetail = '收到新鲜、可信的预算快照后，这里会显示数字和进度；过期或不可信的数值不会展示。';
        }
      }

      const overviewHead = h('div', { key: 'head', className: 'dshq-overview-head' }, [
        h('div', { key: 'heading' }, [
          h('div', { key: 'eyebrow', className: 'dshq-eyebrow' }, '本月守护'),
          h('h3', { key: 'title', className: 'dshq-title' }, '额度概览'),
        ]),
        h('span', { key: 'status', className: 'dshq-badge' }, [
          h('span', { key: 'dot', className: 'dshq-badge-dot', 'aria-hidden': 'true' }),
          overviewText,
        ]),
      ]);
      let overviewBody;
      if (budgetEntries.length > 0) {
        overviewBody = h('div', { key: 'budgets', className: 'dshq-budget-list' }, budgetEntries.map(function (entry) {
          const s = entry.source;
          const b = entry.budget;
          const label = String(s.label || s.id);
          const ratio = formatRatio(b);
          const numericRatio = ratioNumber(b);
          const isRed = b.level === 'red';
          const mainAmount = isRed ? formatMoney(Math.abs(b.gapCents), b.currency) : formatMoney(b.freeCents, b.currency);
          const detail = isRed
            ? '可自由支配 ' + formatMoney(b.freeCents, b.currency) + ' · 安全线 ' + formatMoney(b.safetyLineCents, b.currency)
            : '安全线 ' + formatMoney(b.safetyLineCents, b.currency);
          return h('div', {
            key: s.id,
            className: 'dshq-budget-card dshq-tone-' + b.level,
            'data-quota-budget-card': s.id,
            'data-quota-level': b.level,
          }, [
            h('div', { key: 'head', className: 'dshq-budget-head' }, [
              h('span', { key: 'name', className: 'dshq-budget-name', title: label }, label),
              h('span', { key: 'tag', className: 'dshq-budget-tag' }, b.level === 'green' ? '正常' : b.level === 'yellow' ? '缓冲' : '预警'),
            ]),
            h('div', { key: 'main', className: 'dshq-budget-main' }, [
              h('span', { key: 'caption', className: 'dshq-budget-caption' }, isRed ? '当前缺口' : '可自由支配'),
              h('strong', { key: 'value', className: 'dshq-budget-value' }, mainAmount),
            ]),
            h('p', { key: 'status', className: 'dshq-budget-status' }, detail),
            h('div', {
              key: 'meter',
              className: 'dshq-meter',
              role: 'progressbar',
              'aria-label': label + ' 有效预算进度',
              'aria-valuemin': 0,
              'aria-valuemax': 100,
              'aria-valuenow': numericRatio === null ? undefined : numericRatio,
              'aria-valuetext': ratio,
            }, [
              h('span', { key: 'fill', className: 'dshq-meter-fill', style: { width: ratio === '—' ? '0%' : ratio } }),
            ]),
            h('div', { key: 'foot', className: 'dshq-meter-foot' }, [
              h('span', { key: 'label' }, '有效预算池'),
              h('span', { key: 'values' }, [h('strong', { key: 'ratio' }, ratio), ' 剩余 · 月预算 ' + formatMoney(b.monthlyBudgetCents, b.currency)]),
            ]),
          ]);
        }));
      } else {
        const emptyChildren = [
          h('span', { key: 'mark', className: 'dshq-empty-mark', 'aria-hidden': 'true' }),
          h('div', { key: 'copy' }, [
            h('p', { key: 'title', className: 'dshq-empty-title' }, overviewText),
            h('p', { key: 'detail', className: 'dshq-empty-copy' }, overviewDetail),
          ]),
        ];
        if (overviewState === 'unavailable' || overviewState === 'error' || overviewState === 'untrusted') {
          emptyChildren.push(h('div', { key: 'actions', className: 'dshq-empty-actions' }, [
            h('button', {
              key: 'retry',
              type: 'button',
              className: 'dshq-button dshq-button-secondary dshq-refresh dsh-quota-refresh',
              'data-quota-action': overviewState === 'unavailable' ? 'refresh-quota' : 'retry-quota',
              onClick: function () { void retryQuotaRead() },
            }, overviewState === 'unavailable' ? '刷新额度' : '重试读取'),
          ]));
        }
        overviewBody = h('div', { key: 'empty', className: 'dshq-empty' }, emptyChildren);
      }
      const overview = h('section', {
        key: 'overview',
        className: 'dshq-overview dshq-tone-' + overviewTone,
        'data-quota-overview': 'true',
        'data-quota-overview-state': overviewState,
        'data-quota-overview-reason': overviewReason || undefined,
      }, [overviewHead, overviewBody]);

      const children = [overview];
      if (!env || !form) {
        children.push(h('div', { key: 'loading', className: 'dshq-card dshq-loading', 'data-quota-loading': 'true' }, '读取配置…'));
      } else {
        const moneyFields = [
          { key: 'monthlyBudget', label: '月预算', hint: '每个自然月的可用总额', optional: false },
          { key: 'dailyGuarantee', label: '当日保底', hint: '每个工作日为 Flash 模型预留的金额', optional: false },
          { key: 'yellowBuffer', label: '黄色缓冲', hint: '进入缓冲区间时提醒，但仍可正常使用', optional: false },
          { key: 'personalLimit', label: '个人上限', hint: '个人额度上限；留空表示不设置', optional: true },
        ];
        const fields = moneyFields.map(function (f) {
          return h('label', { key: f.key, className: 'dshq-field' }, [
            h('span', { key: 'label', className: 'dshq-field-label' }, [
              f.label,
              f.optional ? h('span', { key: 'optional', className: 'dshq-field-optional' }, '可选') : null,
            ]),
            h('span', { key: 'box', className: 'dshq-input-box' }, [
              h('span', { key: 'currency', className: 'dshq-currency', 'aria-hidden': 'true' }, '¥'),
              h('input', {
                key: 'input',
                className: 'dshq-input dshq-input-money',
                'data-quota-field': f.key,
                type: 'text',
                inputMode: 'decimal',
                placeholder: f.key === 'personalLimit' ? '不设置' : '',
                'aria-label': f.label,
                value: form[f.key],
                onChange: function (e) { updateField(f.key, e.target.value) },
              }),
            ]),
            h('span', { key: 'hint', className: 'dshq-field-hint' }, f.hint),
          ]);
        });
        const modelField = h('div', { key: 'models', className: 'dshq-field dshq-field-block' }, [
          h('div', { key: 'head', className: 'dshq-field-head' }, [
            h('span', { key: 'label', className: 'dshq-field-label' }, '保底模型'),
            h('span', { key: 'hint', className: 'dshq-field-hint' }, '每行一个，也可用逗号分隔'),
          ]),
          h('textarea', {
            key: 'input',
            className: 'dshq-textarea',
            'data-quota-field': 'guaranteeModels',
            'aria-label': '保底模型',
            rows: 3,
            spellCheck: false,
            placeholder: '输入模型名称…',
            value: form.guaranteeModels,
            onChange: function (e) { updateField('guaranteeModels', e.target.value) },
          }),
        ]);
        const configHead = h('div', { key: 'head', className: 'dshq-card-head' }, [
          h('div', { key: 'cluster', className: 'dshq-heading-cluster' }, [
            h('span', { key: 'index', className: 'dshq-index' }, '01'),
            h('div', { key: 'copy' }, [
              h('h3', { key: 'title', className: 'dshq-card-title' }, '预算规则'),
              h('p', { key: 'desc', className: 'dshq-card-desc' }, '人民币元填写，保存后只写入本机额度配置。'),
            ]),
          ]),
          h('div', { key: 'meta', className: 'dshq-meta' }, [
            h('span', { key: 'source', className: 'dshq-meta-chip', 'data-quota-source': String(env.source || '') }, '配置来源：' + (env.source === 'file' ? '配置文件' : '默认值')),
            h('span', { key: 'revision', className: 'dshq-meta-chip', 'data-quota-revision': String(env.revision || '') }, '修订：' + String(env.revision || '')),
          ]),
        ]);
        const configCard = h('section', { key: 'config-card', className: 'dshq-card dshq-config-card' }, [
          configHead,
          h('div', { key: 'body', className: 'dshq-card-body' }, [
            h('div', { key: 'form', className: 'dshq-fields' }, fields),
            modelField,
          ]),
        ]);

        const toggleDefs = [
          { key: 'showComposer', title: '在输入框显示额度', desc: '匹配当前或上次使用的模型提供方，在输入框右侧显示摘要。' },
          { key: 'alertsEnabled', title: '启用额度预警提醒', desc: '进入预警区间时弹窗提醒；只提醒，不拦截，也不切换模型。' },
        ];
        const toggles = toggleDefs.map(function (f) {
          return h('label', { key: f.key, className: 'dshq-switch-row' }, [
            h('span', { key: 'copy', className: 'dshq-switch-copy' }, [
              h('span', { key: 'title', className: 'dshq-switch-title' }, f.title),
              h('span', { key: 'desc', className: 'dshq-switch-desc' }, f.desc),
            ]),
            h('span', { key: 'control', className: 'dshq-switch' }, [
              h('input', {
                key: 'input',
                'data-quota-field': f.key,
                type: 'checkbox',
                'aria-label': f.title,
                checked: form[f.key] === true,
                onChange: function (e) { updateField(f.key, e.target.checked === true) },
              }),
              h('span', { key: 'track', className: 'dshq-switch-track', 'aria-hidden': 'true' }),
            ]),
          ]);
        });
        const togglesCard = h('section', { key: 'toggles-card', className: 'dshq-card dshq-display-card' }, [
          h('div', { key: 'head', className: 'dshq-card-head' }, [
            h('div', { key: 'cluster', className: 'dshq-heading-cluster' }, [
              h('span', { key: 'index', className: 'dshq-index' }, '02'),
              h('div', { key: 'copy' }, [
                h('h3', { key: 'title', className: 'dshq-card-title' }, '显示与提醒'),
                h('p', { key: 'desc', className: 'dshq-card-desc' }, '控制会话面板里的额度显示方式与提醒开关。'),
              ]),
            ]),
          ]),
          h('div', { key: 'body', className: 'dshq-card-body' }, [
            h('label', { key: 'panel-mode', className: 'dshq-field dshq-select-field' }, [
              h('span', { key: 'label', className: 'dshq-field-label' }, '会话面板显示方式'),
              h('select', {
                key: 'select',
                className: 'dshq-select',
                'data-quota-field': 'sessionPanelMode',
                'aria-label': '会话面板显示方式',
                value: form.sessionPanelMode,
                onChange: function (e) { updateField('sessionPanelMode', e.target.value) },
              }, [
                h('option', { key: 'compact', value: 'compact' }, '简略 — 金额与剩余比例'),
                h('option', { key: 'detailed', value: 'detailed' }, '详细 — 进度、安全线与时间'),
                h('option', { key: 'hidden', value: 'hidden' }, '隐藏 — 不显示会话面板分区'),
              ]),
              h('span', { key: 'hint', className: 'dshq-field-hint' }, '在右侧会话面板中独立显示于共享任务下方。选择“隐藏”后，可随时回到此页重新开启。'),
            ]),
            h('div', { key: 'toggles', className: 'dshq-switch-list' }, toggles),
          ]),
        ]);

        const overridden = Array.isArray(env.overriddenKeys) ? env.overriddenKeys : [];
        const actions = h('div', { key: 'actions', className: 'dshq-form-footer dshq-action-row' }, [
          h('p', { key: 'copy', className: 'dshq-footer-copy' }, '保存后仅更新本机额度配置，不会改动模型或会话。'),
          h('button', { key: 'reload', className: 'dshq-button dshq-button-ghost', type: 'button', 'data-quota-action': 'reload', disabled: status.busy === true, onClick: function () { void reload() } }, '重新载入'),
          h('button', { key: 'reset', className: 'dshq-button dshq-button-secondary', type: 'button', 'data-quota-action': 'reset', disabled: status.busy === true || overridden.length === 0, onClick: function () { void resetAll() } }, '恢复默认'),
          h('button', { key: 'save', className: 'dshq-button dshq-button-primary', type: 'button', 'data-quota-action': 'save', disabled: status.busy === true, onClick: function () { void save() } }, '保存'),
        ]);

        const authRows = authSources.map(function (s) {
          const authorized = s.authorized === true;
          const digest = typeof s.bindingDigest === 'string' ? s.bindingDigest : '';
          return h('div', { key: s.id, className: 'dshq-auth-row dsh-quota-auth-row', 'data-quota-auth-row': s.id, 'data-quota-auth-status': authorized ? 'authorized' : 'unauthorized' }, [
            h('div', { key: 'main', className: 'dshq-auth-main' }, [
              h('div', { key: 'label', className: 'dshq-auth-title dsh-quota-auth-label' }, [
                h('span', { key: 'name' }, String(s.label || s.id)),
                h('span', { key: 'state', className: 'dshq-auth-pill' + (authorized ? ' is-authorized' : '') }, authorized ? '已授权' : '未授权'),
              ]),
              h('div', { key: 'digest', className: 'dshq-binding-digest dsh-quota-binding-digest', 'data-quota-binding-digest': digest || 'true' }, digest || '无可确认的声明摘要'),
            ]),
            authorized
              ? h('button', { key: 'revoke', className: 'dshq-button dshq-button-danger', type: 'button', 'data-quota-action': 'revoke', 'data-quota-source-id': s.id, disabled: authBusy === true, onClick: function () { void revokeSource(s.id) } }, '撤销授权')
              : h('button', { key: 'authorize', className: 'dshq-button dshq-button-secondary', type: 'button', 'data-quota-action': 'authorize', 'data-quota-source-id': s.id, disabled: authBusy === true || !BINDING_DIGEST_PATTERN.test(digest), onClick: function () { openAuthorize(s.id) } }, '授权'),
          ]);
        });
        const authChildren = [
          h('div', { key: 'rows', className: 'dshq-auth-list' }, authRows.length > 0 ? authRows : [
            h('div', { key: 'empty', className: 'dshq-empty-inline dsh-quota-auth-empty' }, snapshotTrusted ? '暂无数据源' : '当前没有可信的数据源状态'),
          ]),
        ];
        if (!activeConf && authStatus.notice) authChildren.push(h('div', { key: 'auth-notice', className: 'dshq-message dshq-message-success', role: 'status', 'data-quota-auth-notice': 'true' }, authStatus.notice));
        if (!activeConf && authStatus.error) authChildren.push(h('div', { key: 'auth-error', className: 'dshq-message dshq-message-error', role: 'alert', 'data-quota-auth-error': 'true' }, authStatus.error));
        const authCard = h('section', { key: 'auth', className: 'dshq-card dshq-auth-section dsh-quota-auth-section', 'data-quota-auth-section': 'true' }, [
          h('div', { key: 'head', className: 'dshq-card-head' }, [
            h('div', { key: 'cluster', className: 'dshq-heading-cluster' }, [
              h('span', { key: 'index', className: 'dshq-index' }, '03'),
              h('div', { key: 'copy' }, [
                h('h3', { key: 'title', className: 'dshq-card-title' }, '数据源授权'),
                h('p', { key: 'desc', className: 'dshq-card-desc' }, '授权前请核对声明摘要；确认只提交你打开确认时看到的摘要。'),
              ]),
            ]),
          ]),
          h('div', { key: 'body', className: 'dshq-card-body' }, authChildren),
        ]);
        children.push(configCard, togglesCard, actions, authCard);
      }
      if (status.error) children.push(h('div', { key: 'error', className: 'dshq-message dshq-message-error', role: 'alert', 'data-quota-error': 'true' }, status.error));
      if (status.notice) {
        const quiet = status.notice === '没有未保存的修改';
        children.push(h('div', { key: 'notice', className: 'dshq-message ' + (quiet ? 'dshq-message-info' : 'dshq-message-success'), role: 'status', 'data-quota-notice': 'true' }, status.notice));
      }
      if (status.refreshRequired) children.push(h('div', { key: 'refresh', className: 'dshq-message dshq-message-info', 'data-quota-refresh-required': 'true' }, '部分设置可能需要在界面刷新后生效。'));
      if (activeConf) {
        const dialogChildren = [
          h('div', { key: 'kicker', className: 'dshq-modal-kicker' }, '数据源授权'),
          h('h3', { key: 'title', className: 'dshq-modal-title' }, '确认授权 · ' + activeConf.label),
          h('div', { key: 'label', className: 'dshq-modal-source' }, '来源：' + activeConf.label + '（' + activeConf.sourceId + '）'),
          h('div', { key: 'digest', className: 'dshq-binding-digest dsh-quota-binding-digest', 'data-quota-auth-digest': activeConf.bindingDigest }, '绑定摘要：' + activeConf.bindingDigest),
          h('p', { key: 'explain', className: 'dshq-modal-copy' }, '确认后仅提交以上摘要。若数据源声明在确认期间发生变化，本次确认会被拒绝，不会自动改用新摘要。'),
        ];
        if (authStatus.error) dialogChildren.push(h('div', { key: 'error', className: 'dshq-message dshq-message-error', role: 'alert', 'data-quota-auth-error': 'true' }, authStatus.error));
        if (authStatus.notice) dialogChildren.push(h('div', { key: 'notice', className: 'dshq-message dshq-message-success', role: 'status', 'data-quota-auth-notice': 'true' }, authStatus.notice));
        const confirmDisabled = authBusy === true || authStatus.needsReconfirm === true || !BINDING_DIGEST_PATTERN.test(activeConf.bindingDigest);
        const dialogButtons = [];
        if (authStatus.needsReconfirm) {
          dialogButtons.push(h('button', { key: 'reconfirm', className: 'dshq-button dshq-button-secondary', type: 'button', 'data-quota-action': 'reconfirm-authorize', disabled: authBusy === true, onClick: function () { void rereadForAuth(activeConf) } }, '重新读取并核对新摘要'));
        }
        dialogButtons.push(h('button', { key: 'confirm', className: 'dshq-button dshq-button-primary', type: 'button', 'data-quota-action': 'confirm-authorize', disabled: confirmDisabled, onClick: function () { void confirmAuthorize(activeConf) } }, '确认授权'));
        dialogButtons.push(h('button', { key: 'cancel', className: 'dshq-button dshq-button-ghost', type: 'button', 'data-quota-action': 'cancel-authorize', disabled: authBusy === true, onClick: function () { closeAuthDialog() } }, '取消'));
        dialogChildren.push(h('div', { key: 'buttons', className: 'dshq-modal-actions' }, dialogButtons));
        children.push(h('div', { key: 'auth-dialog', role: 'dialog', 'aria-modal': 'true', className: 'dshq dshq-modal dshq-auth-dialog dsh-quota-auth-dialog', 'data-quota-auth-dialog': activeConf.sourceId }, dialogChildren));
      }
      children.push(h('div', { key: 'hint', className: 'dshq-footnote dsh-quota-hint' }, [
        h('span', { key: 'mark', className: 'dshq-footnote-mark', 'aria-hidden': 'true' }),
        '仅展示宿主返回的余额快照；不读取凭据，不参与模型请求。',
      ]));
      return h('div', { 'data-quota-settings': 'true', className: 'dshq dshq-settings dsh-quota-settings' }, children);
    }

    // ------------------------------------------------------------------ session panel view
    // The card lives in the session panel's own section slot. It starts compact, can expand to
    // the full card, and hides itself through the persisted host preference. Hooks run first.
    function panelUnavailableCopy(snap) {
      if (snap.online === false) {
        return { title: '当前处于离线状态', detail: '恢复网络连接后会重新读取额度；当前不会显示过期金额。' };
      }
      if (snap.health) return describeUnavailable(snap.health);
      if (snap.error) {
        return { title: '额度数据读取失败', detail: '暂时无法读取宿主返回的额度状态，会自动重试；当前不会显示过期金额。' };
      }
      const host = snap.state;
      const sources = host && Array.isArray(host.sources) ? host.sources : [];
      if (!host) {
        return { title: '正在同步额度数据', detail: '正在等待宿主返回额度状态，稍后会自动更新。' };
      }
      if (sources.length === 0) {
        return { title: '正在同步额度数据', detail: '额度服务已启动，正在同步数据源；完成后会自动显示额度信息。' };
      }
      if (sources.some(function (source) { return source && source.authorized !== true; })) {
        return { title: '等待数据源授权', detail: '在设置→本地插件→额度守护中确认数据源授权后，这里会显示额度信息。' };
      }
      if (sources.some(function (source) { return source && source.failure && source.failure.code === 'invalid-response'; })) {
        return { title: '额度数据暂不可用', detail: 'CodeMaker 今日费用可能仍在同步，暂时无法计算完整预算；恢复后会自动显示。' };
      }
      return { title: '额度数据暂不可用', detail: '正在等待额度数据更新，稍后会自动重试；当前不会显示不完整或过期的金额。' };
    }

    function QuotaSessionPanel() {
      const snap = useQuotaSnapshot();
      const controlPair = React.useState({ busy: false, error: '' });
      const control = controlPair[0];
      const setControl = controlPair[1];
      const host = snap.state;
      const rememberedMode = validPanelMode(snap.panelMode);
      // Before the first valid host projection there is no mode to anchor. Once a mode was
      // reported, unavailable data never removes the section (or resurrects a hidden one).
      if (!host && !rememberedMode) return null;
      const mode = host ? panelModeOf(host.display) : rememberedMode;
      if (mode === 'hidden') return null;
      const entries = validEntries(host, getNow());

      async function changePanelMode(nextMode) {
        const wanted = validPanelMode(nextMode);
        if (!wanted || control.busy) return;
        setControl({ busy: true, error: '' });
        try {
          const read = await fetch(SETTINGS_API + '?id=' + FEATURE_ID, { method: 'GET', cache: 'no-store' });
          const readJson = await read.json().catch(function () { return null; });
          const current = readJson && readJson.ok === true && readJson.value && readJson.value.id === FEATURE_ID && typeof readJson.value.revision === 'string'
            ? readJson.value : null;
          if (!read.ok || !current) throw new Error('read-failed');
          const write = await fetch(SETTINGS_API, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id: FEATURE_ID, action: 'update', patch: { sessionPanelMode: wanted }, expectedRevision: current.revision }),
          });
          const written = await write.json().catch(function () { return null; });
          if (!write.ok || !written || written.ok !== true) throw new Error('write-failed');
          await pollState();
          setControl({ busy: false, error: '' });
        } catch (_) {
          // Never expose upstream error text and never optimistically change the displayed mode.
          setControl({ busy: false, error: '[panel-mode-failed] 显示方式保存失败，当前显示保持不变。' });
        }
      }

      const modeLabels = { compact: '简略', detailed: '详细', hidden: '隐藏' };
      const toolbar = h('div', { key: 'toolbar', className: 'dshq-panel-toolbar' }, [
        h('div', { key: 'segments', className: 'dshq-segmented', role: 'group', 'aria-label': '额度显示方式' }, PANEL_MODES.map(function (option) {
          const activeMode = option === mode;
          return h('button', {
            key: option,
            type: 'button',
            className: 'dshq-segment' + (activeMode ? ' is-active' : ''),
            'data-quota-action': 'panel-mode',
            'data-quota-mode': option,
            'aria-pressed': activeMode,
            disabled: control.busy === true,
            onClick: function () { void changePanelMode(option); },
          }, modeLabels[option]);
        })),
      ]);

      const rows = entries.map(function (entry) {
        const s = entry.source;
        const b = entry.budget;
        const label = String(s.label || s.id);
        const ratio = formatRatio(b);
        if (mode === 'compact') {
          return h('div', {
            key: s.id,
            className: 'dshq-panel-source dshq-panel-source-compact dshq-tone-' + b.level,
            'data-quota-panel-source': s.id,
            'data-quota-level': b.level,
          }, [
            h('span', { key: 'label', className: 'dshq-mini-label', title: label }, label),
            h('span', { key: 'figure', className: 'dshq-panel-figure' }, [
              h('span', { key: 'caption', className: 'dshq-panel-caption' }, '可自由支配'),
              h('strong', { key: 'free', className: 'dshq-panel-free', 'data-quota-panel-free': s.id }, formatMoney(b.freeCents, b.currency)),
            ]),
            h('span', { key: 'ratio', className: 'dshq-panel-ratio', 'data-quota-panel-ratio': s.id }, '剩余 ' + ratio),
          ]);
        }
        const numericRatio = ratioNumber(b);
        return h('div', {
          key: s.id,
          className: 'dshq-panel-source dshq-panel-source-detailed dshq-tone-' + b.level,
          'data-quota-panel-source': s.id,
          'data-quota-source-row': s.id,
          'data-quota-level': b.level,
        }, [
          h('div', { key: 'top', className: 'dshq-mini-top' }, [
            h('span', { key: 'label', className: 'dshq-mini-label dsh-quota-source-label', title: label }, label),
            h('span', { key: 'status', className: 'dshq-mini-status dsh-quota-status dsh-quota-level-' + b.level }, statusLine(b)),
          ]),
          h('div', {
            key: 'meter',
            className: 'dshq-meter',
            role: 'progressbar',
            'aria-label': label + ' 有效预算进度',
            'aria-valuemin': 0,
            'aria-valuemax': 100,
            'aria-valuenow': numericRatio === null ? undefined : numericRatio,
            'aria-valuetext': ratio,
          }, [
            h('span', { key: 'fill', className: 'dshq-meter-fill', style: { width: ratio === '—' ? '0%' : ratio } }),
          ]),
          h('div', { key: 'meta', className: 'dshq-mini-meta' }, [
            h('span', { key: 'ratio' }, '剩余比例 ' + ratio),
            h('span', { key: 'safety' }, '安全线 ' + formatMoney(b.safetyLineCents, b.currency)),
            b.level === 'red' ? h('span', { key: 'free' }, '可自由支配 ' + formatMoney(b.freeCents, b.currency)) : null,
          ]),
          h('div', { key: 'times', className: 'dshq-mini-times' }, [
            h('span', { key: 'bill' }, '账单时间 ' + formatClock(b.snapshotAsOf)),
            h('span', { key: 'query' }, '查询时间 ' + formatClock(b.computedAt)),
          ]),
        ]);
      });

      const children = [toolbar];
      if (entries.length === 0) {
        const copy = panelUnavailableCopy(snap);
        children.push(h('div', { key: 'unavailable', className: 'dshq-panel-unavailable', 'data-quota-panel-unavailable': 'true', role: 'status' }, [
          h('strong', { key: 'title', className: 'dshq-panel-unavailable-title' }, copy.title),
          h('span', { key: 'detail', className: 'dshq-panel-unavailable-detail' }, copy.detail),
        ]));
      } else {
        children.push(h('div', { key: 'rows', className: 'dshq-panel-rows' }, rows));
      }
      if (mode === 'detailed') {
        children.push(h('button', {
          key: 'refresh', type: 'button', className: 'dshq-refresh dsh-quota-refresh',
          'data-quota-action': 'refresh-quota', disabled: control.busy === true,
          onClick: function () { void refreshNow('manual'); },
        }, '刷新额度'));
      }
      if (control.error) children.push(h('div', { key: 'error', className: 'dshq-panel-error', role: 'alert', 'data-quota-panel-error': 'true' }, control.error));
      return h('div', {
        className: 'dshq dshq-session-panel dsh-quota-session-panel',
        'data-quota-card': 'session-panel',
        'data-quota-panel-mode': mode,
      }, children);
    }

    // ------------------------------------------------------------------ composer view
    function QuotaComposer(props) {
      const snap = useQuotaSnapshot();
      // Hooks stay unconditional: always call the projection hook before any early return.
      let selection = null;
      if (props && typeof props.useProjection === 'function') {
        try { selection = props.useProjection('modelSelection') } catch (_) { selection = null }
      }
      const host = snap.state;
      if (!host || !host.display || host.display.composer === false) return null;
      if (!selection || typeof selection !== 'object') return null;
      const next = selection.next && typeof selection.next === 'object' ? selection.next : null;
      const last = selection.lastUsed && typeof selection.lastUsed === 'object' ? selection.lastUsed : null;
      const provider = next && typeof next.provider === 'string' && next.provider ? next.provider : (last && typeof last.provider === 'string' && last.provider ? last.provider : null);
      if (!provider) return null;
      const source = Array.isArray(host.sources) ? host.sources.find(function (s) { return s && s.id === provider }) : null;
      if (!source) return null;
      const budget = validateBudget(host, source, getNow());
      if (!budget) return null;
      const label = String(source.label || source.id);
      const ratio = formatRatio(budget);
      return h('div', { className: 'dshq dshq-composer dsh-quota-composer dshq-tone-' + budget.level, 'data-quota-card': 'composer', 'data-quota-level': budget.level, title: label + ' · ' + statusLine(budget) + ' · 安全线 ' + formatMoney(budget.safetyLineCents, budget.currency) + ' · 剩余比例 ' + ratio }, [
        h('span', { key: 'dot', className: 'dshq-composer-dot', 'aria-hidden': 'true' }),
        h('span', { key: 'copy', className: 'dshq-composer-copy' }, [
          h('span', { key: 'top', className: 'dshq-composer-top' }, [
            h('span', { key: 'label', className: 'dshq-composer-label' }, label),
            h('span', { key: 'status', className: 'dshq-composer-status dsh-quota-level-' + budget.level }, statusLine(budget)),
          ]),
          h('span', { key: 'detail', className: 'dshq-composer-detail' }, [
            h('span', { key: 'ratio' }, '剩余比例 ' + ratio),
            h('span', { key: 'safety' }, '安全线 ' + formatMoney(budget.safetyLineCents, budget.currency)),
          ]),
        ]),
      ]);
    }

    // ------------------------------------------------------------------ alert overlay
    function QuotaAlertOverlay() {
      const snap = useQuotaSnapshot();
      const host = snap.state;
      if (!host || state.alertsEnabled === false || host.alertsEnabled === false) return null;
      if (!Array.isArray(snap.alerts) || snap.alerts.length === 0) return null;
      // Revalidate at render time: a popup whose source or snapshot became stale must disappear.
      const visible = snap.alerts.filter(function (alert) {
        return alert && alert.today === host.today && validAlert(alert, host.today, host);
      });
      if (visible.length === 0) return null;
      const dialogs = [];
      visible.forEach(function (alert) {
        const source = Array.isArray(host.sources) ? host.sources.find(function (s) { return s && s.id === alert.sourceId }) : null;
        const b = source && source.budget ? source.budget : null;
        if (!b) return;
        const currency = b.currency || alert.currency || 'CNY';
        const label = String(source.label || alert.label || alert.sourceId);
        // Render the current budget, never the amounts carried by a possibly stale claim response.
        // validAlert above has already proven these match the alert for the current snapshot.
        const parts = [
          h('div', { key: 'head', className: 'dshq-alert-head' }, [
            h('span', { key: 'mark', className: 'dshq-alert-mark', 'aria-hidden': 'true' }, '!'),
            h('div', { key: 'heading', className: 'dshq-alert-heading' }, [
              h('h3', { key: 'title', className: 'dshq-alert-title' }, '额度预警 · ' + label),
              h('div', { key: 'label', className: 'dshq-alert-source' }, '来源：' + label),
            ]),
          ]),
          h('div', { key: 'metrics', className: 'dshq-alert-metrics' }, [
            h('div', { key: 'gap', className: 'dshq-alert-metric is-error' }, [
              h('span', { key: 'label', className: 'dshq-alert-metric-label' }, '缺口：'),
              h('strong', { key: 'value', className: 'dshq-alert-metric-value' }, formatMoney(Math.abs(b.gapCents), currency)),
            ]),
            h('div', { key: 'free', className: 'dshq-alert-metric' }, [
              h('span', { key: 'label', className: 'dshq-alert-metric-label' }, '可自由支配：'),
              h('strong', { key: 'value', className: 'dshq-alert-metric-value' }, formatMoney(b.freeCents, currency)),
            ]),
          ]),
        ];
        if (b) {
          parts.push(h('div', { key: 'details', className: 'dshq-alert-details' }, [
            h('div', { key: 'safety' }, [h('span', { key: 'k' }, '安全线：'), h('strong', { key: 'v' }, formatMoney(b.safetyLineCents, b.currency))]),
            h('div', { key: 'budget' }, [h('span', { key: 'k' }, '月预算：'), h('strong', { key: 'v' }, formatMoney(b.monthlyBudgetCents, b.currency))]),
            h('div', { key: 'floor' }, [h('span', { key: 'k' }, '当日保底：'), h('strong', { key: 'v' }, formatMoney(b.dailyFloorCents, b.currency))]),
          ]));
        }
        parts.push(h('p', { key: 'explain', className: 'dshq-alert-explain dsh-quota-explain' }, '仅作提醒：不会拦截消息发送、暂停任务或更改所选模型。'));
        parts.push(h('button', { key: 'dismiss', type: 'button', className: 'dshq-button dshq-button-primary dshq-alert-dismiss', 'data-quota-action': 'dismiss-alert', onClick: function () { dismissAlert(alert) } }, '关闭提醒'));
        dialogs.push(h('div', { key: alertKey(alert), role: 'dialog', 'aria-modal': 'true', className: 'dshq dshq-alert-dialog dshq-tone-red dsh-quota-alert-dialog' }, parts));
      });
      return h('div', { className: 'dshq dshq-overlay dsh-quota-overlay', 'data-quota-card': 'alert-overlay' }, dialogs);
    }

    // ------------------------------------------------------------------ plugin entry
    function apply(ctx) {
      if (!ctx || !ctx.slots || typeof ctx.slots.register !== 'function') return;
      function mountSlot(meta, Component) {
        if (typeof ctx.slots.inject === 'function') {
          return ctx.slots.inject(meta.name, function () { return ctx.slots.register(meta, Component) });
        }
        return ctx.slots.register(meta, Component);
      }
      mountSlot({ name: 'settings.localPlugins.tab', id: 'ai-quota-guard', order: 36, label: function () { return '额度守护' } }, QuotaSettingsSection);
      mountSlot({ name: 'conversation.session.panel.section', id: 'ai-quota-guard', order: 400, label: function () { return '额度守护' } }, QuotaSessionPanel);
      mountSlot({ name: 'conversation.input.right', id: 'ai-quota-guard', order: 30 }, QuotaComposer);
      mountSlot({ name: 'shell.overlay', id: 'ai-quota-guard-alert', order: 110 }, QuotaAlertOverlay);
      if (typeof ctx.effect === 'function') ctx.effect(function () { return startMonitor() });
      else startMonitor();
    }

    if (typeof window !== 'undefined' && window.__DSH_TEST__) {
      window.__quotaGuardClientTest = {
        reset: reset,
        setNow: setNow,
        getSnapshot: getSnapshot,
        pollState: pollState,
        claimAlerts: function () { return doClaim(state.generation) },
        doClaim: doClaim,
        refreshNow: refreshNow,
        dismissAlert: dismissAlert,
        startMonitor: startMonitor,
        stopMonitor: stopMonitor,
        subscribe: subscribe,
        yuanToCents: yuanToCents,
        formatMoney: formatMoney,
        validateBudget: validateBudget,
        validEntries: validEntries,
        parseModelsText: parseModelsText,
        settingsNs: SETTINGS_NS,
        api: API,
        settingsApi: SETTINGS_API,
      };
    }

    return { apply: apply, inject: ['slots'] };
      },
      "composer-history-recall": (require) => {
    const React = require('react')
    const { useCallback, useEffect, useMemo, useRef, useState } = React

    // --- self-owned controls (0.2.0 contract: no host client package imports) ---
    // The 0.2.0 module table refuses require() of a package that is not a boot
    // row ("runtime mirror of the bundle purity gate"). @deepseek-ai/dsh-client-ui-primitives
    // is not guaranteed to be a row on a 0.2.0 profile, so the primitives
    // import below is OPTIONAL: when it resolves (pre-0.2.0 installs) it wins,
    // otherwise the plugin renders with its own token-based controls mirroring
    // the host look (copied minimal from the primitives' 0.2.0 sources).
    var _uc_primitives = null
    try {
      _uc_primitives = require('@deepseek-ai/dsh-client-ui-primitives')
    } catch { _uc_primitives = null }

    /** Inline SVG icon factory (16x16 currentColor, host style). */
    function _ucIcon(pathD, size) {
      return React.createElement('svg', {
        width: size || 16, height: size || 16, viewBox: '0 0 16 16',
        fill: 'none', xmlns: 'http://www.w3.org/2000/svg',
        style: { flex: 'none', display: 'inline-block', verticalAlign: 'middle' },
        'aria-hidden': true,
      }, React.createElement('path', { d: pathD, fill: 'currentColor' }))
    }
    const uIconRefresh = (p) => _ucIcon('M7.92136 0.349152C10.3744 0.349234 12.5564 1.5052 13.9557 3.29894L15.1281 2.12759C15.3303 1.92546 15.6767 2.06943 15.6767 2.35538V5.53923C15.6766 5.71626 15.5329 5.85976 15.3559 5.86002H12.171C11.8854 5.8597 11.7426 5.51465 11.9443 5.31249L12.9641 4.29056C11.8237 2.74305 9.98908 1.74106 7.92136 1.74097C4.46436 1.74097 1.66233 4.543 1.66233 8C1.66233 11.457 4.46436 14.259 7.92136 14.259C11.3782 14.2589 14.1804 11.4569 14.1804 8H15.5722C15.5722 12.2251 12.1465 15.6507 7.92136 15.6508C3.69614 15.6508 0.270508 12.2252 0.270508 8C0.270508 3.77478 3.69614 0.349152 7.92136 0.349152Z', p && p.size)
    const uIconCheck = (p) => _ucIcon('M13.5 3.5L6.5 12.5L2.5 8', p && p.size)
    const uIconWarning = (p) => _ucIcon('M8 1.5L15 14H1L8 1.5ZM8 6V9.5M8 11.5V11.6', p && p.size)
    const uIconClose = (p) => _ucIcon('M4 4L12 12M12 4L4 12', p && p.size)
    const uIconCopy = (p) => _ucIcon('M5.5 5.5H12.5V12.5H5.5V5.5ZM3.5 10.5V3.5H10.5', p && p.size)
    const uIconFolderOpen = (p) => _ucIcon('M1.5 4H6L7.5 5.5H14.5V12.5H1.5V4ZM1.5 6.5V12.5L4 7.5H14.5', p && p.size)
    const uIconLoading = (p) => _ucIcon('M8 1.5V4M8 12V14.5M1.5 8H4M12 8H14.5M3.4 3.4L5.2 5.2M10.8 10.8L12.6 12.6M12.6 3.4L10.8 5.2M5.2 10.8L3.4 12.6', p && p.size)
    const uIconChevronDown = (p) => _ucIcon('M3 5.5L8 10.5L13 5.5', p && p.size)
    const uIconCheckCircle = (p) => _ucIcon('M8 1.5C11.59 1.5 14.5 4.41 14.5 8C14.5 11.59 11.59 14.5 8 14.5C4.41 14.5 1.5 11.59 1.5 8C1.5 4.41 4.41 1.5 8 1.5ZM5.5 8L7.2 9.7L10.5 6.5', p && p.size)
    const IconRefreshOutline16 = uIconRefresh
    const IconCheckOutline16 = uIconCheck
    const IconWarningOutline16 = uIconWarning
    const IconCloseOutline16 = uIconClose
    const IconCopyOutline16 = uIconCopy
    const IconFolderOpenOutline16 = uIconFolderOpen
    const IconLoadingOutline16 = uIconLoading
    const IconChevronDownOutline14 = uIconChevronDown
    const IconCheckCircleOutlineRegular = uIconCheckCircle

    /** Self-owned Toast: top-center banner mirroring the primitives surface. */
    function UcToast({ text, icon, tone, onDone, holdMs }) {
      const latestOnDone = React.useRef(onDone)
      React.useLayoutEffect(() => { latestOnDone.current = onDone }, [onDone])
      React.useEffect(() => {
        const timer = setTimeout(() => { try { latestOnDone.current() } catch { /* noop */ } }, (holdMs || 3000) + 1000)
        return () => { clearTimeout(timer) }
      }, [holdMs])
      const portal = (typeof document !== 'undefined' && typeof ReactDOM !== 'undefined' && ReactDOM.createPortal)
        ? ReactDOM.createPortal : null
      const el = React.createElement('div', {
        role: 'alert',
        style: {
          position: 'fixed', top: 40, left: '50%', zIndex: 1100, pointerEvents: 'none',
          display: 'flex', alignItems: 'center', gap: 10, width: 'max-content',
          maxWidth: 'min(640px, calc(100vw - 48px))', padding: '12px 16px',
          borderRadius: 'var(--dsw-radius-lg)',
          background: 'var(--dsw-alias-toast-bg)', color: 'var(--dsw-alias-toast-label)',
          fontSize: 14, lineHeight: '22px', boxShadow: 'var(--dsw-shadow-lv3)',
          transform: 'translateX(-50%)', opacity: 1,
        },
      }, [
        tone === 'success'
          ? React.createElement('span', { key: 'i', style: { display: 'grid', placeItems: 'center', flex: 'none', color: 'var(--dsw-alias-state-success-primary)' }, 'aria-hidden': true },
            React.createElement(IconCheckCircleOutlineRegular, { size: 16 }))
          : (icon !== undefined && icon !== null
            ? React.createElement('span', { key: 'i', style: { display: 'grid', placeItems: 'center', flex: 'none', color: 'var(--dsw-alias-state-warn-label)' }, 'aria-hidden': true }, icon)
            : null),
        React.createElement('span', { key: 't', style: { minWidth: 0 } }, text),
      ])
      return portal ? portal(el, document.body) : el
    }

    /** Self-owned Tooltip: hover bubble; children's handlers are chained. */
    function UcTooltip({ label, side, delayMs, children }) {
      const [pos, setPos] = React.useState(null)
      const anchor = React.useRef(null)
      const timer = React.useRef(null)
      const side_ = side || 'top'
      const show = () => {
        const el = anchor.current
        if (!el) return
        const r = el.getBoundingClientRect()
        let left = r.left + r.width / 2
        let top = r.top - 8
        if (side_ === 'bottom') top = r.bottom + 8
        setPos({ left, top })
      }
      const delayed = (fn) => {
        if (timer.current) clearTimeout(timer.current)
        timer.current = setTimeout(fn, delayMs || 0)
      }
      React.useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
      const child = React.Children.only(children)
      return React.createElement(React.Fragment, null, [
        React.cloneElement(child, {
          ref: (el) => { anchor.current = el; if (typeof child.ref === 'function') child.ref(el) },
          onMouseEnter: (e) => { if (child.props.onMouseEnter) child.props.onMouseEnter(e); delayed(show) },
          onMouseLeave: (e) => { if (child.props.onMouseLeave) child.props.onMouseLeave(e); if (timer.current) clearTimeout(timer.current); setPos(null) },
          onFocus: (e) => { if (child.props.onFocus) child.props.onFocus(e); delayed(show) },
          onBlur: (e) => { if (child.props.onBlur) child.props.onBlur(e); if (timer.current) clearTimeout(timer.current); setPos(null) },
        }),
        pos === null ? null : React.createElement('span', {
          role: 'tooltip',
          style: {
            position: 'fixed', left: pos.left, top: pos.top, zIndex: 1200,
            transform: side_ === 'bottom' ? 'translateX(-50%)' : 'translateX(-50%) translateY(-100%)',
            padding: '4px 8px', borderRadius: 'var(--dsw-radius-md)',
            background: 'var(--dsw-alias-tooltip-bg)', color: 'var(--dsw-alias-tooltip-label)',
            fontSize: 12, lineHeight: '16px', whiteSpace: 'nowrap',
            boxShadow: 'var(--dsw-shadow-lv2)', pointerEvents: 'none',
          },
        }, typeof label === 'function' ? label() : label),
      ])
    }

    /** Resolve the shared controls: prefer the primitives row (pre-0.2.0), else self-owned. */
    const Toast = (_uc_primitives && _uc_primitives.Toast) || UcToast
    const Tooltip = (_uc_primitives && _uc_primitives.Tooltip) || UcTooltip
    const Menu = (_uc_primitives && _uc_primitives.Menu) || null
    const writeClipboard = (_uc_primitives && _uc_primitives.writeClipboard) || (async (text) => {
      try { await navigator.clipboard.writeText(text); return { ok: true } } catch (e) { return { ok: false, error: e } }
    })


    const SLOT = 'conversation.input.overlay'
    const ROW_ID = 'composer-history-recall'
    const ROW_ORDER = 50
    const NS = 'composer-history-recall'
    const COMPOSER_ATTR = 'data-composer-input'
    var EMPTY_HISTORY = []

    // --- diagnostics (read-only; no message content) --------------------------
    var __diag = {
      loaded: true,
      applied: false,
      mounted: 0,
      hasActions: false,
      hasConv: false,
      hasInput: false,
      historyLen: 0,
      chatPresent: false,
      legacyLen: -1,
      orderLen: -1,
      kinds: null,
      keys: 0,
      lastKey: null,
      lastGate: 'init',
      recalls: 0,
    }
    try { if (typeof window !== 'undefined') window.__dshr = __diag } catch { /* no window */ }

    // --- locale ---------------------------------------------------------------

    const zhDict = {
      'toast.oldest': '已是最早一条历史',
      'toast.newest': '已退出历史浏览',
    }
    const enDict = {
      'toast.oldest': 'Oldest history entry',
      'toast.newest': 'Left history browsing',
    }

    var __locale = null

    function localeFallbackLang() {
      if (typeof navigator === 'undefined') return 'zh'
      for (const tag of (navigator.languages || []).concat([navigator.language])) {
        const primary = String(tag || '').toLowerCase().split('-')[0]
        if (primary === 'zh' || primary === 'en') return primary
      }
      return 'zh'
    }

    /** Resolve a key through the locale service, falling back to the sniffed dict. */
    function __t(key) {
      if (__locale && typeof __locale.translate === 'function') {
        const text = __locale.translate(NS, key)
        if (typeof text === 'string' && text !== key) return text
      }
      return (localeFallbackLang() === 'en' ? enDict : zhDict)[key] || key
    }

    /** Re-render on locale snapshot changes so toast copy follows the language. */
    function useLocaleRevision() {
      const [, setRev] = useState(0)
      useEffect(() => {
        if (!__locale || typeof __locale.subscribe !== 'function') return undefined
        return __locale.subscribe(() => setRev((v) => v + 1))
      }, [])
    }

    // --- caret / history readers (pure, DOM-injected so they are testable) ----

    /** Resolve the focused composer root, or null when focus is elsewhere. */
    function focusedComposer() {
      if (typeof document === 'undefined') return null
      const ae = document.activeElement
      if (!ae || typeof ae !== 'object') return null
      if (typeof ae.closest === 'function') {
        const root = ae.closest('[' + COMPOSER_ATTR + ']')
        if (root) return root
      }
      if (typeof ae.hasAttribute === 'function' && ae.hasAttribute(COMPOSER_ATTR)) return ae
      return null
    }

    /**
     * Locate the caret's logical line inside the composer root.
     * @param editorEl - the [data-composer-input] element.
     * @returns { line, lineCount, beforeCaret } or null when the selection is
     *   not a collapsed caret inside one of the root's direct block children.
     */
    function readCaretLine(editorEl) {
      const sel = (typeof window !== 'undefined' && typeof window.getSelection === 'function')
        ? window.getSelection()
        : null
      if (!sel || !sel.rangeCount || sel.isCollapsed !== true) return null
      const node = sel.anchorNode
      if (!node || typeof editorEl.contains !== 'function' || !editorEl.contains(node)) return null
      const kids = editorEl.children || []
      // Caret anchored on the root itself (empty editor): use the offset child.
      if (node === editorEl) {
        if (kids.length === 0) return { line: 0, lineCount: 1, beforeCaret: '' }
        var oi = Math.min(Math.max(sel.anchorOffset || 0, 0), kids.length - 1)
        return { line: oi, lineCount: kids.length, beforeCaret: '' }
      }
      let block = node.nodeType === 3 ? node.parentElement : node
      while (block && block.parentElement !== editorEl) block = block.parentElement
      if (!block) return null
      var idx = -1
      for (var i = 0; i < kids.length; i += 1) {
        if (kids[i] === block) { idx = i; break }
      }
      if (idx < 0) return null
      var beforeCaret = ''
      if (node.nodeType === 3 && typeof node.textContent === 'string') {
        beforeCaret = node.textContent.slice(0, sel.anchorOffset || 0)
      }
      return { line: idx, lineCount: kids.length, beforeCaret: beforeCaret }
    }

    /** True when the caret sits inside an active slash/mention trigger token. */
    function isTriggerToken(beforeCaret) {
      return /(?:^|\s)[/@]\S*$/.test(beforeCaret || '')
    }

    /**
     * Project the 'chat' view snapshot into a newest-first list of sent user
     * messages. Assistant / command / steering nodes are ignored; blank entries
     * are dropped.
     * @param chat - ChatSnapshot | undefined.
     * @returns readonly string[] newest-first.
     */
    function deriveHistory(chat) {
      if (!chat) return EMPTY_HISTORY
      // Primary: the raw ordered ConversationNode[] compatibility slice. The
      // view-node store (chat.nodes.get) returns renderer nodes whose payload
      // sits under .data, so reading .content off them yields nothing.
      var list = null
      if (chat.legacy && Array.isArray(chat.legacy.nodes)) {
        list = chat.legacy.nodes
      } else if (Array.isArray(chat.order) && chat.nodes && typeof chat.nodes.get === 'function') {
        list = []
        for (const key of chat.order) {
          const view = chat.nodes.get(key)
          if (view) list.push(view)
        }
      }
      if (!list) return EMPTY_HISTORY
      const out = []
      for (const node of list) {
        if (!node || node.kind !== 'user') continue
        const blocks = Array.isArray(node.content) ? node.content
          : (node.data && Array.isArray(node.data.content) ? node.data.content : [])
        var text = ''
        for (const block of blocks) {
          // Real LLM ContentBlock is keyed by `type` (TextBlock = {type:'text',
          // text}); older/other projections use `kind`. Accept either.
          const btype = block && (block.type || block.kind)
          if (btype === 'text' && typeof block.text === 'string') {
            text += (text ? '\n' : '') + block.text
          }
        }
        text = text.trim()
        if (text) out.push(text)
      }
      out.reverse()
      return out
    }

    // --- the bridge component -------------------------------------------------

    function HistoryRecallBridge({ sessionId, useConversation, useInput, inputActions, t: seatT }) {
      const t = typeof seatT === 'function' ? seatT : __t
      useLocaleRevision()

      const chat = useConversation
        ? useConversation((s) => (s && s.views && typeof s.views.get === 'function' ? s.views.get('chat') : undefined))
        : undefined
      const input = useInput ? useInput((s) => s) : undefined
      const history = useMemo(() => deriveHistory(chat), [chat])

      __diag.mounted += 1
      __diag.hasActions = !!(inputActions && typeof inputActions.setDraft === 'function')
      __diag.hasConv = typeof useConversation === 'function'
      __diag.hasInput = typeof useInput === 'function'
      __diag.historyLen = history.length
      __diag.chatPresent = !!chat
      __diag.legacyLen = chat && chat.legacy && Array.isArray(chat.legacy.nodes) ? chat.legacy.nodes.length : -1
      __diag.orderLen = chat && Array.isArray(chat.order) ? chat.order.length : -1
      if (chat && chat.legacy && Array.isArray(chat.legacy.nodes)) {
        const kc = {}
        for (const n of chat.legacy.nodes) { const k = n && n.kind; if (k) kc[k] = (kc[k] || 0) + 1 }
        __diag.kinds = kc
      }

      // Refs the document listener reads, kept fresh on every render.
      const historyRef = useRef(history)
      historyRef.current = history
      const inputRef = useRef(input)
      inputRef.current = input
      const actionsRef = useRef(inputActions)
      actionsRef.current = inputActions
      const tRef = useRef(t)
      tRef.current = t

      // Browse state (refs: no re-render needed to advance).
      const indexRef = useRef(null)        // null = not browsing; else index into history
      const savedDraftRef = useRef('')     // draft captured on entry, restored on exit
      const lastWrittenRef = useRef('')    // the exact string WE last wrote (edit detection)
      const sessionRef = useRef(sessionId)

      const [toast, setToast] = useState(null)
      const toastSeq = useRef(0)
      const showToast = useCallback((text) => {
        if (!Toast) return
        toastSeq.current += 1
        setToast({ seq: toastSeq.current, text })
      }, [])

      // Session switch: drop the browse cursor so the next ArrowUp re-enters
      // against the NEW session's history (design D4 reset ③).
      useEffect(() => {
        if (sessionRef.current !== sessionId) {
          sessionRef.current = sessionId
          indexRef.current = null
          savedDraftRef.current = ''
          lastWrittenRef.current = ''
        }
      }, [sessionId])

      // External-edit / send reset (design D4 reset ①②): whenever the draft
      // settles to something we did not just write, leave browse mode. Runs on
      // the committed draft value, so it is free of the setDraft async lag.
      const draft = input && typeof input.draft === 'string' ? input.draft : ''
      useEffect(() => {
        if (indexRef.current !== null && draft !== lastWrittenRef.current) {
          indexRef.current = null
        }
      }, [draft])

      // The single document capture listener, attached once for the component's
      // life (the overlay only mounts with a session, so capabilities exist).
      useEffect(() => {
        if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') {
          return undefined
        }
        const onKey = (event) => {
          if (!event) return
          const key = event.key
          if (key !== 'ArrowUp' && key !== 'ArrowDown') return
          __diag.keys += 1
          __diag.lastKey = key
          if (event.isComposing === true || event.keyCode === 229) { __diag.lastGate = 'composing'; return }
          if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) { __diag.lastGate = 'modifier'; return }

          const actions = actionsRef.current
          if (!actions || typeof actions.setDraft !== 'function') { __diag.lastGate = 'no-actions'; return }
          const editorEl = focusedComposer()
          if (!editorEl) { __diag.lastGate = 'not-focused'; return }
          const current = inputRef.current
          if (!current) { __diag.lastGate = 'no-input'; return }
          const hist = historyRef.current

          const consume = () => {
            try { event.preventDefault() } catch { /* synthetic events may omit it */ }
            try { event.stopPropagation() } catch { /* same */ }
          }
          const write = (text) => {
            lastWrittenRef.current = text
            actions.setDraft(text)
          }

          if (indexRef.current === null) {
            // Entry is ArrowUp-only (ArrowDown has nothing newer to offer).
            if (key !== 'ArrowUp') { __diag.lastGate = 'down-noop'; return }
            if (!hist || hist.length === 0) { __diag.lastGate = 'no-history'; return }
            if (current.occurrences && current.occurrences.length > 0) { __diag.lastGate = 'has-chips'; return }
            const caret = readCaretLine(editorEl)
            var firstLine
            var beforeCaret = ''
            if (caret) {
              firstLine = caret.line === 0
              beforeCaret = caret.beforeCaret
            } else if ((current.draft || '') === '') {
              firstLine = true // empty composer is unambiguously the first line
            } else {
              __diag.lastGate = 'caret-unknown'; return
            }
            if (!firstLine) { __diag.lastGate = 'not-first-line'; return }
            if (isTriggerToken(beforeCaret)) { __diag.lastGate = 'trigger-token'; return }
            savedDraftRef.current = typeof current.draft === 'string' ? current.draft : ''
            indexRef.current = 0
            __diag.recalls += 1
            __diag.lastGate = 'recall:0'
            write(hist[0])
            consume()
            return
          }

          // Browsing: advance freely.
          if (key === 'ArrowUp') {
            const next = indexRef.current + 1
            if (next >= hist.length) {
              __diag.lastGate = 'boundary-oldest'
              showToast(tRef.current('toast.oldest'))
              consume()
              return
            }
            indexRef.current = next
            __diag.recalls += 1
            __diag.lastGate = 'recall:' + next
            write(hist[next])
            consume()
            return
          }
          const next = indexRef.current - 1
          if (next < 0) {
            indexRef.current = null
            __diag.lastGate = 'exit-browse'
            write(savedDraftRef.current)
            consume()
            return
          }
          indexRef.current = next
          __diag.recalls += 1
          __diag.lastGate = 'recall:' + next
          write(hist[next])
          consume()
        }
        document.addEventListener('keydown', onKey, true)
        return () => document.removeEventListener('keydown', onKey, true)
      }, [showToast])

      if (!toast) return null
      return React.createElement(Toast, {
        key: toast.seq,
        text: toast.text,
        onDone: () => setToast(null),
      })
    }

    // --- apply ----------------------------------------------------------------

    function adoptLocale(locale, ctx) {
      if (!locale) return
      __locale = locale
      try {
        if (typeof locale.register === 'function') {
          ctx.effect(() => locale.register(NS, { zh: zhDict, en: enDict }))
        }
      } catch { /* namespace already registered: keep the existing copy */ }
    }

    function apply(ctx) {
      __diag.applied = true
      adoptLocale(ctx.get('locale'), ctx)
      if (!__locale) {
        ctx.inject(['locale'], (sub) => {
          adoptLocale(sub.locale, ctx)
        })
      }
      ctx.slots.inject(SLOT, () => ctx.slots.register({
        name: SLOT,
        id: ROW_ID,
        order: ROW_ORDER,
        ...(__locale ? { locale: NS } : {}),
      }, HistoryRecallBridge))
    }

    // The loader gates apply() until `slots` exists (to register the overlay
    // entry). Locale is wired lazily so the plugin still loads without it.
    return { apply, inject: ['slots'] }
      },
      "composer-provider-label": (require) => {
    const React = require('react')
    const { useEffect, useState } = React
    // --- self-owned controls (0.2.0 contract: no host client package imports) ---
    // The 0.2.0 module table refuses require() of a package that is not a boot
    // row ("runtime mirror of the bundle purity gate"). @deepseek-ai/dsh-client-ui-primitives
    // is not guaranteed to be a row on a 0.2.0 profile, so the primitives
    // import below is OPTIONAL: when it resolves (pre-0.2.0 installs) it wins,
    // otherwise the plugin renders with its own token-based controls mirroring
    // the host look (copied minimal from the primitives' 0.2.0 sources).
    var _uc_primitives = null
    try {
      _uc_primitives = require('@deepseek-ai/dsh-client-ui-primitives')
    } catch { _uc_primitives = null }

    /** Inline SVG icon factory (16x16 currentColor, host style). */
    function _ucIcon(pathD, size) {
      return React.createElement('svg', {
        width: size || 16, height: size || 16, viewBox: '0 0 16 16',
        fill: 'none', xmlns: 'http://www.w3.org/2000/svg',
        style: { flex: 'none', display: 'inline-block', verticalAlign: 'middle' },
        'aria-hidden': true,
      }, React.createElement('path', { d: pathD, fill: 'currentColor' }))
    }
    const uIconRefresh = (p) => _ucIcon('M7.92136 0.349152C10.3744 0.349234 12.5564 1.5052 13.9557 3.29894L15.1281 2.12759C15.3303 1.92546 15.6767 2.06943 15.6767 2.35538V5.53923C15.6766 5.71626 15.5329 5.85976 15.3559 5.86002H12.171C11.8854 5.8597 11.7426 5.51465 11.9443 5.31249L12.9641 4.29056C11.8237 2.74305 9.98908 1.74106 7.92136 1.74097C4.46436 1.74097 1.66233 4.543 1.66233 8C1.66233 11.457 4.46436 14.259 7.92136 14.259C11.3782 14.2589 14.1804 11.4569 14.1804 8H15.5722C15.5722 12.2251 12.1465 15.6507 7.92136 15.6508C3.69614 15.6508 0.270508 12.2252 0.270508 8C0.270508 3.77478 3.69614 0.349152 7.92136 0.349152Z', p && p.size)
    const uIconCheck = (p) => _ucIcon('M13.5 3.5L6.5 12.5L2.5 8', p && p.size)
    const uIconWarning = (p) => _ucIcon('M8 1.5L15 14H1L8 1.5ZM8 6V9.5M8 11.5V11.6', p && p.size)
    const uIconClose = (p) => _ucIcon('M4 4L12 12M12 4L4 12', p && p.size)
    const uIconCopy = (p) => _ucIcon('M5.5 5.5H12.5V12.5H5.5V5.5ZM3.5 10.5V3.5H10.5', p && p.size)
    const uIconFolderOpen = (p) => _ucIcon('M1.5 4H6L7.5 5.5H14.5V12.5H1.5V4ZM1.5 6.5V12.5L4 7.5H14.5', p && p.size)
    const uIconLoading = (p) => _ucIcon('M8 1.5V4M8 12V14.5M1.5 8H4M12 8H14.5M3.4 3.4L5.2 5.2M10.8 10.8L12.6 12.6M12.6 3.4L10.8 5.2M5.2 10.8L3.4 12.6', p && p.size)
    const uIconChevronDown = (p) => _ucIcon('M3 5.5L8 10.5L13 5.5', p && p.size)
    const uIconCheckCircle = (p) => _ucIcon('M8 1.5C11.59 1.5 14.5 4.41 14.5 8C14.5 11.59 11.59 14.5 8 14.5C4.41 14.5 1.5 11.59 1.5 8C1.5 4.41 4.41 1.5 8 1.5ZM5.5 8L7.2 9.7L10.5 6.5', p && p.size)
    const IconRefreshOutline16 = uIconRefresh
    const IconCheckOutline16 = uIconCheck
    const IconWarningOutline16 = uIconWarning
    const IconCloseOutline16 = uIconClose
    const IconCopyOutline16 = uIconCopy
    const IconFolderOpenOutline16 = uIconFolderOpen
    const IconLoadingOutline16 = uIconLoading
    const IconChevronDownOutline14 = uIconChevronDown
    const IconCheckCircleOutlineRegular = uIconCheckCircle

    /** Self-owned Toast: top-center banner mirroring the primitives surface. */
    function UcToast({ text, icon, tone, onDone, holdMs }) {
      const latestOnDone = React.useRef(onDone)
      React.useLayoutEffect(() => { latestOnDone.current = onDone }, [onDone])
      React.useEffect(() => {
        const timer = setTimeout(() => { try { latestOnDone.current() } catch { /* noop */ } }, (holdMs || 3000) + 1000)
        return () => { clearTimeout(timer) }
      }, [holdMs])
      const portal = (typeof document !== 'undefined' && typeof ReactDOM !== 'undefined' && ReactDOM.createPortal)
        ? ReactDOM.createPortal : null
      const el = React.createElement('div', {
        role: 'alert',
        style: {
          position: 'fixed', top: 40, left: '50%', zIndex: 1100, pointerEvents: 'none',
          display: 'flex', alignItems: 'center', gap: 10, width: 'max-content',
          maxWidth: 'min(640px, calc(100vw - 48px))', padding: '12px 16px',
          borderRadius: 'var(--dsw-radius-lg)',
          background: 'var(--dsw-alias-toast-bg)', color: 'var(--dsw-alias-toast-label)',
          fontSize: 14, lineHeight: '22px', boxShadow: 'var(--dsw-shadow-lv3)',
          transform: 'translateX(-50%)', opacity: 1,
        },
      }, [
        tone === 'success'
          ? React.createElement('span', { key: 'i', style: { display: 'grid', placeItems: 'center', flex: 'none', color: 'var(--dsw-alias-state-success-primary)' }, 'aria-hidden': true },
            React.createElement(IconCheckCircleOutlineRegular, { size: 16 }))
          : (icon !== undefined && icon !== null
            ? React.createElement('span', { key: 'i', style: { display: 'grid', placeItems: 'center', flex: 'none', color: 'var(--dsw-alias-state-warn-label)' }, 'aria-hidden': true }, icon)
            : null),
        React.createElement('span', { key: 't', style: { minWidth: 0 } }, text),
      ])
      return portal ? portal(el, document.body) : el
    }

    /** Self-owned Tooltip: hover bubble; children's handlers are chained. */
    function UcTooltip({ label, side, delayMs, children }) {
      const [pos, setPos] = React.useState(null)
      const anchor = React.useRef(null)
      const timer = React.useRef(null)
      const side_ = side || 'top'
      const show = () => {
        const el = anchor.current
        if (!el) return
        const r = el.getBoundingClientRect()
        let left = r.left + r.width / 2
        let top = r.top - 8
        if (side_ === 'bottom') top = r.bottom + 8
        setPos({ left, top })
      }
      const delayed = (fn) => {
        if (timer.current) clearTimeout(timer.current)
        timer.current = setTimeout(fn, delayMs || 0)
      }
      React.useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
      const child = React.Children.only(children)
      return React.createElement(React.Fragment, null, [
        React.cloneElement(child, {
          ref: (el) => { anchor.current = el; if (typeof child.ref === 'function') child.ref(el) },
          onMouseEnter: (e) => { if (child.props.onMouseEnter) child.props.onMouseEnter(e); delayed(show) },
          onMouseLeave: (e) => { if (child.props.onMouseLeave) child.props.onMouseLeave(e); if (timer.current) clearTimeout(timer.current); setPos(null) },
          onFocus: (e) => { if (child.props.onFocus) child.props.onFocus(e); delayed(show) },
          onBlur: (e) => { if (child.props.onBlur) child.props.onBlur(e); if (timer.current) clearTimeout(timer.current); setPos(null) },
        }),
        pos === null ? null : React.createElement('span', {
          role: 'tooltip',
          style: {
            position: 'fixed', left: pos.left, top: pos.top, zIndex: 1200,
            transform: side_ === 'bottom' ? 'translateX(-50%)' : 'translateX(-50%) translateY(-100%)',
            padding: '4px 8px', borderRadius: 'var(--dsw-radius-md)',
            background: 'var(--dsw-alias-tooltip-bg)', color: 'var(--dsw-alias-tooltip-label)',
            fontSize: 12, lineHeight: '16px', whiteSpace: 'nowrap',
            boxShadow: 'var(--dsw-shadow-lv2)', pointerEvents: 'none',
          },
        }, typeof label === 'function' ? label() : label),
      ])
    }

    /** Resolve the shared controls: prefer the primitives row (pre-0.2.0), else self-owned. */
    const Toast = (_uc_primitives && _uc_primitives.Toast) || UcToast
    const Tooltip = (_uc_primitives && _uc_primitives.Tooltip) || UcTooltip
    const Menu = (_uc_primitives && _uc_primitives.Menu) || null
    const writeClipboard = (_uc_primitives && _uc_primitives.writeClipboard) || (async (text) => {
      try { await navigator.clipboard.writeText(text); return { ok: true } } catch (e) { return { ok: false, error: e } }
    })

    const SLOT = 'conversation.input.right'
    const ROW_ID = 'composer-provider-label'
    const ROW_ORDER = 10
    const NS = 'composer-provider-label'
    const SETTINGS_NS = 'dsh-composer-provider-label'
    /** 0.2.0 keys the aliases section by the PROFILE ENTRY id (the manager writes it). */
    const SETTINGS_NS_ENTRY = 'composer-provider-label'
    const STORE_KEY = 'dsh.composer-provider-label.v1'
    const SCOPE_ALL = 'all'
    const SCOPE_PROVIDER = 'provider'

    /** Default short-name map, mirrored by the node half (tests assert equality). */
    const BUILTIN_ALIASES = Object.freeze({ 'deepseek-official': 'office' })
    /** Tooltip line separator, matching core's \` · \` effort separator. */
    const SEP = ' · '
    /** Scope class on the menu wrapper; the injected stylesheet keys off it. */
    const PICKER_CLASS = 'cpl-picker'
    /**
     * Scope class handed to the primitive's `listClassName`: the only style hook
     * that reaches the dropdown card itself. The primitive's `className` lands on
     * the anchor wrapper, and core's `MenuSurface` renders a decorative material
     * backdrop as the card's FIRST child — so a `> div:first-child` rule hits the
     * backdrop and never bounds the items area.
     */
    const LIST_CLASS = 'cpl-picker-list'
    const STYLE_ID = 'dsh-composer-provider-label-style'
    /**
     * Card height cap that keeps five stacked rows visible; the back row and the
     * pinned footer stay reachable, and a longer list scrolls inside the card
     * instead of growing past the viewport (in-place cards get no viewport
     * clamping, so an unbounded list pushes its own first rows off screen).
     * Geometry from ui-primitives Menu.module.css at `dense: true`: stacked row
     * 46px (20px label + 2px gap + 16px detail + 2x4px padding), plain row 30px
     * (its min-height), separator 7px, pinned footer 67px, card padding 8px.
     */
    const ROW_STACKED_HEIGHT = 46
    const ROW_PLAIN_HEIGHT = 30
    const SEPARATOR_HEIGHT = 7
    const FOOTER_HEIGHT = 67
    const CARD_PADDING = 8
    const LIST_VISIBLE_ROWS = 5
    const LIST_MAX_HEIGHT = LIST_VISIBLE_ROWS * ROW_STACKED_HEIGHT
      + ROW_PLAIN_HEIGHT + SEPARATOR_HEIGHT + FOOTER_HEIGHT + CARD_PADDING

    // --- locale ---------------------------------------------------------------

    const zhDict = {
      'aria.provider': '模型提供方',
      'aria.select': '选择提供方与模型',
      'aria.busy': '正在切换模型',
      'tooltip.provider': '提供方',
      'tooltip.model': '模型',
      'tooltip.effort': '推理档',
      'tooltip.source': '路由来源',
      'source.explicit': '本会话显式选择',
      'source.reused': '沿用上一条请求',
      'source.default': '跟随 profile 默认',
      'menu.provider': '提供方',
      'menu.model': '模型',
      'menu.back': '返回',
      'menu.scope.all': '全部提供方',
      'menu.scope.provider': '仅当前提供方',
      'menu.retry': '重试加载',
      'menu.currentRoute': '当前路由',
      'menu.failed': '加载失败',
      'menu.empty.all': '暂无可用模型',
      'menu.empty.provider': '该提供方暂无可用模型',
      'menu.showAll': '切回全部提供方',
      'menu.unavailable': '该会话不允许切换模型',
      'menu.noModel': '未选择',
      'menu.effort': '推理档',
      'menu.effortNone': '不支持',
      'menu.effortUnknown': '未知',
      'menu.effortDefault': '提供方默认',
      'menu.effortEmpty': '该模型不支持推理档',
      'error.catalog': '模型目录加载失败',
      'error.write': '切换失败',
    }

    const enDict = {
      'aria.provider': 'Model provider',
      'aria.select': 'Choose provider and model',
      'aria.busy': 'Switching model',
      'tooltip.provider': 'Provider',
      'tooltip.model': 'Model',
      'tooltip.effort': 'Reasoning effort',
      'tooltip.source': 'Route source',
      'source.explicit': 'explicitly chosen for this session',
      'source.reused': 'carried over from the last request',
      'source.default': 'following the profile default',
      'menu.provider': 'Provider',
      'menu.model': 'Model',
      'menu.back': 'Back',
      'menu.scope.all': 'All providers',
      'menu.scope.provider': 'Current provider only',
      'menu.retry': 'Retry loading',
      'menu.currentRoute': 'Current route',
      'menu.failed': 'Failed to load',
      'menu.empty.all': 'No models available',
      'menu.empty.provider': 'No models for this provider',
      'menu.showAll': 'Show all providers',
      'menu.unavailable': 'This session cannot switch models',
      'menu.noModel': 'Not selected',
      'menu.effort': 'Effort',
      'menu.effortNone': 'Unsupported',
      'menu.effortUnknown': 'Unknown',
      'menu.effortDefault': 'Provider default',
      'menu.effortEmpty': 'This model offers no reasoning tiers',
      'error.catalog': 'Failed to load the model catalog',
      'error.write': 'Switch failed',
    }

    var __locale = null

    function localeFallbackLang() {
      if (typeof navigator === 'undefined') return 'zh'
      for (const tag of (navigator.languages || []).concat([navigator.language])) {
        const primary = String(tag || '').toLowerCase().split('-')[0]
        if (primary === 'zh' || primary === 'en') return primary
      }
      return 'zh'
    }

    /** Resolve a key through the locale service, falling back to the sniffed dict. */
    function __t(key) {
      if (__locale && typeof __locale.translate === 'function') {
        const text = __locale.translate(NS, key)
        if (typeof text === 'string' && text !== key) return text
      }
      return (localeFallbackLang() === 'en' ? enDict : zhDict)[key] || key
    }

    /** Re-render on locale snapshot changes (entries without the \`t\` seat). */
    function useLocaleRevision() {
      const [, setRev] = useState(0)
      useEffect(() => {
        if (!__locale || typeof __locale.subscribe !== 'function') return undefined
        return __locale.subscribe(() => setRev((v) => v + 1))
      }, [])
    }

    // --- read-only diagnostics (no message content) ---------------------------

    var __diag = {
      loaded: true,
      applied: false,
      mounted: 0,
      catalogStatus: 'idle',
      lastProvider: null,
      lastShort: null,
      aliasSource: 'builtin',
      scope: SCOPE_ALL,
      writes: 0,
      lastWrite: null,
      writeStatus: 'idle',
    }
    try { if (typeof window !== 'undefined') window.__cpl = __diag } catch { /* no window */ }

    // --- module cache: catalog + aliases + scope (per host generation) --------

    var __catalog = null
    var __catalogStatus = 'idle' // idle | loading | ready | error
    var __catalogGeneration = 0
    var __catalogInflight = null
    var __aliases = Object.assign({}, BUILTIN_ALIASES)
    var __aliasLoadQueued = false
    var __listeners = new Set()
    var __write = { status: 'idle', sessionId: null, message: null }
    // Revision of the profile settings snapshot this client last read; every
    // scope write carries it as the edit baseline. The profile store is the
    // source of truth once available; localStorage is only a one-shot legacy
    // import source (and a fallback when no settings controller exists).
    var __settingsRevision = undefined

    function __notify() {
      for (const listener of [...__listeners]) {
        try { listener() } catch { /* one bad subscriber must not stall the rest */ }
      }
    }

    function __subscribe(listener) {
      __listeners.add(listener)
      return () => { __listeners.delete(listener) }
    }

    // --- display-scope preference (localStorage only; no settings key) --------

    /** localStorage access that also works inside the Node test harness. */
    function getStorage() {
      try {
        if (typeof localStorage !== 'undefined' && localStorage) return localStorage
      } catch { /* access denied */ }
      try {
        if (typeof window !== 'undefined' && window.localStorage) return window.localStorage
      } catch { /* access denied */ }
      return null
    }

    /** Normalize a stored/raw value to one of the two supported scopes. */
    function parseScope(raw) {
      return raw === SCOPE_PROVIDER ? SCOPE_PROVIDER : SCOPE_ALL
    }

    function readScope(storage) {
      try {
        const raw = storage && storage.getItem(STORE_KEY)
        if (!raw) return SCOPE_ALL
        const parsed = JSON.parse(raw)
        return parseScope(parsed && parsed.scope)
      } catch {
        return SCOPE_ALL
      }
    }

    function writeScope(storage, scope) {
      try {
        if (storage) storage.setItem(STORE_KEY, JSON.stringify({ scope: parseScope(scope) }))
      } catch { /* storage full/unavailable: the in-memory scope still applies */ }
    }

    /** Explicit legacy localStorage value (null when absent or malformed). */
    function readLegacyScope(storage) {
      try {
        const raw = storage && storage.getItem(STORE_KEY)
        if (!raw) return null
        const parsed = JSON.parse(raw)
        if (!parsed || typeof parsed !== 'object') return null
        if (parsed.scope !== SCOPE_ALL && parsed.scope !== SCOPE_PROVIDER) return null
        return parsed.scope
      } catch { return null }
    }

    var __listScope = readScope(getStorage())
    // Last server-confirmed snapshot. The visible scope may be optimistic while
    // writes are queued, but a refusal/conflict always rolls back to this
    // confirmed value — never to another unconfirmed click.
    var __confirmedScope = __listScope
    var __confirmEpoch = 0
    var __describeSeq = 0
    var __pendingScopeWrites = 0
    var __scopeWriteTail = Promise.resolve()
    __diag.scope = __listScope

    function __finishScopeDisplay() {
      if (__pendingScopeWrites === 0) {
        __listScope = __confirmedScope
        __diag.scope = __confirmedScope
      }
    }

    /** One serialized settings write. Its revision baseline is the last
     * acknowledged revision at send time (never a fresh re-read), and its
     * response is only adopted if no newer confirmation landed meanwhile. */
    function __commitScopeWrite(settings, want) {
      if (typeof __settingsRevision !== 'string') {
        __pendingScopeWrites -= 1
        __diag.scopePersist = 'error'
        __diag.scopePersistError = 'revision-required: no acknowledged baseline revision'
        __finishScopeDisplay()
        __notify()
        return Promise.resolve(false)
      }
      const baseRevision = __settingsRevision
      return Promise.resolve()
        .then(() => settings.update(SETTINGS_NS_ENTRY, { scope: want }, __settingsRevision))
        .then((response) => {
          if (!__isOk(response)) throw new Error(__errorText(response))
          const value = __value(response)
          const acknowledged = value && typeof value.revision === 'string'
          if (acknowledged && __settingsRevision === baseRevision) {
            __settingsRevision = value.revision
            const effective = value.settings && typeof value.settings === 'object' ? value.settings.scope : undefined
            __confirmedScope = (effective === SCOPE_ALL || effective === SCOPE_PROVIDER) ? effective : want
            __confirmEpoch += 1
            __diag.scopePersist = 'ok'
            delete __diag.scopePersistError
          } else if (acknowledged && __settingsRevision === value.revision) {
            // The same revision was already adopted (e.g. by a describe).
            __diag.scopePersist = 'ok'
            delete __diag.scopePersistError
          } else {
            // A newer confirmation landed while the write was in flight; keep it.
            __diag.scopePersist = 'stale'
            __diag.scopePersistError = 'settings state changed while saving; reload required'
          }
          __pendingScopeWrites -= 1
          __finishScopeDisplay()
          __notify()
          return true
        })
        .catch((error) => {
          __pendingScopeWrites -= 1
          __diag.scopePersist = 'error'
          __diag.scopePersistError = (error && error.message) ? String(error.message) : String(error)
          __finishScopeDisplay()
          __notify()
          return false
        })
    }

    /**
     * Apply + persist the display scope. With a settings controller writes are
     * serialized in click order, each carrying the last confirmed revision
     * (never silently retried with a fresh revision). Without one, the legacy
     * localStorage path stays.
     */
    function __setListScope(next) {
      const want = parseScope(next)
      const settings = __settingsOf()
      if (settings && typeof settings.update === 'function') {
        __pendingScopeWrites += 1
        __listScope = want
        __diag.scope = want
        __notify()
        const turn = __scopeWriteTail.then(() => __commitScopeWrite(settings, want))
        __scopeWriteTail = turn.catch(() => false)
        return turn
      }
      __listScope = want
      __diag.scope = want
      __notify()
      writeScope(getStorage(), __listScope)
      return Promise.resolve(true)
    }

    // --- scoped stylesheet (the one bit of DOM this bundle adds) --------------

    var __styleInjected = false

    /**
     * Cap the menu card once per page. The core Menu primitive owns the card's
     * DOM, so the only way to bound its height is a scoped rule. Two anchors keep
     * it honest: `listClassName` puts the scope class on the card itself, and
     * `[role="menu"]` outranks the primitive's own `.scrollable` cap whatever the
     * sheet order. The second rule keeps the items area scrolling (the card is a
     * flex column, so the cap lands on the items area while the footer stays put)
     * even if a future primitive drops its own overflow rule. A missing head
     * (tests, exotic clients) is a silent skip: the primitive's own viewport cap
     * still applies.
     */
    function ensureStyleSheet() {
      if (__styleInjected) return
      try {
        const doc = typeof document !== 'undefined' ? document : null
        const head = doc && doc.head
        if (!head || typeof doc.createElement !== 'function') return
        __styleInjected = true
        if (typeof doc.getElementById === 'function' && doc.getElementById(STYLE_ID)) return
        const style = doc.createElement('style')
        style.id = STYLE_ID
        // The viewport is the presentation child that is NOT the pinned footer.
        const card = '[role="menu"].' + LIST_CLASS
        style.textContent = card + ' { max-height: ' + LIST_MAX_HEIGHT + 'px; }'
          + ' ' + card + ' > div[role="presentation"]:not(:last-child) { overflow-y: auto; }'
        if (typeof head.appendChild === 'function') head.appendChild(style)
      } catch { /* no DOM: the primitive's own viewport cap still applies */ }
    }

    // --- service resolution (mirrors dsh-open-session-workdir's proven shape) --

    var __ctx = null
    var __scope = null
    var __session = null
    var __models = null
    var __settings = null
    var __sessions = null
    var __remoteRoot = null

    function __readService(ctx, name) {
      try {
        if (ctx && typeof ctx.get === 'function') {
          const viaGet = ctx.get(name)
          if (viaGet) return viaGet
        }
      } catch { /* unknown or unmounted name: fall through */ }
      if (name.indexOf('.') !== -1) return null
      try {
        return (ctx && ctx[name]) || null
      } catch {
        return null
      }
    }

    function __readRemoteController(ctx, controller) {
      if (!ctx) return null
      const viaDotted = __readService(ctx, 'remote.' + controller)
      if (viaDotted) return viaDotted
      const root = __readService(ctx, 'remote')
      try {
        return (root && root[controller]) || (ctx.remote && ctx.remote[controller]) || null
      } catch {
        return null
      }
    }

    function __sessionOf() {
      if (__session) return __session
      for (const scope of [__scope, __ctx]) {
        const controller = __readRemoteController(scope, 'session')
        if (controller) { __session = controller; return controller }
      }
      return null
    }

    /** 0.3.0-rc.2+: the model catalog moved from remote.session to remote.models. */
    function __modelsOf() {
      if (__models) return __models
      for (const scope of [__scope, __ctx]) {
        const controller = __readRemoteController(scope, 'models')
        if (controller) { __models = controller; return controller }
      }
      return null
    }

    /** Pick the catalog source by capability: new remote.models.catalog(), else legacy session.modelCatalog(). */
    function __catalogSource() {
      const models = __modelsOf()
      if (models && typeof models.catalog === 'function') return () => models.catalog()
      const session = __sessionOf()
      if (session && typeof session.modelCatalog === 'function') return () => session.modelCatalog()
      return null
    }

    function __settingsOf() {
      if (__settings) return __settings
      for (const scope of [__scope, __ctx]) {
        const controller = __readRemoteController(scope, 'settings')
        if (controller) { __settings = controller; return controller }
      }
      return null
    }

    /** The \`sessions\` client service, used only to detect subagent-owned sessions. */
    function __sessionsOf() {
      if (__sessions) return __sessions
      for (const scope of [__scope, __ctx]) {
        const service = __readService(scope, 'sessions')
        if (service) { __sessions = service; return service }
      }
      return null
    }

    /**
     * Whether this session may have its model route switched from the client.
     * Addressed subagent sessions cannot; when the service is unreachable we stay
     * optimistic and let the host reject (it answers \`session/agent-busy\`).
     */
    function canSelect(sessionId) {
      const sessions = __sessionsOf()
      try {
        if (sessions && typeof sessions.subagentAddress === 'function') {
          return sessions.subagentAddress(sessionId) === undefined
        }
      } catch { /* fall through to optimistic */ }
      return true
    }

    // --- remote Result envelope helpers ---------------------------------------

    function __isOk(result) {
      if (result === undefined || result === null) return true
      if (typeof result === 'object' && 'ok' in result) return result.ok === true
      return true
    }

    function __value(result) {
      if (result && typeof result === 'object' && 'value' in result) return result.value
      return result
    }

    /** Human-readable failure text from a RemoteResult envelope. */
    function __errorText(result) {
      if (result && typeof result === 'object' && result.error) {
        const code = result.error.code ? String(result.error.code) : ''
        const message = result.error.message ? String(result.error.message) : ''
        if (code && message) return code + ': ' + message
        return message || code
      }
      return __t('error.write')
    }

    // --- pure display helpers (exported on __diag for the harness) -------------

    /**
     * Strip a trailing parenthetical tail and its preceding space:
     * \`ARK (Coding Plan)\` -> \`ARK\`; \`A (B) (C)\` -> \`A (B)\` (last tail only);
     * a name that is nothing but a parenthetical is kept whole.
     */
    function stripParenthetical(text) {
      const source = String(text === undefined || text === null ? '' : text).trim()
      const match = source.match(/^(.*?)\s*[（(][^）)]*[）)]$/)
      if (match && match[1] && match[1].trim()) return match[1].trim()
      return source
    }

    /** Raw (untrimmed) provider display name from the catalog, or null. */
    function providerDisplayName(providerId, catalog) {
      if (!providerId || !catalog || !Array.isArray(catalog.groups)) return null
      const group = catalog.groups.find((entry) => entry && entry.id === providerId)
      if (group && typeof group.name === 'string' && group.name) return group.name
      return null
    }

    /** Short label: aliases (user over built-in) -> stripped display name -> raw id. */
    function shortNameOf(providerId, catalog, aliases) {
      if (!providerId) return ''
      const aliased = aliases && aliases[providerId]
      if (typeof aliased === 'string' && aliased.length > 0) return aliased
      const display = providerDisplayName(providerId, catalog)
      if (display) return stripParenthetical(display) || display
      return providerId
    }

    /**
     * Effective route = \`projection.next\` (session's durable next-request
     * selection) -> \`lastUsed\` -> catalog.default. Same rule as core's
     * ModelDirectory.current, so the label can never disagree with the model
     * name the core selector renders.
     */
    function resolveRoute(projection, catalog) {
      if (projection) {
        if (projection.next && projection.next.provider) return projection.next
        if (projection.lastUsed && projection.lastUsed.provider) return projection.lastUsed
      }
      if (catalog && catalog.default && catalog.default.provider) return catalog.default
      return null
    }

    function sameRoute(left, right) {
      return !!(left && right && left.provider === right.provider && left.model === right.model)
    }

    /** Classify where the effective route came from (for the tooltip). */
    function routeSourceKey(projection, route) {
      if (!projection || !route) return 'source.default'
      if (projection.next && projection.next.provider) {
        if (projection.lastUsed && sameRoute(projection.next, projection.lastUsed)) return 'source.reused'
        return 'source.explicit'
      }
      if (projection.lastUsed && projection.lastUsed.provider && sameRoute(route, projection.lastUsed)) {
        return 'source.reused'
      }
      return 'source.default'
    }

    /** Advertised models of one provider (empty when unknown / failed). */
    function modelsOf(catalog, providerId) {
      if (!providerId || !catalog || !Array.isArray(catalog.groups)) return []
      const group = catalog.groups.find((entry) => entry && entry.id === providerId)
      return group && Array.isArray(group.models) ? group.models : []
    }

    /** The catalog entry for one exact route, or null. */
    function modelEntryOf(catalog, providerId, modelId) {
      const models = modelsOf(catalog, providerId)
      for (const model of models) {
        if (model && model.id === modelId) return model
      }
      return null
    }

    /** Short model label: display name with its parenthetical tail stripped. */
    function modelShortNameOf(model, modelId) {
      if (model && typeof model.name === 'string' && model.name) {
        return stripParenthetical(model.name) || model.name
      }
      return modelId ? String(modelId) : ''
    }

    /** Localized label of an effort id for one catalog model, or undefined. */
    function effortLabelOf(model, effortId) {
      if (!model || !model.reasoning || !Array.isArray(model.reasoning.efforts)) return undefined
      if (effortId === undefined || effortId === null || effortId === '') return undefined
      const found = model.reasoning.efforts.find((entry) => entry && entry.id === effortId)
      return found && typeof found.name === 'string' && found.name ? found.name : String(effortId)
    }

    /** The effort the effective route would use (explicit, else the model default). */
    function effectiveEffortOf(route, model) {
      if (route && route.reasoningEffort) return route.reasoningEffort
      if (model && model.reasoning && model.reasoning.defaultEffort) return model.reasoning.defaultEffort
      return undefined
    }

    /**
     * The reasoning tiers one catalog model advertises, in catalog order.
     * A model without `reasoning` advertises none (empty array). When the
     * model declares no `defaultEffort` the provider picks, so an explicit
     * "provider default" option (empty id) leads the list; a declared default
     * missing from `efforts` is appended so the live route always has a row.
     */
    function effortOptionsOf(model) {
      const reasoning = model && model.reasoning
      if (!reasoning || typeof reasoning !== 'object') return []
      const levels = Array.isArray(reasoning.efforts)
        ? reasoning.efforts.filter((level) => level && typeof level.id === 'string' && level.id)
        : []
      const declared = typeof reasoning.defaultEffort === 'string' && reasoning.defaultEffort
        ? reasoning.defaultEffort
        : ''
      if (levels.length === 0 && !declared) return []
      const options = []
      if (!declared) options.push({ id: '', name: '', detail: '', providerDefault: true })
      for (const level of levels) {
        options.push({
          id: level.id,
          name: typeof level.name === 'string' && level.name ? level.name : level.id,
          detail: typeof level.description === 'string' ? level.description : '',
          providerDefault: false,
        })
      }
      if (declared && !levels.some((level) => level.id === declared)) {
        options.push({ id: declared, name: declared, detail: '', providerDefault: false })
      }
      return options
    }

    /**
     * Resolve the complete selection a provider click must submit.
     * Keep the current model when it still belongs to the clicked provider;
     * otherwise prefer the profile default when it belongs there; otherwise the
     * provider's first advertised model. The current effort is preserved only
     * when the new model still advertises it.
     */
    function chooseSelection(providerId, current, catalog) {
      if (!providerId) return null
      const models = modelsOf(catalog, providerId)
      const currentModelId = current && current.provider === providerId ? current.model : null
      let modelId = null
      if (currentModelId && models.some((model) => model && model.id === currentModelId)) {
        modelId = currentModelId
      } else {
        const fallback = catalog && catalog.default && catalog.default.provider === providerId
          ? catalog.default.model
          : null
        if (fallback && models.some((model) => model && model.id === fallback)) {
          modelId = fallback
        } else if (models.length > 0) {
          modelId = models[0].id
        }
      }
      if (!modelId) return null
      const entry = modelEntryOf(catalog, providerId, modelId)
      const wanted = current && current.reasoningEffort
      const effort = wanted && entry && entry.reasoning && Array.isArray(entry.reasoning.efforts)
        && entry.reasoning.efforts.some((level) => level && level.id === wanted)
        ? wanted
        : undefined
      return { provider: providerId, model: modelId, ...(effort === undefined ? {} : { reasoningEffort: effort }) }
    }

    /**
     * Rows of the provider level, in catalog order, plus failures (disabled) and
     * a synthetic first row when the current provider is not advertised.
     */
    function providerRows(catalog, currentProviderId, aliases) {
      const rows = []
      const groups = catalog && Array.isArray(catalog.groups) ? catalog.groups : []
      const failures = catalog && Array.isArray(catalog.failures) ? catalog.failures : []
      const advertised = new Set(groups.map((group) => group && group.id).filter(Boolean))
      if (currentProviderId && !advertised.has(currentProviderId)) {
        rows.push({
          id: currentProviderId,
          label: shortNameOf(currentProviderId, catalog, aliases),
          detail: providerDisplayName(currentProviderId, catalog) || currentProviderId,
          current: true,
          synthetic: true,
          disabled: false,
          failure: null,
        })
      }
      for (const group of groups) {
        if (!group || !group.id) continue
        rows.push({
          id: group.id,
          label: shortNameOf(group.id, catalog, aliases),
          detail: typeof group.name === 'string' ? group.name : group.id,
          current: group.id === currentProviderId,
          synthetic: false,
          disabled: false,
          failure: null,
        })
      }
      for (const failure of failures) {
        if (!failure || !failure.id) continue
        if (advertised.has(failure.id)) continue // advertised wins; never emit a duplicate id
        rows.push({
          id: failure.id,
          label: shortNameOf(failure.id, catalog, aliases),
          detail: typeof failure.name === 'string' ? failure.name : failure.id,
          current: failure.id === currentProviderId,
          synthetic: false,
          disabled: true,
          failure: typeof failure.message === 'string' ? failure.message : '',
        })
      }
      return rows
    }

    /**
     * Rows of the model level for one display scope. \`all\` emits a heading per
     * provider (alias + display name) followed by its models; \`provider\` emits
     * only the current provider's models and no heading.
     */
    function modelRows(catalog, current, scope, aliases) {
      const rows = []
      const groups = catalog && Array.isArray(catalog.groups) ? catalog.groups : []
      const wanted = parseScope(scope) === SCOPE_PROVIDER ? (current && current.provider) : null
      for (const group of groups) {
        if (!group || !group.id || !Array.isArray(group.models)) continue
        if (wanted && group.id !== wanted) continue
        if (!wanted) {
          rows.push({
            kind: 'heading',
            id: 'heading:' + group.id,
            text: shortNameOf(group.id, catalog, aliases) + SEP + (group.name || group.id),
          })
        }
        for (const model of group.models) {
          if (!model || !model.id) continue
          rows.push({
            kind: 'model',
            id: 'model:' + group.id + ':' + model.id,
            provider: group.id,
            model: model.id,
            label: modelShortNameOf(model, model.id),
            detail: model.id,
            selected: !!(current && current.provider === group.id && current.model === model.id),
          })
        }
      }
      return rows
    }

    // --- catalog + aliases loading (render-driven, one in-flight each) ---------

    function __invalidateCatalog(clear) {
      __catalogGeneration += 1
      __catalogInflight = null
      __catalogStatus = 'idle'
      if (clear) __catalog = null
    }

    function __startCatalogLoad(force) {
      if (__catalogInflight) return
      const loadCatalog = __catalogSource()
      if (!loadCatalog) return
      if (force) __invalidateCatalog(false)
      const generation = __catalogGeneration
      __catalogStatus = 'loading'
      __diag.catalogStatus = 'loading'
      __notify()
      const operation = Promise.resolve()
        .then(() => loadCatalog())
        .then((response) => {
          if (generation !== __catalogGeneration) return
          if (__isOk(response)) {
            __catalog = __value(response) || null
            __catalogStatus = 'ready'
          } else {
            __catalogStatus = 'error'
          }
          __diag.catalogStatus = __catalogStatus
          __notify()
        })
        .catch(() => {
          if (generation !== __catalogGeneration) return
          __catalogStatus = 'error'
          __diag.catalogStatus = 'error'
          __notify()
        })
        .finally(() => {
          if (generation === __catalogGeneration) __catalogInflight = null
        })
      __catalogInflight = operation
    }

    function __loadAliases(settings) {
      const seq = ++__describeSeq
      const epoch = __confirmEpoch
      return Promise.resolve()
        .then(() => settings.describe())
        .then((response) => {
          if (!__isOk(response)) return null
          // A newer describe, a reconnect invalidation, or a confirmed write
          // makes this response stale: never let it roll state backwards.
          if (seq !== __describeSeq || epoch !== __confirmEpoch) return null
          const view = __value(response)
          const rows = view && Array.isArray(view.namespaces) ? view.namespaces : []
          // 0.2.0: the entry id carries the section; 0.1.x: the declared section ns.
          const row = rows.find((entry) => entry && (entry.ns === SETTINGS_NS_ENTRY || entry.ns === SETTINGS_NS))
          const rowRevision = row && typeof row.revision === 'string' ? row.revision : null
          if (rowRevision !== null) __settingsRevision = rowRevision
          const raw = row && row.value && typeof row.value === 'object' ? row.value : {}
          const value = raw.providerAliases
          if (value !== undefined && value !== null && typeof value === 'object') {
            // User entries overlay the built-in map; the built-ins stay as a floor.
            const merged = Object.assign({}, BUILTIN_ALIASES)
            for (const key of Object.keys(value)) {
              const entry = value[key]
              if (typeof entry === 'string' && entry.length > 0) merged[key] = entry
            }
            __aliases = merged
            __diag.aliasSource = 'settings'
          }
          // The profile store is authoritative for the display scope whenever
          // the row carries one; a pending optimistic click stays visible.
          if (raw.scope === SCOPE_ALL || raw.scope === SCOPE_PROVIDER) {
            __confirmedScope = raw.scope
            if (__pendingScopeWrites === 0) {
              __listScope = raw.scope
              __diag.scope = raw.scope
            }
          }
          __notify()
          // First contact only: migrate an explicit legacy localStorage scope
          // through importOnce (fills missing fields only, ledger prevents
          // resurrection after a reset). It shares the serialized write queue.
          const legacy = readLegacyScope(getStorage())
          if (legacy === null || typeof settings.importOnce !== 'function' || rowRevision === null) return null
          return __enqueueScopeImport(settings, legacy, seq, epoch, __settingsRevision)
        })
        .catch(() => { /* keep built-in aliases and confirmed state */ })
    }

    /** Legacy import is a write like any other: serialized behind pending
     * writes, based on the revision from its own describe, skipped when more
     * recent state was confirmed or a later describe/reconnect superseded it. */
    function __enqueueScopeImport(settings, legacy, seq, epoch, baseRevision) {
      const task = __scopeWriteTail.then(() => {
        if (seq !== __describeSeq || epoch !== __confirmEpoch) return false
        if (typeof __settingsRevision !== 'string' || __settingsRevision !== baseRevision) return false
        if (__pendingScopeWrites > 0) return false
        return Promise.resolve()
          .then(() => settings.importOnce(SETTINGS_NS_ENTRY, { scope: legacy }, __settingsRevision))
          .then((imported) => {
            if (!__isOk(imported)) return false
            // A newer confirmation landed while importOnce was in flight: keep it.
            if (__settingsRevision !== baseRevision) return false
            const result = __value(imported)
            const importedRevision = result && typeof result.revision === 'string' ? result.revision : baseRevision
            const stored = result && result.settings && typeof result.settings === 'object' ? result.settings.scope : undefined
            __settingsRevision = importedRevision
            if (stored === SCOPE_ALL || stored === SCOPE_PROVIDER) __confirmedScope = stored
            __confirmEpoch += 1
            if (__pendingScopeWrites === 0) {
              __listScope = __confirmedScope
              __diag.scope = __confirmedScope
            }
            __diag.scopeImport = 'ok'
            // The legacy copy has been handed over; drop it so later mounts
            // do not re-submit it (a reset value must not be re-imported).
            try { const storage = getStorage(); if (storage && typeof storage.removeItem === 'function') storage.removeItem(STORE_KEY) } catch { /* guarded */ }
            __notify()
            return true
          })
          .catch(() => { /* keep the stored/default scope; legacy stays untouched */ return false })
      })
      __scopeWriteTail = task.catch(() => false)
      return task
    }

    /** Kick pending loads once the required controllers are in reach. */
    function __ensureLoaded() {
      if (__catalogSource()) {
        // Only the initial/invalidated state loads implicitly. A failure waits for
        // the retry entry: auto-retrying on every render would storm the host and
        // flicker the error entry between 'loading' and 'error'.
        if (__catalogStatus === 'idle') __startCatalogLoad()
      }
      const settings = __settingsOf()
      if (settings && typeof settings.describe === 'function' && !__aliasLoadQueued) {
        __aliasLoadQueued = true
        __loadAliases(settings)
      }
    }

    // --- the write path (the ONLY state-changing call in this bundle) ---------

    /**
     * Submit one complete selection for one session. Returns whether the host
     * accepted it; every outcome lands on the shared write state so the label
     * can show busy/error without a toast.
     */
    function __selectRoute(session, sessionId, selection) {
      if (!session || typeof session.selectModel !== 'function' || !selection) {
        __write = { status: 'error', sessionId, message: __t('error.write') }
        __diag.writeStatus = 'error'
        __notify()
        return Promise.resolve(false)
      }
      __write = { status: 'selecting', sessionId, message: null }
      __diag.writeStatus = 'selecting'
      __diag.lastWrite = {
        provider: selection.provider,
        model: selection.model,
        reasoningEffort: selection.reasoningEffort,
      }
      __notify()
      const request = {
        sessionId,
        provider: selection.provider,
        model: selection.model,
        ...(selection.reasoningEffort === undefined ? {} : { reasoningEffort: selection.reasoningEffort }),
      }
      __diag.writes += 1
      return Promise.resolve()
        .then(() => session.selectModel(request))
        .then((result) => {
          if (!__isOk(result)) {
            __write = { status: 'error', sessionId, message: __errorText(result) }
            __diag.writeStatus = 'error'
            __notify()
            return false
          }
          __write = { status: 'idle', sessionId: null, message: null }
          __diag.writeStatus = 'idle'
          __notify()
          return true
        })
        .catch((error) => {
          __write = {
            status: 'error',
            sessionId,
            message: String(error && error.message ? error.message : error),
          }
          __diag.writeStatus = 'error'
          __notify()
          return false
        })
    }

    // --- the label + menu -----------------------------------------------------

    /**
     * 胶囊 chip 的外观常量，本插件入口的三种形态共用（可点按钮、无 Menu 原语时的
     * 只读 span、目录加载失败时的 '!' 错误按钮）。
     *
     * 几何抄自旁边核心模型座位的 `ModelSelect.module.css` 的 `.trigger`：28px 高、
     * 24px 圆角（28px 高下即完整胶囊）；两侧内边距取 10px，比座位那 8px 宽一档，
     * 免得 provider 名字贴住边框。
     *
     * 底色只用主题 token `--dsw-alias-interactive-bg-hover-solid`（深色主题深底、
     * 浅色主题浅底）。若当前主题/皮肤用 `background-color: … !important` 重绘
     * composer 里的按钮（ice-princess 的 patches.css 就是这么做的），**让它赢**：
     * 此时本 chip 会与模型座位拿到同一个底色，正是想要的效果，插件不与其争优先级。
     *
     * `box-sizing: border-box` 让 `maxWidth: 11em` 这个省略号上限把内边距算在内，
     * 窄窗口下不会比以前多占宽度。
     */
    const labelStyle = {
      color: 'var(--dsw-alias-label-tertiary)',
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      gap: '2px',
      boxSizing: 'border-box',
      height: '28px',
      maxWidth: '11em',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
      flex: 'none',
      fontSize: 'inherit',
      lineHeight: 'inherit',
      background: 'var(--dsw-alias-interactive-bg-hover-solid)',
      border: 'none',
      borderRadius: '24px',
      padding: '0 10px',
      cursor: 'pointer',
      font: 'inherit',
    }

    const readOnlyStyle = Object.assign({}, labelStyle, { cursor: 'default' })

    const errorDotStyle = {
      display: 'inline-block',
      width: '6px',
      height: '6px',
      borderRadius: '50%',
      marginLeft: '4px',
      background: 'var(--dsw-alias-state-error-primary)',
      flex: 'none',
    }

    const rowLabelStyle = {
      display: 'flex',
      alignItems: 'center',
      gap: '8px',
      width: '100%',
      minWidth: 0,
    }

    const rowTitleStyle = { flex: 'none', color: 'var(--dsw-alias-label-primary)' }
    const rowValueStyle = {
      flex: '1 1 auto',
      minWidth: 0,
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
      textAlign: 'right',
      color: 'var(--dsw-alias-label-tertiary)',
    }
    const rowChevronStyle = { flex: 'none', color: 'var(--dsw-alias-label-tertiary)' }

    const rowCopyStyle = { display: 'flex', flexDirection: 'column', minWidth: 0, gap: '2px' }
    const rowDetailStyle = {
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
      fontSize: '12px',
      lineHeight: '16px',
      color: 'var(--dsw-alias-label-tertiary)',
    }

    /** Two-column row: title on the left, current value + chevron on the right. */
    function entryRow(title, value) {
      return React.createElement('span', { style: rowLabelStyle }, [
        React.createElement('span', { key: 'title', style: rowTitleStyle }, title),
        React.createElement('span', { key: 'value', style: rowValueStyle }, value),
        React.createElement('span', { key: 'chevron', style: rowChevronStyle },
          IconChevronDownOutline14
            ? React.createElement(IconChevronDownOutline14, { className: undefined })
            : '\u203A'),
      ])
    }

    /** Stacked row: primary label over a muted detail line. */
    function stackedRow(label, detail, extra) {
      const children = [
        React.createElement('span', { key: 'label', style: { color: 'var(--dsw-alias-label-primary)' } }, label),
      ]
      if (detail) children.push(React.createElement('span', { key: 'detail', style: rowDetailStyle }, detail))
      if (extra) children.push(React.createElement('span', { key: 'extra', style: rowDetailStyle }, extra))
      return React.createElement('span', { style: rowCopyStyle }, children)
    }

    /**
     * Render the composer entry: the v1 read-only label when the Menu primitive
     * is unavailable, otherwise the label plus the two-level picker.
     */
    function ProviderLabel({ sessionId, useProjection }) {
      useLocaleRevision()
      // Hooks stay unconditional; the early returns below come after them.
      const projection = typeof useProjection === 'function'
        ? useProjection('modelSelection')
        : undefined
      const [, force] = useState(0)
      const [open, setOpen] = useState(false)
      const [pane, setPane] = useState('root')
      const [focused, setFocused] = useState(false)
      useEffect(() => {
        __diag.mounted += 1
        return __subscribe(() => force((value) => value + 1))
      }, [])
      __ensureLoaded()

      if (!sessionId) return null
      const session = __sessionOf()
      const route = resolveRoute(projection, __catalog)
      const catalogFailed = __catalogStatus === 'error'

      // No known route yet: only a catalog failure is worth an entry point.
      if (!route || !route.provider) {
        if (!catalogFailed || !Menu) return null
        const retry = () => { __startCatalogLoad(true) }
        return React.createElement(
          Tooltip,
          { label: __t('error.catalog'), side: 'top', delayMs: 300 },
          React.createElement('button', {
            type: 'button',
            'aria-label': __t('error.catalog'),
            onClick: retry,
            style: Object.assign({}, labelStyle, { color: 'var(--dsw-alias-state-error-primary)' }),
          }, '!'),
        )
      }

      const providerId = route.provider
      const modelId = typeof route.model === 'string' && route.model ? route.model : ''
      const fullName = providerDisplayName(providerId, __catalog) || providerId
      const shortName = shortNameOf(providerId, __catalog, __aliases)
      const sourceKey = routeSourceKey(projection, route)
      const modelEntry = modelEntryOf(__catalog, providerId, modelId)
      const modelShort = modelId ? modelShortNameOf(modelEntry, modelId) : ''
      const effort = effectiveEffortOf(route, modelEntry)
      const effortLabel = effortLabelOf(modelEntry, effort)
      const effortOptions = effortOptionsOf(modelEntry)
      // '' stands for "provider default": a route that pins no tier itself.
      const effortCurrentId = effort === undefined ? '' : effort
      const effortValue = !modelEntry
        ? __t('menu.effortUnknown')
        : effortOptions.length === 0
          ? __t('menu.effortNone')
          : effortCurrentId === ''
            ? __t('menu.effortDefault')
            : effortLabel || effort

      __diag.lastProvider = providerId
      __diag.lastShort = shortName
      __diag.catalogStatus = __catalogStatus

      const busy = __write.status === 'selecting' && __write.sessionId === sessionId
      const writeFailed = __write.status === 'error' && __write.sessionId === sessionId
      const writable = canSelect(sessionId)

      const tooltipLines = [
        __t('tooltip.provider') + ': ' + fullName,
        __t('tooltip.model') + ': ' + (modelId || __t('menu.noModel')),
      ]
      if (effortLabel !== undefined) tooltipLines.push(__t('tooltip.effort') + ': ' + effortLabel)
      tooltipLines.push(__t('tooltip.source') + ': ' + __t(sourceKey))
      if (catalogFailed) tooltipLines.push(__t('error.catalog'))
      if (writeFailed && __write.message) tooltipLines.push(__t('error.write') + ': ' + __write.message)
      const tooltip = tooltipLines.join(SEP)

      const aria = busy
        ? __t('aria.busy')
        : __t('aria.provider') + ': ' + shortName

      const anchorChildren = [shortName]
      if (writeFailed || catalogFailed) {
        anchorChildren.push(React.createElement('span', { key: 'error', style: errorDotStyle }))
      }
      if (focused || open) {
        anchorChildren.push(React.createElement('span', {
          key: 'chevron',
          style: { color: 'var(--dsw-alias-label-tertiary)', flex: 'none' },
        }, IconChevronDownOutline14
          ? React.createElement(IconChevronDownOutline14, { className: undefined })
          : '\u203A'))
      }

      // Degrade: no Menu primitive -> the v1 read-only label.
      if (!Menu) {
        return React.createElement(
          Tooltip,
          { label: tooltip, side: 'top', delayMs: 500 },
          React.createElement('span', {
            style: Object.assign({}, readOnlyStyle, busy ? { opacity: 0.6 } : null),
            'aria-label': aria,
            role: 'text',
            tabIndex: 0,
          }, anchorChildren),
        )
      }

      const close = () => { setOpen(false); setPane('root') }
      const actions = {}
      const items = []
      const footer = []
      const selectedIds = []

      const pushItem = (id, label, options) => {
        items.push({ id, label, ...(options && options.disabled ? { disabled: true } : {}) })
        if (options && options.action) actions[id] = options.action
      }
      const pushSeparator = (id) => { items.push({ type: 'separator', id }) }
      const pushHeading = (id, text) => { items.push({ type: 'label', id, text }) }

      const catalog = __catalog
      const retryRow = () => {
        pushItem('retry', __t('menu.retry'), {
          action: () => { __startCatalogLoad(true) },
        })
        pushSeparator('sep:retry')
      }

      if (pane === 'root') {
        if (catalogFailed || (catalog && Array.isArray(catalog.failures) && catalog.failures.length > 0)) retryRow()
        pushItem('provider', entryRow(__t('menu.provider'), shortName), { action: () => setPane('provider') })
        pushItem('model', entryRow(__t('menu.model'), modelShort || __t('menu.noModel')), { action: () => setPane('model') })
        pushItem('effort', entryRow(__t('menu.effort'), effortValue), { action: () => setPane('effort') })
      }

      if (pane === 'provider') {
        pushItem('back', '\u2039 ' + __t('menu.back'), { action: () => setPane('root') })
        pushSeparator('sep:back')
        const rows = providerRows(catalog, providerId, __aliases)
        for (const row of rows) {
          if (row.current) selectedIds.push('provider:' + row.id)
          const detail = row.synthetic ? __t('menu.currentRoute') + SEP + row.detail : row.detail
          const extra = row.failure ? __t('menu.failed') + ': ' + row.failure : undefined
          pushItem('provider:' + row.id, stackedRow(row.label, detail, extra), {
            disabled: row.disabled || !writable,
            action: () => {
              if (!writable) return
              const selection = chooseSelection(row.id, route, catalog)
              if (!selection) return
              void __selectRoute(session, sessionId, selection).then((ok) => { if (ok) setPane('model') })
            },
          })
        }
      }

      if (pane === 'model') {
        pushItem('back', '\u2039 ' + __t('menu.back'), { action: () => setPane('root') })
        pushSeparator('sep:back')
        if (catalogFailed || (catalog && Array.isArray(catalog.failures) && catalog.failures.length > 0)) retryRow()
        const rows = modelRows(catalog, route, __listScope, __aliases)
        for (const row of rows) {
          if (row.kind === 'heading') { pushHeading(row.id, row.text); continue }
          if (row.selected) selectedIds.push(row.id)
          pushItem(row.id, stackedRow(row.label, row.detail), {
            disabled: !writable,
            action: () => {
              if (!writable) return
              const entry = modelEntryOf(catalog, row.provider, row.model)
              const wanted = route && route.reasoningEffort
              const keep = wanted && entry && entry.reasoning && Array.isArray(entry.reasoning.efforts)
                && entry.reasoning.efforts.some((level) => level && level.id === wanted)
                ? wanted
                : undefined
              void __selectRoute(session, sessionId, {
                provider: row.provider,
                model: row.model,
                ...(keep === undefined ? {} : { reasoningEffort: keep }),
              }).then((ok) => { if (ok) close() })
            },
          })
        }
        if (rows.length === 0) {
          pushItem('empty', __listScope === SCOPE_PROVIDER ? __t('menu.empty.provider') : __t('menu.empty.all'), {
            disabled: true,
          })
          if (__listScope === SCOPE_PROVIDER) {
            pushItem('scope:all', __t('menu.showAll'), {
              action: () => {
                __setListScope(SCOPE_ALL)
              },
            })
          }
        }
      }

      if (pane === 'effort') {
        pushItem('back', '\u2039 ' + __t('menu.back'), { action: () => setPane('root') })
        pushSeparator('sep:back')
        if (effortOptions.length === 0) {
          pushItem('effort:none', __t('menu.effortEmpty'), { disabled: true })
        }
        // One row per advertised tier; the empty id means "let the provider
        // decide", which submits the route without the field at all.
        for (const option of effortOptions) {
          const optionId = 'effort:' + (option.id || 'default')
          if (option.id === effortCurrentId) selectedIds.push(optionId)
          pushItem(optionId, stackedRow(
            option.providerDefault ? __t('menu.effortDefault') : option.name,
            option.detail || undefined,
          ), {
            disabled: !writable || !modelId,
            action: () => {
              if (!writable || !modelId) return
              void __selectRoute(session, sessionId, {
                provider: providerId,
                model: modelId,
                ...(option.id ? { reasoningEffort: option.id } : {}),
              }).then((ok) => { if (ok) close() })
            },
          })
        }
      }

      if (!writable) {
        pushSeparator('sep:unavailable')
        pushItem('unavailable', __t('menu.unavailable'), { disabled: true })
      }

      footer.push({ id: 'scope:all', label: __t('menu.scope.all') })
      footer.push({ id: 'scope:provider', label: __t('menu.scope.provider') })
      selectedIds.push(__listScope === SCOPE_ALL ? 'scope:all' : 'scope:provider')
      actions['scope:all'] = () => { __setListScope(SCOPE_ALL) }
      actions['scope:provider'] = () => { __setListScope(SCOPE_PROVIDER) }

      const onSelect = (id) => {
        const action = actions[id]
        if (typeof action === 'function') action()
      }

      const anchor = React.createElement(
        Tooltip,
        { label: tooltip, side: 'top', delayMs: 500 },
        React.createElement('button', {
          type: 'button',
          style: Object.assign({}, labelStyle, busy ? { opacity: 0.6 } : null),
          'aria-label': aria,
          'aria-haspopup': 'menu',
          'aria-expanded': open,
          'aria-busy': busy || undefined,
          disabled: false,
          onMouseEnter: () => setFocused(true),
          onMouseLeave: () => setFocused(false),
          onFocus: () => setFocused(true),
          onBlur: () => setFocused(false),
          onClick: () => { if (open) close(); else setOpen(true) },
        }, anchorChildren),
      )

      return React.createElement(Menu, {
        open,
        anchor,
        items,
        footer,
        selectedIds,
        onSelect,
        onClose: close,
        side: 'top',
        align: 'start',
        dense: true,
        className: PICKER_CLASS,
        listClassName: LIST_CLASS,
      })
    }

    // --- apply ----------------------------------------------------------------

    function adoptLocale(locale, ctx) {
      if (!locale) return
      __locale = locale
      try {
        if (typeof locale.register === 'function') {
          ctx.effect(() => locale.register(NS, { zh: zhDict, en: enDict }))
        }
      } catch { /* namespace already registered: keep the existing copy */ }
    }

    let __eventsBound = false
    function __bindEvents(ctx) {
      if (__eventsBound) return
      // Never read \`ctx.remote\` as a bare property here: on a real guarded
      // context an uninjected service name throws \`cannot get property
      // "remote" without inject\`. __readService swallows that; the property
      // fallback must not live outside its try/catch.
      const remote = __remoteRoot || __readService(ctx, 'remote') || null
      if (!remote || typeof remote.$on !== 'function') return
      __remoteRoot = remote
      __eventsBound = true
      ctx.effect(() => {
        const disposers = []
        const on = (event, handler) => {
          try {
            const disposer = remote.$on(event, handler)
            if (typeof disposer === 'function') disposers.push(disposer)
          } catch { /* a subscriber failure must not break apply */ }
        }
        on('llm/adapters-updated', () => { __invalidateCatalog(false); __notify() })
        on('settings/document-updated', (ns) => {
          __invalidateCatalog(false)
          if (!ns || ns === SETTINGS_NS || ns === SETTINGS_NS_ENTRY) {
            // Our own namespace changed: allow one fresh describe on next render.
            __aliasLoadQueued = false
            __settings = null // drop the cached handle so describe re-resolves if needed
            __describeSeq += 1 // invalidate describes/imports started before the change
          }
          __notify()
        })
        try {
          const resetDisposer = ctx.on('connection/reset', () => {
            __invalidateCatalog(true)
            __aliasLoadQueued = false
            __settings = null
            __describeSeq += 1 // reconnect invalidates in-flight reads/imports from the old handle
            __notify()
          })
          if (typeof resetDisposer === 'function') disposers.push(resetDisposer)
        } catch { /* ctx.on unavailable: rely on remote events */ }
        return () => { for (const disposer of disposers) { try { disposer() } catch { /* noop */ } } }
      }, 'composer-provider-label: refresh')
    }

    function apply(ctx) {
      __ctx = ctx
      __diag.applied = true
      ensureStyleSheet()

      adoptLocale(ctx.get('locale'), ctx)
      if (!__locale) {
        ctx.inject(['locale'], (sub) => {
          adoptLocale(__readService(sub, 'locale') || sub.locale, ctx)
        })
      }

      // Capture the controllers on the scope an inject callback hands us (the
      // apply-time ctx answers get() with undefined for services mounted later).
      __session = __readRemoteController(ctx, 'session')
      if (!__session) {
        ctx.inject(['remote.session'], (sub) => {
          __scope = sub
          __session = __readRemoteController(sub, 'session')
          __notify()
        })
      }
      __models = __readRemoteController(ctx, 'models')
      if (!__models) {
        try {
          ctx.inject(['remote.models'], (sub) => {
            __scope = sub
            __models = __readRemoteController(sub, 'models')
            __notify()
          })
        } catch { /* older core: session.modelCatalog fallback remains */ }
      }
      __settings = __readRemoteController(ctx, 'settings')
      if (!__settings) {
        ctx.inject(['remote.settings'], (sub) => {
          __scope = sub
          __settings = __readRemoteController(sub, 'settings')
          __notify()
        })
      }
      __sessions = __readService(ctx, 'sessions')
      if (!__sessions) {
        ctx.inject(['sessions'], (sub) => {
          __scope = sub
          __sessions = __readService(sub, 'sessions')
          __notify()
        })
      }

      __bindEvents(ctx)
      if (!__eventsBound) {
        ctx.inject(['remote'], (sub) => {
          __scope = sub
          __remoteRoot = __readService(sub, 'remote') || null
          __bindEvents(ctx)
        })
      }

      ctx.on('locale/change', () => __notify())

      ctx.slots.inject(SLOT, () => ctx.slots.register({
        name: SLOT,
        id: ROW_ID,
        order: ROW_ORDER,
        ...(__locale ? { locale: NS } : {}),
      }, ProviderLabel))
    }

    // Pure display/selection helpers exposed for the logic harness (read-only;
    // the browser ignores them). Mirrors the window.__dshr diagnostics affordance.
    __diag.pure = {
      stripParenthetical,
      providerDisplayName,
      shortNameOf,
      resolveRoute,
      routeSourceKey,
      modelsOf,
      modelEntryOf,
      modelShortNameOf,
      effortLabelOf,
      effectiveEffortOf,
      effortOptionsOf,
      chooseSelection,
      providerRows,
      modelRows,
      parseScope,
      readScope,
      readLegacyScope,
      writeScope,
      canSelect,
      BUILTIN_ALIASES,
      STORE_KEY,
      SCOPE_ALL,
      SCOPE_PROVIDER,
      LIST_MAX_HEIGHT,
      LIST_VISIBLE_ROWS,
      LIST_CLASS,
      PICKER_CLASS,
    }

    // Test-only hooks (window.__DSH_TEST__ is set by the logic harness only).
    try {
      if (typeof window !== 'undefined' && window.__DSH_TEST__) {
        window.__cplTest = {
          __loadAliases,
          __setListScope,
          __getScope: () => __listScope,
          __getRevision: () => __settingsRevision,
          __getAliases: () => Object.assign({}, __aliases),
          __setSettings: (settings) => { __settings = settings },
          __resetForTests() {
            __settings = null
            __settingsRevision = undefined
            __aliasLoadQueued = false
            __listScope = readScope(getStorage())
            __confirmedScope = __listScope
            __confirmEpoch = 0
            __describeSeq = 0
            __pendingScopeWrites = 0
            __scopeWriteTail = Promise.resolve()
            __diag.scope = __listScope
            __diag.aliasSource = 'builtin'
            __aliases = Object.assign({}, BUILTIN_ALIASES)
            delete __diag.scopeImport
            delete __diag.scopePersist
            delete __diag.scopePersistError
          },
        }
      }
    } catch { /* no window */ }

    // The loader gates apply() until \`slots\` exists (to register the right-slot
    // entry). remote.session / remote.settings / remote / sessions / locale are
    // wired lazily through separate ctx.inject calls so no single wait can block
    // the row — missing capabilities degrade, never hang. This list is the
    // bundle's package preload list (it OVERRIDES package.json \`dsh.client.inject\`).
    return { apply, inject: ['slots'] }
      },
      "esc-rewind": (require) => {
    const React = require('react')
    const { useCallback, useEffect, useMemo, useRef, useState } = React

    // --- self-owned controls (0.2.0 contract: no host client package imports) ---
    // The 0.2.0 module table refuses require() of a package that is not a boot
    // row ("runtime mirror of the bundle purity gate"). @deepseek-ai/dsh-client-ui-primitives
    // is not guaranteed to be a row on a 0.2.0 profile, so the primitives
    // import below is OPTIONAL: when it resolves (pre-0.2.0 installs) it wins,
    // otherwise the plugin renders with its own token-based controls mirroring
    // the host look (copied minimal from the primitives' 0.2.0 sources).
    var _uc_primitives = null
    try {
      _uc_primitives = require('@deepseek-ai/dsh-client-ui-primitives')
    } catch { _uc_primitives = null }

    /** Inline SVG icon factory (16x16 currentColor, host style). */
    function _ucIcon(pathD, size) {
      return React.createElement('svg', {
        width: size || 16, height: size || 16, viewBox: '0 0 16 16',
        fill: 'none', xmlns: 'http://www.w3.org/2000/svg',
        style: { flex: 'none', display: 'inline-block', verticalAlign: 'middle' },
        'aria-hidden': true,
      }, React.createElement('path', { d: pathD, fill: 'currentColor' }))
    }
    const uIconRefresh = (p) => _ucIcon('M7.92136 0.349152C10.3744 0.349234 12.5564 1.5052 13.9557 3.29894L15.1281 2.12759C15.3303 1.92546 15.6767 2.06943 15.6767 2.35538V5.53923C15.6766 5.71626 15.5329 5.85976 15.3559 5.86002H12.171C11.8854 5.8597 11.7426 5.51465 11.9443 5.31249L12.9641 4.29056C11.8237 2.74305 9.98908 1.74106 7.92136 1.74097C4.46436 1.74097 1.66233 4.543 1.66233 8C1.66233 11.457 4.46436 14.259 7.92136 14.259C11.3782 14.2589 14.1804 11.4569 14.1804 8H15.5722C15.5722 12.2251 12.1465 15.6507 7.92136 15.6508C3.69614 15.6508 0.270508 12.2252 0.270508 8C0.270508 3.77478 3.69614 0.349152 7.92136 0.349152Z', p && p.size)
    const uIconCheck = (p) => _ucIcon('M13.5 3.5L6.5 12.5L2.5 8', p && p.size)
    const uIconWarning = (p) => _ucIcon('M8 1.5L15 14H1L8 1.5ZM8 6V9.5M8 11.5V11.6', p && p.size)
    const uIconClose = (p) => _ucIcon('M4 4L12 12M12 4L4 12', p && p.size)
    const uIconCopy = (p) => _ucIcon('M5.5 5.5H12.5V12.5H5.5V5.5ZM3.5 10.5V3.5H10.5', p && p.size)
    const uIconFolderOpen = (p) => _ucIcon('M1.5 4H6L7.5 5.5H14.5V12.5H1.5V4ZM1.5 6.5V12.5L4 7.5H14.5', p && p.size)
    const uIconLoading = (p) => _ucIcon('M8 1.5V4M8 12V14.5M1.5 8H4M12 8H14.5M3.4 3.4L5.2 5.2M10.8 10.8L12.6 12.6M12.6 3.4L10.8 5.2M5.2 10.8L3.4 12.6', p && p.size)
    const uIconChevronDown = (p) => _ucIcon('M3 5.5L8 10.5L13 5.5', p && p.size)
    const uIconCheckCircle = (p) => _ucIcon('M8 1.5C11.59 1.5 14.5 4.41 14.5 8C14.5 11.59 11.59 14.5 8 14.5C4.41 14.5 1.5 11.59 1.5 8C1.5 4.41 4.41 1.5 8 1.5ZM5.5 8L7.2 9.7L10.5 6.5', p && p.size)
    const IconRefreshOutline16 = uIconRefresh
    const IconCheckOutline16 = uIconCheck
    const IconWarningOutline16 = uIconWarning
    const IconCloseOutline16 = uIconClose
    const IconCopyOutline16 = uIconCopy
    const IconFolderOpenOutline16 = uIconFolderOpen
    const IconLoadingOutline16 = uIconLoading
    const IconChevronDownOutline14 = uIconChevronDown
    const IconCheckCircleOutlineRegular = uIconCheckCircle

    /** Self-owned Toast: top-center banner mirroring the primitives surface. */
    function UcToast({ text, icon, tone, onDone, holdMs }) {
      const latestOnDone = React.useRef(onDone)
      React.useLayoutEffect(() => { latestOnDone.current = onDone }, [onDone])
      React.useEffect(() => {
        const timer = setTimeout(() => { try { latestOnDone.current() } catch { /* noop */ } }, (holdMs || 3000) + 1000)
        return () => { clearTimeout(timer) }
      }, [holdMs])
      const portal = (typeof document !== 'undefined' && typeof ReactDOM !== 'undefined' && ReactDOM.createPortal)
        ? ReactDOM.createPortal : null
      const el = React.createElement('div', {
        role: 'alert',
        style: {
          position: 'fixed', top: 40, left: '50%', zIndex: 1100, pointerEvents: 'none',
          display: 'flex', alignItems: 'center', gap: 10, width: 'max-content',
          maxWidth: 'min(640px, calc(100vw - 48px))', padding: '12px 16px',
          borderRadius: 'var(--dsw-radius-lg)',
          background: 'var(--dsw-alias-toast-bg)', color: 'var(--dsw-alias-toast-label)',
          fontSize: 14, lineHeight: '22px', boxShadow: 'var(--dsw-shadow-lv3)',
          transform: 'translateX(-50%)', opacity: 1,
        },
      }, [
        tone === 'success'
          ? React.createElement('span', { key: 'i', style: { display: 'grid', placeItems: 'center', flex: 'none', color: 'var(--dsw-alias-state-success-primary)' }, 'aria-hidden': true },
            React.createElement(IconCheckCircleOutlineRegular, { size: 16 }))
          : (icon !== undefined && icon !== null
            ? React.createElement('span', { key: 'i', style: { display: 'grid', placeItems: 'center', flex: 'none', color: 'var(--dsw-alias-state-warn-label)' }, 'aria-hidden': true }, icon)
            : null),
        React.createElement('span', { key: 't', style: { minWidth: 0 } }, text),
      ])
      return portal ? portal(el, document.body) : el
    }

    /** Self-owned Tooltip: hover bubble; children's handlers are chained. */
    function UcTooltip({ label, side, delayMs, children }) {
      const [pos, setPos] = React.useState(null)
      const anchor = React.useRef(null)
      const timer = React.useRef(null)
      const side_ = side || 'top'
      const show = () => {
        const el = anchor.current
        if (!el) return
        const r = el.getBoundingClientRect()
        let left = r.left + r.width / 2
        let top = r.top - 8
        if (side_ === 'bottom') top = r.bottom + 8
        setPos({ left, top })
      }
      const delayed = (fn) => {
        if (timer.current) clearTimeout(timer.current)
        timer.current = setTimeout(fn, delayMs || 0)
      }
      React.useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
      const child = React.Children.only(children)
      return React.createElement(React.Fragment, null, [
        React.cloneElement(child, {
          ref: (el) => { anchor.current = el; if (typeof child.ref === 'function') child.ref(el) },
          onMouseEnter: (e) => { if (child.props.onMouseEnter) child.props.onMouseEnter(e); delayed(show) },
          onMouseLeave: (e) => { if (child.props.onMouseLeave) child.props.onMouseLeave(e); if (timer.current) clearTimeout(timer.current); setPos(null) },
          onFocus: (e) => { if (child.props.onFocus) child.props.onFocus(e); delayed(show) },
          onBlur: (e) => { if (child.props.onBlur) child.props.onBlur(e); if (timer.current) clearTimeout(timer.current); setPos(null) },
        }),
        pos === null ? null : React.createElement('span', {
          role: 'tooltip',
          style: {
            position: 'fixed', left: pos.left, top: pos.top, zIndex: 1200,
            transform: side_ === 'bottom' ? 'translateX(-50%)' : 'translateX(-50%) translateY(-100%)',
            padding: '4px 8px', borderRadius: 'var(--dsw-radius-md)',
            background: 'var(--dsw-alias-tooltip-bg)', color: 'var(--dsw-alias-tooltip-label)',
            fontSize: 12, lineHeight: '16px', whiteSpace: 'nowrap',
            boxShadow: 'var(--dsw-shadow-lv2)', pointerEvents: 'none',
          },
        }, typeof label === 'function' ? label() : label),
      ])
    }

    /** Resolve the shared controls: prefer the primitives row (pre-0.2.0), else self-owned. */
    const Toast = (_uc_primitives && _uc_primitives.Toast) || UcToast
    const Tooltip = (_uc_primitives && _uc_primitives.Tooltip) || UcTooltip
    const Menu = (_uc_primitives && _uc_primitives.Menu) || null
    const writeClipboard = (_uc_primitives && _uc_primitives.writeClipboard) || (async (text) => {
      try { await navigator.clipboard.writeText(text); return { ok: true } } catch (e) { return { ok: false, error: e } }
    })


    const SLOT = 'conversation.input.overlay'
    const ROW_ID = 'esc-rewind'
    const ROW_ORDER = 60
    /** Session-header slot hosting the dispose-mode toggle (delete mode). */
    const HEADER_SLOT = 'conversation.session.header.actions'
    const HEADER_ROW_ID = 'esc-rewind-dispose'
    const HEADER_ORDER = 28
    const NS = 'esc-rewind'
    /** Settings namespace/field (node half registers the same keys). */
    const SETTINGS_NS = 'esc-rewind'
    const SETTINGS_FIELD = 'deleteOldOnRewind'
    /** Host delete endpoint (node half serves it when a web surface exists). */
    const DELETE_ENDPOINT = '/__esc-rewind/session/delete'
    /** Host refusal reasons (mirror of the node half constants). */
    const REASON_SUBAGENTS = 'subagents'
    const REASON_SUBAGENTS_UNKNOWN = 'subagents-unknown'
    /** Read-only orphan scan / stop endpoints (host half mirrors the paths). */
    const ORPHANS_ENDPOINT = '/__esc-rewind/orphans'
    const ORPHANS_STOP_ENDPOINT = '/__esc-rewind/orphans/stop'
    const ORPHANS_DELETE_ENDPOINT = '/__esc-rewind/orphans/delete'
    /** Tab slot declared by dsh-plugin-manager's「本地插件」settings entry. */
    const TAB_SLOT = 'settings.localPlugins.tab'
    const TAB_ID = 'subagents'
    const TAB_ORDER = 50
    const COMPOSER_ATTR = 'data-composer-input'
    const REWIND_COMMAND = 'rewind'
    /** How many draft images a rewind may try to restore. */
    const MAX_IMAGES = 9
    /** Pending composer-restore expiry (ms). */
    const PENDING_TTL_MS = 30000
    /** 还原写入前的等待（ms）：让分支的输入 store 先水合，再 setDraft。 */
    const RESTORE_DELAY_MS = 80
    /**
     * 子会话继承残留的确认预算（ms）：0.1.5 起宿主把收件箱做成耐久投影，随页面 baseline
     * 下发，正常几十毫秒就到；等不到就退回 queue 镜像的判定（等价于旧行为，不更差）。
     */
    const CHILD_PROJECTION_GRACE_MS = 300
    /** Safety cap for the loadOlder fallback loop (loadThrough is preferred). */
    const MAX_OLDER_PAGES = 400

    // --- module state ---------------------------------------------------------

    /** Services captured lazily via ctx.inject inside apply(). */
    var __svc = {
      sessions: null,
      workspaces: null,
      conversation: null,
      uiConversation: null,
      commandUi: null,
    }
    /**
     * Global delete-mode switch (client cache of settings `deleteOldOnRewind`).
     * false (default) = after a rewind the old session is ARCHIVED (recoverable);
     * true = the old session is permanently DELETED via the host half. Read from
     * remote.settings.describe() once settings is reachable; any failure falls
     * back to false (safety first — never delete because a read failed).
     */
    var __deleteMode = false
    /** Whether describe() has been consulted at least once (diagnostics). */
    var __deleteModeLoaded = false
    /** Lazy handle to the client remote.settings controller. */
    var __settings = null
    // Revision of the settings snapshot last read from disk; writes carry it as
    // the edit baseline (expectedRevision) and never re-read it to overwrite.
    var __deleteModeRevision = undefined
    /** Whether the settings/document-updated subscription was established. */
    var __settingsEventsBound = false
    /** Subscribers notified when the delete-mode switch changes (header icons). */
    var __disposeListeners = new Set()
    /** One outstanding "restore me after I mount" draft, keyed by target session. */
    var __pending = null
    /**
     * 是否在本页见过宿主 inbox 投影值。核心世代的能力探针（不读版本号）：见过的核心才有
     * 「收件箱是耐久投影」这回事，子会话的继承残留也才只在这份投影里可见 —— 只有见过的
     * 时候才值得为它多等一个宽限；旧核心/形状不符时保持旧行为，不凭空多等。
     */
    var __inboxProjectionSeen = false
    /**
     * 订阅「还原被武装」的桥组件。真机顺序是 open 先于 arm（React 提交早于我们的 await），
     * 挂载那一刻 __pending 还是 null，只靠挂载 effect 会永久错过 —— 武装时广播一次补跑。
     */
    var __pendingListeners = new Set()
    /** sessionId -> seq of the run for which we already issued an ESC stop. */
    var __stopMarks = new Map()
    /** sessionIds currently inside a rewind (dedupe double triggers). */
    var __busy = new Set()
    /** Toast fan-out: listeners registered by mounted bridges. */
    var __toastListeners = new Set()
    /**
     * sessionIds whose conversation window this page has already fully loaded
     * (window anchored at the very start and growing live at the tail). Once
     * set, /rewind reads the live snapshot and never re-pages the whole log.
     */
    var __fullLoaded = new Set()
    /**
     * Per-session known user exchanges (chronological, full fields), kept in
     * memory and mirrored to localStorage (keyed by session) so a page reload
     * can serve /rewind from the record instead of re-reading the whole log.
     * Freshness: each entry carries watermarkSeq (newest user exchange seq at
     * build time); when the live tail shows something newer, the cache is
     * stale and a reload merges the delta.
     */
    var __known = new Map()
    const CACHE_PREFIX = 'dsh-esc-rewind.history.'
    /** Upper bound for a persisted entry (localStorage quota safety). */
    const CACHE_MAX_BYTES = 2500000
    /** Locale helpers (wired lazily, like the sibling plugins). */
    var __locale = null

    // 核心世代标志（命令描述契约用）：'string' = 旧核心当值渲染，'function' = 新核心会调用。
    var __commandDescShape = 'string'

    var __diag = {
      loaded: true,
      applied: false,
      mounted: 0,
      services: { sessions: false, workspaces: false, conversation: false, uiConversation: false, commandUi: false, settings: false },
      escStops: 0,
      rewinds: 0,
      pendingApplied: 0,
      historyLoads: 0,
      /** 自动弹出的「再按 Esc 回退」提示次数（非用户按键路径）。 */
      hintToasts: 0,
      /** 最近一次提示的判据：'tail-interrupted' | 'turn-aborted' | null。 */
      lastHint: null,
      lastGate: 'init',
      lastAction: null,
      rewindAvail: null,
      imageFail: null,
      // 草稿附件桥接探测结果：createDrafts（新）/createDraftImages（旧）/null（都缺）；
      // addAttachments（新）/addImages（旧）/null（都缺）。真机排障时一眼看出核心世代。
      draftCreateApi: null,
      draftRestoreApi: null,
      // 命令描述契约形态：0.1.5-rc.2 起核心把 `description` 由字符串改成 `() => string`。
      // 值 = 'function'（新契约，核心会调用） / 'string'（旧契约，核心当值渲染）。
      commandDescShape: 'string',
      // 回退前后的「未落定输入」处理：清掉的排队项数 / 是否因清不掉而放弃回退 /
      // 子会话打开后清掉的继承残留数（见 settlePendingInputs）。
      pendingCleared: 0,
      pendingBlocked: false,
      childPendingCleared: 0,
      // 命中来源（'inbox-projection' | 'queue-mirror' | 'echo'，命中多个时 '+' 连接）：
      // 宿主 queue 帧只在有活跃 agent 时才广播，inbox 投影帧才无条件广播，真机排障先看这个。
      pendingSource: null,
      childPendingSource: null,
      // 确认「清空」实际等了多久（ms）：0 附近 = 一次读就空，接近预算 = 一直在轮询。
      pendingConfirmMs: 0,
      childPendingConfirmMs: 0,
      // 还原回填：武装次数 / 由晚武装通知补跑的成功次数 / 因草稿非空而放弃的次数。
      pendingStaged: 0,
      pendingLateArm: 0,
      pendingDropped: null,
      /** 本页是否见过宿主 inbox 投影（核心世代能力探针；旧核心恒 false）。 */
      inboxProjectionSeen: false,
      titleFail: null,
      archiveFail: null,
      /** 归档是否走了「停止并归档」重试（0.2.0 的会话仍活跃拒绝）。 */
      archiveStopActivity: false,
      deleteFail: null,
      settingsReadFail: null,
      deleteMode: false,
      deleteModeLoaded: false,
      settingsEventsBound: false,
      disposeToggles: 0,
      lastDelete: null,
      lastRewind: null,
      orphanTabRegistered: false,
      orphanTabDormant: false,
      orphanTabError: null,
      orphans: null,
      orphanActions: [],
      orphanRenameFail: null,
    }
    try { if (typeof window !== 'undefined') window.__dsew = __diag } catch { /* no window */ }

    // --- locale ---------------------------------------------------------------

    const zhDict = {
      'esc.hint': '已停止 · 再按 Esc 回退本轮',
      'rewind.busy': '正在回退…',
      'rewind.done': '已回退，可改写问题后重新发送',
      'rewind.error': '回退失败：{msg}',
      'rewind.cmd.desc': '从历史某个回合重新开始（原会话将归档）',
      'rewind.loading': '正在读取全部历史…',
      'rewind.load.fail': '读取历史失败：{msg}',
      'rewind.image.only': '（图片消息）',
      'rewind.round': '第 {n} 轮',
      'rewind.none': '没有可回退的历史回合',
      'rewind.pending': '该会话还有没发出的消息在排队，等它落定后再回退（避免把它复制进新分支）',
      'esc.hint.delete': '已停止 · 再按 Esc 将删除本轮并重来（不可恢复）',
      'dispose.title.archive': '回退后归档旧会话（可恢复）',
      'dispose.title.delete': '回退后删除旧会话（不可恢复）',
      'dispose.on': '已开启：回退将删除旧会话（不可恢复）',
      'dispose.off': '已关闭：回退将归档旧会话',
      'dispose.error': '切换失败：{msg}',
      'rewind.deleted': '旧会话已删除',
      'rewind.delete.fail': '删除失败，已改为归档',
      'rewind.archive.fail': '旧会话归档失败：{msg}（它仍留在列表里）',
      'rewind.open.fail': '切换会话失败：宿主没有可用的会话切换接口（uiWorkspace.openSession）',
      'rewind.subagents': '该会话还有 {n} 个子代理（运行中 {r}），已改为归档（不删除）',
      'rewind.subagents.unknown': '读不到该会话的子代理状态，已改为归档（不删除）：{msg}',
      'orphans.tab': '子代理',
      'orphans.title': '孤儿子代理',
      'orphans.intro': '这些子代理的父会话已不存在：界面里没有入口，完成通知也无处投递。可以「停止」它（放弃其结果），或「找回」成普通会话继续使用。全部动作手动执行。',
      'orphans.refresh': '刷新统计',
      'orphans.loading': '正在统计…',
      'orphans.empty': '没有孤儿子代理',
      'orphans.error': '读取失败：{msg}',
      'orphans.count': '共 {n} 个',
      'orphans.running': '运行中',
      'orphans.parent': '父会话',
      'orphans.stop': '停止',
      'orphans.rescue': '找回',
      'orphans.remove': '删除',
      'orphans.removeSelected': '删除选中',
      'orphans.selectAll': '全选',
      'orphans.clearSelection': '取消全选',
      'orphans.removeConfirm': '删除选中的 {n} 个不可达子代理？删除不可恢复（会话日志、投影缓存与工作区记账一并移除）。仍挂着子代理的会被拒绝并原样保留。',
      'orphans.removed': '已删除',
      'orphans.removeBlocked': '未删除：自己还挂着 {n} 个子代理（请先删子级）',
      'orphans.removeUnknownBlock': '未删除：读不到子代理状态（fail-safe）',
      'orphans.removeMissing': '未删除：会话已不存在',
      'orphans.removeFailed': '删除失败：{msg}',
      'orphans.hostStale': '宿主半没有这个端点（404/405）：宿主半的改动需要重启 dsh web 才生效——重启后刷新本页再试',
      'orphans.stopSelected': '停止选中',
      'orphans.rescueSelected': '找回选中',
      'orphans.noBoundary': '没有完整回合，无法找回',
      'orphans.stopped': '已停止',
      'orphans.stopUnconfirmed': '已请求取消，未确认静默（{reason}）',
      'orphans.stopNoop': '无需停止（{reason}）',
      'orphans.stopFailed': '停止失败：{msg}',
      'orphans.rescued': '已找回为普通会话',
      'orphans.rescueFailed': '找回失败：{msg}',
    }
    const enDict = {
      'esc.hint': 'Stopped · press Esc again to rewind this turn',
      'rewind.busy': 'Rewinding…',
      'rewind.done': 'Rewound — edit the prompt and resend',
      'rewind.error': 'Rewind failed: {msg}',
      'rewind.cmd.desc': 'Restart from an earlier exchange (the original session is archived)',
      'rewind.loading': 'Reading the whole history…',
      'rewind.load.fail': 'Failed to read history: {msg}',
      'rewind.image.only': '(image message)',
      'rewind.round': 'Turn {n}',
      'rewind.none': 'No rewindable exchanges in this session',
      'rewind.pending': 'A message is still queued in this session — rewind once it lands (avoids copying it into the new branch)',
      'esc.hint.delete': 'Stopped · press Esc again to DELETE this turn and restart (irreversible)',
      'dispose.title.archive': 'After rewinding, archive the old session (recoverable)',
      'dispose.title.delete': 'After rewinding, DELETE the old session (irreversible)',
      'dispose.on': 'Enabled: rewinding will delete the old session (irreversible)',
      'dispose.off': 'Disabled: rewinding will archive the old session',
      'dispose.error': 'Switch failed: {msg}',
      'rewind.deleted': 'Old session deleted',
      'rewind.delete.fail': 'Delete failed — archived instead',
      'rewind.archive.fail': 'Failed to archive the old session: {msg} (it stays in the list)',
      'rewind.open.fail': 'Failed to switch sessions: the host exposes no session-switch API (uiWorkspace.openSession)',
      'rewind.subagents': 'Old session still owns {n} subagent(s) ({r} running) — archived instead of deleted',
      'rewind.subagents.unknown': 'Subagent state unreadable — archived instead of deleted: {msg}',
      'orphans.tab': 'Subagents',
      'orphans.title': 'Orphan subagents',
      'orphans.intro': 'These subagents lost their parent session, so nothing lists them and nothing delivers their result. Stop one (its result is dropped) or rescue it into an ordinary session you can keep using. Everything is manual.',
      'orphans.refresh': 'Refresh',
      'orphans.loading': 'Scanning…',
      'orphans.empty': 'No orphan subagents',
      'orphans.error': 'Scan failed: {msg}',
      'orphans.count': '{n} total',
      'orphans.running': 'running',
      'orphans.parent': 'parent',
      'orphans.stop': 'Stop',
      'orphans.rescue': 'Rescue',
      'orphans.remove': 'Delete',
      'orphans.removeSelected': 'Delete selected',
      'orphans.selectAll': 'Select all',
      'orphans.clearSelection': 'Clear selection',
      'orphans.removeConfirm': 'Delete {n} unreachable subagent(s)? This cannot be undone (session logs, projection cache and workspace accounting are removed). Any session that still owns subagents is refused and left untouched.',
      'orphans.removed': 'Deleted',
      'orphans.removeBlocked': 'Not deleted: it still owns {n} subagent(s) — delete the children first',
      'orphans.removeUnknownBlock': 'Not deleted: subagent state unavailable (fail-safe)',
      'orphans.removeMissing': 'Not deleted: session no longer exists',
      'orphans.removeFailed': 'Delete failed: {msg}',
      'orphans.hostStale': 'The running host does not expose this endpoint (404/405): host-half changes need a dsh web RESTART — restart, refresh this page, then retry',
      'orphans.stopSelected': 'Stop selected',
      'orphans.rescueSelected': 'Rescue selected',
      'orphans.noBoundary': 'No completed turn — cannot rescue',
      'orphans.stopped': 'Stopped',
      'orphans.stopUnconfirmed': 'Cancel requested, quiescence unconfirmed ({reason})',
      'orphans.stopNoop': 'Nothing to stop ({reason})',
      'orphans.stopFailed': 'Stop failed: {msg}',
      'orphans.rescued': 'Rescued as an ordinary session',
      'orphans.rescueFailed': 'Rescue failed: {msg}',
    }

    function localeFallbackLang() {
      if (typeof navigator === 'undefined') return 'zh'
      for (const tag of (navigator.languages || []).concat([navigator.language])) {
        const primary = String(tag || '').toLowerCase().split('-')[0]
        if (primary === 'zh' || primary === 'en') return primary
      }
      return 'zh'
    }

    /** Resolve a key through the locale service, falling back to the sniffed dict. */
    function __t(key, vars) {
      let text = null
      if (__locale && typeof __locale.translate === 'function') {
        const candidate = __locale.translate(NS, key)
        if (typeof candidate === 'string' && candidate !== key) text = candidate
      }
      if (text === null) text = (localeFallbackLang() === 'en' ? enDict : zhDict)[key] || key
      if (vars) {
        for (const k of Object.keys(vars)) {
          text = text.split('{' + k + '}').join(String(vars[k]))
        }
      }
      return text
    }

    // --- pure node readers (shape-tolerant across core versions) --------------

    /** Normalize one view/record node's kind, or null. */
    function nodeKind(node) {
      if (!node) return null
      if (typeof node.kind === 'string') return node.kind
      const data = node.data
      if (data && typeof data.kind === 'string') return data.kind
      return null
    }

    /** Normalize one node's durable seq (view anchor or record seq). */
    function nodeSeq(node) {
      if (!node) return null
      if (typeof node.seq === 'number') return node.seq
      if (typeof node.anchorSeq === 'number') return node.anchorSeq
      const data = node.data
      if (data) {
        if (typeof data.seq === 'number') return data.seq
        if (typeof data.anchorSeq === 'number') return data.anchorSeq
      }
      return null
    }

    /** Normalize one node's epoch-ms time. */
    function nodeTime(node) {
      if (!node) return null
      if (typeof node.time === 'number') return node.time
      const data = node.data
      if (data && typeof data.time === 'number') return data.time
      return null
    }

    /** Ordered content blocks of a message node (user/steering/context). */
    function contentOf(node) {
      if (!node) return []
      if (Array.isArray(node.content)) return node.content
      const data = node.data
      if (data && Array.isArray(data.content)) return data.content
      return []
    }

    /** The assistant lifecycle status ('running'|'settled'|'interrupted'|null). */
    function assistantStatusOf(node) {
      const kind = nodeKind(node)
      if (kind !== 'assistant') return null
      if (node && (node.status === 'running' || node.status === 'settled' || node.status === 'interrupted')) {
        return node.status
      }
      const data = node && node.data
      if (data) {
        if (data.status === 'running' || data.status === 'settled' || data.status === 'interrupted') return data.status
        if (data.interrupted === true) return 'interrupted'
        if (Array.isArray(data.blocks) && data.finalNode) return 'settled'
        if (Array.isArray(data.blocks)) return 'running'
      }
      if (node && node.interrupted === true) return 'interrupted'
      if (node && Array.isArray(node.blocks)) return 'settled'
      return 'settled'
    }

    /** Concatenated plain text of a message node's content blocks. */
    function nodeText(node) {
      const blocks = contentOf(node)
      let text = ''
      for (const block of blocks) {
        if (!block) continue
        const type = block.type || block.kind
        if (type === 'text' && typeof block.text === 'string') text += (text ? '\n' : '') + block.text
      }
      return text.trim()
    }

    /** Durable image attachment references embedded in a message node's content. */
    function nodeImageRefs(node) {
      const refs = []
      const blocks = contentOf(node)
      for (const block of blocks) {
        if (!block) continue
        const type = block.type || block.kind
        if (type !== 'image') continue
        const source = block.attachment || block.image || null
        const attachmentId = source && (source.attachmentId || source.id)
        if (attachmentId) {
          refs.push({
            attachmentId,
            mediaType: (source.mediaType) || 'image/png',
            name: source.name,
          })
        }
      }
      return refs
    }

    // --- draft-attachment bridge (shape-tolerant across core generations) -----

    /**
     * 创建浏览器侧草稿附件，返回其 id 数组。
     * - 0.1.5-rc.2 起核心把「图片草稿」泛化为「附件草稿」，签名变为
     *   `createDrafts(sessionId, files)`；旧版是 `createDraftImages(files)`。
     *   两代都返回 `[{ id }]`，所以只按能力探测选名字，不按版本号分支。
     * - 参数类型：conversation -- object|undefined：注入的 conversation 服务；
     *   sessionId -- string：目标会话（新签名需要）；files -- File[]
     * - 返回值：string[]｜null —— id 数组；两代 API 都不可用时返回 null
     */
    function createDraftAttachments(conversation, sessionId, files) {
      if (!conversation || !Array.isArray(files) || files.length === 0) return null
      __diag.draftCreateApi = null
      try {
        if (typeof conversation.createDrafts === 'function' && sessionId) {
          __diag.draftCreateApi = 'createDrafts'
          const drafts = conversation.createDrafts(sessionId, files)
          return Array.isArray(drafts) ? drafts.map((draft) => draft && draft.id).filter(Boolean) : []
        }
        if (typeof conversation.createDraftImages === 'function') {
          __diag.draftCreateApi = 'createDraftImages'
          const drafts = conversation.createDraftImages(files)
          return Array.isArray(drafts) ? drafts.map((draft) => draft && draft.id).filter(Boolean) : []
        }
      } catch (error) {
        __diag.imageFail = (error && error.message) ? error.message : String(error)
      }
      return null
    }

    /**
     * 释放未被采用的草稿附件（回退失败时不留垃圾草稿）。
     * - 新名 `releaseDraftAttachment(id)`（0.1.5-rc.2 起），旧名 `releaseDraftImage(id)`。
     * - 参数类型：conversation -- object|undefined；id -- string
     * - 返回值：boolean —— true 表示已调用某个世代的释放 API
     */
    function releaseDraftAttachment(conversation, id) {
      if (!conversation || !id) return false
      if (typeof conversation.releaseDraftAttachment === 'function') {
        conversation.releaseDraftAttachment(id)
        return true
      }
      if (typeof conversation.releaseDraftImage === 'function') {
        conversation.releaseDraftImage(id)
        return true
      }
      return false
    }

    /**
     * 把草稿附件 id 交回编辑器（回退后恢复原提问里的图片）。
     * - 新名 `addAttachments(ids)`（0.1.5-rc.2 起），旧名 `addImages(ids)`。
     * - 参数类型：actions -- object|undefined：槽位注入的 inputActions；ids -- string[]
     * - 返回值：boolean —— true 表示已交给某个世代的 API
     */
    function restoreDraftAttachments(actions, ids) {
      if (!actions || !Array.isArray(ids) || ids.length === 0) return false
      if (typeof actions.addAttachments === 'function') {
        __diag.draftRestoreApi = 'addAttachments'
        try { actions.addAttachments(ids); return true } catch { return false }
      }
      if (typeof actions.addImages === 'function') {
        __diag.draftRestoreApi = 'addImages'
        try { actions.addImages(ids); return true } catch { return false }
      }
      __diag.draftRestoreApi = null
      return false
    }

    /** Ordered node list from a 'chat' view snapshot (tolerant of shapes). */
    function chatNodeList(chat) {
      if (!chat) return []
      // Raw ConversationNode[] records path.
      if (chat.legacy) {
        if (Array.isArray(chat.legacy.nodes)) return chat.legacy.nodes.filter(Boolean)
        if (Array.isArray(chat.legacy)) return chat.legacy.filter(Boolean)
      }
      if (Array.isArray(chat)) return chat.filter(Boolean)
      // View-node store path: order keys + nodes.get(key).
      if (Array.isArray(chat.order) && chat.nodes && typeof chat.nodes.get === 'function') {
        const out = []
        for (const key of chat.order) {
          const node = chat.nodes.get(key)
          if (node) out.push(node)
        }
        return out
      }
      return []
    }

    /** One selectable rewind point (a user exchange start). */
    function buildExchanges(list) {
      const out = []
      for (let i = 0; i < list.length; i += 1) {
        const node = list[i]
        if (nodeKind(node) !== 'user') continue
        let anchorSeq = null
        for (let j = i - 1; j >= 0; j -= 1) {
          const prior = list[j]
          if (nodeKind(prior) === 'assistant' && assistantStatusOf(prior) === 'settled') {
            anchorSeq = nodeSeq(prior)
            break
          }
        }
        out.push({
          index: i,
          seq: nodeSeq(node),
          time: nodeTime(node),
          text: nodeText(node),
          imageRefs: nodeImageRefs(node),
          anchorSeq,
          isFirst: i === 0,
        })
      }
      return out
    }

    /** Whether an exchange can be forked to (blank first turn or after a completed turn). */
    function qualifyExchange(ex) {
      if (!ex) return false
      if (ex.isFirst) return true
      return ex.anchorSeq !== null && ex.anchorSeq !== undefined
    }

    /** Newest (chronologically last) user exchange. */
    function lastExchange(list) {
      const exchanges = buildExchanges(list)
      return exchanges.length === 0 ? null : exchanges[exchanges.length - 1]
    }

    /**
     * - 函数功能：取「对话尾部是 assistant 行」时的生命周期状态；尾部不是 assistant 行（例如本轮刚发出的 user 提问）时返回 null，表示本轮尚未定型。
     * - 参数类型：
     *     list: Array -- 会话节点列表，例如 [user(1,'q'), { kind:'assistant', seq:2, interrupted:true }]
     * - 返回值：
     *     retval: string|null -- 'running' | 'settled' | 'interrupted'，或 null（尾部非 assistant / 空列表）
     * - 调用样例：
     *     tailStatus(list) === 'interrupted'   // 该轮被中断（用户停止）
     */
    function tailStatus(list) {
      const tail = list && list.length ? list[list.length - 1] : null
      if (!tail || nodeKind(tail) !== 'assistant') return null
      return assistantStatusOf(tail)
    }

    /**
     * - 函数功能：判断对话尾部是否为「被中断（用户停止）」的 assistant 回复——即宿主写入的耐久停止证据。
     * - 参数类型：
     *     list: Array -- 会话节点列表，例如 [{ kind:'assistant', seq:2, blocks:[…], interrupted:true }]
     * - 返回值：
     *     retval: boolean -- true 表示尾部是带 interrupted 证据的 assistant 行
     * - 调用样例：
     *     tailInterrupted(list) === true
     */
    function tailInterrupted(list) {
      return tailStatus(list) === 'interrupted'
    }

    /**
     * - 函数功能：读「最后一轮」的 turn/end 终态证据（宿主写入、只有该轮真正收尾后才存在），用于区分「用户停止（aborted/user）」与「自然结束（completed/error/…）」；覆盖「尚未产出任何内容即被停」的回合（此时对话里没有 assistant 行）。
     * - 参数类型：
     *     chat: object -- 会话 chat 视图快照，例如 { timeline: { turnOrder:[1,2], turns: Map{…} } }
     * - 返回值：
     *     retval: string|null -- 'aborted:user' | 'aborted:<cause>' | 'completed' | 'error' | 'max-tokens' | 'blocked' | 'interrupted'；缺失或形状不符为 null
     * - 调用样例：
     *     lastTurnEndEvidence(chat) === 'aborted:user'
     *
     * 注意：kind 为 'interrupted' 的是持久化层崩溃修复标记（loop 不产出），不是用户停止。
     */
    function lastTurnEndEvidence(chat) {
      const timeline = chat && chat.timeline
      if (!timeline) return null
      const order = timeline.turnOrder
      const turns = timeline.turns
      if (!Array.isArray(order) || order.length === 0) return null
      if (!turns || typeof turns.get !== 'function') return null
      const turn = turns.get(order[order.length - 1])
      const end = turn && turn.end
      const reason = end && end.data && end.data.reason
      const kind = reason && typeof reason.kind === 'string' ? reason.kind : null
      if (kind === null) return null
      if (kind !== 'aborted') return kind
      const cause = reason.reason && typeof reason.reason.kind === 'string' ? reason.reason.kind : 'unknown'
      return 'aborted:' + cause
    }

    /** Whether the conversation tail ended abnormally, i.e. is NOT a naturally
     *  settled assistant. Running / interrupted / unrecognised / non-assistant
     *  tails (e.g. a just-sent user question without a reply yet) all qualify.
     *  An empty or settled tail does not arm a rewind. */
    function tailUnsettled(list) {
      const tail = list && list.length ? list[list.length - 1] : null
      if (!tail) return false
      if (nodeKind(tail) === 'assistant') return assistantStatusOf(tail) !== 'settled'
      return true
    }

    /**
     * Pure ESC decision. Returns { action, exchange }:
     *   'none'   — let Escape fall through to core (menus/close/etc.).
     *   'stop'   — cancel the running turn (first ESC).
     *   'rewind' — second ESC: stop (if needed) then fork/archive/open/restore.
     */
    function decideEsc(opts) {
      const running = opts && opts.running === true
      const draft = typeof opts.draft === 'string' ? opts.draft : ''
      const list = Array.isArray(opts.list) ? opts.list : []
      const exchange = lastExchange(list)
      const qualified = !!exchange && qualifyExchange(exchange)
      if (running) {
        if (opts.stopIssued === true && qualified) return { action: 'rewind', exchange }
        return { action: 'stop', exchange: qualified ? exchange : null }
      }
      if (qualified && draft === '' && tailUnsettled(list)) {
        // Non-running two-step arming: first ESC arms, second (stopIssued) rewinds.
        if (opts.stopIssued === true) return { action: 'rewind', exchange }
        return { action: 'arm', exchange }
      }
      return { action: 'none', exchange: null }
    }

    /** Short single-line snippet for picker rows. */
    function snippet(text, max) {
      const flat = String(text || '').replace(/\s+/g, ' ').trim()
      if (flat.length <= max) return flat
      return flat.slice(0, max) + '…'
    }

    /** Relative-ish clock label for picker rows. */
    function timeLabel(ms) {
      if (typeof ms !== 'number' || !Number.isFinite(ms)) return ''
      try {
        const date = new Date(ms)
        const now = new Date()
        const sameDay = date.toDateString() === now.toDateString()
        const hh = String(date.getHours()).padStart(2, '0')
        const mm = String(date.getMinutes()).padStart(2, '0')
        if (sameDay) return hh + ':' + mm
        return (date.getMonth() + 1) + '-' + date.getDate() + ' ' + hh + ':' + mm
      } catch {
        return ''
      }
    }

    function imageFileName(mediaType) {
      const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' }
      return 'image.' + (ext[mediaType] || 'png')
    }

    // --- toast fan-out --------------------------------------------------------

    function publishToast(text) {
      for (const listener of [...__toastListeners]) {
        try { listener(text) } catch { /* listener errors never break the turn */ }
      }
    }

    // --- service helpers (guarded, version-tolerant) --------------------------

    function sleep(ms) {
      return new Promise((resolve) => { setTimeout(resolve, ms) })
    }

    function summaryOf(sessionId) {
      try {
        const sessions = __svc.sessions
        if (!sessions || !sessions.list || typeof sessions.list.getSnapshot !== 'function') return null
        const state = sessions.list.getSnapshot()
        const row = state && state.byId ? state.byId[sessionId] : undefined
        return row || null
      } catch { return null }
    }

    function workspaceOf(sessionId) {
      try {
        const workspaces = __svc.workspaces
        if (!workspaces || !workspaces.list || typeof workspaces.list.getSnapshot !== 'function') return null
        const state = workspaces.list.getSnapshot()
        const items = state && Array.isArray(state.items) ? state.items : []
        for (const workspace of items) {
          if (Array.isArray(workspace.sessionIds) && workspace.sessionIds.includes(sessionId)) {
            return workspace.workspaceId
          }
        }
        return null
      } catch { return null }
    }

    function readSnapshot(value) {
      if (!value) return null
      if (typeof value.getSnapshot === 'function') return value.getSnapshot()
      if (typeof value.get === 'function') return value.get()
      return value
    }

    /** Imperative 'chat' snapshot for one session (for the /rewind command). */
    function snapshotChat(sessionId) {
      try {
        const uiConversation = __svc.uiConversation
        if (!uiConversation || typeof uiConversation.binding !== 'function') return null
        const binding = uiConversation.binding(sessionId)
        if (!binding) return null
        const snapshot = readSnapshot(binding.snapshot)
        if (!snapshot || !snapshot.views || typeof snapshot.views.get !== 'function') return null
        return snapshot.views.get('chat') || null
      } catch {
        return null
      }
    }

    function exchangesOfSession(sessionId) {
      return buildExchanges(chatNodeList(snapshotChat(sessionId)))
    }

    function findExchange(sessionId, seq) {
      const matches = exchangesOfSession(sessionId).filter((ex) => String(ex.seq) === String(seq))
      return matches.length ? matches[0] : null
    }

    /** Session-level facts (all guarded, never throws). */
    function sessionFacts(sessionId) {
      try {
        const sessions = __svc.sessions
        if (!sessions) return { hasMore: false, blank: false }
        const binding = sessions.binding(sessionId)
        if (!binding || !binding.session) return { hasMore: false, blank: false }
        const snapshot = typeof binding.session.getSnapshot === 'function' ? binding.session.getSnapshot() : null
        const summary = summaryOf(sessionId)
        return {
          hasMore: !!(snapshot && snapshot.hasMore),
          blank: !!(summary && summary.blank),
        }
      } catch {
        return { hasMore: false, blank: false }
      }
    }

    /** True when the session is a subagent transcript (forking is not offered there). */
    function isSubagentSession(sessionId) {
      const summary = summaryOf(sessionId)
      if (summary && summary.origin === 'subagent') return true
      return false
    }

    /** Wait until the assembled node count stops growing (assembler flush settles). */
    async function waitForSettled(sessionId, timeoutMs) {
      const limit = timeoutMs || 8000
      const started = Date.now()
      let last = -1
      let stable = 0
      for (;;) {
        const count = chatNodeList(snapshotChat(sessionId)).length
        const facts = sessionFacts(sessionId)
        if (count === last) stable += 1
        else { stable = 0; last = count }
        if (stable >= 2 && !facts.hasMore) return true
        if (Date.now() - started > limit) return true
        await sleep(150)
      }
    }

    // --- full-history refresh with load-once + cache --------------------------

    function cacheKey(sessionId) { return CACHE_PREFIX + sessionId }

    function localCacheGet(sessionId) {
      try {
        if (typeof localStorage === 'undefined') return null
        const raw = localStorage.getItem(cacheKey(sessionId))
        if (!raw) return null
        const parsed = JSON.parse(raw)
        if (!parsed || !Array.isArray(parsed.exchanges) || typeof parsed.watermarkSeq !== 'number') return null
        return parsed
      } catch {
        return null
      }
    }

    function localCacheSet(sessionId, entry) {
      try {
        if (typeof localStorage === 'undefined') return
        const serialized = JSON.stringify(entry)
        if (serialized.length > CACHE_MAX_BYTES) return // too big: memory only
        localStorage.setItem(cacheKey(sessionId), serialized)
      } catch {
        /* quota/availability: memory entry still works for this page */
      }
    }

    /** In-memory + (on first touch) localStorage entry for one session. */
    function entryOf(sessionId) {
      const inMemory = __known.get(sessionId)
      if (inMemory) return inMemory
      const persisted = localCacheGet(sessionId)
      if (persisted) __known.set(sessionId, persisted)
      return persisted
    }

    /** Newest user-exchange seq across a chronological list (-1 when none). */
    function maxExchangeSeq(exchanges) {
      let max = -1
      for (const ex of exchanges) {
        const seq = Number(ex && ex.seq)
        if (Number.isFinite(seq) && seq > max) max = seq
      }
      return max
    }

    /** Remember a (chronological) exchange list for a session. */
    function rememberExchanges(sessionId, exchanges, persist) {
      const entry = { watermarkSeq: maxExchangeSeq(exchanges), exchanges }
      __known.set(sessionId, entry)
      if (persist) localCacheSet(sessionId, entry)
      return entry
    }

    /**
     * The best-known full exchange list for /rewind: memory → localStorage →
     * live window (whatever is currently assembled).
     */
    function knownExchangesOf(sessionId) {
      const entry = entryOf(sessionId)
      if (entry && Array.isArray(entry.exchanges)) return entry.exchanges
      return exchangesOfSession(sessionId)
    }

    /** Page-local reset of the full-load flags and caches (diagnostics/tests). */
    function resetHistoryCache() {
      __fullLoaded.clear()
      __known.clear()
    }

    /** Bring the ENTIRE conversation in, but only when needed (load-once). */
    async function refreshHistory(sessionId, signal) {
      const live = exchangesOfSession(sessionId)
      const liveLatest = maxExchangeSeq(live)
      const facts = sessionFacts(sessionId)

      // 1) This page already has the window anchored at the start: the live
      //    snapshot IS the whole history (new messages append at the tail and
      //    are always included). No request, nothing stale.
      if (__fullLoaded.has(sessionId) && !facts.hasMore) {
        const all = exchangesOfSession(sessionId)
        rememberExchanges(sessionId, all, false)
        return { ok: true, exchanges: all, from: 'live' }
      }

      // 2) Short-session fast path: hasMore false AND the very first exchange
      //    is visible → the window already covers everything.
      if (!facts.hasMore && live.some((ex) => ex.isFirst === true)) {
        __fullLoaded.add(sessionId)
        rememberExchanges(sessionId, live, true)
        return { ok: true, exchanges: live, from: 'live' }
      }

      // 3) Fresh record/cache that already reaches the newest exchange: serve
      //    it without touching the host (this is what makes the second open —
      //    and an open after a page reload with no new messages — instant).
      const known = entryOf(sessionId)
      if (known && known.watermarkSeq >= liveLatest && known.watermarkSeq >= 0) {
        return { ok: true, exchanges: known.exchanges, from: 'cache' }
      }

      // 4) No usable record, or the session grew since the record was taken
      //    (watermark older than the newest live exchange): load the whole log
      //    once and merge everything (this is the only "full reload" case).
      const sessions = __svc.sessions
      if (!sessions) return { ok: false, code: 'services-unavailable', exchanges: known ? known.exchanges : [] }
      const binding = sessions.binding(sessionId)
      if (!binding || !binding.session) {
        return { ok: false, code: 'no-binding', exchanges: known ? known.exchanges : [] }
      }
      const face = binding.session
      let all = known ? known.exchanges : []
      try {
        if (typeof face.loadThrough === 'function') {
          await face.loadThrough(0)
        } else {
          let guard = 0
          while (sessionFacts(sessionId).hasMore && guard < MAX_OLDER_PAGES) {
            if (signal && signal.aborted) break
            guard += 1
            await face.loadOlder()
          }
        }
        await waitForSettled(sessionId)
        __diag.historyLoads += 1
        all = exchangesOfSession(sessionId)
        __fullLoaded.add(sessionId)
        rememberExchanges(sessionId, all, true)
        return { ok: true, exchanges: all, from: 'load' }
      } catch (error) {
        return {
          ok: false,
          code: (error && error.message) ? error.message : String(error),
          exchanges: all,
        }
      }
    }

    async function sessionRunning(sessionId) {
      try {
        const sessions = __svc.sessions
        if (!sessions) return false
        const binding = sessions.binding(sessionId)
        if (!binding || !binding.session) return false
        const snapshot = typeof binding.session.getSnapshot === 'function' ? binding.session.getSnapshot() : null
        return !!(snapshot && snapshot.running)
      } catch { return false }
    }

    /** Cancel the running turn and wait until the session is quiescent. */
    async function ensureIdle(sessionId, timeoutMs) {
      const limit = timeoutMs || 8000
      const binding = __svc.sessions && __svc.sessions.binding(sessionId)
      if (!binding || !binding.session) return true
      const face = binding.session
      const running = async () => {
        try {
          const snapshot = typeof face.getSnapshot === 'function' ? face.getSnapshot() : null
          return !!(snapshot && snapshot.running)
        } catch { return false }
      }
      if (!(await running())) return true
      try { await face.cancel() } catch { /* host may already be stopping */ }
      const start = Date.now()
      while (await running()) {
        if (Date.now() - start > limit) return false
        await sleep(120)
      }
      return true
    }

    /**
     * Drop still-pending (queued, unexecuted) messages of this session, best effort.
     * 与 settlePendingInputs 共用同一份来源判定（投影 ∪ 镜像），但不做确认等待；
     * 回退路径请用 settlePendingInputs（它保证删除落在 fork 切点之前）。
     */
    async function clearQueue(sessionId) {
      try {
        const binding = __svc.sessions && __svc.sessions.binding(sessionId)
        if (!binding || !binding.session) return
        const pending = pendingInputsOf(sessionId)
        for (const id of pending.ids) {
          try { await binding.session.updateQueue(id, { kind: 'remove' }) } catch { /* best effort */ }
        }
      } catch { /* best effort */ }
    }

    /** 读取一个会话的当前快照（拿不到就返回 null）。 */
    function sessionSnapshotOf(sessionId) {
      try {
        const binding = __svc.sessions && __svc.sessions.binding(sessionId)
        if (!binding || !binding.session) return null
        if (typeof binding.session.getSnapshot !== 'function') return null
        return binding.session.getSnapshot() || null
      } catch { return null }
    }

    /**
     * 一个会话此刻「未落定输入」的全量清单（三个来源缺一不可）：
     *   1) 宿主 inbox 投影 `{'next-turn','next-step'}`——0.1.5 起收件箱是**耐久投影**
     *      （fold `agent/inbox/spliced`），随页面 baseline 与 `projection` 帧下发；fork 的
     *      事件种子正是这份状态长出来的，所以它是「种子会带出什么」的第一现场。
     *   2) queue 镜像 `snapshot.queue`——宿主只在「有活跃 agent 且 session 匹配」时才广播
     *      `{type:'queue'}` 帧（旧核心唯一来源），投影缺席时靠它兜底。
     *   3) 本地未对账回声 `snapshot.pendingSubmissions`——刚按下回车、宿主还没接收的那一瞬
     *      （「等待队列」UI 就是拿它渲染的）；此刻 fork，随后落盘的插入事件仍可能被切进种子。
     *
     * - 参数类型：sessionId -- string
     * - 返回值：
     *     retval: object -- { ids, sources, echoes }
     *       ids     -- string[]，可直接交给 updateQueue(id,{kind:'remove'}) 的宿主条目 id
     *       sources -- string[]，命中的来源名（'inbox-projection' | 'queue-mirror' | 'echo'）
     *       echoes  -- number，尚未对账的本地回声条数（没有宿主 id，只能等它落定）
     * - 调用样例：
     *     const p = pendingInputsOf('session-x'); p.ids.length === 0 && p.echoes === 0
     */
    function pendingInputsOf(sessionId) {
      const ids = []
      const sources = []
      const noteSource = (source) => { if (sources.indexOf(source) < 0) sources.push(source) }
      const push = (id) => {
        if (typeof id !== 'string' || id === '' || ids.indexOf(id) >= 0) return
        ids.push(id)
      }
      let binding = null
      try { binding = __svc.sessions && typeof __svc.sessions.binding === 'function' ? __svc.sessions.binding(sessionId) : null } catch { binding = null }
      const session = binding && binding.session ? binding.session : null
      // 1) 宿主 inbox 投影（新核心；无条件广播，最可靠）。值缺席 = 这一代核心没有该能力。
      try {
        const projections = session && session.projections ? session.projections : null
        const face = projections && typeof projections.faceOf === 'function' ? projections.faceOf('inbox') : null
        const value = face && typeof face.getSnapshot === 'function' ? face.getSnapshot() : null
        if (value && typeof value === 'object') {
          noteSource('inbox-projection')
          if (!__inboxProjectionSeen) { __inboxProjectionSeen = true; __diag.inboxProjectionSeen = true }
          for (const target of ['next-turn', 'next-step']) {
            const rows = Array.isArray(value[target]) ? value[target] : []
            for (const row of rows) if (row) push(row.id)
          }
        }
      } catch { /* 形状容错：下一来源顶上 */ }
      // 2) queue 镜像行 + 3) 本地回声的对账判定（同一份快照）。
      const snapshot = sessionSnapshotOf(sessionId)
      let echoes = 0
      try {
        const rows = snapshot && Array.isArray(snapshot.queue) ? snapshot.queue : []
        for (const row of rows) {
          if (!row) continue
          push(row.id)
          noteSource('queue-mirror')
        }
        const admitted = new Set()
        for (const row of rows) if (row && typeof row.rpcId === 'string') admitted.add(row.rpcId)
        const pendingSubmissions = snapshot && Array.isArray(snapshot.pendingSubmissions) ? snapshot.pendingSubmissions : []
        for (const echo of pendingSubmissions) {
          if (!echo) continue
          if (echo.placement !== 'queued' && echo.placement !== 'steering') continue
          if (typeof echo.requestId === 'string' && admitted.has(echo.requestId)) continue
          echoes += 1
        }
        if (echoes > 0) noteSource('echo')
      } catch { /* 形状容错 */ }
      return { ids, sources, echoes }
    }

    /**
     * 把会话的「未落定输入」清干净并**确认**清空——回退前必须做，否则 fork 的
     * 事件种子会把这条 pending 输入一起复制进子会话（实测：子会话会执行它，
     * 而用户新发的那条排队等待，看起来就像同一条消息被执行了又被挂起）。
     *
     * 为什么必须「确认」而不是「发一次删除就算」：删除要作为事件落进宿主日志，
     * 且必须落在 fork 切点**之前**，子会话重放种子时才看不到这条插入。
     *
     * - 参数类型：
     *     sessionId -- string
     *     options.budgetMs -- number|undefined：有界等待预算（默认 1500ms）
     *     options.requireProjectionMs -- number|undefined：额外等 inbox 投影出现的宽限
     *       （ms，0/缺省 = 不等）；用于刚 open 的子会话——它的投影随页面 baseline 到，
     *       等不到就退回 queue 镜像判定（等价旧行为，不更差）。
     * - 返回值：
     *     retval: { cleared, remaining, empty, sources, waitedMs } —— cleared=已请求删除的
     *       条数；remaining=预算用尽后仍未落定的条数；empty=是否已确认空；
     *       sources=命中来源；waitedMs=实际等待毫秒数
     */
    async function settlePendingInputs(sessionId, options) {
      const opts = options || {}
      const budgetMs = typeof opts.budgetMs === 'number' ? opts.budgetMs : 1500
      const projectionGraceMs = typeof opts.requireProjectionMs === 'number' ? opts.requireProjectionMs : 0
      const stepMs = 60
      const started = Date.now()
      const deadline = started + budgetMs
      let cleared = 0
      const sources = []
      for (;;) {
        const pending = pendingInputsOf(sessionId)
        for (const source of pending.sources) if (sources.indexOf(source) < 0) sources.push(source)
        const projectable = sources.indexOf('inbox-projection') >= 0
        // 投影还没到时不能宣布「干净」：种子里的继承项只在那份投影里可见。
        const confirmable = projectionGraceMs <= 0 || projectable || (Date.now() - started) >= projectionGraceMs
        if (pending.ids.length === 0 && pending.echoes === 0 && confirmable) {
          return { cleared, remaining: 0, empty: true, sources, waitedMs: Date.now() - started }
        }
        for (const id of pending.ids) {
          try {
            const binding = __svc.sessions && __svc.sessions.binding(sessionId)
            if (binding && binding.session) {
              await binding.session.updateQueue(id, { kind: 'remove' })
              cleared += 1
            }
          } catch { /* 单条失败不阻断：下一轮重试 */ }
        }
        if (Date.now() >= deadline) {
          const after = pendingInputsOf(sessionId)
          const left = after.ids.length + after.echoes
          return { cleared, remaining: left, empty: left === 0, sources, waitedMs: Date.now() - started }
        }
        await sleep(stepMs)
      }
    }

    /**
     * Switch the UI to a session. The verb MOVED in 0.2.0: it used to be
     * sessions.open(id), but the sessions face no longer carries it (it exposes
     * binding/fork/create/scope/search/retain/using) — the switch verb is now
     * uiWorkspace.openSession(target). Probed by capability at call time (never
     * by version number), and the reason is kept in __diag so callers can report
     * something readable instead of a "sessions.open is not a function" TypeError.
     */
    function openSessionInUi(childId) {
      const ui = __svc.uiWorkspace
      if (ui && typeof ui.openSession === 'function') {
        try { ui.openSession(childId); return true } catch (error) {
          __diag.openFail = (error && error.message) ? error.message : String(error)
          return false
        }
      }
      const sessions = __svc.sessions
      // 0.1.x hosts: the verb still lives on the sessions face.
      if (sessions && typeof sessions.open === 'function') {
        try { sessions.open(childId); return true } catch (error) {
          __diag.openFail = (error && error.message) ? error.message : String(error)
          return false
        }
      }
      __diag.openFail = 'no session-switch channel (uiWorkspace.openSession / sessions.open)'
      return false
    }

    // --- the rewind engine ----------------------------------------------------

    /**
     * Rewind one session to just before a user exchange: cancel + clear the
     * queue, resolve images best-effort, fork (or create a fresh session for
     * the first exchange), keep the title, archive the original, open the
     * child, and queue a pending composer restore for the child.
     */
    async function doRewind(sessionId, exchange) {
      const sessions = __svc.sessions
      const workspaces = __svc.workspaces
      if (!sessions || !workspaces) return { ok: false, code: 'services-unavailable' }
      if (__busy.has(sessionId)) return { ok: false, code: 'busy' }
      __busy.add(sessionId)
      try {
        const binding = sessions.binding(sessionId)
        if (!binding) return { ok: false, code: 'no-binding' }
        const idle = await ensureIdle(sessionId)
        if (!idle) return { ok: false, code: 'stop-timeout' }
        // 未落定输入必须先清掉并**确认**为空再 fork：宿主的 fork 用事件种子重建子
        // 会话，父会话里那条刚发出、还没落盘的排队输入会被一并复制过去，于是子会话
        // 会先执行它，而用户此刻新发的消息只能排队（真机实测的「一条在执行、一条在
        // 等待、内容相同」）。清不掉就放弃本次回退，宁可不回退也不复制一份输入。
        const settled = await settlePendingInputs(sessionId)
        __diag.pendingCleared = settled.cleared
        __diag.pendingSource = settled.sources.length ? settled.sources.join('+') : null
        __diag.pendingConfirmMs = settled.waitedMs
        if (!settled.empty) {
          __diag.pendingBlocked = true
          __diag.lastGate = 'pending-input'
          publishToast(__t('rewind.pending'))
          return { ok: false, code: 'pending-input' }
        }
        __diag.pendingBlocked = false

        // Best-effort image restore (D11): durable refs -> bytes -> draft files.
        let imageDraftIds = []
        const imageRefs = exchange && Array.isArray(exchange.imageRefs) ? exchange.imageRefs : []
        if (imageRefs.length > 0 && __svc.conversation
          && (typeof __svc.conversation.createDrafts === 'function'
            || typeof __svc.conversation.createDraftImages === 'function')
          && typeof File !== 'undefined') {
          const files = []
          try {
            for (const ref of imageRefs.slice(0, MAX_IMAGES)) {
              if (!ref || !ref.attachmentId) continue
              const result = await binding.session.readAttachment(ref.attachmentId).catch(() => null)
              if (!result || !result.ok || !result.value) continue
              const attachment = result.value.attachment || {}
              const data = result.value.data
              const name = attachment.name || imageFileName(ref.mediaType || attachment.mediaType)
              files.push(new File([data], name, { type: attachment.mediaType || 'image/png' }))
            }
          } catch (error) {
            __diag.imageFail = (error && error.message) ? error.message : String(error)
          }
          imageDraftIds = createDraftAttachments(__svc.conversation, sessionId, files) || []
        }

        // 分支会话 id：fork/create 之后才能知道，catch 里要用它撤掉已武装的还原。
        let childId = null
        try {
          const oldSummary = summaryOf(sessionId)
          const oldTitle = oldSummary ? (oldSummary.title || oldSummary.displayTitle) : null
          if (exchange.isFirst === true) {
            // First-exchange edge (D9/D18): no history to fork — new blank
            // session in the same workspace.
            const workspaceId = workspaceOf(sessionId)
            childId = workspaceId
              ? await sessions.create({ workspaceId })
              : await sessions.create()
          } else {
            childId = await sessions.fork({ sessionId, atSeq: exchange.anchorSeq, increaseTitle: false })
          }
          // Keep the original title on the branch (D10).
          if (oldTitle) {
            try {
              const childSummary = summaryOf(childId)
              const childTitle = childSummary ? (childSummary.title || childSummary.displayTitle) : null
              if (childTitle && childTitle !== oldTitle) {
                const childBinding = sessions.binding(childId)
                if (childBinding) await childBinding.session.rename(oldTitle)
              }
            } catch (error) {
              __diag.titleFail = (error && error.message) ? error.message : String(error)
            }
          }
          // 先武装还原、再 open（理由见 armPendingRestore）。__pending 按 childId 键控，
          // 父会话的桥不会消费它，所以提前武装是安全的。
          armPendingRestore(childId, (exchange && exchange.text) || '', imageDraftIds)
          // Open the branch BEFORE disposing the original: opening the child
          // first means the archive/delete only affects the original (never
          // clears the current selection out from under the user).
          // 切换会话的动词：0.2.0 起是 uiWorkspace.openSession（sessions.open 已不存在）。
          // 切不过去就不再往下走：原会话保持不动（不归档/删除），撤掉刚武装的还原与
          // 已建草稿，把原因交回调用方转成提示，而不是抛 "not a function" 的 TypeError。
          if (!openSessionInUi(childId)) {
            clearPendingRestore(childId)
            if (imageDraftIds.length > 0 && __svc.conversation) {
              try { for (const id of imageDraftIds) releaseDraftAttachment(__svc.conversation, id) } catch { /* noop */ }
            }
            publishToast(__t('rewind.open.fail'))
            return { ok: false, code: 'open-unavailable' }
          }
          // 兜底，且这是主因：0.1.5 的 fork 种子 = 父会话 [0, cut)，cut 从边界 turn/end
          // 一路走到**下一个 turn/start**；被回退那条消息的 inbox 插入事件恰好排在它的
          // turn/start 之前、claim 之后 ⇒ 种子必然带出一条继承来的 pending 旧消息。
          // 它不在父会话的队列里（早就被 claim 了），只能打开分支后按投影+镜像清掉；
          // 否则用户再发消息时 agent 先执行这条旧的，新消息只能排队。
          const childSettled = await settlePendingInputs(childId, {
            budgetMs: 900,
            // 见过 inbox 投影的核心才值得为它多等一个宽限（见 __inboxProjectionSeen）。
            requireProjectionMs: __inboxProjectionSeen ? CHILD_PROJECTION_GRACE_MS : 0,
          })
          __diag.childPendingCleared = childSettled.cleared
          __diag.childPendingSource = childSettled.sources.length ? childSettled.sources.join('+') : null
          __diag.childPendingConfirmMs = childSettled.waitedMs
          // Dispose the original AFTER the child exists (D8) and — in delete
          // mode — only after the branch is confirmed open & usable (D7). A
          // failed delete degrades to archive; a failed archive is recorded.
          if (deleteModeOn()) {
            await deleteOldSession(sessionId)
          } else {
            // 0.2.0 起 archiveSession 返回 RemoteResult 且默认拒绝「仍活跃」的会话，
            // 旧的 try/catch 写法会静默失败 —— 见 archiveOldSession 的桥接。
            const archived = await archiveOldSession(sessionId)
            if (!archived.ok) {
              publishToast(__t('rewind.archive.fail', { msg: archived.message || archived.code || 'unknown' }))
            }
          }
          __diag.rewinds += 1
          __diag.lastRewind = { from: sessionId, to: childId, seq: exchange ? exchange.seq : null }
          return { ok: true, childId }
        } catch (error) {
          // The branch never became usable: drop the staged restore and release
          // the drafts we created but never delivered.
          clearPendingRestore(childId === null ? undefined : childId)
          if (imageDraftIds.length > 0 && __svc.conversation) {
            try { for (const id of imageDraftIds) releaseDraftAttachment(__svc.conversation, id) } catch { /* noop */ }
          }
          throw error
        }
      } finally {
        __busy.delete(sessionId)
      }
    }

    /**
     * Stage a composer restore for the just-forked branch (applied on mount).
     * **必须在切换会话（openSessionInUi）之前调用**：open 会立刻触发 React 提交，子会话的桥
     * 先挂载，而挂载 effect 读到的 __pending 仍是 null；只靠挂载那一刻去看，这次还原就永远
     * 丢了（真机「回退后文字没回到输入框」的成因之一）。武装时同时广播一次，让已经挂载的
     * 桥也能补跑。
     */
    function armPendingRestore(sessionId, text, imageDraftIds) {
      __pending = { sessionId, text, imageDraftIds, stagedAt: Date.now() }
      __diag.pendingApplied = 0
      __diag.pendingStaged += 1
      __diag.pendingDropped = null
      for (const listener of [...__pendingListeners]) {
        try { listener(__pending) } catch { /* 单个订阅者出错不影响其他人 */ }
      }
      if (typeof setTimeout === 'function') {
        setTimeout(() => {
          if (__pending && __pending.sessionId === sessionId) __pending = null
        }, PENDING_TTL_MS)
      }
    }

    /** Drop a staged restore (branch never opened / rewind failed after arming). */
    function clearPendingRestore(sessionId) {
      if (!__pending) return
      if (sessionId === undefined || __pending.sessionId === sessionId) __pending = null
    }

    function issueStop(sessionId, exchange) {
      try {
        const binding = __svc.sessions && __svc.sessions.binding(sessionId)
        if (binding && binding.session && typeof binding.session.cancel === 'function') {
          binding.session.cancel().catch(() => { /* host already quiescent */ })
        }
      } catch { /* noop */ }
      if (exchange) __stopMarks.set(sessionId, exchange.seq)
    }

    // --- delete mode: settings read/write + host delete channel ----------------

    /**
     * Safely resolve the client remote.settings controller from any scope.
     * EVERY candidate gets its OWN try: a real guarded cordis context THROWS
     * on an uninjected bare property (`cannot get property "settings" without
     * inject`), so one shared try would abort after the first candidate and
     * never reach `ctx.remote.settings` — the exact bug this reader avoids.
     * Candidate order mirrors core's ui-settings usage (`ctx.remote.settings`)
     * and the sibling plugin's `get('remote.settings')` fallback.
     */
    function readRemoteSettings(scope) {
      if (!scope) return null
      // 1) sub.get('remote.settings') — an injected dotted name answers.
      try {
        if (typeof scope.get === 'function') {
          const viaGet = scope.get('remote.settings')
          if (viaGet) return viaGet
        }
      } catch { /* unmounted name: next candidate */ }
      // 2) literal dotted key — how a scope can mount an injected dotted name.
      try {
        const viaKey = scope['remote.settings']
        if (viaKey) return viaKey
      } catch { /* guarded */ }
      // 3) remote root, then its `settings` controller.
      let remote = null
      try {
        if (typeof scope.get === 'function') remote = scope.get('remote') || null
      } catch { /* not injected on this scope */ }
      if (!remote) {
        try { remote = scope.remote || null } catch { /* guarded */ }
      }
      if (remote) {
        try {
          const viaRemote = remote.settings || null
          if (viaRemote) return viaRemote
        } catch { /* guarded */ }
      }
      // 4) nested `scope.remote.settings` (same object, different mount).
      try {
        if (scope.remote && scope.remote.settings) return scope.remote.settings
      } catch { /* guarded */ }
      // 4b) short service name on scopes that mount the controller directly.
      try {
        if (typeof scope.get === 'function') {
          const shortGet = scope.get('settings')
          if (shortGet && typeof shortGet.describe === 'function') return shortGet
        }
      } catch { /* not injected here */ }
      // 5) bare `scope.settings` last: on a guarded ctx this is the candidate
      //    most likely to throw, and it must not short-circuit 1–4 above.
      try {
        const viaProp = scope.settings || null
        if (viaProp && typeof viaProp.describe === 'function') return viaProp
      } catch { /* guarded */ }
      return null
    }

    /** Unwrap a typert RemoteResult envelope ({ok,value}|{ok:false,error}). */
    function unwrapResult(response) {
      if (response && typeof response === 'object' && 'ok' in response) {
        if (response.ok === false) {
          const err = response.error
          const msg = (err && (err.message || err.code)) || 'settings-request-failed'
          const failure = new Error(String(msg))
          failure.remoteError = err || null
          throw failure
        }
        return Object.prototype.hasOwnProperty.call(response, 'value') ? response.value : response
      }
      return response
    }

    /** Read the delete-mode switch from remote.settings (falls back to false). */
    async function loadDeleteMode() {
      __deleteMode = false
      __deleteModeRevision = undefined
      try {
        const settings = __settings
        if (!settings || typeof settings.describe !== 'function') {
          __deleteModeLoaded = true
          return false
        }
        const view = unwrapResult(await settings.describe())
        const namespaces = view && Array.isArray(view.namespaces) ? view.namespaces : []
        const row = namespaces.find((entry) => entry && entry.ns === SETTINGS_NS)
        const value = row && row.value && typeof row.value === 'object' ? row.value[SETTINGS_FIELD] : undefined
        __deleteModeRevision = row && typeof row.revision === 'string' ? row.revision : undefined
        __deleteMode = value === true
        __deleteModeLoaded = true
        __diag.deleteMode = __deleteMode
        __diag.deleteModeLoaded = true
      } catch (error) {
        // Any failure lands on the safe side: archive, never delete.
        __deleteMode = false
        __deleteModeLoaded = true
        __diag.deleteMode = false
        __diag.deleteModeLoaded = true
        __diag.settingsReadFail = (error && error.message) ? error.message : String(error)
      }
      notifyDisposeListeners()
      return __deleteMode
    }

    /** Persist the switch through remote.settings (never deletes on failure). */
    async function setDeleteMode(next) {
      const previous = __deleteMode
      const want = next === true
      try {
        const settings = __settings
        if (!settings || typeof settings.update !== 'function') {
          throw new Error('settings-unavailable')
        }
        const result = unwrapResult(await settings.update(SETTINGS_NS, { [SETTINGS_FIELD]: want }, __deleteModeRevision))
        if (result && typeof result === 'object' && typeof result.revision === 'string') __deleteModeRevision = result.revision
        __deleteMode = want
        __deleteModeLoaded = true
        __diag.deleteMode = __deleteMode
        __diag.disposeToggles += 1
        notifyDisposeListeners()
        publishToast(__t(want ? 'dispose.on' : 'dispose.off'))
        return { ok: true }
      } catch (error) {
        // The write failed (or was refused): restore the displayed mode.
        __deleteMode = previous
        __diag.deleteFail = (error && error.message) ? error.message : String(error)
        publishToast(__t('dispose.error', { msg: __diag.deleteFail }))
        notifyDisposeListeners()
        return { ok: false, code: __diag.deleteFail }
      }
    }

    /** Notify mounted header icons (and diagnostics) that the switch changed. */
    function notifyDisposeListeners() {
      for (const listener of [...__disposeListeners]) {
        try { listener() } catch { /* listener errors never break the switch */ }
      }
    }

    /**
     * Permanently delete one session through the host half. Called ONLY after
     * the new branch is open and usable (see doRewind); a failure degrades to
     * archiving the old session so nothing is ever lost to a failed delete.
     * The host refuses (409 + reason) while the session still owns subagent
     * children — a child is reachable only through its own header, so the parent
     * log is the single handle it has — and that refusal gets its own toast.
     * Returns { deleted, archived, blocked } — blocked carries the host reason.
     */
    /**
     * 归档原会话（回退的默认处置）。
     *
     * 0.2.0 的两处契约变化，0.1.x 的写法（只 catch 异常）在 0.2.0 上会**静默失败**：
     *   1. `workspaces.archiveSession(id, options?)` 返回 RemoteResult
     *      （`{ok:true,value}` / `{ok:false,error}`），**被拒绝时不抛异常** ——
     *      只 catch 不检查返回值 = 归档没发生却当成功；
     *   2. 仍有运行中工作的会话默认被拒绝（`WorkspaceActiveSessionError` →
     *      `workspace/session-active`），要带 `{ stopActivity: true }` 才会
     *      「停止并归档」—— 与核心「归档会话」确认框的 stopAndArchiveSession 同款语义。
     * 回退本来就是要放弃原会话，所以命中「仍活跃」时补一次 stopActivity 重试；
     * 其余拒绝如实记录并让调用方提示，绝不静默。
     * - 参数类型：sessionId -- string：被回退的原会话。
     * - 返回值：Promise<{ok, code, message, stopped}>；stopped 表示走了重试。
     * - 调用样例：const archived = await archiveOldSession('session-…')
     */
    async function archiveOldSession(sessionId) {
      const workspaces = __svc.workspaces
      if (!workspaces || typeof workspaces.archiveSession !== 'function') {
        return { ok: false, code: 'archive-unavailable', message: null, stopped: false }
      }
      const attempt = async (options) => {
        const result = options === undefined
          ? await workspaces.archiveSession(sessionId)
          : await workspaces.archiveSession(sessionId, options)
        // 0.2.0：拒绝走返回值；0.1.x：旧实现直接抛（下方 catch 同一处理）。
        if (result && typeof result === 'object' && 'ok' in result && result.ok === false) {
          const failure = new Error(String((result.error && (result.error.message || result.error.code)) || 'archive-failed'))
          failure.code = (result.error && result.error.code) || null
          throw failure
        }
        return result
      }
      try {
        await attempt(undefined)
        __diag.archiveFail = null
        __diag.archiveStopActivity = false
        return { ok: true, code: null, message: null, stopped: false }
      } catch (error) {
        const code = (error && error.code) || null
        const message = (error && error.message) ? String(error.message) : String(error)
        const active = code === 'workspace/session-active' || /session-active|running work/i.test(message)
        if (!active) {
          __diag.archiveFail = message
          return { ok: false, code, message, stopped: false }
        }
        try {
          await attempt({ stopActivity: true })
          __diag.archiveFail = null
          __diag.archiveStopActivity = true
          return { ok: true, code: null, message: null, stopped: true }
        } catch (retryError) {
          __diag.archiveFail = (retryError && retryError.message) ? String(retryError.message) : String(retryError)
          return { ok: false, code: (retryError && retryError.code) || null, message: __diag.archiveFail, stopped: false }
        }
      }
    }
    async function deleteOldSession(sessionId) {
      let deleted = false
      let blocked = null
      try {
        if (typeof fetch !== 'function') throw new Error('fetch-unavailable')
        const response = await fetch(DELETE_ENDPOINT, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId }),
        })
        const body = await response.json().catch(() => ({}))
        if (!response.ok || body.ok !== true) {
          if (body && typeof body.reason === 'string') {
            blocked = {
              reason: body.reason,
              children: Number(body.children) || 0,
              running: Number(body.running) || 0,
            }
          }
          throw new Error(body.error || ('delete-failed-' + response.status))
        }
        deleted = true
        __diag.lastDelete = { sessionId, ok: true }
      } catch (error) {
        __diag.deleteFail = (error && error.message) ? error.message : String(error)
        __diag.lastDelete = {
          sessionId,
          ok: false,
          error: __diag.deleteFail,
          reason: blocked ? blocked.reason : null,
          children: blocked ? blocked.children : null,
          running: blocked ? blocked.running : null,
        }
      }
      if (deleted) {
        publishToast(__t('rewind.deleted'))
        return { deleted: true, archived: false, blocked: null }
      }
      // Degrade: keep the old session recoverable instead of leaving a half state.
      const fallback = await archiveOldSession(sessionId)
      const archived = fallback.ok
      if (blocked && blocked.reason === REASON_SUBAGENTS) {
        publishToast(__t('rewind.subagents', { n: blocked.children, r: blocked.running }))
      } else if (blocked && blocked.reason === REASON_SUBAGENTS_UNKNOWN) {
        publishToast(__t('rewind.subagents.unknown', { msg: __diag.deleteFail }))
      } else {
        publishToast(__t('rewind.delete.fail'))
      }
      return { deleted: false, archived, blocked: blocked ? blocked.reason : null }
    }

    /** True when delete mode is armed (safe default: archive). */
    function deleteModeOn() {
      return __deleteMode === true
    }

    // --- 核心世代探测（命令描述契约） ----------------------------------------

    /**
     * 标记「核心 ≥ 0.1.5-rc.2 的命令契约（description 为函数）」。
     * - 参数类型：无（幂等；重复调用只覆盖同一个标志）
     * - 返回值：无
     */
    function markModernCore() {
      __commandDescShape = 'function'
      __diag.commandDescShape = 'function'
    }

    /**
     * 探测核心世代。**不读版本号**，只用 0.1.5-rc.2 起才存在的两个能力信号：
     * 1) 新增的 `main.conversation` 槽位注册成功；
     * 2) 槽位标准 props 里出现 `useResource` / `usePanelInfo`（由 EscBridge 上报）。
     * 任一成立即判定新契约。信号都缺席时保持旧契约（安全默认：旧核心把
     * description 当值渲染，函数会抛 "Functions are not valid as a React child"）。
     * - 参数类型：ctx -- 客户端 cordis 上下文
     * - 返回值：无
     */
    function probeCoreGeneration(ctx) {
      try {
        ctx.slots.inject('main.conversation', () => markModernCore())
      } catch { /* 旧核心没有这个槽位：保持旧契约 */ }
    }

    // --- /rewind contribution (ctx.commandUi popupSelect, full history) -------

    function registerRewindContribution(commandUi) {
      try {
        const disposer = commandUi.register({
          name: REWIND_COMMAND,
          // 契约双代兼容：旧核心读这个属性当字符串渲染，新核心读到的值必须是函数。
          // 用 getter 在「读取时」决定形态，所以探测晚于注册也没关系。
          get description() {
            if (__commandDescShape === 'function') return () => __t('rewind.cmd.desc')
            return __t('rewind.cmd.desc')
          },
          // Availability is decoupled from the loaded history window: a normal
          // (non-subagent, non-blank) session can always open /rewind, which
          // reads the whole history before showing the options.
          available: (session) => {
            try {
              if (!session || !session.sessionId) { __diag.rewindAvail = { reason: 'no-session' }; return false }
              if (isSubagentSession(session.sessionId)) { __diag.rewindAvail = { reason: 'subagent' }; return false }
              if (sessionFacts(session.sessionId).blank) { __diag.rewindAvail = { reason: 'blank' }; return false }
              __diag.rewindAvail = { reason: 'ok' }
              return true
            } catch (error) {
              __diag.rewindAvail = { reason: 'error', msg: (error && error.message) ? error.message : String(error) }
              return false
            }
          },
          ui: {
            kind: 'popupSelect',
            options: async (session, signal) => {
              const sessionId = session && session.sessionId
              if (!sessionId) return []
              // Load-once: only the first open (per page, or after the session
              // grew past a cached record) hits the host; repeats read the
              // live window / cache. The shell shows its native loading status
              // on that first call.
              const loaded = await refreshHistory(sessionId, signal)
              if (!loaded.ok) publishToast(__t('rewind.load.fail', { msg: loaded.code || 'unknown' }))
              const exchanges = (loaded.exchanges || [])
                .filter(qualifyExchange)
                .reverse()
              return exchanges.map((ex, index) => ({
                id: String(ex.seq) + ':' + index,
                value: String(ex.seq),
                label: snippet(ex.text, 72) || __t('rewind.image.only'),
                detail: [
                  __t('rewind.round', { n: String(index + 1) }),
                  timeLabel(ex.time),
                ].filter(Boolean).join(' · '),
              }))
            },
            onSelect: async (option, session) => {
              const sessionId = session && session.sessionId
              if (!sessionId || !option || option.value === undefined) return
              // Look the exchange up in the same record the options were built
              // from (covers exchanges the current chat window does not hold).
              const exchange = knownExchangesOf(sessionId)
                .filter(qualifyExchange)
                .find((ex) => String(ex.seq) === String(option.value))
              if (!exchange) return
              publishToast(__t('rewind.busy'))
              const result = await doRewind(sessionId, exchange)
              if (!result.ok) {
                publishToast(__t('rewind.error', { msg: result.code || 'unknown' }))
              }
            },
          },
        })
        __diag.services.commandUi = true
        return disposer
      } catch (error) {
        __diag.lastGate = 'contribution:' + ((error && error.message) ? error.message : String(error))
        return null
      }
    }

    // --- the bridge component -------------------------------------------------

    function EscBridge({ sessionId, useSession, useConversation, useInput, inputActions, t: seatT, usePanelInfo, useResource }) {
      const t = typeof seatT === 'function' ? seatT : __t
      // 世代探测的第二信号：0.1.5-rc.2 起槽位会额外下发这两个标准 props。
      if (typeof usePanelInfo === 'function' || typeof useResource === 'function') markModernCore()

      const session = useSession ? useSession((s) => s) : undefined
      const running = !!(session && session.running)
      const subagent = !!(session && session.subagent)
      const chat = useConversation
        ? useConversation((s) => (s && s.views && typeof s.views.get === 'function' ? s.views.get('chat') : undefined))
        : undefined
      const list = useMemo(() => chatNodeList(chat), [chat])
      const exchanges = useMemo(() => buildExchanges(list), [list])
      const target = exchanges.length ? exchanges[exchanges.length - 1] : null
      // 提示判据所需的两份「耐久证据」（都是原始值，便于放进 effect 依赖）：
      // 尾部 assistant 行的状态，以及最后一轮 turn/end 的终态。
      const tailState = tailStatus(list)
      const roundEnd = lastTurnEndEvidence(chat)
      const input = useInput ? useInput((s) => s) : undefined
      const draft = input && typeof input.draft === 'string' ? input.draft : ''

      __diag.mounted += 1
      __diag.services.sessions = !!__svc.sessions
      __diag.services.workspaces = !!__svc.workspaces
      __diag.services.conversation = !!__svc.conversation
      __diag.services.uiConversation = !!__svc.uiConversation

      // Refs the document listener reads (fresh on every render).
      const sessionRef = useRef(sessionId)
      sessionRef.current = sessionId
      const runningRef = useRef(running)
      runningRef.current = running
      const subagentRef = useRef(subagent)
      subagentRef.current = subagent
      const listRef = useRef(list)
      listRef.current = list
      const targetRef = useRef(target)
      targetRef.current = target
      const draftRef = useRef(draft)
      draftRef.current = draft
      const tRef = useRef(t)
      tRef.current = t
      const stopMarkRef = useRef(null)
      // One-hint-per-exchange guard (ESC stop and toolbar-Stop both arm; the
      // armed-tail effect must not re-toast what the ESC handler already did).
      const hintedRef = useRef(null)
      // 上一次 running→idle 下降沿记下的「候选回合」＝该回合首个 user 节点的 seq。
      // 下降沿只证明「本会话刚结束了一轮」，并不证明它是被停止的（自然结束同形），
      // 因此这里只记候选，等本轮定型（尾部出现 assistant 行 / turn/end 落定）后再结算。
      const stopCandidateRef = useRef(null)
      // Track the previous render's running flag so the post-stop hint can only
      // be considered after a running→idle falling edge in this session — never
      // when just switching into an already-unsettled session (running stays
      // false the whole time, so there is no edge).
      const prevRunningRef = useRef(null)

      const [toast, setToast] = useState(null)
      const toastSeq = useRef(0)
      const showToast = useCallback((text) => {
        if (!Toast) return
        toastSeq.current += 1
        setToast({ seq: toastSeq.current, text })
      }, [])

      // Subscribe to cross-entry toast fan-out (keyboard + /rewind onSelect).
      useEffect(() => {
        __toastListeners.add(showToast)
        return () => { __toastListeners.delete(showToast) }
      }, [showToast])

      // Reset per-session state when the active session changes.
      useEffect(() => {
        stopMarkRef.current = null
        prevRunningRef.current = null
        stopCandidateRef.current = null
      }, [sessionId])

      // The single document capture listener for this session's lifetime.
      useEffect(() => {
        if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') {
          return undefined
        }
        const onKey = (event) => {
          if (!event || event.key !== 'Escape') return
          if (event.isComposing === true || event.keyCode === 229) { __diag.lastGate = 'composing'; return }
          if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) { __diag.lastGate = 'modifier'; return }
          if (subagentRef.current) { __diag.lastGate = 'subagent'; return }

          // ESC layering: any open overlay/menu/dialog or a foreign text field
          // keeps this Escape for core (close the overlay), never hijacked.
          if (hasOpenOverlay(event)) { __diag.lastGate = 'overlay'; return }

          const stopIssued = stopMarkRef.current === (targetRef.current && targetRef.current.seq)
          // decideEsc 内部用 listRef 实时重算「尾部非 settled」，不再传渲染期快照
          // （旧代码传的 unsettled 参数在函数体内从未被读取，属死参数）。
          const decision = decideEsc({
            running: runningRef.current,
            draft: draftRef.current,
            list: listRef.current,
            stopIssued,
          })

          if (decision.action === 'none') { __diag.lastGate = 'idle-or-settled'; return }

          const consume = () => {
            try { event.preventDefault() } catch { /* synthetic */ }
            try { event.stopPropagation() } catch { /* synthetic */ }
          }

          if (decision.action === 'stop') {
            consume()
            __diag.escStops += 1
            __diag.lastAction = 'stop'
            __diag.lastGate = 'esc-stop'
            stopMarkRef.current = targetRef.current ? targetRef.current.seq : null
            if (targetRef.current && targetRef.current.seq !== null && targetRef.current.seq !== undefined) {
              hintedRef.current = targetRef.current.seq
            }
            issueStop(sessionRef.current, targetRef.current)
            // In delete mode the next ESC is terminal: the hint must say so.
            publishToast(tRef.current(deleteModeOn() ? 'esc.hint.delete' : 'esc.hint'))
            return
          }

          if (decision.action === 'arm') {
            // Non-running first ESC: only arm (remember this target so the next
            // ESC treats stopIssued=true and rewinds). No issueStop — nothing is
            // running. Mirrors the running-path hint so the user knows the next
            // ESC rewinds.
            consume()
            __diag.lastAction = 'arm'
            __diag.lastGate = 'esc-arm'
            stopMarkRef.current = targetRef.current ? targetRef.current.seq : null
            publishToast(tRef.current(deleteModeOn() ? 'esc.hint.delete' : 'esc.hint'))
            return
          }

          if (decision.action === 'rewind' && decision.exchange) {
            consume()
            __diag.lastAction = 'rewind'
            __diag.lastGate = 'esc-rewind'
            stopMarkRef.current = null
            publishToast(tRef.current('rewind.busy'))
            doRewind(sessionRef.current, decision.exchange).then((result) => {
              if (!result.ok) {
                publishToast(tRef.current('rewind.error', { msg: result.code || 'unknown' }))
              }
            })
          }
        }
        document.addEventListener('keydown', onKey, true)
        return () => document.removeEventListener('keydown', onKey, true)
      }, [])

      // 工具栏 Stop 也补「再按 Esc 回退」提示：下降沿只用来记候选，是否提示由
      // **宿主耐久停止证据**结算（尾部 assistant 带 interrupted，或该轮 turn/end
      // 为 aborted/user）。这样与「running 位 / 对话投影谁先到」无关：自然结束
      // （尾部 settled、或 turn/end 为 completed 等）会被静默丢弃，不再误弹。
      useEffect(() => {
        const wasRunning = prevRunningRef.current
        prevRunningRef.current = running
        // 下降沿：本会话刚结束了一轮（可能是主动停止，也可能是自然结束）。
        if (wasRunning === true && !running) {
          stopCandidateRef.current = target ? target.seq : null
        }
        const candidate = stopCandidateRef.current
        if (candidate === null || candidate === undefined) return
        if (running) return
        // 候选只对「当轮」有效：用户发了新消息（target.seq 变了）即作废。
        if (!target || target.seq !== candidate) {
          stopCandidateRef.current = null
          return
        }
        // 未定型：尾部还没有 assistant 行（如运行中的行在投影里不产出节点时，
        // 尾巴是刚发出的 user 提问），且该轮还没有 turn/end 终态 → 等下一帧。
        // 结算顺序（先确定的停止证据，后收尾终态）：
        //   1) 尾部带 interrupted —— 有内容被停，直接判定停止；
        //   2) 该轮 turn/end 为 aborted/user —— 无内容被停，或最后一步无内容、
        //      尾部停在上一步那条 settled 行上（settled 尾此时是**歧义**证据）；
        //   3) 其它 turn/end 终态（completed/error/max-tokens/blocked/非 user 的
        //      abort）—— 判定自然结束，静默丢弃候选；
        //   4) 该轮尚未收尾而尾部已是 settled —— 保持等待，等 turn/end 落定再判，
        //      避免把「后续步骤被停」误判成自然结束（宁晚勿错）。
        let evidence = null
        if (tailState === 'interrupted') evidence = 'tail-interrupted'
        else if (roundEnd === 'aborted:user') evidence = 'turn-aborted'
        else if (roundEnd !== null) evidence = 'settled'
        if (evidence === null) return
        stopCandidateRef.current = null
        if (evidence === 'settled') return
        if (draft !== '' || !qualifyExchange(target)) return
        if (hintedRef.current === target.seq) return
        hintedRef.current = target.seq
        __diag.hintToasts += 1
        __diag.lastHint = evidence
        publishToast(tRef.current(deleteModeOn() ? 'esc.hint.delete' : 'esc.hint'))
      }, [running, draft, target, tailState, roundEnd])

      // Apply the staged composer restore once the rewound branch mounts.
      //
      // 两个入口，缺一不可：
      //   a) 挂载/会话切换/输入面变化时的 effect —— 常规路径（武装时间早于挂载）；
      //   b) 模块级晚武装通知 —— 真机顺序是 open 先于 arm（React 提交早于我们 await 之后
      //      的那次武装），子会话挂载时 __pending 还是 null，effect 只按
      //      [sessionId, draft, inputActions] 重跑，之后不会再跑，那次还原就永久丢了。
      // 「一次回退只回填一次」用「已回填的会话 id」表达，而不是布尔 ref：下一次回退会 open
      // 出新的 childId，天然可再回填（旧的布尔 ref 会让同页第二次回退永远不回填）。
      const appliedSessionRef = useRef(null)
      const restoreScheduledRef = useRef(false)
      const inputActionsRef = useRef(inputActions)
      inputActionsRef.current = inputActions
      // 挂载期间才允许写入：桥卸载（切走会话）后，残留定时器不得再往旧会话的输入面写草稿。
      const restoreAliveRef = useRef(true)
      useEffect(() => () => {
        restoreAliveRef.current = false
        restoreScheduledRef.current = false
      }, [])

      /** 把被撤销的提问（含图片草稿）写回输入框；写入成功返回 true。 */
      const applyPendingRestore = useCallback(() => {
        if (!restoreAliveRef.current) return false
        const pending = __pending
        if (!pending) return false
        if (pending.sessionId !== sessionRef.current) return false
        if (appliedSessionRef.current === pending.sessionId) return false
        const actions = inputActionsRef.current
        if (!actions) return false
        if (draftRef.current !== '') {
          // 用户已经在分支里打字：放弃这次回填，绝不覆盖用户输入
          // （与「编辑草稿即解除预备态」同一原则）。
          __diag.pendingDropped = 'draft'
          clearPendingRestore(pending.sessionId)
          return false
        }
        appliedSessionRef.current = pending.sessionId
        try {
          if (pending.text) actions.setDraft(pending.text)
        } catch { /* 输入框还没就绪：交由 TTL 丢弃，不循环重试 */ }
        try {
          if (pending.imageDraftIds && pending.imageDraftIds.length) restoreDraftAttachments(actions, pending.imageDraftIds)
        } catch { /* images are best-effort */ }
        clearPendingRestore(pending.sessionId)
        __diag.pendingApplied += 1
        publishToast(tRef.current('rewind.done'))
        return true
      }, [])

      /** 等输入 store 水合一个拍子再写入（同一时刻只排一个）。 */
      const scheduleRestore = useCallback((delayMs) => {
        if (restoreScheduledRef.current) return
        restoreScheduledRef.current = true
        setTimeout(() => {
          restoreScheduledRef.current = false
          applyPendingRestore()
        }, typeof delayMs === 'number' ? delayMs : RESTORE_DELAY_MS)
      }, [applyPendingRestore])

      useEffect(() => {
        if (!inputActions) return undefined
        const pending = __pending
        if (!pending || pending.sessionId !== sessionId) return undefined
        scheduleRestore(RESTORE_DELAY_MS)
        return undefined
      }, [sessionId, draft, inputActions, scheduleRestore])

      useEffect(() => {
        const listener = (pending) => {
          if (!pending || pending.sessionId !== sessionRef.current) return
          if (appliedSessionRef.current === pending.sessionId) return
          setTimeout(() => {
            if (applyPendingRestore()) __diag.pendingLateArm += 1
          }, RESTORE_DELAY_MS)
        }
        __pendingListeners.add(listener)
        return () => { __pendingListeners.delete(listener) }
      }, [applyPendingRestore])

      if (!toast) return null
      return React.createElement(Toast, {
        key: toast.seq,
        text: toast.text,
        onDone: () => setToast(null),
      })
    }

    /** True when the focused composer has an active '/' or '@' trigger token at the caret. */
    function composerTriggerTokenOpen() {
      if (typeof document === 'undefined') return false
      try {
        const ae = document.activeElement
        if (!ae || typeof ae.closest !== 'function') return false
        const root = ae.closest('[' + COMPOSER_ATTR + ']')
        if (!root) return false
        const sel = (typeof window !== 'undefined' && typeof window.getSelection === 'function')
          ? window.getSelection()
          : null
        if (!sel || !sel.rangeCount || sel.isCollapsed !== true) return false
        const node = sel.anchorNode
        if (!node) return false
        const beforeCaret = node.nodeType === 3 && typeof node.textContent === 'string'
          ? node.textContent.slice(0, sel.anchorOffset || 0)
          : ''
        return /(?:^|\s)[/@]\S*$/.test(beforeCaret || '')
      } catch {
        return false
      }
    }

    /** True when an open overlay/menu/dialog, a trigger token, or a non-composer
     *  text field owns Escape (we must yield so core closes it first). */
    function hasOpenOverlay(event) {
      if (typeof document === 'undefined') return false
      try {
        const path = event && typeof event.composedPath === 'function' ? event.composedPath() : null
        const ancestors = path && path.length ? path : []
        if (typeof event !== 'undefined' && event.target) ancestors.push(event.target)
        for (const el of ancestors) {
          if (!el || typeof el !== 'object' || typeof el.closest !== 'function') continue
          if (el.closest('[role="dialog"], [role="menu"], [role="listbox"], [aria-modal="true"], [data-dsh-overlay]')) {
            return true
          }
          const editable = el.closest('input, textarea, [contenteditable="true"]')
          if (editable && !editable.closest('[' + COMPOSER_ATTR + ']')) return true
        }
      } catch { /* tolerant */ }
      if (composerTriggerTokenOpen()) return true
      return false
    }

    // --- session-header dispose-mode toggle (archive ⇄ delete) ----------------

    /** 28x28 icon button matching the header actions row (sibling plugins). */
    const disposeBtnStyle = {
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      width: 28,
      height: 28,
      padding: 0,
      border: 'none',
      borderRadius: 6,
      background: 'transparent',
      color: 'var(--dsw-alias-label-tertiary, #8a8a8e)',
      cursor: 'pointer',
      flex: 'none',
    }

    /** Archive cabinet glyph (default state: old session is archived). */
    const ARCHIVE_PATH = 'M3.5 2.5h9v11h-9zM1.75 4.75h1.75v-1.5h9v1.5h1.75v-1.5a1.5 1.5 0 0 0-1.5-1.5h-10a1.5 1.5 0 0 0-1.5 1.5zM8 8h1.5v2.5H8z'

    /** Trash-with-X glyph (delete mode: old session is permanently removed). */
    const DELETE_PATH = 'M6.2 4.9l1.8 1.8 1.8-1.8 1.3 1.3-1.8 1.8 1.8 1.8-1.3 1.3-1.8-1.8-1.8 1.8-1.3-1.3 1.8-1.8-1.8-1.8zM4 2.5l-1.5 12h11l-1.5-12zM5.2 4h5.6l1 10H4.2z'

    /** True when the session should show the dispose toggle (normal only). */
    function disposeVisible({ sessionId, summary }) {
      if (!sessionId) return false
      if (summary) {
        if (summary.origin === 'subagent') return false
        if (summary.blank === true) return false
      }
      return true
    }

    /**
     * Header icon button: archive ⇄ delete (global preference). Renders for
     * normal (non-subagent, non-blank) sessions only; clicking flips the switch
     * through remote.settings and toasts the outcome.
     */
    // --- orphan reclaim (settings → 插件 → 子代理) --------------------------------

    /** Fetch the host half's read-only orphan scan. */
    async function fetchOrphans() {
      if (typeof fetch !== 'function') throw new Error('fetch-unavailable')
      const response = await fetch(ORPHANS_ENDPOINT, { method: 'GET' })
      const body = await response.json().catch(() => ({}))
      if (!response.ok || body.ok !== true) {
        throw new Error(body.error || body.code || ('scan-failed-' + response.status))
      }
      return { count: Number(body.count) || 0, orphans: Array.isArray(body.orphans) ? body.orphans : [] }
    }

    /** Stop one batch of orphan runs through the host half (cancel + quiescence). */
    async function stopOrphans(ids) {
      const list = Array.isArray(ids) ? ids.filter(Boolean) : []
      if (list.length === 0) return []
      if (typeof fetch !== 'function') throw new Error('fetch-unavailable')
      const response = await fetch(ORPHANS_STOP_ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ids: list }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok || body.ok !== true) {
        if (response.status === 404 || response.status === 405) throw new Error('host-endpoint-missing:' + response.status)
        throw new Error(body.error || ('stop-failed-' + response.status))
      }
      return Array.isArray(body.results) ? body.results : []
    }

    /** Delete one batch of orphans for real (guarded delete per id). */
    async function deleteOrphans(ids) {
      const list = Array.isArray(ids) ? ids.filter(Boolean) : []
      if (list.length === 0) return []
      if (typeof fetch !== 'function') throw new Error('fetch-unavailable')
      const response = await fetch(ORPHANS_DELETE_ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ids: list }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok || body.ok !== true) {
        if (response.status === 404 || response.status === 405) throw new Error('host-endpoint-missing:' + response.status)
        throw new Error(body.error || ('delete-failed-' + response.status))
      }
      return Array.isArray(body.results) ? body.results : []
    }

    /** Human text for one delete result (deleted / refused by the guard / missing / failed). */
    function deleteResultText(t, row) {
      if (row && row.deleted === true) return t('orphans.removed')
      if (row && row.reason === 'subagents') return t('orphans.removeBlocked', { n: Number(row.children) || 0 })
      if (row && row.reason === 'subagents-unknown') return t('orphans.removeUnknownBlock')
      if (row && row.reason === 'not-found') return t('orphans.removeMissing')
      return t('orphans.removeFailed', { msg: (row && (row.reason || row.message)) || 'unknown' })
    }

    /** Human text for one stop result (confirmed / unconfirmed / no-op). */
    function stopResultText(t, row) {
      if (row && row.confirmed === true) return t('orphans.stopped')
      if (row && row.stopped === true) return t('orphans.stopUnconfirmed', { reason: (row.reason || 'unknown') })
      return t('orphans.stopNoop', { reason: (row && row.reason) || 'unknown' })
    }

    /** Short display form of a session id (settings rows stay readable). */
    function shortId(id) {
      const text = String(id || '')
      return text.length > 20 ? text.slice(0, 8) + '…' + text.slice(-4) : text
    }

    /**
     * Rescue one orphan as an ordinary session: stop it first when it is still
     * running (in-flight content can never enter the fork seed), fork it at its
     * last completed turn boundary, keep its label, then open the branch. The
     * orphan itself is never deleted.
     */
    async function rescueOrphan(row) {
      const sessions = __svc.sessions
      if (!sessions || typeof sessions.fork !== 'function') throw new Error('sessions-unavailable')
      const atSeq = row && typeof row.atSeq === 'number' ? row.atSeq : null
      if (atSeq === null) throw new Error('no-completed-turn')
      let stopped = null
      if (row && row.running === true) {
        const results = await stopOrphans([row.id])
        stopped = results[0] || null
      }
      const childId = await sessions.fork({ sessionId: row.id, atSeq, increaseTitle: false })
      try {
        const label = row && typeof row.label === 'string' ? row.label : null
        const binding = typeof sessions.binding === 'function' ? sessions.binding(childId) : null
        if (label && label !== row.id && binding && binding.session && typeof binding.session.rename === 'function') {
          await binding.session.rename(label)
        }
      } catch (error) {
        __diag.orphanRenameFail = (error && error.message) ? error.message : String(error)
      }
      openSessionInUi(childId)
      __diag.orphanActions = __diag.orphanActions.concat([{ kind: 'rescue', id: row.id, childId, at: Date.now() }]).slice(-10)
      return { childId, stopped }
    }

    /** Settings → 插件 → 「子代理」: orphan reclaim, manual only (open = read-only). */
    /** Core-matching outline button (same geometry as the settings plugin cards). */
    const O_BTN = {
      display: 'inline-flex',
      alignItems: 'center',
      height: 26,
      padding: '0 10px',
      border: '.5px solid var(--dsw-alias-border-l3)',
      borderRadius: 6,
      background: 'transparent',
      color: 'var(--dsw-alias-label-primary)',
      font: 'inherit',
      fontSize: 13,
      lineHeight: '20px',
      cursor: 'pointer',
      flex: 'none',
    }
    /** Destructive variant used by「停止」(it drops the run's result for good). */
    const O_BTN_DANGER = { ...O_BTN, borderColor: 'var(--dsw-alias-state-error-primary)', color: 'var(--dsw-alias-state-error-primary)' }
    const O_TOOLS = { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }
    const O_COUNT = { marginLeft: 'auto', fontSize: 12, color: 'var(--dsw-alias-label-tertiary)' }
    const O_ROW = {
      display: 'flex',
      alignItems: 'center',
      gap: 10,
      flexWrap: 'wrap',
      padding: '8px 0',
      borderBottom: '.5px solid var(--dsw-alias-border-l2)',
      listStyle: 'none',
    }
    const O_META = { display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }
    const O_NAME = { fontSize: 13, color: 'var(--dsw-alias-label-primary)', wordBreak: 'break-all' }
    const O_SUB = { fontSize: 12, color: 'var(--dsw-alias-label-tertiary)' }
    const O_ACTIONS = { marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 8, flex: 'none' }
    const O_RESULT = { width: '100%', fontSize: 12, color: 'var(--dsw-alias-label-tertiary)' }

    function OrphansPanel(props) {
      const seatT = props && typeof props.t === 'function' ? props.t : null
      const t = seatT || __t
      const [phase, setPhase] = React.useState('loading')
      const [rows, setRows] = React.useState([])
      const [error, setError] = React.useState(null)
      const [selected, setSelected] = React.useState({})
      const [results, setResults] = React.useState({})
      const [busy, setBusy] = React.useState(false)

      const load = React.useCallback(async () => {
        setPhase('loading')
        try {
          const scanned = await fetchOrphans()
          setRows(scanned.orphans)
          setError(null)
          setPhase('ready')
          __diag.orphans = { count: scanned.count, phase: 'ready', error: null, at: Date.now() }
        } catch (err) {
          const message = (err && err.message) ? err.message : String(err)
          setError(message)
          setPhase('error')
          __diag.orphans = { count: null, phase: 'error', error: message, at: Date.now() }
        }
      }, [])

      React.useEffect(() => { load() }, [load])

      const note = React.useCallback((id, text) => {
        setResults((previous) => { const next = { ...previous }; next[id] = text; return next })
      }, [])

      const act = React.useCallback(async (ids, kind) => {
        const list = (Array.isArray(ids) ? ids : []).filter(Boolean)
        if (list.length === 0) return
        if (kind === 'delete' && typeof window !== 'undefined' && typeof window.confirm === 'function') {
          if (!window.confirm(t('orphans.removeConfirm', { n: list.length }))) return
        }
        setBusy(true)
        try {
          if (kind === 'stop') {
            const stopped = await stopOrphans(list)
            for (const row of stopped) note(row.id, stopResultText(t, row))
            __diag.orphanActions = __diag.orphanActions.concat([{ kind: 'stop', ids: list, at: Date.now() }]).slice(-10)
          } else if (kind === 'delete') {
            const removed = await deleteOrphans(list)
            for (const row of removed) note(row.id, deleteResultText(t, row))
            __diag.orphanDeletes = (__diag.orphanDeletes || []).concat([{ ids: list, deleted: removed.filter((row) => row.deleted === true).length, at: Date.now() }]).slice(-10)
            for (const row of removed) {
              if (row.deleted === true) setSelected((previous) => { const next = { ...previous }; delete next[row.id]; return next })
            }
          } else {
            for (const id of list) {
              const row = rows.find((candidate) => candidate.id === id)
              if (!row) continue
              try {
                const outcome = await rescueOrphan(row)
                note(id, t('orphans.rescued') + ' → ' + shortId(outcome.childId))
              } catch (err) {
                note(id, t('orphans.rescueFailed', { msg: (err && err.message) ? err.message : String(err) }))
              }
            }
          }
          await load()
        } catch (err) {
          const message = (err && err.message) ? err.message : String(err)
          const stale = message.indexOf('host-endpoint-missing:') === 0
          const failureKey = kind === 'stop' ? 'orphans.stopFailed' : kind === 'delete' ? 'orphans.removeFailed' : 'orphans.rescueFailed'
          for (const id of list) note(id, stale ? t('orphans.hostStale') : t(failureKey, { msg: message }))
        } finally {
          setBusy(false)
        }
      }, [rows, load, note])

      const selectedIds = rows.filter((row) => selected[row.id] === true).map((row) => row.id)
      const allSelected = rows.length > 0 && selectedIds.length === rows.length
      const toggleAll = () => setSelected(() => {
        if (allSelected) return {}
        const next = {}
        for (const row of rows) next[row.id] = true
        return next
      })
      const head = [
        React.createElement('h2', { key: 'title' }, t('orphans.title')),
        React.createElement('p', { key: 'intro' }, t('orphans.intro')),
        React.createElement('div', { key: 'tools', style: O_TOOLS },
          React.createElement('button', { type: 'button', style: O_BTN, disabled: busy, onClick: () => { load() } }, t('orphans.refresh')),
          React.createElement('button', { type: 'button', style: O_BTN, disabled: rows.length === 0, onClick: toggleAll }, allSelected ? t('orphans.clearSelection') : t('orphans.selectAll')),
          React.createElement('button', { type: 'button', style: O_BTN_DANGER, disabled: busy || selectedIds.length === 0, onClick: () => { act(selectedIds, 'stop') } }, t('orphans.stopSelected')),
          React.createElement('button', { type: 'button', style: O_BTN, disabled: busy || selectedIds.length === 0, onClick: () => { act(selectedIds, 'rescue') } }, t('orphans.rescueSelected')),
          React.createElement('button', { type: 'button', style: O_BTN_DANGER, disabled: busy || selectedIds.length === 0, onClick: () => { act(selectedIds, 'delete') } }, t('orphans.removeSelected')),
          React.createElement('span', { key: 'count', style: O_COUNT }, selectedIds.length === 0 ? t('orphans.count', { n: rows.length }) : t('orphans.count', { n: rows.length }) + ' · ' + selectedIds.length + '/' + rows.length),
        ),
      ]
      let body
      if (phase === 'loading') body = React.createElement('p', { key: 'loading' }, t('orphans.loading'))
      else if (phase === 'error') body = React.createElement('p', { key: 'error' }, t('orphans.error', { msg: error }))
      else if (rows.length === 0) body = React.createElement('p', { key: 'empty' }, t('orphans.empty'))
      else body = React.createElement('ul', { key: 'rows', style: { margin: 0, padding: 0, listStyle: 'none' } },
        rows.map((row) => React.createElement('li', { key: row.id, style: O_ROW },
          React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 } },
            React.createElement('input', {
              type: 'checkbox',
              checked: selected[row.id] === true,
              onChange: () => { setSelected((previous) => { const next = { ...previous }; next[row.id] = !(previous[row.id] === true); return next }) },
            }),
            React.createElement('div', { style: O_META },
              React.createElement('span', { style: O_NAME }, row.label || row.id),
              React.createElement('span', { style: O_SUB },
                (row.running === true ? t('orphans.running') + ' · ' : '')
                + t('orphans.parent') + ': ' + shortId(row.parentId)),
            ),
          ),
          React.createElement('div', { style: O_ACTIONS },
            React.createElement('button', { type: 'button', style: O_BTN_DANGER, disabled: busy, onClick: () => { act([row.id], 'stop') } }, t('orphans.stop')),
            React.createElement('button', {
              type: 'button',
              style: O_BTN,
              disabled: busy || row.canRescue !== true,
              title: row.canRescue === true ? '' : t('orphans.noBoundary'),
              onClick: () => { act([row.id], 'rescue') },
            }, t('orphans.rescue')),
            React.createElement('button', { type: 'button', style: O_BTN_DANGER, disabled: busy, onClick: () => { act([row.id], 'delete') } }, t('orphans.remove')),
          ),
          results[row.id] ? React.createElement('span', { style: O_RESULT }, results[row.id]) : null,
        )))
      return React.createElement('div', { className: 'dsew-orphans' }, head.concat([body]))
    }

    function DisposeToggle(props) {
      const t = (props && props.t) || __t
      const sessionId = props && props.sessionId
      // useSessions gives the session list snapshot (sibling plugins' header
      // buttons read running/blank/origin from it). Tolerate absence.
      const useSessions = props && typeof props.useSessions === 'function' ? props.useSessions : null
      const sessions = useSessions ? useSessions((s) => s) : undefined
      const summary = sessions && sessions.byId ? sessions.byId[sessionId] : undefined
      const [, force] = React.useState(0)
      const [toast, setToast] = React.useState(null)
      const toastSeq = React.useRef(0)
      const showToast = React.useCallback((text) => {
        if (!Toast) return
        toastSeq.current += 1
        setToast({ seq: toastSeq.current, text })
      }, [])
      React.useEffect(() => {
        __toastListeners.add(showToast)
        return () => { __toastListeners.delete(showToast) }
      }, [showToast])
      React.useEffect(() => {
        const listener = () => force((v) => v + 1)
        __disposeListeners.add(listener)
        return () => { __disposeListeners.delete(listener) }
      }, [])
      if (!disposeVisible({ sessionId, summary })) return null
      const on = deleteModeOn()
      return React.createElement(React.Fragment, null,
        React.createElement('button', {
          type: 'button',
          title: t(on ? 'dispose.title.delete' : 'dispose.title.archive'),
          'aria-label': t(on ? 'dispose.title.delete' : 'dispose.title.archive'),
          style: on
            ? { ...disposeBtnStyle, color: 'var(--dsw-alias-state-error-primary, #e5484d)' }
            : disposeBtnStyle,
          onClick: () => { setDeleteMode(!on) },
        }, React.createElement('svg', {
          width: 16,
          height: 16,
          viewBox: '0 0 16 16',
          fill: 'currentColor',
          'aria-hidden': true,
          style: { flex: 'none' },
        }, React.createElement('path', { d: on ? DELETE_PATH : ARCHIVE_PATH }))),
        toast
          ? React.createElement(Toast, { key: toast.seq, text: toast.text, onDone: () => setToast(null) })
          : null,
      )
    }

    // --- apply ----------------------------------------------------------------

    function adoptLocale(locale, ctx) {
      if (!locale) return
      __locale = locale
      try {
        if (typeof locale.register === 'function') {
          ctx.effect(() => locale.register(NS, { zh: zhDict, en: enDict }))
        }
      } catch { /* namespace already registered: keep the existing copy */ }
    }

    /** Lazily bind one client service into __svc without blocking apply. */
    function bindService(ctx, name) {
      try {
        const disposer = ctx.inject([name], (sub) => {
          try { __svc[name] = sub[name] || null } catch { __svc[name] = null }
        })
        if (typeof disposer === 'function') return disposer
      } catch { /* service may be absent on older hosts */ }
      return null
    }

    function apply(ctx) {
      __diag.applied = true
      adoptLocale(ctx.get('locale'), ctx)
      if (!__locale) {
        try {
          ctx.inject(['locale'], (sub) => { adoptLocale(sub.locale, ctx) })
        } catch { /* no locale service */ }
      }

      const disposers = []
      // uiWorkspace: 0.2.0 起会话切换动词（openSession）落在这个面，sessions 面已无 open。
      const names = ['sessions', 'uiWorkspace', 'workspaces', 'conversation', 'uiConversation', 'commandUi']
      for (const name of names) {
        try {
          const disposer = bindService(ctx, name)
          if (disposer) disposers.push(disposer)
        } catch { /* keep going */ }
      }
      try {
        ctx.effect(() => () => { for (const d of disposers) { try { d() } catch { /* noop */ } } })
      } catch { /* effect may be absent in the harness */ }

      // 命令描述契约的世代探测（不读版本号，见 probeCoreGeneration）。
      probeCoreGeneration(ctx)

      // Register the conversation overlay bridge once the slot exists.
      ctx.slots.inject(SLOT, () => ctx.slots.register({
        name: SLOT,
        id: ROW_ID,
        order: ROW_ORDER,
        ...(__locale ? { locale: NS } : {}),
      }, EscBridge))

      // Register the session-header dispose toggle (archive ⇄ delete).
      ctx.slots.inject(HEADER_SLOT, () => ctx.slots.register({
        name: HEADER_SLOT,
        id: HEADER_ROW_ID,
        order: HEADER_ORDER,
        ...(__locale ? { locale: NS } : {}),
      }, DisposeToggle))

      // 孤儿回收 tab 已休眠（2026-10-18，用户要求「暂时不用了，把 UI tab 先撤掉」）：
      // 面板实现（OrphansPanel / fetchOrphans / stopOrphans / deleteOrphans / rescueOrphan）、
      // 宿主半端点（/__esc-rewind/orphans | orphans/stop | orphans/delete）与全部中英文案都保留，
      // 只是不再往 `settings.localPlugins.tab` 注册入口 ⇒ 界面上看不到这个 tab。
      // 恢复方式：把下面这段注册块接回来即可（原实现见本文件 git 历史）：
      //   ctx.slots.inject(TAB_SLOT, () => {
      //     let disposer = null
      //     try {
      //       disposer = ctx.slots.register({ name: TAB_SLOT, id: TAB_ID, order: TAB_ORDER,
      //         label: () => __t('orphans.tab'), ...(__locale ? { locale: NS } : {}) }, OrphansPanel)
      //       __diag.orphanTabRegistered = true
      //     } catch (error) { __diag.orphanTabError = String(error && error.message || error) }
      //     return () => { __diag.orphanTabRegistered = false; if (typeof disposer === 'function') { try { disposer() } catch {} } }
      //   })
      // 诊断口径：`orphanTabDormant === true` = 有意不注册；`orphanTabError` 只在真出错时才有值。
      __diag.orphanTabDormant = true
      __diag.orphanTabRegistered = false

      // Delete-mode switch: resolve the client remote.settings controller
      // through the SAFE reader (each candidate guarded on its own, because a
      // bare property read throws on a real guarded ctx), bind it once, load
      // the value, and re-read when our namespace changes. All optional —
      // absent settings simply means archive mode.
      const bindSettings = (scope) => {
        if (!__settings) {
          const settings = readRemoteSettings(scope)
          if (settings) {
            __settings = settings
            __diag.services.settings = true
            loadDeleteMode()
          }
        }
        // Event subscription needs the remote root; own try, never blocks the
        // settings binding above.
        if (!__settingsEventsBound) {
          let remote = null
          try {
            if (scope && typeof scope.get === 'function') remote = scope.get('remote') || null
          } catch { /* not injected on this scope */ }
          if (!remote) {
            try { remote = scope && scope.remote ? scope.remote : null } catch { /* guarded */ }
          }
          if (remote && typeof remote.$on === 'function') {
            __settingsEventsBound = true
            __diag.settingsEventsBound = true
            try {
              const disposer = remote.$on('settings/document-updated', (ns) => {
                if (!ns || ns === SETTINGS_NS) {
                  if (!__settings) {
                    const found = readRemoteSettings(scope)
                    if (found) { __settings = found; __diag.services.settings = true }
                  }
                  loadDeleteMode()
                }
              })
              if (typeof disposer === 'function') disposers.push(disposer)
            } catch { /* event subscription optional */ }
          }
        }
      }
      try { bindSettings(ctx) } catch { /* the injects below still get a shot */ }
      // Inject the dotted service name, and the bare remote root as a second
      // chance: either scope can answer `remote.settings`.
      const injectSettings = (names) => {
        try {
          const disposer = ctx.inject(names, (sub) => bindSettings(sub))
          if (typeof disposer === 'function') disposers.push(disposer)
        } catch { /* absent: stays archive mode */ }
      }
      if (!__settings || !__settingsEventsBound) injectSettings(['remote.settings'])
      if (!__settings || !__settingsEventsBound) injectSettings(['remote'])

      // Register the /rewind contribution once commandUi is bound. The
      // contribution re-checks availability per candidate pass, so registering
      // before a session exists is harmless.
      try {
        const commandDisposer = ctx.inject(['commandUi'], (sub) => {
          if (sub && sub.commandUi) {
            const disposer = registerRewindContribution(sub.commandUi)
            if (disposer) disposers.push(disposer)
          }
        })
        if (typeof commandDisposer === 'function') disposers.push(commandDisposer)
      } catch { /* commandUi absent: /rewind just won't exist */ }
    }

    // Expose internals for the logic harness + diagnostics.
    function exposeInternals() {
      if (typeof window === 'undefined') return
      try {
        window.__dsewInternals = {
          nodeKind, nodeSeq, nodeTime, nodeText, nodeImageRefs, assistantStatusOf,
          chatNodeList, buildExchanges, qualifyExchange, lastExchange, tailInterrupted,
          tailStatus, lastTurnEndEvidence,
          tailUnsettled, decideEsc, snippet, timeLabel,
          _module: {
            publishToast, doRewind, issueStop, ensureIdle, clearQueue,
            settlePendingInputs, pendingInputsOf, armPendingRestore, clearPendingRestore,
            probeCoreGeneration, markModernCore, sessionSnapshotOf,
            createDraftAttachments, releaseDraftAttachment, restoreDraftAttachments, archiveOldSession,
            exchangesOfSession, isSubagentSession, sessionFacts,
            refreshHistory, knownExchangesOf, resetHistoryCache,
            loadDeleteMode, setDeleteMode, deleteOldSession, deleteModeOn,
            fetchOrphans, stopOrphans, rescueOrphan, stopResultText, orphansPanel: OrphansPanel,
            disposeVisible, notifyDisposeListeners, readRemoteSettings, unwrapResult,
            getSettings: () => __settings,
            setSettingsForTests: (settings) => { __settings = settings },
            getDeleteModeForTests: () => __deleteMode,
            getRevisionForTests: () => __deleteModeRevision,
          },
        }
      } catch { /* no window */ }
    }
    exposeInternals()

    return { apply, inject: ['slots'] }
      },
      "model-alpha-sort": (require) => {
    'use strict'
    const React = require('react')
    const { useCallback, useEffect, useState } = React

    const API = '/__dsh-model-alpha-sort'
    const PLUGIN_ID = 'dsh-model-alpha-sort'
    const SLOT = 'settings.models.footer'
    const CARD_ID = 'model-alpha-sort'

    // --- copy ---------------------------------------------------------------
    const zhDict = {
      label: '模型排序',
      title: '模型排序',
      intro: '把每个提供方的模型目录按显示名重新排列：设置页列表、composer 选择器与 /model 弹窗会同时变成字母序。',
      statProviders: '可排提供方',
      statModels: '模型',
      statPending: '待排序提供方',
      sortNow: '立即按首字母排序',
      refresh: '刷新状态',
      busy: '正在写入设置…',
      loading: '正在读取状态…',
      rule: '当前规则',
      ruleLine: '排序键 {key} · {direction} · locale {collation}',
      keyName: '显示名',
      keyId: '模型 ID',
      asc: '升序',
      desc: '降序',
      note: '只改数组顺序，不改模型字段；自动发现、不在配置里的模型不参与排序。',
      empty: '没有可排序的提供方：设置文档里没有找到带模型数组的提供方。',
      startup: '启动排序',
      startupDone: '已完成（{changed} 处）',
      startupPending: '等待中 / 未成功：{error}',
      startupWaiting: '等待中',
      startupOff: '已关闭',
    }

    /** 取中文文案，缺键时回退键名，便于测试定位。 */
    function t(key) {
      return Object.prototype.hasOwnProperty.call(zhDict, key) ? zhDict[key] : key
    }

    const STATE_TEXT = {
      user: '用户段模型',
      inherited: '继承清单（未开启排序）',
      'inherited-writable': '继承清单（将写入）',
      absent: '没有模型数组',
      'namespace-absent': '设置文档里没有该命名空间',
    }

    const CODE_TEXT = {
      'settings-controller-absent': '宿主半未就绪：设置服务不可用。',
      'settings-describe-failed': '读取设置文档失败。',
      'llm-providers-failed': '读取提供方清单失败。',
      'settings/conflict': '设置文档刚被别处改过，请再点一次。',
      'settings/path-not-volatile': '该路径不可写（配置未声明 volatile）。',
    }

    // --- styles --------------------------------------------------------------
    const S = {
      card: {
        marginTop: '16px',
        border: '1px solid var(--dsw-border,rgba(127,127,127,.25))',
        borderRadius: '10px',
        padding: '12px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
      },
      head: { display: 'flex', alignItems: 'baseline', gap: '10px', flexWrap: 'wrap' },
      title: { fontSize: '14px', fontWeight: 600 },
      muted: { color: 'var(--dsw-text-secondary,#8b8b8b)', fontSize: '12px' },
      stats: { display: 'flex', gap: '22px', flexWrap: 'wrap' },
      stat: { display: 'flex', flexDirection: 'column', gap: '2px' },
      statValue: { fontSize: '18px', fontWeight: 600, lineHeight: '1.1' },
      row: { display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' },
      btn: {
        padding: '5px 12px',
        borderRadius: '6px',
        border: '1px solid var(--dsw-border,rgba(127,127,127,.3))',
        background: 'transparent',
        color: 'inherit',
        cursor: 'pointer',
        font: 'inherit',
      },
      btnPrimary: {
        padding: '5px 12px',
        borderRadius: '6px',
        border: '1px solid var(--dsw-accent,#4c8bf5)',
        background: 'var(--dsw-accent,#4c8bf5)',
        color: '#fff',
        cursor: 'pointer',
        font: 'inherit',
      },
      btnDisabled: { opacity: 0.55, cursor: 'not-allowed' },
      chip: {
        padding: '1px 8px',
        borderRadius: '999px',
        border: '1px solid var(--dsw-border,rgba(127,127,127,.3))',
        fontSize: '11px',
      },
      ok: { color: 'var(--dsw-success,#2e9e5b)' },
      bad: { color: 'var(--dsw-danger,#d9534f)' },
      warn: { color: 'var(--dsw-warning,#c58b00)' },
      subhead: { fontSize: '12px', color: 'var(--dsw-text-secondary,#8b8b8b)', marginTop: '2px' },
    }

    // --- pure helpers (shared with the logic test) ---------------------------

    /**
     * 把状态对象归纳成一条可读结论。
     * @param {object|null} status GET /status 的响应，例 { ok: true, writable: true, totals: { pending: 0 } }
     * @returns {{ tone: 'ok'|'warn'|'bad'|'muted', text: string }} 例 { tone: 'ok', text: '所有可排提供方都已按当前规则有序。' }
     */
    function summarize(status) {
      if (!status) return { tone: 'muted', text: t('loading') }
      if (!status.ok) {
        return { tone: 'bad', text: CODE_TEXT[status.code] || status.message || '宿主半不可用。' }
      }
      if (!status.writable) return { tone: 'warn', text: '当前设置文档只读，排序被禁用。' }
      if (status.http && status.http.mounted === false) {
        return { tone: 'warn', text: '宿主端点不可用（webServer 未挂载），只有启动排序可能生效。' }
      }
      const pending = status.totals && typeof status.totals.pending === 'number' ? status.totals.pending : 0
      if (pending > 0) return { tone: 'warn', text: '有 ' + pending + ' 个提供方待排序。' }
      return { tone: 'ok', text: '所有可排提供方都已按当前规则有序。' }
    }

    /**
     * 把排序选项翻译成一行中文说明。
     * @param {object} options 选项，例 { sortBy: 'name', direction: 'asc', collation: 'zh-CN' }
     * @returns {string} 例 '排序键 显示名 · 升序 · locale zh-CN'
     */
    function describeRule(options) {
      const source = options && typeof options === 'object' ? options : {}
      const key = source.sortBy === 'id' ? t('keyId') : t('keyName')
      const direction = source.direction === 'desc' ? t('desc') : t('asc')
      const collation = typeof source.collation === 'string' ? source.collation : 'zh-CN'
      return t('ruleLine')
        .replace('{key}', key)
        .replace('{direction}', direction)
        .replace('{collation}', collation)
    }

    /**
     * 描述启动排序的当前状态。
     * @param {object} status GET /status 的响应，例 { startup: { ok: true, lastResult: { changed: 1 } } }
     * @returns {string} 例 '已完成（1 处）'
     */
    function describeStartup(status) {
      const startup = status && status.startup ? status.startup : null
      if (!startup) return ''
      if (startup.ok) {
        const changed = startup.lastResult && typeof startup.lastResult.changed === 'number' ? startup.lastResult.changed : 0
        return t('startup') + '：' + t('startupDone').replace('{changed}', String(changed))
      }
      if (startup.lastError) return t('startup') + '：' + t('startupPending').replace('{error}', startup.lastError)
      return t('startup') + '：' + t('startupWaiting')
    }

    /**
     * 只保留真正带模型的提供方；空数组、没有模型数组的条目不再占位置。
     * @param {object|null} status GET /status 的响应，例 { providers: [{ provider: 'acme', count: 53 }, { provider: 'openai', count: 0 }] }
     * @returns {Array<object>} 例 [{ provider: 'acme', count: 53 }]
     */
    function visibleProviders(status) {
      if (!status || !Array.isArray(status.providers)) return []
      return status.providers.filter((item) => item && typeof item.count === 'number' && item.count > 0)
    }

    // --- component -----------------------------------------------------------

    /** 模型排序卡片：读状态、显示统计、触发一次排序。 */
    function ModelAlphaSortCard() {
      const [status, setStatus] = useState(null)
      const [error, setError] = useState(null)
      const [notice, setNotice] = useState(null)
      const [busy, setBusy] = useState(false)

      const load = useCallback(async () => {
        try {
          const res = await fetch(API + '/status', { headers: { 'x-dsh-plugin': PLUGIN_ID } })
          const json = await res.json()
          if (!res.ok || !json.ok) {
            throw new Error(CODE_TEXT[json && json.code] || (json && json.message) || ('HTTP ' + res.status))
          }
          setStatus(json)
          setError(null)
        } catch (e) {
          setError((e && e.message) || String(e))
        }
      }, [])

      useEffect(() => {
        void load()
      }, [load])

      const runSort = useCallback(async () => {
        setBusy(true)
        setNotice(null)
        try {
          const res = await fetch(API + '/sort', {
            method: 'POST',
            headers: { 'x-dsh-plugin': PLUGIN_ID },
          })
          const json = await res.json()
          if (!res.ok || !json.ok) {
            throw new Error(CODE_TEXT[json && json.code] || (json && json.message) || ('HTTP ' + res.status))
          }
          const changed = typeof json.changed === 'number' ? json.changed : 0
          if (json.skipped === 'read-only') setNotice('当前设置文档只读，未写入任何内容。')
          else if (changed > 0) setNotice('已排序 ' + changed + ' 个提供方。')
          else setNotice('已经是有序状态，没有写入。')
          if (json.status) setStatus(json.status)
          else await load()
          setError(null)
        } catch (e) {
          setError((e && e.message) || String(e))
        } finally {
          setBusy(false)
        }
      }, [load])

      const summary = summarize(status)
      const summaryStyle = summary.tone === 'ok' ? S.ok : summary.tone === 'warn' ? S.warn : summary.tone === 'bad' ? S.bad : S.muted
      const totals = status && status.totals ? status.totals : { providers: 0, models: 0, pending: 0 }
      const writable = Boolean(status && status.ok && status.writable)
      const canSort = writable && !busy

      const children = [
        React.createElement('div', { key: 'head', style: S.head },
          React.createElement('div', { style: S.title }, t('title')),
          React.createElement('div', { style: S.muted }, t('intro'))),
        error
          ? React.createElement('div', { key: 'err', style: S.bad }, error)
          : React.createElement('div', { key: 'summary', style: summaryStyle }, summary.text),
        React.createElement('div', { key: 'stats', style: S.stats },
          React.createElement('div', { style: S.stat },
            React.createElement('div', { style: S.statValue }, String(totals.providers)),
            React.createElement('div', { style: S.muted }, t('statProviders'))),
          React.createElement('div', { style: S.stat },
            React.createElement('div', { style: S.statValue }, String(totals.models)),
            React.createElement('div', { style: S.muted }, t('statModels'))),
          React.createElement('div', { style: S.stat },
            React.createElement('div', { style: S.statValue }, String(totals.pending)),
            React.createElement('div', { style: S.muted }, t('statPending')))),
        React.createElement('div', { key: 'rule', style: S.muted },
          t('rule') + '：' + describeRule(status && status.options) + '　' + describeStartup(status)),
        React.createElement('div', { key: 'actions', style: S.row },
          React.createElement('button', {
            type: 'button',
            style: Object.assign({}, S.btnPrimary, canSort ? null : S.btnDisabled),
            disabled: !canSort,
            onClick: () => { void runSort() },
          }, busy ? t('busy') : t('sortNow')),
          React.createElement('button', {
            type: 'button',
            style: Object.assign({}, S.btn, busy ? S.btnDisabled : null),
            disabled: busy,
            onClick: () => { void load() },
          }, t('refresh'))),
        notice ? React.createElement('div', { key: 'notice', style: S.ok }, notice) : null,
      ]

      const visible = visibleProviders(status)
      if (visible.length > 0) {
        children.push(React.createElement('div', { key: 'providers', style: S.row },
          visible.map((item) => React.createElement('span', { key: item.provider, style: S.chip },
            (item.displayName || item.provider) + ' · ' + item.count + (item.pending ? ' · 待排序' : '') +
            ' · ' + (STATE_TEXT[item.state] || item.state)))))
      } else if (status && status.ok) {
        children.push(React.createElement('div', { key: 'empty', style: S.muted }, t('empty')))
      }

      children.push(React.createElement('div', { key: 'note', style: S.muted }, t('note')))
      return React.createElement('section', { style: S.card }, children)
    }

    // --- registration --------------------------------------------------------

    /** 注册设置页底部卡片；槽位在「模型」页里，是官方 list 扩展位。 */
    function apply(ctx) {
      ctx.slots.inject(SLOT, () => ctx.slots.register({
        name: SLOT,
        id: CARD_ID,
        order: 10,
        label: () => t('label'),
      }, ModelAlphaSortCard))
    }

    if (typeof window !== 'undefined' && window.__DSH_TEST__) {
      window.__dshModelAlphaSortTest = { API, PLUGIN_ID, SLOT, CARD_ID, summarize, describeRule, describeStartup, visibleProviders }
    }

    return { apply, inject: ['slots'] }
      },
      "notify-hub": (require) => {
    'use strict'
    const React = require('react')
    const { useCallback, useEffect, useRef, useState } = React

    // --- copy ---------------------------------------------------------------
    const zhDict = {
      nav: '通知中心',
      title: '通知中心',
      intro: '模型不在运行时（一轮结束、等待你批准、等待你回答）把通知送到你想去的地方：可以用「本机脚本」跑任意 python / bat / ps1 / sh，也可以直接用「邮件」把通知发到自己的邮箱（只在本机发信，授权码只留在设置里）。',
      master: '总开关',
      masterOn: '已开启',
      masterOff: '已暂停（不执行任何规则）',
      seed: '首次使用已预置一条**禁用**的示例规则，改好路径再启用即可。',
      presence: '页面状态',
      presenceLive: '页面在线',
      presenceFocused: '（已聚焦）',
      presenceBlurred: '（未聚焦）',
      presenceHidden: '（页面不可见）',
      presenceClosed: '页面关着 / 无心跳',
      rules: '规则',
      noRules: '还没有规则。',
      addRule: '新建规则',
      edit: '编辑',
      del: '删除',
      test: '试跑',
      save: '保存',
      cancel: '取消',
      enabled: '启用',
      disabled: '停用',
      name: '名称',
      nameHint: '只是给你自己看的备注',
      command: '命令',
      commandHint: '脚本或可执行文件的绝对路径，支持 ~ 与 {cwd} 等占位符',
      args: '参数',
      argsHint: '一行一个，直接传给脚本（默认不经过 shell）',
      env: '环境变量',
      envHint: '一行一个 KEY=VALUE；支持 {sessionId} {cwd} {title} {reason} 占位符；同名时覆盖上面的全局变量',
      envGlobal: '全局环境变量（所有规则共用）',
      envGlobalHint: '一行一个 KEY=VALUE，适合放 NOTIFY_ACCESS_KEY、MAIL_RECEIVER 这类变量；单条规则里可以覆盖',
      envSave: '保存环境变量',
      envSaved: '环境变量已保存',
      envDegraded: '（当前 DSH 版本没有 replace 接口，删除的变量可能仍旧保留）',
      envCount: ' 个变量',
      envKey: '变量名',
      envValue: '值',
      envAdd: '添加一行',
      envRemove: '删除这一行',
      envEmpty: '还没有环境变量，点下面「添加一行」。',
      errEnvNameEmpty: '变量名不能为空（填了值就一定要有名字）',
      errNsMissing: ' —— 宿主半还没注册设置段：到「设置 → 本地插件」把 dsh-notify-hub 关掉再打开（或重启 GUI host），然后刷新本页',
      errNoSettings: ' —— 没找到 settings 服务，请确认 DSH 版本与 profile',
      errEnvLine: '环境变量缺少等号：',
      errEnvName: '环境变量名不合法（字母/数字/下划线，不能以数字开头）：',
      errUnmigratedSecrets: '存在未迁移的明文敏感值（环境变量或邮箱授权码）。原件保持不动，本次保存已阻止；请先完成安全存储迁移，或把值改为凭据引用 credential:<名称>。',
      errNeedCredentialRef: '敏感值只能保存为本功能凭据引用（credential:NOTIFY_HUB_<名称>），例如 credential:NOTIFY_HUB_ENV_API_KEY；不能把明文、占位符或其他功能的引用写入配置：',
      errRevisionMissing: '未取得配置修订号，本次保存已阻止；请刷新后重试。',
      errRevisionStale: '（配置可能已被其他窗口修改；本次未写入，当前草稿已保留，请先核对或复制草稿，刷新后再保存）',
      errTestBinding: '测试请求被拒绝：',
      warnEnvContract: '已忽略（NOTIFY_HUB_* 由插件注入，规则不能覆盖）：',
      interpreter: '解释器',
      interpreterHint: '留空 = 按扩展名自动（.py→python3 / .bat→cmd / .ps1→powershell / .sh→bash）',
      cwd: '工作目录',
      cwdHint: '留空 = 触发它的会话的工作目录',
      triggers: '触发条件',
      triggerTurnEnd: '一轮结束（跑完/报错/超限；你按的停止不算）',
      triggerApproval: '等待我批准工具调用',
      triggerQuestion: '等待我回答提问',
      precondition: '触发前提',
      preconditionAny: '任意时候都触发',
      preconditionPageClosed: '仅页面关着时触发（推荐搭配总开关以外的通知插件）',
      preconditionPageHidden: '仅页面不可见或失焦时触发',
      debounce: '去抖（秒）',
      timeout: '超时（秒）',
      shell: '用 shell 执行整条命令（应急用）',
      shellHint: '打开后「命令 + 参数」会拼成一条 shell 命令字符串执行',
      lastRun: '上次运行',
      never: '从未运行',
      exitCode: '退出码',
      duration: '耗时',
      autoDisabled: '已因连续失败自动停用',
      reEnable: '重新启用并清零',
      history: '执行历史',
      historyEmpty: '暂无执行记录',
      clearHistory: '清空历史',
      output: '输出',
      status_ok: '成功',
      status_failed: '失败',
      status_timeout: '超时',
      status_skipped: '已跳过',
      status_error: '无法启动',
      testOk: '试跑完成',
      testSample: '（用示例上下文，因为当前没有会话）',
      testReal: '（用当前会话的上下文）',
      saved: '已保存',
      reloadHint: '刚启用或更新过本插件时，需要刷新一次页面界面才会出现/变化。',
      reload: '刷新页面',
      needReload: '界面更新需要刷新页面',
      settingsDown: '设置服务不可用：规则无法读取或保存。',
      errName: '请填写名称',
      errCommand: '请填写命令',
      errCommandMultiline: '命令里不要写换行或解释器：这一格只填脚本路径，解释器填到「解释器」字段（留空则按扩展名自动选）',
      errTrigger: '至少勾选一个触发条件',
      loading: '加载中…',
      error: '出错了',
      // --- channel / email ---
      channel: '发送方式',
      channelScript: '本机脚本',
      channelEmail: '邮件',
      channelHint: '「本机脚本」把通知交给一个本地脚本；「邮件」由插件自己连 SMTP 发信，不用装任何东西。',
      channelChipScript: '脚本',
      channelChipEmail: '邮件',
      emailPreset: '服务商预设',
      emailPresetHint: '选一个自动填好服务器和端口；授权码仍然要你自己填。',
      emailHost: 'SMTP 服务器',
      emailPort: '端口',
      emailSecure: 'SSL/TLS 直连（465 常用）',
      emailStarttls: '允许 STARTTLS 升级（587 常用）',
      emailUser: '账号',
      emailUserHint: '通常是完整邮箱地址；留空 = 用发件人地址',
      emailPass: '授权码 / 密码',
      emailPassHint: '填邮箱服务商给的「授权码」，不是网页登录密码。留空则从下面的环境变量读取。',
      emailPassConfigured: '已配置（不回显）',
      emailPassEnv: '授权码环境变量名',
      emailPassEnvHint: '填一个变量名（如 NOTIFY_MAIL_CODE），值放在上面的环境变量里；与直接填写二选一。',
      emailAllowInsecureTls: '跳过证书校验（自签证书服务器）',
      emailFrom: '发件人',
      emailFromHint: '留空 = 用账号地址',
      emailTo: '收件人',
      emailToHint: '多个用逗号分隔',
      emailSubject: '主题模板',
      emailBody: '正文模板',
      emailTemplateHint: '可用占位符：{title} {sessionId} {cwd} {reason} {detail} {time}',
      emailTest: '发送测试邮件',
      emailTestOk: '测试邮件已发送',
      emailTestFailed: '测试邮件发送失败',
      emailNeedHost: '请填 SMTP 服务器地址',
      emailNeedTo: '请填收件人',
      emailNeedPass: '授权码没有来源：请直接填写，或指定一个环境变量名',
      emailNeedPassEnv: '授权码环境变量名不合法',
      emailTestHint: '「发送测试邮件」会立刻用当前草稿发一封信，不检查触发条件。',
    }
    const enDict = {
      nav: 'Notifications',
      title: 'Notifications',
      intro: 'When the model is not running (a turn ended, a tool approval is pending, a question awaits your answer), push the notification where you want it: run a local script — python / bat / ps1 / sh / any executable — or let the plugin send an email straight to your own mailbox (SMTP from this machine; the authorization code stays in settings).',
      master: 'Master switch',
      masterOn: 'On',
      masterOff: 'Paused (no rule runs)',
      seed: 'A **disabled** sample rule was seeded — fix the path, then enable it.',
      presence: 'Page',
      presenceLive: 'page online',
      presenceFocused: ' (focused)',
      presenceBlurred: ' (blurred)',
      presenceHidden: ' (hidden)',
      presenceClosed: 'page closed / no heartbeat',
      rules: 'Rules',
      noRules: 'No rules yet.',
      addRule: 'New rule',
      edit: 'Edit',
      del: 'Delete',
      test: 'Test run',
      save: 'Save',
      cancel: 'Cancel',
      enabled: 'Enabled',
      disabled: 'disabled',
      name: 'Name',
      nameHint: 'a note for yourself',
      command: 'Command',
      commandHint: 'absolute path to the script or executable; ~ and {cwd} placeholders work',
      args: 'Arguments',
      argsHint: 'one per line, passed straight to the script (no shell by default)',
      env: 'Environment variables',
      envHint: 'one KEY=VALUE per line; {sessionId} {cwd} {title} {reason} placeholders work; overrides the global ones above',
      envGlobal: 'Global environment variables (shared by every rule)',
      envGlobalHint: 'one KEY=VALUE per line — put NOTIFY_ACCESS_KEY, MAIL_RECEIVER and friends here; a rule can override any of them',
      envSave: 'Save env vars',
      envSaved: 'Environment variables saved',
      envDegraded: ' (this DSH build has no replace verb, so removed keys may persist)',
      envCount: ' env vars',
      envKey: 'Name',
      envValue: 'Value',
      envAdd: 'Add row',
      envRemove: 'Remove this row',
      envEmpty: 'No environment variables yet — use “Add row” below.',
      errEnvNameEmpty: 'a variable name is required (a value without a name is ignored)',
      errNsMissing: ' — the host half has not registered its settings section yet: toggle dsh-notify-hub off/on in Settings > Local plugins (or restart the GUI host), then refresh this page',
      errNoSettings: ' — no settings service found; check the DSH version and profile',
      errEnvLine: 'an env line has no "=": ',
      errEnvName: 'invalid env name (letters/digits/underscore, cannot start with a digit): ',
      errUnmigratedSecrets: 'Unmigrated plaintext secrets (env values or the email authorization code) are still present. The original values are left untouched and this save was blocked; finish the secure-storage migration first, or replace each value with a credential reference credential:<NAME>.',
      errNeedCredentialRef: 'A sensitive value can only be saved as this feature’s credential reference (credential:NOTIFY_HUB_<NAME>), e.g. credential:NOTIFY_HUB_ENV_API_KEY — plaintext, placeholders and other features’ references must not be written: ',
      errRevisionMissing: 'The configuration revision could not be read, so this save was blocked; refresh and try again.',
      errRevisionStale: ' (the configuration may have been changed in another window; nothing was written and your draft is kept — review or copy it, refresh, then save again)',
      errTestBinding: 'The test request was rejected: ',
      warnEnvContract: 'ignored (NOTIFY_HUB_* is injected by the plugin and cannot be overridden): ',
      interpreter: 'Interpreter',
      interpreterHint: 'empty = auto by extension (.py→python3 / .bat→cmd / .ps1→powershell / .sh→bash)',
      cwd: 'Working directory',
      cwdHint: 'empty = the triggering session working directory',
      triggers: 'Triggers',
      triggerTurnEnd: 'A turn ended (completed/error/limit; not your own Stop)',
      triggerApproval: 'A tool approval is waiting for me',
      triggerQuestion: 'A question is waiting for my answer',
      precondition: 'Precondition',
      preconditionAny: 'Always',
      preconditionPageClosed: 'Only while the page is closed',
      preconditionPageHidden: 'Only while the page is hidden or blurred',
      debounce: 'Debounce (s)',
      timeout: 'Timeout (s)',
      shell: 'Run the whole line through a shell (escape hatch)',
      shellHint: 'joins command + arguments into one shell string',
      lastRun: 'Last run',
      never: 'never',
      exitCode: 'exit',
      duration: 'took',
      autoDisabled: 'Auto-disabled after repeated failures',
      reEnable: 'Re-enable and reset',
      history: 'Execution history',
      historyEmpty: 'No runs recorded yet',
      clearHistory: 'Clear history',
      output: 'Output',
      status_ok: 'ok',
      status_failed: 'failed',
      status_timeout: 'timeout',
      status_skipped: 'skipped',
      status_error: 'spawn error',
      testOk: 'Test run finished',
      testSample: ' (sample context: no session open)',
      testReal: ' (current session context)',
      saved: 'Saved',
      reloadHint: 'After enabling or updating this plugin, refresh the page once for the UI to appear or change.',
      reload: 'Refresh page',
      needReload: 'A page refresh is needed for UI changes',
      settingsDown: 'The settings service is unavailable: rules cannot be read or saved.',
      errName: 'Name is required',
      errCommand: 'Command is required',
      errCommandMultiline: 'no newlines or interpreter here: put only the script path in this field, and the interpreter in the Interpreter field (or leave it empty for auto-detection)',
      errTrigger: 'Pick at least one trigger',
      loading: 'Loading…',
      error: 'Error',
      // --- channel / email ---
      channel: 'Delivery',
      channelScript: 'Local script',
      channelEmail: 'Email',
      channelHint: '“Local script” hands the notification to a script; “Email” makes the plugin talk SMTP itself — nothing extra to install.',
      channelChipScript: 'script',
      channelChipEmail: 'email',
      emailPreset: 'Provider preset',
      emailPresetHint: 'Picks the server and port for you; you still supply the authorization code.',
      emailHost: 'SMTP server',
      emailPort: 'Port',
      emailSecure: 'Implicit SSL/TLS (usually 465)',
      emailStarttls: 'Allow STARTTLS upgrade (usually 587)',
      emailUser: 'Account',
      emailUserHint: 'usually the full mailbox address; empty = the From address',
      emailPass: 'Authorization code / password',
      emailPassHint: 'the code your mail provider issued, not your web login password; leave empty to read it from the env var below',
      emailPassConfigured: 'configured (not shown)',
      emailPassEnv: 'Authorization code env var',
      emailPassEnvHint: 'a variable name such as NOTIFY_MAIL_CODE whose value lives in the env table above; use this instead of typing the code',
      emailAllowInsecureTls: 'Skip certificate check (self-signed server)',
      emailFrom: 'From',
      emailFromHint: 'empty = the account address',
      emailTo: 'To',
      emailToHint: 'comma separated',
      emailSubject: 'Subject template',
      emailBody: 'Body template',
      emailTemplateHint: 'placeholders: {title} {sessionId} {cwd} {reason} {detail} {time}',
      emailTest: 'Send test email',
      emailTestOk: 'Test email sent',
      emailTestFailed: 'Test email failed',
      emailNeedHost: 'SMTP server is required',
      emailNeedTo: 'Recipient is required',
      emailNeedPass: 'the authorization code has no source: type it here or name an env var',
      emailNeedPassEnv: 'invalid env var name for the authorization code',
      emailTestHint: '“Send test email” sends one message from the current draft right away, ignoring the triggers.',
    }
    const lang = (() => {
      try {
        const list = (navigator && navigator.languages) || [navigator && navigator.language] || []
        return String(list[0] || 'zh').toLowerCase().indexOf('zh') === 0 ? 'zh' : 'en'
      } catch { return 'zh' }
    })()
    const dict = lang === 'zh' ? zhDict : enDict
    const t = (key) => (key in dict ? dict[key] : key)

    // --- constants -----------------------------------------------------------
    const SETTINGS_NS = 'notify-hub'
    const API = '/__notify-hub'
    const HEARTBEAT_MS = 5000
    const TRIGGERS = ['turnEnd', 'approval', 'question']
    const DEFAULT_DEBOUNCE_MS = 3000
    const DEFAULT_TIMEOUT_MS = 30000

    // --- styles --------------------------------------------------------------
    const S = {
      wrap: { display: 'flex', flexDirection: 'column', gap: '14px', fontSize: '13px', lineHeight: 1.5 },
      card: { border: '1px solid var(--dsw-border,rgba(127,127,127,.25))', borderRadius: '10px', padding: '12px 14px' },
      row: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
      between: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' },
      muted: { color: 'var(--dsw-text-secondary,#8b8b8b)', fontSize: '12px' },
      mono: { fontFamily: 'ui-monospace,SFMono-Regular,Menlo,monospace', fontSize: '12px', wordBreak: 'break-all' },
      input: { width: '100%', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--dsw-border,rgba(127,127,127,.3))', background: 'transparent', color: 'inherit', font: 'inherit', boxSizing: 'border-box' },
    // 原生 <select> 的下拉弹层用控件自身的 background/color 绘制：background 若为 transparent，
    // 弹层退回浏览器默认白底，而 color: inherit 在暗色主题下是浅色文字 ⇒ 未选中的选项看起来像被禁用/看不清。
    // 因此这里给不透明底色 + 显式前景色（对齐核心 ConfigField.module.css 的 <select> 写法）。
    select: { width: '100%', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--dsw-alias-border-l4,rgba(127,127,127,.3))', background: 'var(--dsw-alias-bg-layer-3,Canvas)', color: 'var(--dsw-alias-label-primary,CanvasText)', font: 'inherit', boxSizing: 'border-box' },
      btn: { padding: '4px 10px', borderRadius: '6px', border: '1px solid var(--dsw-border,rgba(127,127,127,.3))', background: 'transparent', color: 'inherit', cursor: 'pointer', font: 'inherit' },
      btnPrimary: { padding: '5px 12px', borderRadius: '6px', border: '1px solid var(--dsw-accent,#4c8bf5)', background: 'var(--dsw-accent,#4c8bf5)', color: '#fff', cursor: 'pointer', font: 'inherit' },
      chip: { padding: '1px 7px', borderRadius: '999px', border: '1px solid var(--dsw-border,rgba(127,127,127,.3))', fontSize: '11px' },
      ok: { color: 'var(--dsw-success,#2e9e5b)' },
      bad: { color: 'var(--dsw-danger,#d9534f)' },
      warn: { color: 'var(--dsw-warning,#c58b00)' },
      label: { display: 'block', marginBottom: '4px', fontSize: '12px' },
      field: { display: 'flex', flexDirection: 'column', gap: '2px', marginBottom: '10px' },
      grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', gap: '10px' },
      envTable: { border: '1px solid var(--dsw-border,rgba(127,127,127,.25))', borderRadius: '8px', padding: '8px', display: 'flex', flexDirection: 'column', gap: '6px' },
      envHead: { display: 'grid', gridTemplateColumns: '1fr 1.2fr auto', gap: '8px', fontSize: '11px', color: 'var(--dsw-text-secondary,#8b8b8b)' },
      envRow: { display: 'grid', gridTemplateColumns: '1fr 1.2fr auto', gap: '8px', alignItems: 'center' },
      pre: { margin: '6px 0 0', padding: '8px', borderRadius: '6px', background: 'var(--dsw-surface-muted,rgba(127,127,127,.1))', whiteSpace: 'pre-wrap', fontSize: '12px', maxHeight: '180px', overflow: 'auto' },
    }

    // --- remote.settings plumbing (guarded; every candidate its own try) -----
    function readRemoteSettings(scope) {
      if (!scope) return null
      try {
        if (typeof scope.get === 'function') {
          const viaGet = scope.get('remote.settings')
          if (viaGet) return viaGet
        }
      } catch { /* unmounted name */ }
      try {
        const viaKey = scope['remote.settings']
        if (viaKey) return viaKey
      } catch { /* guarded */ }
      let remote = null
      try { if (typeof scope.get === 'function') remote = scope.get('remote') || null } catch { /* not injected */ }
      if (!remote) { try { remote = scope.remote || null } catch { /* guarded */ } }
      if (remote) {
        try { const viaRemote = remote.settings || null; if (viaRemote) return viaRemote } catch { /* guarded */ }
      }
      try { if (scope.remote && scope.remote.settings) return scope.remote.settings } catch { /* guarded */ }
      try {
        if (typeof scope.get === 'function') {
          const shortGet = scope.get('settings')
          if (shortGet && typeof shortGet.describe === 'function') return shortGet
        }
      } catch { /* not injected */ }
      try {
        const viaProp = scope.settings || null
        if (viaProp && typeof viaProp.describe === 'function') return viaProp
      } catch { /* guarded */ }
      return null
    }

    function unwrapResult(response) {
      if (response && typeof response === 'object' && 'ok' in response) {
        if (response.ok === false) {
          const err = response.error
          const code = err && err.code ? String(err.code) : ''
          let message = String((err && (err.message || err.code)) || 'settings-request-failed')
          // keep the machine code visible so revision-conflict is explained as such
          if (code && message.indexOf(code) === -1) message += ' (' + code + ')'
          throw new Error(message)
        }
        return Object.prototype.hasOwnProperty.call(response, 'value') ? response.value : response
      }
      return response
    }

    /** Turn a settings-service failure into something the user can act on. */
    function explainError(error) {
      const message = (error && error.message) ? String(error.message) : String(error)
      if (message.indexOf('is not registered') !== -1) return message + t('errNsMissing')
      if (message.indexOf('settings-unavailable') !== -1) return message + t('errNoSettings')
      if (message.indexOf('revision-conflict') !== -1) return message + t('errRevisionStale')
      return message
    }

    function isPlainObject(value) {
      return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
    }

    function clampInt(value, min, max, fallback) {
      const n = typeof value === 'number' ? value : Number(value)
      if (!Number.isFinite(n)) return fallback
      return Math.min(max, Math.max(min, Math.round(n)))
    }

    function newRuleId() {
      return 'rule-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1679616).toString(36)
    }

// --- email channel (client mirror of host-core) --------------------------
    // Kept in sync with host-core.EMAIL_PROVIDERS / defaultEmail / normalizeEmail.
    // The host half stays authoritative: it re-normalizes whatever we write.
    const EMAIL_PROVIDERS = [
      { id: 'qq', label: 'QQ 邮箱', host: 'smtp.qq.com', port: 465, secure: true },
      { id: '163', label: '网易 163', host: 'smtp.163.com', port: 465, secure: true },
      { id: '126', label: '网易 126', host: 'smtp.126.com', port: 465, secure: true },
      { id: 'gmail', label: 'Gmail', host: 'smtp.gmail.com', port: 465, secure: true },
      { id: 'outlook', label: 'Outlook', host: 'smtp.office365.com', port: 587, secure: false },
      { id: 'custom', label: '自定义', host: '', port: 465, secure: true },
    ]
    const DEFAULT_MAIL_SUBJECT = 'DSH 通知：{reason} · {title}'
    const DEFAULT_MAIL_BODY = [
      '会话：{title}（{sessionId}）',
      '目录：{cwd}',
      '原因：{reason} {detail}',
      '时间：{time}',
      '',
      '—— 由 DSH 通知枢纽自动发送',
    ].join('\n')

    function emailStr(value) {
      return value == null ? '' : String(value).trim()
    }

    function defaultEmail() {
      return {
        host: '',
        port: 465,
        secure: true,
        starttls: true,
        user: '',
        pass: '',
        passEnv: '',
        from: '',
        to: '',
        subject: DEFAULT_MAIL_SUBJECT,
        body: DEFAULT_MAIL_BODY,
        allowInsecureTls: false,
      }
    }

    function emailProvider(id) {
      const key = String(id == null ? '' : id)
      for (const item of EMAIL_PROVIDERS) if (item.id === key) return item
      return EMAIL_PROVIDERS[EMAIL_PROVIDERS.length - 1]
    }

    /** Mirror of host-core.normalizeEmail. passConfigured is display-only state
     *  the host adds when it redacts the authorization code out of /status. */
    function normalizeEmail(input) {
      const src = isPlainObject(input) ? input : {}
      const def = defaultEmail()
      return {
        host: emailStr(src.host),
        port: clampInt(src.port, 1, 65535, def.port),
        secure: src.secure === undefined ? def.secure : src.secure === true,
        starttls: src.starttls === undefined ? def.starttls : src.starttls !== false,
        user: emailStr(src.user),
        pass: emailStr(src.pass),
        passEnv: emailStr(src.passEnv),
        from: emailStr(src.from),
        to: emailStr(src.to),
        subject: emailStr(src.subject) || def.subject,
        // 空串也回落默认，否则用户在设置里清空正文会存下一封空邮件
    body: typeof src.body === 'string' && src.body.trim() ? src.body : def.body,
        allowInsecureTls: src.allowInsecureTls === true,
        passConfigured: src.passConfigured === true,
      }
    }

    const ADDRESS_RE = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/

    /** Mirror of host-core.parseAddressList: "Name <a@x>" → a@x, split on , and ;. */
    function parseAddressList(value) {
      return String(value == null ? '' : value)
        .split(/[,;]/)
        .map((item) => {
          const raw = item.trim()
          if (!raw) return ''
          const named = /^(.*)<([^>]+)>\s*$/.exec(raw)
          return (named ? named[2] : raw).trim()
        })
        .filter(Boolean)
    }

    /** Mirror of host-core.validateEmailConfig — same wording, same rules. */
    function validateEmailLocally(emailInput) {
      const email = normalizeEmail(emailInput)
      const errors = []
      if (!email.host) errors.push(t('emailNeedHost'))
      if (!email.to) errors.push(t('emailNeedTo'))
      const badTo = parseAddressList(email.to).filter((item) => !ADDRESS_RE.test(item))
      if (badTo.length) errors.push(t('emailNeedTo') + '：' + badTo.join(', '))
      const badFrom = parseAddressList(email.from).filter((item) => !ADDRESS_RE.test(item))
      if (badFrom.length) errors.push(t('emailFrom') + '：' + badFrom.join(', '))
      if (email.passEnv && !ENV_KEY_RE.test(email.passEnv)) errors.push(t('emailNeedPassEnv') + '：' + email.passEnv)
      // passConfigured: the host redacts the stored code out of /status, so an
      // untouched draft is valid even though its pass field is empty.
      if (!email.pass && !email.passEnv && !email.passConfigured) errors.push(t('emailNeedPass'))
      return errors
    }

    /** Client mirror of host-core.normalizeRule (keeps writes canonical). */
    function normalizeRule(input) {
      const src = isPlainObject(input) ? input : {}
      const triggers = isPlainObject(src.triggers) ? src.triggers : {}
      const allowed = ['any', 'page-closed', 'page-hidden-or-blurred']
      return {
        id: typeof src.id === 'string' && src.id ? src.id : newRuleId(),
        name: typeof src.name === 'string' && src.name.trim() ? src.name.trim().slice(0, 80) : '未命名规则',
        enabled: src.enabled === true,
        command: typeof src.command === 'string' ? src.command.trim() : '',
        args: Array.isArray(src.args) ? src.args.map((a) => String(a == null ? '' : a)) : [],
        interpreter: typeof src.interpreter === 'string' ? src.interpreter.trim() : '',
        cwd: typeof src.cwd === 'string' ? src.cwd.trim() : '',
        triggers: {
          turnEnd: triggers.turnEnd !== false,
          approval: triggers.approval !== false,
          question: triggers.question !== false,
        },
        precondition: allowed.indexOf(src.precondition) !== -1 ? src.precondition : 'any',
        debounceMs: clampInt(src.debounceMs, 0, 600000, DEFAULT_DEBOUNCE_MS),
        timeoutMs: clampInt(src.timeoutMs, 1000, 3600000, DEFAULT_TIMEOUT_MS),
        shell: src.shell === true,
        env: normalizeEnvMap(src.env),
        channel: src.channel === 'email' ? 'email' : 'script',
        email: normalizeEmail(src.email),
      }
    }

    const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/

    /**
     * NOTIFY_HUB_* is injected by the host half and must not be shadowed from the
     * env table. IDLE_HOOK_* is the pre-2026-11 prefix: still reserved so a config
     * written before the rename cannot quietly override the real values.
     */
    function isReservedEnvName(name) {
      return name.indexOf('NOTIFY_HUB_') === 0 || name.indexOf('IDLE_HOOK_') === 0
    }

    /** Mirror of host-core.normalizeEnv: accepts {K:V} or "K=V" lines → object. */
    function normalizeEnvMap(input) {
      const out = {}
      if (Array.isArray(input)) {
        for (const line of input) {
          const text = String(line == null ? '' : line)
          if (!text.trim() || text.trim().startsWith('#')) continue
          const at = text.indexOf('=')
          const name = (at === -1 ? text : text.slice(0, at)).trim()
          if (!ENV_KEY_RE.test(name)) continue
          out[name] = at === -1 ? '' : text.slice(at + 1)
        }
        return out
      }
      if (isPlainObject(input)) {
        for (const key of Object.keys(input)) {
          if (!ENV_KEY_RE.test(String(key).trim())) continue
          out[String(key).trim()] = input[key] == null ? '' : String(input[key])
        }
      }
      return out
    }

    function formatEnvLines(env) {
      const obj = normalizeEnvMap(env)
      return Object.keys(obj).map((key) => key + '=' + obj[key]).join('\n')
    }

    /** 已保存的 env 对象 → 表格行 */
    function envToRows(env) {
      const obj = normalizeEnvMap(env)
      return Object.keys(obj).map((key) => ({ key, value: obj[key] }))
    }

    function cloneEnvRows(rows) {
      return (Array.isArray(rows) ? rows : []).map((row) => ({
        key: String((row && row.key) || ''),
        value: String((row && row.value) == null ? '' : row.value),
      }))
    }

    function withEnvRowSet(rows, index, patch) {
      return cloneEnvRows(rows).map((row, i) => (i === index ? Object.assign({}, row, patch) : row))
    }

    function withEnvRowRemoved(rows, index) {
      return cloneEnvRows(rows).filter((_, i) => i !== index)
    }

    function withEnvRowAdded(rows) {
      return cloneEnvRows(rows).concat([{ key: '', value: '' }])
    }

    /** 表格行 → env 对象：错误阻止保存，警告只提示（与旧文本解析同语义） */
    function envFromRows(rows) {
      const env = {}
      const errors = []
      const warnings = []
      const seen = {}
      for (const row of (Array.isArray(rows) ? rows : [])) {
        const name = String((row && row.key) || '').trim()
        const value = String((row && row.value) == null ? '' : row.value)
        if (!name && !value) continue
        if (!name) { errors.push(t('errEnvNameEmpty')); continue }
        if (!ENV_KEY_RE.test(name)) { errors.push(t('errEnvName') + name); continue }
        if (seen[name]) warnings.push(name + ' ×' + (seen[name] + 1) + '（后者覆盖前者）')
        seen[name] = (seen[name] || 0) + 1
        if (isReservedEnvName(name)) warnings.push(t('warnEnvContract') + name)
        env[name] = value
      }
      return { env, errors, warnings }
    }

    /**
     * 环境变量表格：一行一个「变量名 / 值」，每行可删除，底部可加行。
     * 全局与规则共用同一套渲染，靠 scope 区分（测试也用这个属性定位）。
     */
    function renderEnvTable(scope, rows, onSet, onRemove, onAdd) {
      const list = Array.isArray(rows) ? rows : []
      const cell = (kind, index, props) => React.createElement('input', Object.assign({
        style: S.input,
        'data-env': kind,
        'data-env-scope': scope,
        'data-row': index,
      }, props))
      return React.createElement('div', { style: S.envTable },
        list.length > 0
          ? React.createElement('div', { style: S.envHead },
            React.createElement('span', null, t('envKey')),
            React.createElement('span', null, t('envValue')),
            React.createElement('span', null, ''))
          : React.createElement('div', { style: S.muted }, t('envEmpty')),
        list.map((row, index) => React.createElement('div', { key: scope + '-row-' + index, style: S.envRow },
          cell('key', index, {
            value: String((row && row.key) || ''),
            placeholder: 'NOTIFY_ACCESS_KEY',
            onChange: (e) => onSet(index, { key: e.target.value }),
          }),
          cell('value', index, {
            value: String((row && row.value) == null ? '' : row.value),
            placeholder: 'your_access_key',
            onChange: (e) => onSet(index, { value: e.target.value }),
          }),
          React.createElement('button', {
            style: S.btn,
            title: t('envRemove'),
            'data-env': 'remove',
            'data-env-scope': scope,
            'data-row': index,
            onClick: () => onRemove(index),
          }, '✕'))),
        React.createElement('button', {
          style: Object.assign({}, S.btn, { alignSelf: 'flex-start' }),
          'data-env': 'add',
          'data-env-scope': scope,
          onClick: onAdd,
        }, '+ ' + t('envAdd')))
    }

    /** Parse the textarea: errors block saving, warnings are shown but saved. */
    function parseEnvLines(text) {
      const env = {}
      const errors = []
      const warnings = []
      const seen = {}
      for (const line of String(text == null ? '' : text).split(/\r?\n/)) {
        if (!line.trim() || line.trim().startsWith('#')) continue
        const at = line.indexOf('=')
        const name = (at === -1 ? line : line.slice(0, at)).trim()
        if (at === -1) { errors.push(t('errEnvLine') + line.trim()); continue }
        if (!ENV_KEY_RE.test(name)) { errors.push(t('errEnvName') + name); continue }
        if (seen[name]) warnings.push(name + ' ×' + (seen[name] + 1) + '（后者覆盖前者）')
        seen[name] = (seen[name] || 0) + 1
        if (isReservedEnvName(name)) warnings.push(t('warnEnvContract') + name)
        env[name] = line.slice(at + 1)
      }
      return { env, errors, warnings }
    }

    function blankRule() {
      return normalizeRule({ name: t('addRule'), enabled: false, command: '', args: [] })
    }

    function validateLocally(rule) {
      const errors = []
      if (!rule.name || !rule.name.trim()) errors.push(t('errName'))
      if (rule.channel === 'email') {
        for (const problem of validateEmailLocally(rule.email)) errors.push(problem)
      } else {
        if (!rule.command || !rule.command.trim()) errors.push(t('errCommand'))
        if (/\r?\n/.test(String(rule.command || ''))) {
          const head = String(rule.command).split(/\r?\n/)[0].trim()
          errors.push(t('errCommandMultiline') + (head ? '（「' + head + '」→ 解释器）' : ''))
        }
      }
      const trig = rule.triggers || {}
      if (trig.turnEnd === false && trig.approval === false && trig.question === false) errors.push(t('errTrigger'))
      return errors
    }

    // A06: credentials never travel to the browser. Env values and email.pass
    // are stored as `credential:<REF>` references; the redaction placeholder is
    // never written back.
    const SENSITIVE_REDACTED = '[redacted]'
    // own namespace only: the host refuses anything outside credential:NOTIFY_HUB_*
    const CREDENTIAL_REF_RE = /^credential:NOTIFY_HUB_[A-Za-z0-9_]+$/
    function isCredentialReference(value) {
      return typeof value === 'string' && CREDENTIAL_REF_RE.test(value)
    }

    /**
     * /status is the one consistent {config, revision} snapshot. This turns a
     * status payload into the frozen baseline an edit session saves against.
     * Never fetched again at save time: a stale form must conflict, not win.
     */
    function snapshotFromStatus(data) {
      const value = isPlainObject(data && data.config) ? data.config : {}
      return {
        revision: data ? data.revision : undefined,
        config: {
          enabled: value.enabled === undefined ? true : value.enabled !== false,
          seeded: value.seeded === true,
          env: normalizeEnvMap(value.env),
          rules: Array.isArray(value.rules) ? value.rules.filter(isPlainObject).map(normalizeRule) : [],
          unmigratedSecrets: value.unmigratedSecrets === true,
        },
      }
    }

    /** Writes carry the revision the form was read at; never undefined. */
    function requireRevision(cfg) {
      const rev = cfg ? cfg.revision : undefined
      if (rev === undefined || rev === null || rev === '') throw new Error(t('errRevisionMissing'))
      return rev
    }

    /**
     * A save must never overwrite a legacy plaintext secret with a placeholder
     * or '' (the host keeps the original until secure migration succeeds).
     */
    function assertNoLegacySecrets(cfg) {
      if (cfg && cfg.unmigratedSecrets === true) throw new Error(t('errUnmigratedSecrets'))
    }

    /**
     * Validate the sensitive positions of a config patch before writing: any
     * non-empty env value / email.pass must be a well-formed credential
     * reference. Empty values (clear) stay allowed.
     */
    function assertCredentialReferences(section) {
      const src = isPlainObject(section) ? section : {}
      const bad = []
      const checkEnv = (env, prefix) => {
        if (!isPlainObject(env)) return
        for (const key of Object.keys(env)) {
          const value = env[key]
          if (typeof value !== 'string' || value === '') continue
          if (!isCredentialReference(value)) bad.push(prefix + key)
        }
      }
      checkEnv(src.env, 'env.')
      const rules = Array.isArray(src.rules) ? src.rules : []
      rules.forEach((rule, index) => {
        if (!isPlainObject(rule)) return
        checkEnv(rule.env, 'rules[' + index + '].env.')
        const pass = isPlainObject(rule.email) ? rule.email.pass : ''
        if (typeof pass === 'string' && pass !== '' && !isCredentialReference(pass)) bad.push('rules[' + index + '].email.pass')
      })
      if (bad.length > 0) throw new Error(t('errNeedCredentialRef') + bad.join('、'))
    }

    /**
     * /status carries a display-only flag, rules[].email.passConfigured, so the
     * UI can show "configured (not shown)" without echoing the authorization
     * code. It is NOT part of the notify-hub config schema, and the real config
     * store rejects unknown keys (invalid-settings). Strip that view flag from
     * every settings write here, at the submission boundary; keep every other
     * field — especially email.pass references — untouched, and never mutate
     * the caller's objects (the view keeps its flag for rendering).
     */
    function withoutDisplayFields(section) {
      if (!isPlainObject(section)) return section
      const out = Object.assign({}, section)
      if (Array.isArray(section.rules)) {
        out.rules = section.rules.map((rule) => {
          if (!isPlainObject(rule)) return rule
          const copy = Object.assign({}, rule)
          if (isPlainObject(copy.email)) {
            const email = Object.assign({}, copy.email)
            delete email.passConfigured
            copy.email = email
          }
          return copy
        })
      }
      return out
    }

    async function writeConfig(settings, patch, revision) {
      if (!settings || typeof settings.update !== 'function') throw new Error('settings-unavailable')
      if (revision === undefined || revision === null || revision === '') throw new Error(t('errRevisionMissing'))
      return unwrapResult(await settings.update(SETTINGS_NS, withoutDisplayFields(patch), revision))
    }

    /**
     * 整段替换这个命名空间的「用户层」。
     *
     * 为什么不能只 update：设置服务的 update 是**深合并**（mergeLayers 对普通对象逐键合并），
     * 所以写 { env: {} } 一个键都删不掉 —— 用户清空变量后保存，旧值会原样留着、界面又读回来，
     * 看起来就像「还原了」。删键必须用 replace（replace({}) 才是重置）。
     */
    async function writeSection(settings, section, revision) {
      if (!settings) throw new Error('settings-unavailable')
      if (revision === undefined || revision === null || revision === '') throw new Error(t('errRevisionMissing'))
      const sectionToWrite = withoutDisplayFields(section)
      if (typeof settings.replace === 'function') {
        return unwrapResult(await settings.replace(SETTINGS_NS, sectionToWrite, revision))
      }
      // 老版本核心没有 replace：退回 update，并如实告诉用户「删键可能不生效」
      if (typeof settings.update !== 'function') throw new Error('settings-unavailable')
      const result = unwrapResult(await settings.update(SETTINGS_NS, sectionToWrite, revision))
      return { result, degraded: true }
    }

    // --- presence heartbeat (module-scope singleton) -------------------------
    let heartbeat = null

    function presenceSnapshot() {
      let visible = false
      let focused = false
      try { visible = typeof document !== 'undefined' && document.visibilityState !== 'hidden' } catch { visible = false }
      try { focused = typeof document !== 'undefined' && typeof document.hasFocus === 'function' ? document.hasFocus() === true : false } catch { focused = false }
      return { visible, focused }
    }

    function startHeartbeat() {
      if (heartbeat) return heartbeat.stop
      const post = () => {
        try {
          const snap = presenceSnapshot()
          fetch(API + '/presence', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(snap),
          }).catch(() => { /* host asleep or restarting */ })
        } catch { /* fetch unavailable in a test shim */ }
      }
      const onVisibility = () => post()
      const onFocus = () => post()
      const onBlur = () => post()
      let timer = null
      try {
        timer = setInterval(post, HEARTBEAT_MS)
        if (typeof document !== 'undefined' && document.addEventListener) {
          document.addEventListener('visibilitychange', onVisibility)
        }
        try { window.addEventListener('focus', onFocus); window.addEventListener('blur', onBlur) } catch { /* no window */ }
      } catch { /* no timers in this environment */ }
      post()
      heartbeat = {
        stop: () => {
          heartbeat = null
          if (timer) clearInterval(timer)
          try { if (typeof document !== 'undefined' && document.removeEventListener) document.removeEventListener('visibilitychange', onVisibility) } catch { /* noop */ }
          try { window.removeEventListener('focus', onFocus); window.removeEventListener('blur', onBlur) } catch { /* noop */ }
        },
      }
      return heartbeat.stop
    }

    // --- small helpers -------------------------------------------------------
    function fmtTime(ms) {
      if (!ms) return ''
      try { return new Date(ms).toLocaleString() } catch { return String(ms) }
    }

    function statusLabel(status) {
      const key = 'status_' + String(status || 'ok')
      return t(key)
    }

    function statusColor(status) {
      if (status === 'ok') return S.ok
      if (status === 'skipped') return S.muted
      return S.bad
    }

    function triggerChips(rule) {
      const out = []
      if (rule.triggers.turnEnd !== false) out.push(t('triggerTurnEnd'))
      if (rule.triggers.approval !== false) out.push(t('triggerApproval'))
      if (rule.triggers.question !== false) out.push(t('triggerQuestion'))
      return out
    }

    // --- panel ---------------------------------------------------------------
    function NotifyHubSection() {
      const [status, setStatus] = useState(null)
      const [history, setHistory] = useState(null)
      const [showHistory, setShowHistory] = useState(false)
      const [openEntry, setOpenEntry] = useState(null)
      const [draft, setDraft] = useState(null)
      const [errors, setErrors] = useState([])
      /** 全局环境变量表格：null = 跟随已保存的值，否则是用户正在编辑的行 */
      const [globalEnvRows, setGlobalEnvRows] = useState(null)
      // 在提前 return 之前算好，避免回调闭包引用未初始化的绑定
      const savedEnvRows = envToRows((status && status.config && status.config.env) || {})
      const envRows = globalEnvRows === null ? savedEnvRows : globalEnvRows
      // 表格的行操作（全局一份 + 规则表单一份）
      const globalRowsNow = () => cloneEnvRows(globalEnvRows === null ? savedEnvRows : globalEnvRows)
      const setGlobalEnvRow = (index, patch) => { beginEnvEdit(); setGlobalEnvRows(withEnvRowSet(globalRowsNow(), index, patch)) }
      const removeGlobalEnvRow = (index) => { beginEnvEdit(); setGlobalEnvRows(withEnvRowRemoved(globalRowsNow(), index)) }
      const addGlobalEnvRow = () => { beginEnvEdit(); setGlobalEnvRows(withEnvRowAdded(globalRowsNow())) }
      const ruleEnvRows = () => cloneEnvRows(draft && draft.envRows)
      const setRuleEnvRow = (index, patch) => setDraft(Object.assign({}, draft, { envRows: withEnvRowSet(ruleEnvRows(), index, patch) }))
      const removeRuleEnvRow = (index) => setDraft(Object.assign({}, draft, { envRows: withEnvRowRemoved(ruleEnvRows(), index) }))
      const addRuleEnvRow = () => setDraft(Object.assign({}, draft, { envRows: withEnvRowAdded(ruleEnvRows()) }))
      const [busy, setBusy] = useState(null)
      const [notice, setNotice] = useState(null)
      const [fatal, setFatal] = useState(null)
      const settingsRef = useRef(undefined)
      const seededRef = useRef(false)
      const seq = useRef(0)

      // --- A06 rework 2: edit baselines --------------------------------------
      // latestRef: the last /status snapshot received (for display / clean refresh).
      // baselineRef: frozen snapshot for list-level quick actions; only adopted from
      //   latestRef when no edit scope is dirty, or explicitly after a successful save.
      // draftBaseRef / envBaseRef: frozen when a rule editor / the env table starts
      //   editing; a refresh never replaces them, so a stale draft conflicts instead
      //   of overwriting a newer save with a freshly fetched revision.
      const latestRef = useRef(null)
      const baselineRef = useRef(null)
      const draftBaseRef = useRef(null)
      const envBaseRef = useRef(null)
      const draftOpenRef = useRef(false)
      const envEditingRef = useRef(false)
      draftOpenRef.current = draft !== null
      envEditingRef.current = globalEnvRows !== null

      const beginDraftEdit = useCallback(() => {
        const base = latestRef.current || baselineRef.current
        if (base) baselineRef.current = base
        draftBaseRef.current = base
        draftOpenRef.current = true
      }, [])

      function beginEnvEdit() {
        if (envBaseRef.current === null) {
          const base = latestRef.current || baselineRef.current
          if (base) {
            envBaseRef.current = base
            baselineRef.current = base
          }
        }
        envEditingRef.current = true
      }

      const settings = useCallback(() => {
        if (settingsRef.current === undefined) settingsRef.current = readRemoteSettings(scopeOf())
        return settingsRef.current
      }, [])

      function scopeOf() {
        try { return componentCtx } catch { return null }
      }

      const loadStatus = useCallback(async (opts) => {
        const id = ++seq.current
        try {
          const res = await fetch(API + '/status')
          const json = await res.json()
          if (id !== seq.current) return null
          if (!res.ok || !json.ok) throw new Error(json.error || ('HTTP ' + res.status))
          const snap = snapshotFromStatus(json.data)
          latestRef.current = snap
          // a refresh updates the view, but never the frozen baseline of a dirty editor
          if ((opts && opts.adopt === true) || (!draftOpenRef.current && !envEditingRef.current)) {
            baselineRef.current = snap
          }
          setStatus(json.data)
          setFatal(null)
          return json.data
        } catch (e) {
          if (id !== seq.current) return null
          setFatal((e && e.message) || String(e))
          return null
        }
      }, [])

      const loadHistory = useCallback(async () => {
        try {
          const res = await fetch(API + '/history')
          const json = await res.json()
          if (res.ok && json.ok) setHistory(json.data)
        } catch { /* keep the previous view */ }
      }, [])

      // first load: status + (once) the disabled sample-rule seed
      useEffect(() => {
        let alive = true
        loadStatus().then(async (data) => {
          if (!alive || !data) return
          const store = settings()
          if (!store || data.config.seeded === true || seededRef.current) return
          // seed once: a DISABLED sample rule, nothing ever executes from it
          seededRef.current = true
          try {
            const base = baselineRef.current || latestRef.current
            if (!base) return
            if (base.config.seeded) return
            assertNoLegacySecrets(base.config)
            const sample = data.sampleRule
            const nextRules = base.config.rules.length > 0 ? base.config.rules : [normalizeRule(sample)]
            assertCredentialReferences({ rules: nextRules })
            await writeConfig(store, { seeded: true, rules: nextRules }, requireRevision(base))
            if (!alive) return
            setNotice({ type: 'ok', text: t('seed') })
            await loadStatus({ adopt: true })
          } catch (e) {
            if (alive) setNotice({ type: 'err', text: explainError(e) })
          }
        })
        return () => { alive = false }
      }, [loadStatus, settings])

      useEffect(() => { if (showHistory) loadHistory() }, [showHistory, loadHistory])

      /** Write a rules list against an explicit frozen baseline. */
      const commitRules = useCallback(async (base, nextRules, extra) => {
        if (!base || !base.config) throw new Error(t('errRevisionMissing'))
        assertNoLegacySecrets(base.config)
        const patch = Object.assign({ rules: nextRules.map(normalizeRule) }, extra || {})
        assertCredentialReferences(patch)
        return writeConfig(settings(), patch, requireRevision(base))
      }, [settings])

      const toggleMaster = useCallback(async () => {
        setBusy('master')
        setNotice(null)
        try {
          const base = baselineRef.current
          if (!base || !base.config) throw new Error(t('errRevisionMissing'))
          // Only the master switch changes, against the baseline the page showed.
          await writeConfig(settings(), { enabled: !base.config.enabled }, requireRevision(base))
          await loadStatus({ adopt: true })
        } catch (e) {
          setNotice({ type: 'err', text: explainError(e) })
        } finally { setBusy(null) }
      }, [settings, loadStatus])

      const toggleRule = useCallback(async (rule) => {
        setBusy(rule.id)
        setNotice(null)
        try {
          const base = baselineRef.current
          if (!base || !base.config) throw new Error(t('errRevisionMissing'))
          const stored = base.config.rules.find((r) => r.id === rule.id)
          if (!stored) throw new Error('revision-conflict')
          const nextEnabled = !stored.enabled
          const next = base.config.rules.map((r) => (r.id === rule.id ? normalizeRule(Object.assign({}, r, { enabled: nextEnabled })) : r))
          await commitRules(base, next)
          if (nextEnabled) {
            // re-enabling clears the auto-disable counter host-side
            try {
              await fetch(API + '/reset-rule', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ ruleId: rule.id }),
              })
            } catch { /* host may be restarting */ }
          }
          await loadStatus({ adopt: true })
        } catch (e) {
          setNotice({ type: 'err', text: explainError(e) })
        } finally { setBusy(null) }
      }, [settings, commitRules, loadStatus])

      const resetRule = useCallback(async (rule) => {
        setBusy(rule.id)
        try {
          await fetch(API + '/reset-rule', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ ruleId: rule.id }),
          })
          await loadStatus()
          setNotice({ type: 'ok', text: t('reEnable') })
        } catch (e) {
          setNotice({ type: 'err', text: explainError(e) })
        } finally { setBusy(null) }
      }, [loadStatus])

      const removeRule = useCallback(async (rule) => {
        setBusy(rule.id)
        try {
          const base = baselineRef.current
          if (!base || !base.config) throw new Error(t('errRevisionMissing'))
          await commitRules(base, base.config.rules.filter((r) => r.id !== rule.id))
          await loadStatus({ adopt: true })
        } catch (e) {
          setNotice({ type: 'err', text: explainError(e) })
        } finally { setBusy(null) }
      }, [commitRules, loadStatus])

      const saveGlobalEnv = useCallback(async () => {
        const currentSavedRows = envToRows((status && status.config && status.config.env) || {})
        const parsed = envFromRows(globalEnvRows === null ? currentSavedRows : globalEnvRows)
        if (parsed.errors.length > 0) {
          setErrors(parsed.errors)
          setNotice({ type: 'err', text: parsed.errors.join('；') })
          return
        }
        setBusy('env')
        setErrors([])
        setNotice(null)
        try {
          const store = settings()
          // the env table saves the baseline frozen when its editing began
          const base = envBaseRef.current || baselineRef.current
          if (!base || !base.config) throw new Error(t('errRevisionMissing'))
          const cfg = base.config
          assertNoLegacySecrets(cfg)
          assertCredentialReferences({ env: parsed.env, rules: cfg.rules })
          const replaced = await writeSection(store, {
            enabled: cfg.enabled,
            seeded: cfg.seeded,
            env: parsed.env,
            rules: cfg.rules.map(normalizeRule),
          }, requireRevision(base))
          envBaseRef.current = null
          envEditingRef.current = false
          setGlobalEnvRows(null)
          await loadStatus({ adopt: true })
          const degraded = replaced && replaced.degraded
          setNotice({
            type: degraded || parsed.warnings.length > 0 ? 'warn' : 'ok',
            text: t('envSaved') + (parsed.warnings.length > 0 ? '（' + parsed.warnings.join('；') + '）' : '')
              + (degraded ? t('envDegraded') : ''),
          })
        } catch (e) {
          setNotice({ type: 'err', text: explainError(e) })
        } finally { setBusy(null) }
      }, [globalEnvRows, status, settings, loadStatus])

      // --- email draft helpers (rendered only when draft.channel === 'email') ---
      function emailDraftNow() {
        return normalizeEmail(draft && draft.email)
      }

      function setEmailDraft(patch) {
        setDraft(Object.assign({}, draft, {
          email: Object.assign({}, emailDraftNow(), patch),
        }))
      }

      function activeEmailPresetId() {
        const email = emailDraftNow()
        if (!email.host) return 'custom'
        const hit = EMAIL_PROVIDERS.find((p) => p.host && p.host === email.host)
        return hit ? hit.id : 'custom'
      }

      function applyEmailPreset(id) {
        const preset = emailProvider(id)
        if (id === 'custom') return
        setEmailDraft({ host: preset.host, port: preset.port, secure: preset.secure, starttls: preset.secure !== true })
      }

      const emailField = (label, control, hint) => React.createElement('div', { style: S.field },
        React.createElement('label', { style: S.label }, label),
        control,
        hint ? React.createElement('span', { style: S.muted }, hint) : null)

      const emailCheck = (text, checked, onChange) => React.createElement('label', { style: Object.assign({}, S.row, S.muted) },
        React.createElement('input', { type: 'checkbox', checked, onChange }),
        React.createElement('span', null, text))

      /** 邮件通道的整个字段区：服务商预设 → 服务器 → 账号/授权码 → 收件人 → 模板。 */
      function renderEmailFields() {
        const email = emailDraftNow()
        const passPlaceholder = email.passConfigured ? t('emailPassConfigured') : ''
        return React.createElement('div', null,
          emailField(t('emailPreset'),
            React.createElement('select', {
              style: S.select,
              value: activeEmailPresetId(),
              onChange: (e) => applyEmailPreset(e.target.value),
            }, EMAIL_PROVIDERS.map((p) => React.createElement('option', { key: p.id, value: p.id }, p.label))),
            t('emailPresetHint')),
          React.createElement('div', { style: S.grid },
            emailField(t('emailHost'),
              React.createElement('input', {
                style: S.input,
                value: email.host,
                placeholder: 'smtp.example.com',
                onChange: (e) => setEmailDraft({ host: e.target.value }),
              })),
            emailField(t('emailPort'),
              React.createElement('input', {
                style: S.input,
                type: 'number',
                value: email.port,
                onChange: (e) => setEmailDraft({ port: Number(e.target.value) }),
              }))),
          React.createElement('div', { style: S.field },
            emailCheck(t('emailSecure'), email.secure === true,
              (e) => setEmailDraft({ secure: e.target.checked })),
            emailCheck(t('emailStarttls'), email.starttls !== false,
              (e) => setEmailDraft({ starttls: e.target.checked }))),
          React.createElement('div', { style: S.grid },
            emailField(t('emailUser'),
              React.createElement('input', {
                style: S.input,
                value: email.user,
                placeholder: 'you@example.com',
                onChange: (e) => setEmailDraft({ user: e.target.value }),
              }), t('emailUserHint')),
            emailField(t('emailPass'),
              React.createElement('input', {
                style: S.input,
                type: 'password',
                value: email.pass,
                placeholder: passPlaceholder,
                autoComplete: 'new-password',
                onChange: (e) => setEmailDraft({ pass: e.target.value }),
              }), t('emailPassHint'))),
          emailField(t('emailPassEnv'),
            React.createElement('input', {
              style: S.input,
              value: email.passEnv,
              placeholder: 'NOTIFY_MAIL_CODE',
              onChange: (e) => setEmailDraft({ passEnv: e.target.value }),
            }), t('emailPassEnvHint')),
          emailCheck(t('emailAllowInsecureTls'), email.allowInsecureTls === true,
            (e) => setEmailDraft({ allowInsecureTls: e.target.checked })),
          React.createElement('div', { style: S.grid },
            emailField(t('emailFrom'),
              React.createElement('input', {
                style: S.input,
                value: email.from,
                placeholder: 'you@example.com',
                onChange: (e) => setEmailDraft({ from: e.target.value }),
              }), t('emailFromHint')),
            emailField(t('emailTo'),
              React.createElement('input', {
                style: S.input,
                value: email.to,
                placeholder: 'me@example.com, other@example.com',
                onChange: (e) => setEmailDraft({ to: e.target.value }),
              }), t('emailToHint'))),
          emailField(t('emailSubject'),
            React.createElement('input', {
              style: S.input,
              value: email.subject,
              onChange: (e) => setEmailDraft({ subject: e.target.value }),
            })),
          emailField(t('emailBody'),
            React.createElement('textarea', {
              style: Object.assign({}, S.input, { minHeight: '96px', fontFamily: 'ui-monospace,Menlo,monospace' }),
              value: email.body,
              onChange: (e) => setEmailDraft({ body: e.target.value }),
            }), t('emailTemplateHint')),
          React.createElement('span', { style: S.muted }, t('emailTestHint')))
      }

      /**
       * /status already carries migrated references (names, not secrets) and a
       * legacy plaintext pass is '' + passConfigured (the host merges it by rule
       * id). No extra /status read is needed here; never fetch a fresh config
       * while a draft is being edited.
       */
      const withStoredPass = useCallback(async (rule) => rule, [])

      const startEdit = useCallback((rule) => {
        setErrors([])
        beginDraftEdit()
        setDraft(Object.assign({}, normalizeRule(rule), {
          argsText: (rule.args || []).join('\n'),
          envRows: envToRows(rule.env),
        }))
      }, [beginDraftEdit])

      const startNew = useCallback(() => {
        setErrors([])
        beginDraftEdit()
        setDraft(Object.assign({}, blankRule(), { argsText: '', envRows: [] }))
      }, [beginDraftEdit])

      const cancelDraft = useCallback(() => {
        draftBaseRef.current = null
        draftOpenRef.current = false
        setDraft(null)
        setErrors([])
        // explicit cancel drops the unsaved edit: fall back to the latest view
        if (!envEditingRef.current && latestRef.current) baselineRef.current = latestRef.current
      }, [])

      const saveDraft = useCallback(async () => {
        const args = String(draft.argsText || '').split(/\r?\n/).map((s) => s.trim()).filter((s) => s.length > 0)
        const parsedEnv = envFromRows(draft.envRows)
        const rule = normalizeRule(Object.assign({}, draft, { args, env: parsedEnv.env }))
        const problems = validateLocally(rule).concat(parsedEnv.errors)
        if (problems.length > 0) { setErrors(problems); return }
        setBusy('save')
        setNotice(null)
        try {
          // the baseline frozen when this editor opened, NOT a fresh /status
          const base = draftBaseRef.current || baselineRef.current
          if (!base || !base.config) throw new Error(t('errRevisionMissing'))
          const complete = await withStoredPass(rule)
          const exists = base.config.rules.some((r) => r.id === complete.id)
          const next = exists ? base.config.rules.map((r) => (r.id === complete.id ? complete : r)) : base.config.rules.concat([complete])
          await commitRules(base, next)
          draftBaseRef.current = null
          draftOpenRef.current = false
          setDraft(null)
          await loadStatus({ adopt: true })
          setNotice({
            type: parsedEnv.warnings.length > 0 ? 'warn' : 'ok',
            text: t('saved') + (parsedEnv.warnings.length > 0 ? '（' + parsedEnv.warnings.join('；') + '）' : ''),
          })
        } catch (e) {
          // conflict or any failure: draft stays open, baseline stays frozen
          setNotice({ type: 'err', text: explainError(e) })
        } finally { setBusy(null) }
      }, [draft, commitRules, loadStatus, withStoredPass])

      const testRun = useCallback(async (rule) => {
        setBusy('test:' + rule.id)
        setNotice(null)
        try {
          // A saved rule carries args; an unsaved draft carries the textarea text.
          const args = typeof rule.argsText === 'string'
            ? String(rule.argsText).split(/\r?\n/).map((s) => s.trim()).filter((s) => s.length > 0)
            : (Array.isArray(rule.args) ? rule.args : [])
          const parsedEnv = Array.isArray(rule.envRows)
            ? envFromRows(rule.envRows)
            : { env: normalizeEnvMap(rule.env), errors: [], warnings: [] }
          if (parsedEnv.errors.length > 0) { setErrors(parsedEnv.errors); setBusy(null); return }
          const draftRule = normalizeRule(Object.assign({}, rule, { args, env: parsedEnv.env }))
          const emailMode = draftRule.channel === 'email'
          // 邮件通道先在本地挡住明显配错的表单，避免真的去连服务器
          if (emailMode) {
            const problems = validateEmailLocally(draftRule.email)
            if (problems.length > 0) { setErrors(problems); setBusy(null); return }
          }
          // 迁移态：/status 已给出授权码引用；遗留明文由宿主在 /test-run 里按 id 合并
          const payload = emailMode ? await withStoredPass(draftRule) : draftRule
          const globalEnv = envFromRows(globalEnvRows === null ? savedEnvRows : globalEnvRows).env
          const res = await fetch(API + (emailMode ? '/test-email' : '/test-run'), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ rule: payload, env: globalEnv }),
          })
          const json = await res.json().catch(() => ({}))
          if (!res.ok || !json.ok) throw new Error(json.error || ('HTTP ' + res.status))
          const entry = json.data.entry
          if (emailMode) {
            const spent = entry.durationMs === null || entry.durationMs === undefined ? '' : ' · ' + entry.durationMs + 'ms'
            const detail = String(entry.error || '').trim()
            setNotice({
              type: entry.status === 'ok' ? 'ok' : 'err',
              text: (entry.status === 'ok' ? t('emailTestOk') : t('emailTestFailed')) + spent +
                (detail ? ' — ' + detail : '') +
                (entry.note ? ' ｜ ' + entry.note : ''),
            })
          } else {
            const where = json.data.context.sample ? t('testSample') : t('testReal')
            // 失败时把脚本自己的报错（stderr 末尾两行）带出来，否则用户只看到「退出码 2」
            const stderrTail = String(entry.stderr || '').split(/\r?\n/).map((s) => s.trim()).filter((s) => s).slice(-2).join(' ')
            const detail = [entry.error, stderrTail].filter((s) => s && String(s).trim()).join(' ')
            setNotice({
              type: entry.status === 'ok' ? (entry.note ? 'warn' : 'ok') : 'err',
              text: t('testOk') + where + '：' + statusLabel(entry.status) +
                (entry.exitCode === null || entry.exitCode === undefined ? '' : ' (' + t('exitCode') + ' ' + entry.exitCode + ')') +
                (detail ? ' — ' + detail : '') +
                (entry.note ? ' ｜ ' + entry.note : ''),
            })
          }
          await loadStatus()
          if (showHistory) await loadHistory()
        } catch (e) {
          setNotice({ type: 'err', text: explainError(e) })
        } finally { setBusy(null) }
      }, [loadStatus, loadHistory, showHistory, globalEnvRows, savedEnvRows, withStoredPass])

      const clearHistory = useCallback(async () => {
        setBusy('clear')
        try {
          await fetch(API + '/clear-history', { method: 'POST' })
          await loadHistory()
          await loadStatus()
        } catch (e) {
          setNotice({ type: 'err', text: explainError(e) })
        } finally { setBusy(null) }
      }, [loadHistory, loadStatus])

      if (fatal) {
        return React.createElement('div', { style: S.wrap },
          React.createElement('div', { style: S.card },
            React.createElement('div', { style: S.row },
              React.createElement('strong', null, t('title')),
              React.createElement('span', { style: S.bad }, t('error') + ': ' + fatal))))
      }
      if (!status) {
        return React.createElement('div', { style: S.wrap }, React.createElement('div', { style: S.muted }, t('loading')))
      }

      const cfg = status.config
      const presence = status.presence || { state: 'closed' }
      const runtime = status.runtime || {}
      const settingsReady = status.settings && status.settings.ready

      const presenceText = presence.state === 'closed'
        ? t('presenceClosed')
        : t('presenceLive') + (presence.state === 'hidden' ? t('presenceHidden') : (presence.state === 'visible-focused' ? t('presenceFocused') : t('presenceBlurred')))

      return React.createElement('div', { style: S.wrap },
        React.createElement('div', { style: S.card },
          React.createElement('div', { style: S.between },
            React.createElement('strong', null, t('title')),
            React.createElement('div', { style: S.row },
              React.createElement('span', { style: S.chip }, t('presence') + '：' + presenceText),
              React.createElement('button', {
                style: cfg.enabled ? S.btnPrimary : S.btn,
                disabled: busy === 'master',
                onClick: toggleMaster,
              }, t('master') + '：' + (cfg.enabled ? t('masterOn') : t('masterOff'))))),
          React.createElement('div', { style: S.muted }, t('intro')),
          !settingsReady
            ? React.createElement('div', { style: Object.assign({}, S.muted, S.warn) },
              t('settingsDown') + (status.settings && status.settings.error ? '（' + status.settings.error + '）' : ''))
            : null,
          React.createElement('div', { style: S.field },
            React.createElement('label', { style: S.label }, t('envGlobal')),
            renderEnvTable('global', envRows, setGlobalEnvRow, removeGlobalEnvRow, addGlobalEnvRow),
            React.createElement('div', { style: Object.assign({}, S.row, { marginTop: '6px' }) },
              React.createElement('button', { style: S.btn, disabled: busy === 'env', onClick: saveGlobalEnv }, t('envSave')),
              React.createElement('span', { style: S.muted }, t('envGlobalHint')))),
          React.createElement('div', { style: S.muted }, t('reloadHint') + ' ',
            React.createElement('button', { style: S.btn, onClick: () => { try { window.location.reload() } catch { /* noop */ } } }, t('reload'))),
          notice
            ? React.createElement('div', {
              style: notice.type === 'ok' ? S.ok : (notice.type === 'warn' ? S.warn : S.bad),
            }, notice.text)
            : null),

        React.createElement('div', { style: S.card },
          React.createElement('div', { style: S.between },
            React.createElement('strong', null, t('rules') + '（' + cfg.count + '）'),
            React.createElement('button', { style: S.btn, onClick: startNew }, '+ ' + t('addRule'))),
          cfg.count === 0 ? React.createElement('div', { style: S.muted }, t('noRules')) : null,
          cfg.rules.map((rule) => {
            const rt = runtime[rule.id] || {}
            const autoDisabled = rt.autoDisabled === true
            const em = rule.email || {}
            return React.createElement('div', {
              key: rule.id,
              style: Object.assign({}, S.card, { marginTop: '10px' }),
            },
              React.createElement('div', { style: S.between },
                React.createElement('div', { style: S.row },
                  React.createElement('strong', null, rule.name),
                  React.createElement('span', { style: Object.assign({}, S.chip, S.muted) },
                    rule.channel === 'email' ? t('channelChipEmail') : t('channelChipScript')),
                  React.createElement('span', { style: Object.assign({}, S.chip, rule.enabled && !autoDisabled ? S.ok : S.muted) },
                    rule.enabled ? (autoDisabled ? t('autoDisabled') : t('enabled')) : t('disabled')),
                  autoDisabled ? React.createElement('span', { style: S.bad }, t('autoDisabled')) : null),
                React.createElement('div', { style: S.row },
                  React.createElement('button', { style: S.btn, disabled: busy === rule.id, onClick: () => toggleRule(rule) },
                    rule.enabled ? '停用' : '启用'),
                  React.createElement('button', { style: S.btn, disabled: busy === 'test:' + rule.id, onClick: () => testRun(rule) },
                    rule.channel === 'email' ? t('emailTest') : t('test')),
                  autoDisabled ? React.createElement('button', { style: S.btn, onClick: () => resetRule(rule) }, t('reEnable')) : null,
                  React.createElement('button', { style: S.btn, onClick: () => startEdit(rule) }, t('edit')),
                  React.createElement('button', { style: S.btn, onClick: () => removeRule(rule) }, t('del')))),
              rule.channel === 'email'
                ? React.createElement('div', { style: Object.assign({}, S.mono, S.muted) },
                  (em.host || '?') + ' → ' + (em.to || '?'))
                : React.createElement('div', { style: Object.assign({}, S.mono, S.muted) }, rule.command),
              React.createElement('div', { style: S.muted }, triggerChips(rule).join(' · ') + ' · ' + rule.precondition
                + (rule.env && Object.keys(rule.env).length > 0 ? ' · ' + Object.keys(rule.env).length + t('envCount') : '')),
              React.createElement('div', { style: S.muted },
                t('lastRun') + '：' + (rt.lastRunAt ? fmtTime(rt.lastRunAt) : t('never')) +
                (rt.lastStatus ? ' · ' + statusLabel(rt.lastStatus) : '') +
                (rt.lastExitCode === null || rt.lastExitCode === undefined ? '' : ' · ' + t('exitCode') + ' ' + rt.lastExitCode) +
                (rt.lastDurationMs === null || rt.lastDurationMs === undefined ? '' : ' · ' + t('duration') + ' ' + rt.lastDurationMs + 'ms') +
                (rt.consecutiveFailures ? ' · 连续失败 ' + rt.consecutiveFailures : '')))
          }),
          draft ? React.createElement('div', { style: Object.assign({}, S.card, { marginTop: '10px' }) },
            React.createElement('strong', null, draft.id ? t('edit') : t('addRule')),
            React.createElement('div', { style: Object.assign({}, S.field, { marginTop: '10px' }) },
              React.createElement('label', { style: S.label }, t('name')),
              React.createElement('input', {
                style: S.input,
                value: draft.name,
                onChange: (e) => setDraft(Object.assign({}, draft, { name: e.target.value })),
              }),
              React.createElement('span', { style: S.muted }, t('nameHint'))),
            React.createElement('div', { style: S.field },
              React.createElement('label', { style: S.label }, t('channel')),
              React.createElement('select', {
                style: S.select,
                value: draft.channel,
                onChange: (e) => setDraft(Object.assign({}, draft, { channel: e.target.value })),
              },
                React.createElement('option', { value: 'script' }, t('channelScript')),
                React.createElement('option', { value: 'email' }, t('channelEmail'))),
              React.createElement('span', { style: S.muted }, t('channelHint'))),
            draft.channel === 'email'
              ? renderEmailFields()
              : React.createElement('div', null,
            React.createElement('div', { style: S.field },
              React.createElement('label', { style: S.label }, t('command')),
              React.createElement('input', {
                style: S.input,
                value: draft.command,
                placeholder: '/Users/you/bin/notify.sh',
                onChange: (e) => setDraft(Object.assign({}, draft, { command: e.target.value })),
              }),
              React.createElement('span', { style: S.muted }, t('commandHint'))),
            React.createElement('div', { style: S.field },
              React.createElement('label', { style: S.label }, t('args')),
              React.createElement('textarea', {
                style: Object.assign({}, S.input, { minHeight: '56px', fontFamily: 'ui-monospace,Menlo,monospace' }),
                value: draft.argsText,
                onChange: (e) => setDraft(Object.assign({}, draft, { argsText: e.target.value })),
              }),
              React.createElement('span', { style: S.muted }, t('argsHint'))),
            React.createElement('div', { style: S.field },
              React.createElement('label', { style: S.label }, t('env')),
              renderEnvTable('rule', ruleEnvRows(), setRuleEnvRow, removeRuleEnvRow, addRuleEnvRow),
              React.createElement('span', { style: S.muted }, t('envHint'))),
            React.createElement('div', { style: S.grid },
              React.createElement('div', { style: S.field },
                React.createElement('label', { style: S.label }, t('interpreter')),
                React.createElement('input', {
                  style: S.input,
                  value: draft.interpreter,
                  onChange: (e) => setDraft(Object.assign({}, draft, { interpreter: e.target.value })),
                }),
                React.createElement('span', { style: S.muted }, t('interpreterHint'))),
              React.createElement('div', { style: S.field },
                React.createElement('label', { style: S.label }, t('cwd')),
                React.createElement('input', {
                  style: S.input,
                  value: draft.cwd,
                  onChange: (e) => setDraft(Object.assign({}, draft, { cwd: e.target.value })),
                }),
                React.createElement('span', { style: S.muted }, t('cwdHint')))),
            React.createElement('div', { style: S.field },
              React.createElement('label', { style: S.label }, t('triggers')),
              TRIGGERS.map((key) => React.createElement('label', { key, style: Object.assign({}, S.row, S.muted) },
                React.createElement('input', {
                  type: 'checkbox',
                  checked: draft.triggers[key] !== false,
                  onChange: (e) => setDraft(Object.assign({}, draft, {
                    triggers: Object.assign({}, draft.triggers, { [key]: e.target.checked }),
                  })),
                }),
                React.createElement('span', null, t('trigger' + key.charAt(0).toUpperCase() + key.slice(1)))))),
            React.createElement('div', { style: S.field },
              React.createElement('label', { style: S.label }, t('precondition')),
              React.createElement('select', {
                style: S.select,
                value: draft.precondition,
                onChange: (e) => setDraft(Object.assign({}, draft, { precondition: e.target.value })),
              },
                React.createElement('option', { value: 'any' }, t('preconditionAny')),
                React.createElement('option', { value: 'page-closed' }, t('preconditionPageClosed')),
                React.createElement('option', { value: 'page-hidden-or-blurred' }, t('preconditionPageHidden')))),
            React.createElement('div', { style: S.grid },
              React.createElement('div', { style: S.field },
                React.createElement('label', { style: S.label }, t('debounce')),
                React.createElement('input', {
                  style: S.input,
                  type: 'number',
                  value: Math.round(draft.debounceMs / 1000),
                  onChange: (e) => setDraft(Object.assign({}, draft, { debounceMs: Number(e.target.value) * 1000 })),
                })),
              React.createElement('div', { style: S.field },
                React.createElement('label', { style: S.label }, t('timeout')),
                React.createElement('input', {
                  style: S.input,
                  type: 'number',
                  value: Math.round(draft.timeoutMs / 1000),
                  onChange: (e) => setDraft(Object.assign({}, draft, { timeoutMs: Number(e.target.value) * 1000 })),
                }))),
            React.createElement('div', { style: S.field },
              React.createElement('label', { style: Object.assign({}, S.row, S.muted) },
                React.createElement('input', {
                  type: 'checkbox',
                  checked: draft.shell === true,
                  onChange: (e) => setDraft(Object.assign({}, draft, { shell: e.target.checked })),
                }),
                React.createElement('span', null, t('shell'))),
              React.createElement('span', { style: S.muted }, t('shellHint'))),
            ),
            React.createElement('label', { style: Object.assign({}, S.row, S.muted) },
              React.createElement('input', {
                type: 'checkbox',
                checked: draft.enabled === true,
                onChange: (e) => setDraft(Object.assign({}, draft, { enabled: e.target.checked })),
              }),
              React.createElement('span', null, t('enabled'))),
            errors.length > 0 ? React.createElement('div', { style: S.bad }, errors.join('；')) : null,
            React.createElement('div', { style: Object.assign({}, S.row, { marginTop: '10px' }) },
              React.createElement('button', { style: S.btnPrimary, disabled: busy === 'save', onClick: saveDraft }, t('save')),
              React.createElement('button', { style: S.btn, onClick: () => testRun(draft) },
                draft.channel === 'email' ? t('emailTest') : t('test')),
              React.createElement('button', { style: S.btn, onClick: cancelDraft }, t('cancel'))))
            : null),

        React.createElement('div', { style: S.card },
          React.createElement('div', { style: S.between },
            React.createElement('button', { style: S.btn, onClick: () => setShowHistory((v) => !v) },
              (showHistory ? '▾ ' : '▸ ') + t('history') + (status.history ? '（' + status.history.count + '/' + status.history.limit + '）' : '')),
            showHistory ? React.createElement('button', { style: S.btn, disabled: busy === 'clear', onClick: clearHistory }, t('clearHistory')) : null),
          showHistory
            ? (history && history.entries && history.entries.length > 0
              ? history.entries.slice(0, 50).map((entry) => React.createElement('div', {
                key: entry.id,
                style: Object.assign({}, S.card, { marginTop: '8px' }),
              },
                React.createElement('div', { style: S.between },
                  React.createElement('div', { style: S.row },
                    React.createElement('span', { style: statusColor(entry.status) }, statusLabel(entry.status)),
                    React.createElement('span', null, entry.ruleName || entry.ruleId || ''),
                    React.createElement('span', { style: S.muted }, entry.trigger || ''),
                    entry.test ? React.createElement('span', { style: S.chip }, 'test') : null),
                  React.createElement('div', { style: S.row },
                    React.createElement('span', { style: S.muted }, fmtTime(entry.startedAt)),
                    React.createElement('button', { style: S.btn, onClick: () => setOpenEntry(openEntry === entry.id ? null : entry.id) }, t('output')))),
                React.createElement('div', { style: S.muted },
                  (entry.sessionTitle || entry.sessionId || '') +
                  (entry.durationMs === null || entry.durationMs === undefined ? '' : ' · ' + entry.durationMs + 'ms') +
                  (entry.exitCode === null || entry.exitCode === undefined ? '' : ' · ' + t('exitCode') + ' ' + entry.exitCode) +
                  (entry.error ? ' · ' + entry.error : '') + (entry.note ? ' · ' + entry.note : '')),
                openEntry === entry.id ? React.createElement('pre', { style: S.pre },
                  (entry.stderr ? '[stderr]\n' + entry.stderr + '\n' : '') + (entry.stdout ? '[stdout]\n' + entry.stdout : '')) : null))
              : React.createElement('div', { style: S.muted }, t('historyEmpty')))
            : null))
    }

    // The React section needs the plugin ctx for guarded service lookup.
    let componentCtx = null

    // --- registration --------------------------------------------------------
    function apply(ctx) {
      componentCtx = ctx
      // One tab inside the core "Plugins" settings page (no Settings nav row).
      ctx.slots.inject('settings.localPlugins.tab', () => ctx.slots.register({
        name: 'settings.localPlugins.tab',
        id: 'notify-hub',
        order: 40,
        label: () => t('nav'),
      }, NotifyHubSection))
      if (typeof ctx.effect === 'function') ctx.effect(() => startHeartbeat())
      else startHeartbeat()
    }

    if (typeof window !== 'undefined' && window.__DSH_TEST__) {
      window.__dshNotifyHubTest = { normalizeRule, validateLocally, blankRule, validateEmailLocally, normalizeEmail, defaultEmail, EMAIL_PROVIDERS, API, SETTINGS_NS, startHeartbeat, envToRows, envFromRows }
    }

    return { apply, inject: ['slots'] }
      },
      "session-time-bucket": (require) => {
    const NS = 'session-time-bucket'
    const STORE_KEY = 'dsh.sessionTimeBucket.v1'
    const CORE_VIEW_KEY = 'dsh.workspace.view.v5'
    const BUCKET_ORDER = ['today', 'yesterday', 'last7', 'last30', 'older']
    const DAY_MS = 86400000

    // --- locale ---------------------------------------------------------------
    const zhDict = {
      'bucket.today': '今天',
      'bucket.yesterday': '昨天',
      'bucket.last7': '前7天',
      'bucket.last30': '前30天',
      'bucket.older': '更早',
      'ungrouped': '未分组',
      'session.new': '新会话',
      'session.untitled': '未命名',
      'rel.now': '刚刚',
      'rel.minute': '{n}分钟前',
      'rel.hour': '{n}小时前',
      'rel.day': '{n}天前',
      'rel.month': '{n}个月前',
      'rel.year': '{n}年前',
    }
    const enDict = {
      'bucket.today': 'Today',
      'bucket.yesterday': 'Yesterday',
      'bucket.last7': 'Last 7 days',
      'bucket.last30': 'Last 30 days',
      'bucket.older': 'Older',
      'ungrouped': 'Ungrouped',
      'session.new': 'New Session',
      'session.untitled': 'Untitled',
      'rel.now': 'just now',
      'rel.minute': '{n}m ago',
      'rel.hour': '{n}h ago',
      'rel.day': '{n}d ago',
      'rel.month': '{n}mo ago',
      'rel.year': '{n}y ago',
    }

    var __locale = null
    function localeLang() {
      if (typeof navigator === 'undefined') return 'zh'
      for (const tag of (navigator.languages || []).concat([navigator.language])) {
        const primary = String(tag || '').toLowerCase().split('-')[0]
        if (primary === 'zh' || primary === 'en') return primary
      }
      return 'zh'
    }
    function __t(key, params) {
      let text = key
      if (__locale && typeof __locale.t === 'function') {
        try {
          const localized = __locale.t(NS, key)
          if (localized != null && String(localized) !== key) text = String(localized)
        } catch { /* fall through */ }
      }
      if (text === key) {
        const dict = localeLang() === 'en' ? enDict : zhDict
        if (Object.prototype.hasOwnProperty.call(dict, key)) text = dict[key]
      }
      if (params) {
        for (const name of Object.keys(params)) text = text.split('{' + name + '}').join(String(params[name]))
      }
      return text
    }

    // --- services -------------------------------------------------------------
    var __ctx = null
    var __scope = null
    var __sessions = null
    var __workspaces = null
    var __servicesOk = false
    var __subscribed = false

    function __readService(scope, name) {
      if (!scope) return null
      try { if (typeof scope.get === 'function') { const viaGet = scope.get(name); if (viaGet) return viaGet } } catch { /* */ }
      try { if (scope[name]) return scope[name] } catch { /* */ }
      return null
    }
    function __lookup(name) {
      for (const scope of [__scope, __ctx]) { const found = __readService(scope, name); if (found) return found }
      return null
    }
    function refreshServiceStatus() {
      const sessions = __sessions || __lookup('sessions')
      if (sessions) __sessions = sessions
      const workspaces = __workspaces || __lookup('workspaces')
      if (workspaces) __workspaces = workspaces
      __servicesOk = !!(
        __sessions && __sessions.list && typeof __sessions.list.getSnapshot === 'function'
        && __workspaces && __workspaces.list && typeof __workspaces.list.getSnapshot === 'function'
      )
      if (__servicesOk) ensureSubscriptions()
      return __servicesOk
    }
    function ensureSubscriptions() {
      if (__subscribed || !__servicesOk) return
      try {
        if (__sessions.list && typeof __sessions.list.subscribe === 'function') __sessions.list.subscribe(() => { scheduleReconcile() })
        if (__workspaces.list && typeof __workspaces.list.subscribe === 'function') __workspaces.list.subscribe(() => { scheduleReconcile() })
        __subscribed = true
      } catch { /* best-effort */ }
    }

    // --- persistence (folded buckets only) ------------------------------------
    /** localStorage access that also works inside the Node test harness
     *  (which stubs window.localStorage but has no global localStorage). */
    function getStorage() {
      try {
        // Prefer the injected window (the browser and the Node harness see the
        // same store there). Node 24+ also exposes a global localStorage, which
        // would shadow the harness stub and silently read an empty store.
        if (typeof window !== 'undefined' && window.localStorage) return window.localStorage
        if (typeof localStorage !== 'undefined') return localStorage
      } catch { /* */ }
      return null
    }
    function readStore() {
      const storage = getStorage()
      try {
        const raw = storage && storage.getItem(STORE_KEY)
        if (raw) {
          const parsed = JSON.parse(raw)
          return {
            folded: Array.isArray(parsed.folded) ? parsed.folded.filter((k) => BUCKET_ORDER.indexOf(k) >= 0) : [],
          }
        }
      } catch { /* storage unavailable */ }
      return { folded: [] }
    }
    function writeStore(state) {
      const storage = getStorage()
      try {
        if (storage) storage.setItem(STORE_KEY, JSON.stringify({
          folded: Array.isArray(state.folded) ? state.folded.filter((k) => BUCKET_ORDER.indexOf(k) >= 0) : [],
        }))
      } catch { /* never break the UI over persistence */ }
    }
    function normalizeFolded(list) {
      return BUCKET_ORDER.filter((key) => Array.isArray(list) && list.indexOf(key) >= 0)
    }
    /** Explicit legacy localStorage value, or null when absent/malformed. */
    function readLegacyFolded() {
      const storage = getStorage()
      try {
        const raw = storage && storage.getItem(STORE_KEY)
        if (!raw) return null
        const parsed = JSON.parse(raw)
        if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.folded)) return null
        return normalizeFolded(parsed.folded)
      } catch { return null }
    }
    function applyFolded(list) {
      __store.folded = normalizeFolded(list)
      try { reconcile() } catch { /* DOM may not be ready yet */ }
    }

    var __store = readStore()
    // The profile settings record (session-time-bucket.folded) is the source of
    // truth once reachable. localStorage 'dsh.sessionTimeBucket.v1' is only a
    // one-shot legacy import source; the core view store 'dsh.workspace.view.v5'
    // is read-only here and is never written or imported.
    var __prefRevision = undefined
    var __prefLoading = null
    // Last server-confirmed snapshot; optimistic display is rolled back here.
    var __confirmedFolded = []
    var __confirmEpoch = 0
    var __describeSeq = 0
    var __pendingFoldedWrites = 0
    var __foldedWriteTail = Promise.resolve()
    function __prefSettings() { return __lookup('remote.settings') }
    function unwrapPref(response) {
      if (response && typeof response === 'object' && 'ok' in response) {
        if (response.ok !== true) {
          const err = response.error || {}
          throw new Error(String(err.message || err.code || 'settings-request-failed'))
        }
        return Object.prototype.hasOwnProperty.call(response, 'value') ? response.value : response
      }
      return response
    }
    function __finishFoldedDisplay() {
      if (__pendingFoldedWrites === 0) applyFolded(__confirmedFolded)
    }
    /** Legacy import is serialized with user writes and skipped when a newer
     * confirmation or a later describe/reconnect superseded its baseline. */
    function __enqueueFoldedImport(settings, legacy, seq, epoch, baseRevision, storage) {
      const task = __foldedWriteTail.then(() => {
        if (seq !== __describeSeq || epoch !== __confirmEpoch) return false
        if (typeof __prefRevision !== 'string' || __prefRevision !== baseRevision) return false
        if (__pendingFoldedWrites > 0) return false
        return Promise.resolve()
          .then(() => settings.importOnce(NS, { folded: legacy }, __prefRevision))
          .then((imported) => {
            const result = unwrapPref(imported)
            // A newer confirmation landed while importOnce was in flight: keep it.
            if (__prefRevision !== baseRevision) return false
            if (result && typeof result.revision === 'string') __prefRevision = result.revision
            const effective = result && result.settings && Array.isArray(result.settings.folded) ? normalizeFolded(result.settings.folded) : null
            if (effective) {
              __confirmedFolded = effective.slice()
              if (__pendingFoldedWrites === 0) applyFolded(effective)
            }
            __confirmEpoch += 1
            const store = storage || getStorage()
            try { if (store && typeof store.removeItem === 'function') store.removeItem(STORE_KEY) } catch { /* guarded */ }
            return true
          })
          .catch(() => { /* keep the stored/default value; never resurrect legacy */ return false })
      })
      __foldedWriteTail = task.catch(() => false)
      return task
    }
    function loadFoldedPreference() {
      const settings = __prefSettings()
      if (!settings || typeof settings.describe !== 'function') return Promise.resolve(false)
      const legacy = readLegacyFolded()
      const storage = getStorage()
      const seq = ++__describeSeq
      const epoch = __confirmEpoch
      const operation = Promise.resolve()
        .then(() => settings.describe())
        .then((response) => {
          // A newer describe request, a reconnect invalidation, or a confirmed
          // write makes this snapshot stale; never let it roll state backwards.
          if (seq !== __describeSeq || epoch !== __confirmEpoch) return false
          const view = unwrapPref(response)
          const rows = view && Array.isArray(view.namespaces) ? view.namespaces : []
          const row = rows.find((entry) => entry && entry.ns === NS)
          const rowRevision = row && typeof row.revision === 'string' ? row.revision : null
          if (rowRevision !== null) __prefRevision = rowRevision
          const stored = row && row.value && Array.isArray(row.value.folded) ? normalizeFolded(row.value.folded) : null
          if (stored) {
            __confirmedFolded = stored.slice()
            if (__pendingFoldedWrites === 0) applyFolded(stored)
          }
          if (legacy === null || typeof settings.importOnce !== 'function' || rowRevision === null) return true
          // First contact only: fill missing folded preference from the legacy
          // copy. importOnce keeps a ledger, so a reset value never revives.
          return __enqueueFoldedImport(settings, legacy, seq, epoch, __prefRevision, storage)
        })
        .catch(() => false)
        .then((result) => {
          if (__prefLoading === operation) __prefLoading = null
          return result
        })
      __prefLoading = operation
      return operation
    }
    function isBucketFolded(key) { return Array.isArray(__store.folded) && __store.folded.indexOf(key) >= 0 }
    /** One serialized settings write. The desired folded list is derived from the
     * last confirmed snapshot when this turn runs, with the revision acknowledged
     * by the previous turn — never a fresh re-read and never a silent replay. */
    function __commitFoldedWrite(settings, key, folded) {
      if (typeof __prefRevision !== 'string') {
        __pendingFoldedWrites -= 1
        __finishFoldedDisplay()
        return Promise.resolve(false)
      }
      const baseRevision = __prefRevision
      const set = new Set(__confirmedFolded)
      if (folded) set.add(key); else set.delete(key)
      const next = BUCKET_ORDER.filter((k) => set.has(k))
      return Promise.resolve()
        .then(() => settings.update(NS, { folded: next }, __prefRevision))
        .then((response) => {
          const result = unwrapPref(response)
          if (__prefRevision === baseRevision) {
            if (result && typeof result.revision === 'string') __prefRevision = result.revision
            const effective = result && result.settings && Array.isArray(result.settings.folded) ? normalizeFolded(result.settings.folded) : normalizeFolded(next)
            __confirmedFolded = effective.slice()
            __confirmEpoch += 1
          } else if (result && typeof result.revision === 'string' && result.revision === __prefRevision) {
            // The same revision was already adopted (e.g. by a describe).
          }
          // Otherwise a newer confirmation landed while this write was in flight;
          // keep the newer confirmed snapshot/revision.
          __pendingFoldedWrites -= 1
          __finishFoldedDisplay()
          return true
        })
        .catch(() => {
          __pendingFoldedWrites -= 1
          __finishFoldedDisplay()
          return false
        })
    }
    function setBucketFolded(key, folded) {
      const settings = __prefSettings()
      if (settings && typeof settings.update === 'function') {
        __pendingFoldedWrites += 1
        const set = new Set(normalizeFolded(__store.folded))
        if (folded) set.add(key); else set.delete(key)
        __store.folded = BUCKET_ORDER.filter((k) => set.has(k))
        try { reconcile() } catch { /* DOM may not be ready yet */ }
        const turn = __foldedWriteTail.then(() => __commitFoldedWrite(settings, key, folded))
        __foldedWriteTail = turn.catch(() => false)
        return turn
      }
      const previous = Array.isArray(__store.folded) ? __store.folded.slice() : []
      const set = new Set(previous)
      if (folded) set.add(key); else set.delete(key)
      __store.folded = BUCKET_ORDER.filter((k) => set.has(k))
      reconcile()
      writeStore(__store)
    }

    // --- core view follower ---------------------------------------------------
    /** Read the workspace browser viewing store the core persists on every change. */
    function readCoreView() {
      const storage = getStorage()
      try {
        const raw = storage && storage.getItem(CORE_VIEW_KEY)
        if (!raw) return null
        const parsed = JSON.parse(raw)
        return { groupBy: parsed.groupBy, orderBy: parsed.orderBy }
      } catch { return null }
    }
    /** True only while the core is in 单列表 (flat) + 最近更新 (updated) mode. */
    function isFlatUpdatedView() {
      const view = readCoreView()
      return !!view && view.groupBy === 'flat' && view.orderBy === 'updated'
    }

    // --- pure bucketing / projection (exposed for the logic harness) ----------
    function startOfLocalDay(ms) {
      const d = new Date(ms)
      return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
    }
    function bucketKeyOf(updatedAtMs, nowMs) {
      const startToday = startOfLocalDay(nowMs)
      if (updatedAtMs >= startToday) return 'today'
      if (updatedAtMs >= startToday - DAY_MS) return 'yesterday'
      if (updatedAtMs >= startToday - 7 * DAY_MS) return 'last7'
      if (updatedAtMs >= startToday - 30 * DAY_MS) return 'last30'
      return 'older'
    }
    /** Bucketing time for a row. The core reuses a workspace's still-blank
     *  session for 新会话 (connectWorkspace) and keeps its old updatedAt, so a
     *  freshly opened New Session row can surface under 昨天/前7天. The only
     *  blank row the list shows is the current one (sessionVisible), so pin
     *  blank && current rows to now: the session you are editing right now
     *  always lands in 今天 and newest-first inside it. Everything else keeps
     *  its real updatedAt. */
    function bucketTimeOf(row, nowMs) {
      const ref = typeof nowMs === 'number' ? nowMs : Date.now()
      if (row && row.blank === true && row.current === true) return ref
      return row && typeof row.updatedAt === 'number' ? row.updatedAt : 0
    }
    function workspaceTitleBySession(items) {
      const map = {}
      for (const item of items || []) {
        const title = item && (item.title || '')
        for (const id of (item.sessionIds || [])) if (map[id] === undefined) map[id] = title
      }
      return map
    }
    /** Core-equivalent visibility (tree.ts sessionVisible): ordinary sessions
     *  only, no subagent lineage, no archived ids, blank only when current. */
    function collectRows(list, archived, titleBySession) {
      const archivedSet = new Set(archived || [])
      const rows = []
      const byId = (list && list.byId) || {}
      const current = list && list.current
      for (const id of Object.keys(byId)) {
        const s = byId[id]
        if (!s) continue
        if (s.origin === 'subagent') continue
        if (archivedSet.has(id)) continue
        if (s.blank === true && id !== current) continue
        rows.push({
          id,
          title: s.blank === true ? '' : String(s.displayTitle || s.title || ''),
          // Core >= 0.2.0-rc.2 renders t('session.untitled') for a session whose
          // stored title is missing or blank (lib/client.js displayTitle:
          // node.title || t('session.untitled')), while the snapshot displayTitle
          // still falls back to the workspace directory name. The flag — not the
          // display text — is what the DOM matcher must trust.
          untitled: s.blank === true ? false : !(typeof s.title === 'string' && s.title.trim() !== ''),
          blank: s.blank === true,
          current: id === current,
          running: s.running === true,
          completed: s.completed === true,
          updatedAt: typeof s.updatedAt === 'number' ? s.updatedAt : 0,
          wsTitle: titleBySession[id],
        })
      }
      return rows
    }
    /** Newest-first order — the order the core renders in flat + updated
     *  (deriveFlat sorts byRecency before persisting the account order). */
    function sortRowsByRecency(rows) {
      return (rows || []).slice().sort((a, b) =>
        (b.updatedAt !== a.updatedAt ? b.updatedAt - a.updatedAt : (a.id < b.id ? -1 : (a.id > b.id ? 1 : 0))))
    }
    function rowTitle(row, showWorkspace, ungroupedLabel) {
      if (row.blank) return ''
      if (!showWorkspace) return row.title
      return '[' + (row.wsTitle ? row.wsTitle : ungroupedLabel) + '] ' + row.title
    }
    /** The [工作区] / [未分组] prefix injected before the official title span.
     *  Blank rows (the provisional 新会话 row) carry no prefix. */
    function wsPrefixText(row, ungroupedLabel) {
      if (!row || row.blank) return ''
      return '[' + (row.wsTitle ? row.wsTitle : ungroupedLabel) + '] '
    }
    /** The text the CORE actually renders for a row: the localized New Session
     *  label for the provisional blank row, the localized Untitled label when
     *  the session has no stored title, the session title otherwise. Matching
     *  against the core's own wording — not against the snapshot displayTitle —
     *  is what keeps render order and snapshot order aligned. */
    function visibleRowTitle(row, blankLabel, untitledLabel) {
      if (!row) return ''
      if (row.blank) return blankLabel
      if (row.untitled === true) return untitledLabel || row.title || ''
      return row.title
    }
    /** Align DOM row titles (read in render order) with known sessions.
     *  `rows` must be recency-sorted (core render order); titles are matched
     *  in order, so duplicated titles map newest-DOM-row -> newest session.
     *  `blankLabel` is the localized New Session row title and `untitledLabel`
     *  the localized Untitled row title (both as the core renders them). */
    function matchRowTitles(domTitles, rows, blankLabel, untitledLabel) {
      const used = new Set()
      const out = []
      for (const t of domTitles || []) {
        let hit = null
        for (const r of rows || []) {
          if (used.has(r.id)) continue
          if (visibleRowTitle(r, blankLabel, untitledLabel) === t) { hit = r; break }
        }
        if (hit) used.add(hit.id)
        out.push(hit)
      }
      return out
    }
    /** Contiguous bucket runs over the render-order row keys. A missing key
     *  (unmapped row) does NOT end the current run: it contributes no header of
     *  its own, and the run it interrupts keeps collapsing into one header.
     *  Ending the run here used to fork one header per fragment, so an unmapped
     *  row in the middle of a bucket rendered that bucket label twice in a row.
     *  Rows are never reordered and a run always counts its mapped rows only. */
    function planBuckets(keys) {
      const runs = []
      let cur = null
      for (let i = 0; i < (keys ? keys.length : 0); i++) {
        const key = keys[i]
        if (!key) continue
        if (cur && cur.key === key) { cur.count++; continue }
        cur = { key, count: 1, index: i }
        runs.push(cur)
      }
      return runs
    }
    /** Canonical bucket derivation: BUCKET_ORDER, newest-first inside each
     *  bucket. The sorted layout path re-sequences official wrappers into
     *  exactly this order. */
    function deriveBuckets(rows, nowMs) {
      const buckets = {}
      for (const key of BUCKET_ORDER) buckets[key] = []
      for (const row of rows || []) buckets[bucketKeyOf(bucketTimeOf(row, nowMs), nowMs)].push(row)
      const out = []
      for (const key of BUCKET_ORDER) {
        const list = buckets[key]
        if (list.length === 0) continue
        list.sort((a, b) => {
          const at = bucketTimeOf(a, nowMs)
          const bt = bucketTimeOf(b, nowMs)
          return (bt !== at ? bt - at : (a.id < b.id ? -1 : (a.id > b.id ? 1 : 0)))
        })
        out.push({ key, rows: list })
      }
      return out
    }
    function relativeLabel(ms, nowMs, resolve) {
      const ref = typeof nowMs === 'number' ? nowMs : Date.now()
      const diff = Math.max(0, ref - ms)
      const MIN = 60000
      const HOUR = 3600000
      const interpolate = (key, n) => String(resolve(key) || key).replace('{n}', String(n))
      if (diff < MIN) return interpolate('rel.now', 0)
      if (diff < HOUR) return interpolate('rel.minute', Math.floor(diff / MIN))
      if (diff < DAY_MS) return interpolate('rel.hour', Math.floor(diff / HOUR))
      if (diff < 30 * DAY_MS) return interpolate('rel.day', Math.max(1, Math.floor(diff / DAY_MS)))
      if (diff < 365 * DAY_MS) return interpolate('rel.month', Math.max(1, Math.floor(diff / (30 * DAY_MS))))
      return interpolate('rel.year', Math.max(1, Math.floor(diff / (365 * DAY_MS))))
    }

    // --- DOM helpers ----------------------------------------------------------
    function el(tag, attrs, children) {
      const node = document.createElement(tag)
      if (attrs) {
        for (const key of Object.keys(attrs)) {
          const value = attrs[key]
          if (value == null) continue
          if (key === 'style' && typeof value === 'object') { for (const prop of Object.keys(value)) node.style[prop] = value[prop] }
          else if (key === 'class') { node.className = value }
          else if (key === 'text') { node.textContent = value }
          else if (key === 'html') { node.innerHTML = value }
          else if (key.startsWith('data-')) { node.setAttribute(key, value) }
          else { node.setAttribute(key, value) }
        }
      }
      for (const child of children || []) {
        if (child == null) continue
        node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child)
      }
      return node
    }

    // Core ic_ds_triangle_right_fill_14: solid triangle pointing right;
    // the core rotates it 90° for the open (expanded) state.
    const TRIANGLE_SVG = '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="M4.25 2.82782L4.25 11.1722C4.25 11.6622 4.84243 11.9076 5.18891 11.5611L9.36109 7.38891C9.57588 7.17412 9.57588 6.82588 9.36109 6.61109L5.18891 2.43891C4.84243 2.09243 4.25 2.33782 4.25 2.82782Z" fill="currentColor"/></svg>'

    // --- anchors --------------------------------------------------------------
    function findViewButton() {
      const candidates = document.querySelectorAll('button')
      for (let i = 0; i < candidates.length; i++) {
        const label = String(candidates[i].getAttribute('aria-label') || '').trim()
        if (label === '视图选项' || label === 'View options') return candidates[i]
      }
      return null
    }
    function locateCore() {
      try {
        const viewButton = findViewButton()
        if (!viewButton) return null
        const headerActions = viewButton.closest('[class*="headerActions"]') || viewButton.parentElement
        const header = headerActions && (headerActions.closest('[class*="sectionHeader"]') || headerActions.parentElement)
        if (!header) return null
        const root = header.parentElement
        if (!root) return null
        const listArea = root.querySelector('[class*="listArea"]')
        const rail = !!root.className && String(root.className).indexOf('rail') >= 0
        return { header, root, listArea, rail }
      } catch { return null }
    }
    /** Search expansion swaps the flat list for the search tree inside listArea:
     *  never enhance while a search is active. */
    function isSearchActive(root) {
      if (!root) return false
      try {
        if (root.querySelector('[class*="searchExpanded"]')) return true
        if (root.querySelector('[class*="searchTree"]')) return true
      } catch { /* */ }
      return false
    }
    /**
     * The official flat session list element (tree role + flatList class).
     * No fallback: the workspace-grouped tree also contains sessionRow
     * descendants, and matching it would make the plugin fight the core's
     * own grouping during a view switch.
     */
    function findFlatTree(core) {
      if (!core || !core.root) return null
      try {
        const direct = core.root.querySelector('[class*="flatList"][role="tree"]')
        if (direct) return direct
      } catch { /* */ }
      return null
    }
    /**
     * Official session rows inside the flat tree, in render order.
     * The live DOM nests every row under a React wrapper span (the hover-card
     * anchor), so rows are located via role/class descendants rather than
     * tree children; `wrapper` is the tree's direct child we anchor headers
     * against, and `el` is the row itself.
     */
    function readDomRows(tree) {
      const out = []
      try {
        const rows = tree.querySelectorAll('[role="treeitem"]')
        for (const child of rows) {
          if (String(child.className || '').indexOf('sessionRow') < 0) continue
          const titleEl = child.querySelector('[class*="title"]')
          if (!titleEl) continue
          const slotEl = child.querySelector('[class*="slot"]')
          out.push({
            el: child,
            wrapper: child.parentElement,
            titleEl,
            hasSlot: !!slotEl,
            titleText: String(titleEl.textContent || '').replace(/\s+/g, ' ').trim(),
          })
        }
      } catch { /* */ }
      return out
    }

    // --- enhancement state ----------------------------------------------------
    var __mode = false
    var __core = null
    var __mapped = new Map()      // official row element -> { row, titleEl, wrapper } (mapped session)
    var __headers = new Map()     // run identity (key#n) -> injected header element
    var __observer = null
    var __observerRoot = null
    var __pending = false
    var __watch = null
    var __dragging = false        // a core row drag is in flight: never reorder mid-drag
    var __exitOrder = null        // official children order snapshot, restored on exit
    var __snapTree = null         // the tree __exitOrder belongs to

    function detachObserver() {
      if (__observer) { try { __observer.disconnect() } catch { /* */ } __observer = null }
      __observerRoot = null
    }
    function ensureObserver(core) {
      if (!core || !core.root) return
      if (__observer && __observerRoot === core.root) return
      detachObserver()
      try {
        if (typeof MutationObserver === 'undefined') return
        __observer = new MutationObserver(() => { scheduleReconcile() })
        // childList + subtree: rows/menus/dialogs created or moved by React.
        // characterData: title renames and time-label refresh.
        // attributes off on purpose: our fold/display style writes would loop.
        __observer.observe(core.root, { childList: true, subtree: true, characterData: true })
        __observerRoot = core.root
      } catch { /* */ }
    }
    /** Debounce to the microtask after the mutation batch; idempotent. */
    function scheduleReconcile() {
      if (__pending) return
      __pending = true
      try {
        if (typeof queueMicrotask === 'function') queueMicrotask(flushScheduledReconcile)
        else setTimeout(flushScheduledReconcile, 0)
      } catch { __pending = false }
    }
    function flushScheduledReconcile() {
      __pending = false
      try { reconcile() } catch { /* never crash the core UI */ }
    }

    // --- injected nodes -------------------------------------------------------
    // Group header (styled per the core project row: 34px, triangle in a
    // 16x20 slot, gap 6, padding 0 8px) — the one piece with no core
    // equivalent, since the core has no time-bucket concept.
    function makeGroupHeader(key, identity) {
      const folded = isBucketFolded(key)
      const head = el('button', {
        type: 'button',
        'data-dsh-time-bucket-group': identity,
        'aria-expanded': folded ? 'false' : 'true',
        style: {
          display: 'flex', alignItems: 'center', gap: 6, width: '100%', margin: '2px 0 6px',
          padding: '7px 8px', border: 'none', background: 'transparent', borderRadius: 8,
          cursor: 'pointer', textAlign: 'left', fontSize: '14px', lineHeight: '20px',
          color: 'var(--dsw-alias-label-secondary, #b0b0b4)', boxSizing: 'border-box',
        },
      })
      const chevron = el('span', {
        html: TRIANGLE_SVG,
        style: { flex: 'none', width: 16, height: 20, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: 'var(--dsw-alias-label-quaternary, rgba(138,138,142,.7))', transition: 'transform 150ms ease' },
      })
      chevron.style.transform = folded ? 'rotate(0deg)' : 'rotate(90deg)'
      head.appendChild(chevron)
      head.appendChild(el('span', {
        'data-dsh-time-bucket-headlabel': '1',
        text: __t('bucket.' + key),
        style: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 600 },
      }))
      head.appendChild(el('span', {
        'data-dsh-time-bucket-headcount': '1',
        text: '',
        style: { flex: 'none', color: 'var(--dsw-alias-label-quaternary, rgba(138,138,142,.7))' },
      }))
      head.addEventListener('click', () => { setBucketFolded(key, !isBucketFolded(key)) })
      head.addEventListener('mouseenter', () => { head.style.background = 'var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,.14))' })
      head.addEventListener('mouseleave', () => { head.style.background = 'transparent' })
      return head
    }
    /** Idempotent presentation refresh: aria-expanded, chevron rotation,
     *  label and count — every write is compare-first (observer no-op). */
    function refreshHeader(header, key, count) {
      const folded = isBucketFolded(key)
      try { header.setAttribute('aria-expanded', folded ? 'false' : 'true') } catch { /* */ }
      try {
        const chevron = header.firstElementChild && header.querySelector('svg') ? header.firstElementChild : null
        if (chevron) {
          const want = folded ? 'rotate(0deg)' : 'rotate(90deg)'
          if (chevron.style.transform !== want) chevron.style.transform = want
        }
      } catch { /* */ }
      try {
        const label = header.querySelector('[data-dsh-time-bucket-headlabel]')
        const text = __t('bucket.' + key)
        if (label && label.textContent !== text) label.textContent = text
      } catch { /* */ }
      try {
        const countEl = header.querySelector('[data-dsh-time-bucket-headcount]')
        const text = String(count)
        if (countEl && countEl.textContent !== text) countEl.textContent = text
      } catch { /* */ }
    }
    /**
     * Inject/refresh the [工作区] span directly before the official title.
     * Mirrors the core slot→title geometry: the 4px lead gap moves from the
     * title's margin to the prefix span, so the official layout is unchanged.
     */
    function ensureWsPrefix(domRow, row, ungroupedLabel) {
      const text = wsPrefixText(row, ungroupedLabel)
      const parent = domRow.titleEl.parentElement
      if (!parent) return
      let ws = null
      try { ws = parent.querySelector('[data-dsh-time-bucket-ws]') } catch { /* */ }
      if (!text) {
        if (ws) { try { ws.remove() } catch { /* */ } }
        try { domRow.titleEl.style.marginLeft = '' } catch { /* */ }
        return
      }
      if (!ws) {
        ws = el('span', {
          'data-dsh-time-bucket-ws': '1',
          style: {
            flex: 'none', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            maxWidth: '40%', fontSize: '12px', lineHeight: '20px',
            color: 'var(--dsw-alias-label-tertiary, #8a8a8e)',
          },
        })
        parent.insertBefore(ws, domRow.titleEl)
      }
      if (ws.textContent !== text) ws.textContent = text
      // Prefix must sit immediately before the title: when the core inserts
      // its own nodes (e.g. the status slot appearing on a running row) it
      // anchors them before the title, so re-assert our position (no-op when
      // already correct — MutationObserver idempotency).
      if (ws.nextElementSibling !== domRow.titleEl) {
        try { parent.insertBefore(ws, domRow.titleEl) } catch { /* */ }
      }
      // Official geometry: slot -> 4px -> prefix-title. The title owns the
      // 4px margin in the core; hand that gap to the prefix and zero the
      // title's, keeping total spacing identical (flat rows without a status
      // slot have zero lead gap in the core too).
      const wantGap = domRow.hasSlot ? '4px' : '0px'
      try { if (ws.style.marginLeft !== wantGap) ws.style.marginLeft = wantGap } catch { /* */ }
      try { if (domRow.titleEl.style.marginLeft !== '0px') domRow.titleEl.style.marginLeft = '0px' } catch { /* */ }
    }
    function removeWsPrefix(domRow) {
      try {
        const parent = domRow.titleEl && domRow.titleEl.parentElement
        let ws = parent && parent.querySelector('[data-dsh-time-bucket-ws]')
        if (ws) ws.remove()
        if (domRow.titleEl) domRow.titleEl.style.marginLeft = ''
      } catch { /* */ }
    }
    /** Remove every injected node and unfold every row (exit / search guard). */
    function clearEnhancements() {
      for (const [elm, info] of __mapped) {
        removeWsPrefix(info)
        try { elm.style.display = '' } catch { /* */ }
        try { if (info && info.wrapper) info.wrapper.style.display = '' } catch { /* */ }
      }
      __mapped = new Map()
      for (const header of __headers.values()) { try { header.remove() } catch { /* */ } }
      __headers = new Map()
    }

    // --- reconciliation -------------------------------------------------------
    /**
     * Decide whether our managed nodes (seq) already appear in order among the
     * tree's children. Foreign children (features owned by core/other plugins)
     * are ignored and returned so a rebuild can keep them after our rows.
     */
    function planTreeOrder(children, seq) {
      const seqSet = new Set(seq)
      const foreign = []
      let j = 0
      const list = children || []
      for (let i = 0; i < list.length; i++) {
        const child = list[i]
        if (j < seq.length && child === seq[j]) { j += 1; continue }
        if (!seqSet.has(child)) foreign.push(child)
      }
      return { orderChanged: j !== seq.length, foreign }
    }
    function reconcile() {
      if (!__mode || !__servicesOk) return
      // The watcher gates on the view store too, but reconcile also runs
      // from subscriptions/microtasks between ticks — re-check so a view
      // switch that just happened (flat tree unmounted, workspace tree
      // mounted) can never receive injections.
      if (!isFlatUpdatedView()) { exitMode(); return }
      const core = (__core && document.contains(__core.root)) ? __core : locateCore()
      if (!core || core.rail) { exitMode(); return }
      __core = core
      if (isSearchActive(core.root)) { clearEnhancements(); return }
      const tree = findFlatTree(core)
      if (!tree) { clearEnhancements(); return }
      ensureObserver(core)
      try {
        if (tree.__dshTbDragWired !== 1) {
          tree.__dshTbDragWired = 1
          tree.addEventListener('dragstart', () => { __dragging = true }, true)
          tree.addEventListener('dragend', () => { __dragging = false; scheduleReconcile() }, true)
        }
      } catch { /* */ }
      // Snapshot the official order once per tree mount so exit can restore
      // the core's own sequence (we re-sequence wrappers while active).
      if (__snapTree !== tree) {
        try { __exitOrder = Array.from(tree.children); __snapTree = tree } catch { __exitOrder = null }
      }

      const nowMs = Date.now()
      const listSnap = __sessions.list.getSnapshot()
      const wsSnap = __workspaces.list.getSnapshot()
      const rows = sortRowsByRecency(collectRows(
        listSnap,
        (wsSnap && wsSnap.archivedSessionIds) || [],
        workspaceTitleBySession((wsSnap && wsSnap.items) || []),
      ))
      const domRows = readDomRows(tree)
      const ungroupedLabel = __t('ungrouped')

      // Row identity: render order == core recency order; titles confirm it.
      // Duplicated titles map sequentially (newest DOM row -> newest session).
      const mapped = matchRowTitles(
        domRows.map((d) => d.titleText), rows, __t('session.new'), __t('session.untitled'),
      )

      // Detach enhancements from rows that went away / unmapped, then apply.
      const old = __mapped
      __mapped = new Map()
      for (let i = 0; i < domRows.length; i++) {
        const domRow = domRows[i]
        const row = mapped[i]
        if (!row) {
          if (old.has(domRow.el)) {
            removeWsPrefix(domRow)
            try { domRow.el.style.display = '' } catch { /* */ }
            try { if (domRow.wrapper) domRow.wrapper.style.display = '' } catch { /* */ }
          }
          continue
        }
        __mapped.set(domRow.el, { row, titleEl: domRow.titleEl, wrapper: domRow.wrapper })
        if (!old.has(domRow.el)) {
          try { domRow.el.style.display = '' } catch { /* */ }
          try { if (domRow.wrapper) domRow.wrapper.style.display = '' } catch { /* */ }
        }
        ensureWsPrefix(domRow, row, ungroupedLabel)
      }
      for (const [elm, info] of old) {
        if (!__mapped.has(elm)) {
          removeWsPrefix(info)
          try { elm.style.display = '' } catch { /* */ }
          try { if (info && info.wrapper) info.wrapper.style.display = '' } catch { /* */ }
        }
      }

      // Buckets in canonical order, newest-first INSIDE each bucket (the
      // v2 guarantee). The core's "最近更新" order is an activity-promotion +
      // persisted account order — it only lifts sessions whose updatedAt
      // grew and otherwise keeps historical/manual order, so older rows can
      // legitimately sit above newer ones. React never validates DOM order
      // against its vdom (it moves nodes only when ITS order changes), so
      // re-sequencing the official wrappers is stable; the observer
      // reconciles after any core-driven move.
      const mappedRows = domRows.map((d, i) => mapped[i]).filter(Boolean)
      const allMapped = domRows.length > 0 && mappedRows.length === domRows.length
      const liveIdentities = new Set()
      const collectStale = () => {
        for (const [identity, header] of __headers) {
          if (!liveIdentities.has(identity)) { try { header.remove() } catch { /* */ } __headers.delete(identity) }
        }
      }
      if (allMapped) {
        // Sorted layout: [header, wrappers...] per bucket, all children
        // re-appended when the live sequence diverges.
        const wrapperOf = new Map()
        for (let i = 0; i < domRows.length; i++) {
          if (mapped[i]) wrapperOf.set(mapped[i].id, domRows[i].wrapper || domRows[i].el)
        }
        const seq = []
        for (const bucket of deriveBuckets(mappedRows, nowMs)) {
          const identity = bucket.key + '#1'
          liveIdentities.add(identity)
          let header = __headers.get(identity)
          if (!header) {
            header = makeGroupHeader(bucket.key, identity)
            __headers.set(identity, header)
          }
          refreshHeader(header, bucket.key, bucket.rows.length)
          seq.push(header)
          for (const row of bucket.rows) {
            const node = wrapperOf.get(row.id)
            if (node) seq.push(node)
          }
        }
        collectStale()
        if (!__dragging) {
          // The tree may carry foreign children (core/other-plugin tails, drag
          // sentinels). Only our nodes have to appear in `seq` order; requiring
          // an exact child list made an extra foreign node look like a change on
          // every pass, re-appending all rows forever (mutation loop / UI hang).
          let plan = { orderChanged: true, foreign: [] }
          try { plan = planTreeOrder(tree.children, seq) } catch { /* rebuild below */ }
          if (plan.orderChanged) {
            for (const node of seq) { try { tree.appendChild(node) } catch { /* */ } }
            // Keep foreign nodes after our rows, in their previous relative order.
            for (const node of plan.foreign) { try { tree.appendChild(node) } catch { /* */ } }
          }
        }
      } else {
        // Partial mapping fallback: keep render order, anchor headers above
        // the first row of each contiguous run. An unmapped row is a gap, not
        // a boundary (planBuckets), so a bucket that a gap splits keeps ONE
        // header; occurrence identities still keep two genuine runs apart.
        const keys = []
        for (let i = 0; i < domRows.length; i++) {
          const r = mapped[i]
          keys.push(r ? bucketKeyOf(bucketTimeOf(r, nowMs), nowMs) : null)
        }
        const runs = planBuckets(keys)
        const keyOccurrence = {}
        for (const run of runs) {
          const occ = (keyOccurrence[run.key] = (keyOccurrence[run.key] || 0) + 1)
          const identity = run.key + '#' + occ
          liveIdentities.add(identity)
          const anchor = domRows[run.index].wrapper || domRows[run.index].el
          let header = __headers.get(identity)
          if (!header) {
            header = makeGroupHeader(run.key, identity)
            __headers.set(identity, header)
          }
          let attached = false
          try { attached = header.parentElement !== null } catch { /* */ }
          if (!attached) {
            try { tree.insertBefore(header, anchor) } catch { /* */ }
          } else if (header.nextElementSibling !== anchor) {
            try { tree.insertBefore(header, anchor) } catch { /* */ }
          }
          refreshHeader(header, run.key, run.count)
        }
        collectStale()
      }

      // Fold: collapse every mapped row whose bucket is folded. The wrapper
      // is the tree's direct child, so hiding it (and the row) removes the
      // item from layout entirely.
      for (let i = 0; i < domRows.length; i++) {
        const domRow = domRows[i]
        const row = mapped[i]
        let want = ''
        if (row) {
          const key = bucketKeyOf(bucketTimeOf(row, nowMs), nowMs)
          if (isBucketFolded(key)) want = 'none'
        }
        try { if (domRow.el.style.display !== want) domRow.el.style.display = want } catch { /* */ }
        try {
          if (domRow.wrapper && domRow.wrapper.style.display !== want) domRow.wrapper.style.display = want
        } catch { /* */ }
      }
    }

    // --- mode control ---------------------------------------------------------
    function enterMode() {
      if (__mode) return
      refreshServiceStatus()
      __mode = true
      reconcile()
    }
    function restoreCoreOrder() {
      const order = __exitOrder
      __exitOrder = null
      __snapTree = null
      if (!order || !__core) return
      try {
        const tree = findFlatTree(__core)
        if (!tree) return
        for (const node of order) {
          try { if (node && node.parentElement === tree) tree.appendChild(node) } catch { /* */ }
        }
      } catch { /* */ }
    }
    function exitMode() {
      if (!__mode) return
      __mode = false
      restoreCoreOrder()
      clearEnhancements()
      detachObserver()
      __core = null
    }

    // --- watcher --------------------------------------------------------------
    function tick() {
      try {
        if (!refreshServiceStatus()) return
        const core = locateCore()
        if (core && !core.rail && isFlatUpdatedView() && !isSearchActive(core.root)) {
          if (!__mode) enterMode()
          else reconcile()
          return
        }
        if (__mode) exitMode()
      } catch { /* watcher never crashes the UI */ }
    }

    // --- apply ----------------------------------------------------------------
    function adoptLocale(locale, ctx) {
      if (!locale) return
      __locale = locale
      try { if (typeof locale.register === 'function') ctx.effect(() => locale.register(NS, { zh: zhDict, en: enDict })) } catch { /* */ }
    }
    function apply(ctx) {
      __ctx = ctx
      refreshServiceStatus()
      if (!__sessions) ctx.inject(['sessions'], (sub) => { __scope = sub; __sessions = __readService(sub, 'sessions') || sub.sessions; refreshServiceStatus() })
      if (!__workspaces) ctx.inject(['workspaces'], (sub) => { __scope = sub; __workspaces = __readService(sub, 'workspaces') || sub.workspaces; refreshServiceStatus() })
      adoptLocale(ctx.get('locale'), ctx)
      if (!__locale) ctx.inject(['locale'], (sub) => { __scope = sub; adoptLocale(__readService(sub, 'locale') || sub.locale, ctx); tick() })
      ctx.on('locale/change', () => { tick() })
      ensureSubscriptions()
      loadFoldedPreference()
      try {
        if (typeof ctx.on === 'function') {
          ctx.on('connection/reset', () => {
            // Reconnect: invalidate in-flight describes/imports from the old
            // connection and re-read the authoritative stored preference.
            __describeSeq += 1
            __prefLoading = null
            loadFoldedPreference()
          })
        }
      } catch { /* event bus unavailable */ }
      if (!__watch) {
        __watch = window.setInterval(() => { tick() }, 1000)
        try { tick() } catch { /* DOM may not be ready yet */ }
      }
    }

    // Test-only hooks (window.__DSH_TEST__ is set by test/bundle.test.mjs only).
    if (typeof window !== 'undefined' && window.__DSH_TEST__) {
      window.__sessionTimeBucketTest = {
        bucketKeyOf, bucketTimeOf, startOfLocalDay, workspaceTitleBySession, collectRows,
        sortRowsByRecency, rowTitle, wsPrefixText, matchRowTitles, planBuckets,
        deriveBuckets, relativeLabel, readDomRows, findFlatTree, planTreeOrder,
        readCoreView, isFlatUpdatedView, loadFoldedPreference, readLegacyFolded, STORE_KEY, CORE_VIEW_KEY,
        BUCKET_ORDER, __t, zhDict, enDict,
        setBucketFolded,
        getFolded: () => __store.folded.slice(),
        bindScope(scope) { __scope = scope; __ctx = scope },
        getRevision: () => __prefRevision,
        reset() {
          __scope = null; __ctx = null; __sessions = null; __workspaces = null
          __servicesOk = false; __subscribed = false
          __mode = false; __core = null
          __mapped = new Map()
          __headers = new Map()
          __pending = false
          __dragging = false
          __exitOrder = null
          __snapTree = null
          __prefRevision = undefined
          __prefLoading = null
          __confirmedFolded = []
          __confirmEpoch = 0
          __describeSeq = 0
          __pendingFoldedWrites = 0
          __foldedWriteTail = Promise.resolve()
          __store = { folded: [] }
          detachObserver()
          if (__watch) { clearInterval(__watch); __watch = null }
        },
      }
    }

    return { apply, inject: ['slots'] }
      },
      "session-title-regenerate": (require) => {
    const React = require('react')
    const { useCallback, useEffect, useRef, useState } = React
    // --- self-owned controls (0.2.0 contract: no host client package imports) ---
    // The 0.2.0 module table refuses require() of a package that is not a boot
    // row ("runtime mirror of the bundle purity gate"). @deepseek-ai/dsh-client-ui-primitives
    // is not guaranteed to be a row on a 0.2.0 profile, so the primitives
    // import below is OPTIONAL: when it resolves (pre-0.2.0 installs) it wins,
    // otherwise the plugin renders with its own token-based controls mirroring
    // the host look (copied minimal from the primitives' 0.2.0 sources).
    var _uc_primitives = null
    try {
      _uc_primitives = require('@deepseek-ai/dsh-client-ui-primitives')
    } catch { _uc_primitives = null }

    /** Inline SVG icon factory (16x16 currentColor, host style). */
    function _ucIcon(pathD, size) {
      return React.createElement('svg', {
        width: size || 16, height: size || 16, viewBox: '0 0 16 16',
        fill: 'none', xmlns: 'http://www.w3.org/2000/svg',
        style: { flex: 'none', display: 'inline-block', verticalAlign: 'middle' },
        'aria-hidden': true,
      }, React.createElement('path', { d: pathD, fill: 'currentColor' }))
    }
    const uIconRefresh = (p) => _ucIcon('M7.92136 0.349152C10.3744 0.349234 12.5564 1.5052 13.9557 3.29894L15.1281 2.12759C15.3303 1.92546 15.6767 2.06943 15.6767 2.35538V5.53923C15.6766 5.71626 15.5329 5.85976 15.3559 5.86002H12.171C11.8854 5.8597 11.7426 5.51465 11.9443 5.31249L12.9641 4.29056C11.8237 2.74305 9.98908 1.74106 7.92136 1.74097C4.46436 1.74097 1.66233 4.543 1.66233 8C1.66233 11.457 4.46436 14.259 7.92136 14.259C11.3782 14.2589 14.1804 11.4569 14.1804 8H15.5722C15.5722 12.2251 12.1465 15.6507 7.92136 15.6508C3.69614 15.6508 0.270508 12.2252 0.270508 8C0.270508 3.77478 3.69614 0.349152 7.92136 0.349152Z', p && p.size)
    const uIconCheck = (p) => _ucIcon('M13.5 3.5L6.5 12.5L2.5 8', p && p.size)
    const uIconWarning = (p) => _ucIcon('M8 1.5L15 14H1L8 1.5ZM8 6V9.5M8 11.5V11.6', p && p.size)
    const uIconClose = (p) => _ucIcon('M4 4L12 12M12 4L4 12', p && p.size)
    const uIconCopy = (p) => _ucIcon('M5.5 5.5H12.5V12.5H5.5V5.5ZM3.5 10.5V3.5H10.5', p && p.size)
    const uIconFolderOpen = (p) => _ucIcon('M1.5 4H6L7.5 5.5H14.5V12.5H1.5V4ZM1.5 6.5V12.5L4 7.5H14.5', p && p.size)
    const uIconLoading = (p) => _ucIcon('M8 1.5V4M8 12V14.5M1.5 8H4M12 8H14.5M3.4 3.4L5.2 5.2M10.8 10.8L12.6 12.6M12.6 3.4L10.8 5.2M5.2 10.8L3.4 12.6', p && p.size)
    const uIconChevronDown = (p) => _ucIcon('M3 5.5L8 10.5L13 5.5', p && p.size)
    const uIconCheckCircle = (p) => _ucIcon('M8 1.5C11.59 1.5 14.5 4.41 14.5 8C14.5 11.59 11.59 14.5 8 14.5C4.41 14.5 1.5 11.59 1.5 8C1.5 4.41 4.41 1.5 8 1.5ZM5.5 8L7.2 9.7L10.5 6.5', p && p.size)
    const IconRefreshOutline16 = uIconRefresh
    const IconCheckOutline16 = uIconCheck
    const IconWarningOutline16 = uIconWarning
    const IconCloseOutline16 = uIconClose
    const IconCopyOutline16 = uIconCopy
    const IconFolderOpenOutline16 = uIconFolderOpen
    const IconLoadingOutline16 = uIconLoading
    const IconChevronDownOutline14 = uIconChevronDown
    const IconCheckCircleOutlineRegular = uIconCheckCircle

    /** Self-owned Toast: top-center banner mirroring the primitives surface. */
    function UcToast({ text, icon, tone, onDone, holdMs }) {
      const latestOnDone = React.useRef(onDone)
      React.useLayoutEffect(() => { latestOnDone.current = onDone }, [onDone])
      React.useEffect(() => {
        const timer = setTimeout(() => { try { latestOnDone.current() } catch { /* noop */ } }, (holdMs || 3000) + 1000)
        return () => { clearTimeout(timer) }
      }, [holdMs])
      const portal = (typeof document !== 'undefined' && typeof ReactDOM !== 'undefined' && ReactDOM.createPortal)
        ? ReactDOM.createPortal : null
      const el = React.createElement('div', {
        role: 'alert',
        style: {
          position: 'fixed', top: 40, left: '50%', zIndex: 1100, pointerEvents: 'none',
          display: 'flex', alignItems: 'center', gap: 10, width: 'max-content',
          maxWidth: 'min(640px, calc(100vw - 48px))', padding: '12px 16px',
          borderRadius: 'var(--dsw-radius-lg)',
          background: 'var(--dsw-alias-toast-bg)', color: 'var(--dsw-alias-toast-label)',
          fontSize: 14, lineHeight: '22px', boxShadow: 'var(--dsw-shadow-lv3)',
          transform: 'translateX(-50%)', opacity: 1,
        },
      }, [
        tone === 'success'
          ? React.createElement('span', { key: 'i', style: { display: 'grid', placeItems: 'center', flex: 'none', color: 'var(--dsw-alias-state-success-primary)' }, 'aria-hidden': true },
            React.createElement(IconCheckCircleOutlineRegular, { size: 16 }))
          : (icon !== undefined && icon !== null
            ? React.createElement('span', { key: 'i', style: { display: 'grid', placeItems: 'center', flex: 'none', color: 'var(--dsw-alias-state-warn-label)' }, 'aria-hidden': true }, icon)
            : null),
        React.createElement('span', { key: 't', style: { minWidth: 0 } }, text),
      ])
      return portal ? portal(el, document.body) : el
    }

    /** Self-owned Tooltip: hover bubble; children's handlers are chained. */
    function UcTooltip({ label, side, delayMs, children }) {
      const [pos, setPos] = React.useState(null)
      const anchor = React.useRef(null)
      const timer = React.useRef(null)
      const side_ = side || 'top'
      const show = () => {
        const el = anchor.current
        if (!el) return
        const r = el.getBoundingClientRect()
        let left = r.left + r.width / 2
        let top = r.top - 8
        if (side_ === 'bottom') top = r.bottom + 8
        setPos({ left, top })
      }
      const delayed = (fn) => {
        if (timer.current) clearTimeout(timer.current)
        timer.current = setTimeout(fn, delayMs || 0)
      }
      React.useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
      const child = React.Children.only(children)
      return React.createElement(React.Fragment, null, [
        React.cloneElement(child, {
          ref: (el) => { anchor.current = el; if (typeof child.ref === 'function') child.ref(el) },
          onMouseEnter: (e) => { if (child.props.onMouseEnter) child.props.onMouseEnter(e); delayed(show) },
          onMouseLeave: (e) => { if (child.props.onMouseLeave) child.props.onMouseLeave(e); if (timer.current) clearTimeout(timer.current); setPos(null) },
          onFocus: (e) => { if (child.props.onFocus) child.props.onFocus(e); delayed(show) },
          onBlur: (e) => { if (child.props.onBlur) child.props.onBlur(e); if (timer.current) clearTimeout(timer.current); setPos(null) },
        }),
        pos === null ? null : React.createElement('span', {
          role: 'tooltip',
          style: {
            position: 'fixed', left: pos.left, top: pos.top, zIndex: 1200,
            transform: side_ === 'bottom' ? 'translateX(-50%)' : 'translateX(-50%) translateY(-100%)',
            padding: '4px 8px', borderRadius: 'var(--dsw-radius-md)',
            background: 'var(--dsw-alias-tooltip-bg)', color: 'var(--dsw-alias-tooltip-label)',
            fontSize: 12, lineHeight: '16px', whiteSpace: 'nowrap',
            boxShadow: 'var(--dsw-shadow-lv2)', pointerEvents: 'none',
          },
        }, typeof label === 'function' ? label() : label),
      ])
    }

    /** Resolve the shared controls: prefer the primitives row (pre-0.2.0), else self-owned. */
    const Toast = (_uc_primitives && _uc_primitives.Toast) || UcToast
    const Tooltip = (_uc_primitives && _uc_primitives.Tooltip) || UcTooltip
    const Menu = (_uc_primitives && _uc_primitives.Menu) || null
    const writeClipboard = (_uc_primitives && _uc_primitives.writeClipboard) || (async (text) => {
      try { await navigator.clipboard.writeText(text); return { ok: true } } catch (e) { return { ok: false, error: e } }
    })

    const SLOT = 'conversation.session.header.actions'
    const ROW_ID = 'regenerate-title'
    // Header-action ordering: schedule-catalog(10) -> job-list(20) ->
    // open-session-workdir(25) -> this button(27) -> session-delete(30).
    const ROW_ORDER = 27
    const OVERLAY_SLOT = 'shell.overlay'
    const OVERLAY_ID = 'session-title-regen-feedback'
    const NS = 'session-title-regenerate'
    const COMMAND = '/regenerate-title'
    const RESULT_EVENT = 'session-title-regen:result'
    /** 核心「本地插件」设置页里的分页槽位（本插件贡献一个 tab）。 */
    const TAB_SLOT = 'settings.localPlugins.tab'
    const TAB_ID = 'session-title-regenerate'
    const TAB_ORDER = 45
    /** 设置命名空间 = profile 行的 entry id（= 本插件名），与宿主半导出的 Config 对应。 */
    const SETTINGS_NS = 'session-title-regenerate'
    /** 推理强度档位全集（与宿主半 REASONING_EFFORTS 同表；off 仍用于写入校验与老配置兼容）。 */
    const EFFORT_OPTIONS = ['off', 'low', 'medium', 'high', 'max']
    /** 设置页单选里提供的档位：off 由「思考开关」表达，不再单列一档（否则「思考开 + off」语义自相矛盾）。 */
    const ACTIVE_EFFORT_OPTIONS = ['low', 'medium', 'high', 'max']
    /** 设置默认值：provider/model 留空表示跟随会话；reasoningEffort 支持模型目录返回的任意小写 id。 */
    const SETTINGS_DEFAULTS = { provider: '', model: '', thinking: false, reasoningEffort: 'off', maxOutputTokens: 512 }
    const MAX_OUTPUT_TOKENS_MIN = 16
    const MAX_OUTPUT_TOKENS_MAX = 8192

    // --- locale ---------------------------------------------------------------

    const zhDict = {
      'header.button': '重新生成标题',
      'header.busy': '正在生成标题…',
      'menu.regenerate': '重新生成标题',
      'toast.success': '标题已更新：',
      'toast.failed': '重新生成标题失败',
      'toast.noCommand': '当前 DSH 版本没有可用的命令通道（remote.commands 缺失）',
      'toast.noSession': '未能定位该会话，请刷新会话列表后重试',
      'tab.title': '重新生成标题',
      'settings.intro': '选择标题生成默认使用的提供方、模型与推理强度（均来自当前 DSH 已配置的模型目录）；留空则跟随会话自身模型。保存后插件重载，下一次命令生效。',
      'settings.provider': '提供方（Provider）',
      'settings.providerHint': '列出当前 DSH 已配置的提供方；留空表示跟随每个会话自身的模型。',
      'settings.providerSession': '跟随当前会话（默认）',
      'settings.model': '模型（Model）',
      'settings.modelHint': '标题生成默认采用这里选定的提供方、模型与 Effort；保存后下一次 /regenerate-title 生效。',
      'settings.modelFollow': '跟随会话默认',
      'settings.modelPickProvider': '请先选择提供方',
      'settings.catalogLoading': '正在读取模型目录…',
      'settings.catalogError': '模型目录读取失败：',
      'settings.catalogFallback': '未读取到模型目录，Effort 使用内置档位回退；提供方/模型可先沿用已保存的值。',
      'settings.savedModelOption': '（当前目录未列出）',
      'settings.thinking': '思考开关',
      'settings.thinkingHint': '关（默认）＝不下发 reasoningEffort，标题生成最省 token；打开后在下面选一个档位（未选过则默认 low）。',
      'settings.effort': '推理强度（Effort）',
      'settings.effortHint': '档位来自所选模型支持的推理档（含 off）；off 表示本次标题调用不启用推理强度；后端拒绝该档位时这一次调用会自动去掉该参数重试。',
      'settings.effort.off': 'off（不思考）',
      'settings.effort.low': 'low（低）',
      'settings.effort.medium': 'medium（中）',
      'settings.effort.high': 'high（高）',
      'settings.effort.max': 'max（最高）',
      'settings.effortWhenOff': '当前不思考：本次调用不下发 reasoningEffort（等价 off，最省 token）。打开上面的开关后可选档位。',
      'settings.maxTokens': '最大输出 tokens',
      'settings.maxTokensHint': '默认 512（旧默认 100 常被上游截断，报 title output reached maxTokens）；范围 16–8192，离开输入框时自动夹取。',
      'settings.save': '保存',
      'settings.saving': '保存中…',
      'settings.reset': '填入默认值',
      'settings.reload': '重新读取',
      'settings.saved': '已保存；插件重载后生效。',
      'settings.resetReady': '已填入默认值，点「保存」写入。',
      'settings.dirty': '● 有未保存的改动。',
      'settings.clean': '当前值与已保存的一致。',
      'settings.effective': '本次调用：',
      'settings.effectiveRoute': '模型 ',
      'settings.effectiveRouteFollow': '跟随会话默认',
      'settings.effectiveOff': '不下发 reasoningEffort',
      'settings.effectiveTokens': 'maxTokens ',
      'settings.noEntry': '还没有这个插件的配置项：先在「本地插件」里启用它，再回到本页。',
      'settings.error': '设置操作失败：',
    }

    const enDict = {
      'header.button': 'Regenerate title',
      'header.busy': 'Regenerating title…',
      'menu.regenerate': 'Regenerate title',
      'toast.success': 'Title updated: ',
      'toast.failed': 'Failed to regenerate title',
      'toast.noCommand': 'No command channel available in this DSH build (remote.commands missing)',
      'toast.noSession': 'Could not locate that session; refresh the session list and try again',
      'tab.title': 'Regenerate title',
      'settings.intro': 'Pick the provider, model and reasoning effort used by /regenerate-title from the models configured in DSH. Leaving the provider empty follows the session model. Saving reloads the plugin; the next command uses the new values.',
      'settings.provider': 'Provider',
      'settings.providerHint': 'Configured DSH providers. Leave empty to follow each session\u2019s own model.',
      'settings.providerSession': 'Follow the current session (default)',
      'settings.model': 'Model',
      'settings.modelHint': 'Title generation defaults to this provider, model and effort; the next /regenerate-title after saving uses it.',
      'settings.modelFollow': 'Follow the session default',
      'settings.modelPickProvider': 'Pick a provider first',
      'settings.catalogLoading': 'Loading model catalog\u2026',
      'settings.catalogError': 'Could not load the model catalog: ',
      'settings.catalogFallback': 'No catalog available; Effort falls back to the built-in tiers and Provider/Model keep the saved values.',
      'settings.savedModelOption': ' (not listed in catalog)',
      'settings.thinking': 'Thinking',
      'settings.thinkingHint': 'Off (default) = no reasoningEffort at all, the cheapest title call. When on, pick a tier below (defaults to low).',
      'settings.effort': 'Reasoning effort',
      'settings.effortHint': 'Tiers come from the selected model (plus off). off disables reasoning effort; if the backend rejects a tier this call retries without the parameter.',
      'settings.effort.off': 'off (no thinking)',
      'settings.effort.low': 'low',
      'settings.effort.medium': 'medium',
      'settings.effort.high': 'high',
      'settings.effort.max': 'max (highest)',
      'settings.effortWhenOff': 'Not thinking: this call sends no reasoningEffort (equivalent to off, cheapest). Turn the switch on to pick a tier.',
      'settings.maxTokens': 'Max output tokens',
      'settings.maxTokensHint': 'Default 512 (the old 100 was truncated upstream as "title output reached maxTokens"); range 16-8192, clamped when the field loses focus.',
      'settings.save': 'Save',
      'settings.saving': 'Saving…',
      'settings.reset': 'Fill in defaults',
      'settings.reload': 'Reload',
      'settings.saved': 'Saved; takes effect when the plugin reloads.',
      'settings.resetReady': 'Defaults filled in — press Save to write them.',
      'settings.dirty': '● Unsaved changes.',
      'settings.clean': 'Matches the saved value.',
      'settings.effective': 'This call: ',
      'settings.effectiveRoute': 'model ',
      'settings.effectiveRouteFollow': 'follow session',
      'settings.effectiveOff': 'no reasoningEffort',
      'settings.effectiveTokens': 'maxTokens ',
      'settings.noEntry': 'This plugin has no config entry yet: enable it under Local plugins first.',
      'settings.error': 'Settings request failed: ',
    }

    var __locale = null

    function localeFallbackLang() {
      if (typeof navigator === 'undefined') return 'zh'
      for (const tag of (navigator.languages || []).concat([navigator.language])) {
        const primary = String(tag || '').toLowerCase().split('-')[0]
        if (primary === 'zh' || primary === 'en') return primary
      }
      return 'zh'
    }

    /** 解析一条文案：优先 locale 服务，回退浏览器语言嗅探字典。 */
    function __t(key) {
      if (__locale && typeof __locale.translate === 'function') {
        const text = __locale.translate(NS, key)
        if (typeof text === 'string' && text !== key) return text
      }
      return (localeFallbackLang() === 'en' ? enDict : zhDict)[key] || key
    }

    /** 随 locale 快照变化重渲染（覆盖未带 t 座位的条目）。 */
    function useLocaleRevision() {
      const [, setRev] = useState(0)
      useEffect(() => {
        if (!__locale || typeof __locale.subscribe !== 'function') return undefined
        return __locale.subscribe(() => setRev((v) => v + 1))
      }, [])
    }

    // --- services -------------------------------------------------------------

    var __scope = null
    var __ctx = null
    var __commands = null
    var __sessionsSvc = null
    var __models = null

    /** 读取一个 cordis 服务（先 get 再属性回退）。 */
    function __readService(ctx, name) {
      try {
        if (ctx && typeof ctx.get === 'function') {
          const viaGet = ctx.get(name)
          if (viaGet) return viaGet
        }
      } catch { /* unmounted or unknown: fall through */ }
      if (name.indexOf('.') !== -1) return null
      try {
        return (ctx && ctx[name]) || null
      } catch {
        return null
      }
    }

    /** 在注入作用域与应用 ctx 两级查找一个服务名。 */
    function __lookup(name) {
      const scopes = [__scope, __ctx]
      for (const scope of scopes) {
        const found = __readService(scope, name)
        if (found) return found
      }
      return null
    }

    /**
     * 解析 `remote.commands` 控制器。外部插件不能直接读 bare `remote` 根的
     * `.commands`：网关把它装成需要先注入的访问器，直接读会抛
     * `cannot get property "remote.commands" without inject`。必须先经
     * `ctx.get('remote.commands')`（dotted cordis 名）或在注入作用域里取。
     * 与 open-session-workdir 读 `remote.session` 是同一个坑、同一种解法。
     * - 参数类型：scope -- Context 或注入作用域。
     * - 返回值：commands 控制器 | null。
     * - 调用样例：const commands = __readCommands(__ctx)
     */
    function __readCommands(scope) {
      try {
        if (scope && typeof scope.get === 'function') {
          const viaGet = scope.get('remote.commands')
          if (viaGet) return viaGet
        }
      } catch { /* 尚未注入：fall through 到兜底路径 */ }
      try {
        const root = scope && (typeof scope.get === 'function' ? scope.get('remote') : scope.remote)
        if (root && root.commands) return root.commands
      } catch { /* bare-root 访问器同样要求注入：忽略 */ }
      return null
    }

    /** 在注入作用域与应用 ctx 两级查找 commands 控制器。 */
    function __lookupCommands() {
      const scopes = [__scope, __ctx]
      for (const scope of scopes) {
        const found = __readCommands(scope)
        if (found) return found
      }
      return null
    }

    // --- shared flow ----------------------------------------------------------

    /**
     * 触发一次标题重新生成（命令通道）。
     * - 参数类型：sessionId -- string：目标会话 id。
     * - 返回值：Promise<{ok, message?, title?}>：命令结果。
     * - 调用样例：const r = await executeRegenerate(sessionId)
     */
    async function executeRegenerate(sessionId) {
      // 必须拿到已注入的 commands 控制器：不能读 bare remote 根的 .commands。
      const commands = __commands || __lookupCommands()
      if (!commands || typeof commands.execute !== 'function') {
        return { ok: false, message: __t('toast.noCommand') }
      }
      let result
      try {
        result = await commands.execute(sessionId, COMMAND, [])
      } catch (error) {
        return { ok: false, message: (error && error.message) ? String(error.message) : String(error) }
      }
      if (!result || !result.ok) {
        const err = result && result.error
        const message = (err && (err.message || err.code)) || __t('toast.failed')
        return { ok: false, message: String(message) }
      }
      const value = result.value
      const outcome = value && value.result ? value.result : null
      if (!outcome || outcome.kind === 'error') {
        const text = outcome && typeof outcome.text === 'string' ? outcome.text : __t('toast.failed')
        return { ok: false, message: text }
      }
      const title = typeof outcome.text === 'string' ? outcome.text : ''
      return { ok: true, title }
    }

    /**
     * 派发统一结果事件，由 overlay 宿主渲染 Toast。
     * - 参数类型：ok -- boolean；message -- string；title -- string（成功时的标题）。
     * - 返回值：无。
     * - 调用样例：notify(true, '', '写插件')
     */
    function notify(ok, message, title) {
      try {
        window.dispatchEvent(new CustomEvent(RESULT_EVENT, {
          detail: { ok: ok === true, message: message || '', title: title || '' },
        }))
      } catch { /* a missing window must never break the UI */ }
    }

    // --- 标题 -> 会话 id 解析（菜单项用） --------------------------------------

    /** 归一化标题文本（仅显示层比较用）。 */
    function normalizeTitle(t) {
      return String(t || '').trim().replace(/\s+/g, ' ')
    }

    /** 去掉 fork 会话的 ' (N)' 后缀，便于标题匹配。 */
    function stripForkSuffix(t) {
      return normalizeTitle(t).replace(/\s*\(\d+\)\s*$/, '')
    }

    /**
     * 从客户端会话列表 store 按标题反查会话 id（行 DOM 不携带 id）。
     * 匹配级别：精确 -> 去 fork 后缀 -> 互相包含。
     * - 参数类型：title -- string：行标题文本。
     * - 返回值：string | null：会话 id 或 null。
     * - 调用样例：const id = resolveSessionIdByTitle(title)
     */
    function resolveSessionIdByTitle(title) {
      const want = normalizeTitle(title)
      if (!want) return null
      const wantBase = stripForkSuffix(want)
      const svc = __sessionsSvc || __lookup('sessions')
      if (!svc || !svc.list) return null
      let byId = null
      try {
        const snap = svc.list.getSnapshot()
        byId = snap && snap.byId ? snap.byId : {}
      } catch { return null }
      const ids = Object.keys(byId)
      for (const id of ids) {
        if (normalizeTitle(byId[id].title) === want) return id
      }
      if (wantBase) {
        for (const id of ids) {
          if (stripForkSuffix(byId[id].title) === wantBase) return id
        }
      }
      let best = null
      for (const id of ids) {
        const t = normalizeTitle(byId[id].title)
        if (t && (t.indexOf(want) >= 0 || want.indexOf(t) >= 0)) best = id
      }
      return best
    }

    // --- header button ---------------------------------------------------------

    const buttonStyle = {
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      width: 28,
      height: 28,
      padding: 0,
      border: 'none',
      borderRadius: 6,
      background: 'transparent',
      color: 'var(--dsw-alias-label-tertiary, #8a8a8e)',
      cursor: 'pointer',
      flex: 'none',
    }

    /**
     * 会话头部操作区的"重新生成标题"按钮。
     * - 参数类型：props -- {sessionId, useSessions, t}：槽位注入的座席。
     * - 返回值：React 元素（null 当无 sessionId）。
     * - 调用样例：由 slots 以 conversation.session.header.actions 注册。
     */
    function RegenerateTitleButton(props) {
      const t = (typeof props.t === 'function') ? props.t : __t
      useLocaleRevision()
      const sessionId = props.sessionId
      const [busy, setBusy] = useState(false)

      const run = useCallback(async () => {
        if (busy || !sessionId) return
        setBusy(true)
        const result = await executeRegenerate(sessionId)
        setBusy(false)
        if (result.ok) notify(true, __t('toast.success'), result.title)
        else notify(false, result.message || __t('toast.failed'))
      }, [busy, sessionId, t])

      if (!sessionId) return null
      const title = busy ? t('header.busy') : t('header.button')
      return React.createElement('button', {
        type: 'button',
        title,
        'aria-label': title,
        'aria-busy': busy ? 'true' : 'false',
        style: { ...buttonStyle, ...(busy ? { opacity: 0.6 } : {}) },
        onClick: () => { void run() },
      }, React.createElement(busy ? IconLoadingOutline16 : IconRefreshOutline16, { size: 16 }))
    }

    // --- sidebar session-row "..." menu injection ------------------------------

    // The core menu is hard-coded with no extension slot (verified against
    // ui-workspace 0.1.1-rc.2 and 0.1.2-rc.1). We inject at the DOM level,
    // exactly like @huanlin/dsh-plugin-session-delete does.
    //
    // The core renders its items inside the menu's content viewport:
    //   <div role="menu">
    //     <div role="presentation">            <- native items live here
    //       <div class="itemWrap"><button role="menuitem">重命名</button></div>
    //       ...
    //     </div>
    //   </div>
    // while plugin-injected items (session-delete etc.) are appended as DIRECT
    // children of [role=menu] (siblings AFTER the viewport). So to read as an
    // official action rather than a plugin afterthought, we append our own item
    // INTO that viewport: it lands directly under 重命名/分叉/归档 and above
    // every plugin group, with no separator of ours.
    //
    // The injected row is ISOMORPHIC to a native one: our own wrapper div holds
    // the role=menuitem button, which holds an icon-slot span and a label-slot span
    // (a native row is `div.itemWrap > button[role=menuitem] > span.itemIcon +
    // span.itemLabel`). Third-party plugins parse that shape STRUCTURALLY —
    // dsh-flowglass 0.7.0's "join current parallel branch" enhancement takes
    // `items[items.length - 1].parentElement` as "the row container" and deep-clones
    // it. With a bare button that parent is the whole viewport, so the clone copies
    // EVERY row (rename/fork/archive included) and only relabels its first — the menu
    // then shows 分叉/归档/… twice. One wrapper per row keeps such a clone to one row.

    /**
     * 定位原生菜单项所在的内容区：第一个同时带 role=presentation 且内含
     * role=menuitem 的容器（核心 Menu 的 viewport）。找不到则回退到 menu 本身。
     * - 参数类型：menu -- Element：打开的 [role=menu]。
     * - 返回值：Element -- 应注入的容器。
     * - 调用样例：const root = menuContentRoot(menu)
     */
    function menuContentRoot(menu) {
      try {
        const presentational = menu.querySelectorAll('[role=presentation]')
        for (let i = 0; i < presentational.length; i++) {
          const node = presentational[i]
          if (node && node.querySelector && node.querySelector('[role=menuitem]')) return node
        }
      } catch { /* degraded DOM: fall back to the menu itself */ }
      return menu
    }

    /**
     * 把"重新生成标题"注入原生内容区（viewport），使其紧跟官方三项、位于所有
     * 直接 append 到 [role=menu] 的插件项之前。不创建自己的分隔线。
     * entry 是自带包裹层的一整行（见上方同构说明），不是裸按钮。
     * - 参数类型：menu -- Element：打开的 [role=menu]；entry -- Element：待插入的行容器。
     * - 返回值：无。
     * - 调用样例：insertMenuEntry(menu, wrap)
     */
    function insertMenuEntry(menu, entry) {
      const root = menuContentRoot(menu)
      try {
        root.appendChild(entry)
      } catch {
        menu.appendChild(entry)
      }
    }

    /**
     * 从打开的会话行读取标题文本。
     * - 参数类型：row -- Element：会话行 DOM。
     * - 返回值：string | ''：行内标题。
     * - 调用样例：const title = readRowTitle(row)
     */
    function readRowTitle(row) {
      if (!row || typeof row.querySelector !== 'function') return ''
      const titleEl = row.querySelector('[class*=title]')
      return titleEl ? String(titleEl.innerText || titleEl.textContent || '').trim() : ''
    }

    /**
     * 找到当前处于菜单打开状态的会话行。
     * - 参数类型：无。
     * - 返回值：Element | null。
     * - 调用样例：const row = findOpenSessionRow()
     */
    function findOpenSessionRow() {
      const rows = document.querySelectorAll('[class*=sessionRow]')
      for (let i = 0; i < rows.length; i++) {
        if (String(rows[i].className || '').indexOf('menuOpen') >= 0) return rows[i]
      }
      return null
    }

    /** 菜单注入项的 hover/离开背景反馈。 */
    function bindMenuItemHover(item) {
      item.addEventListener('mouseenter', () => {
        item.style.background = 'var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.14))'
      })
      item.addEventListener('mouseleave', () => {
        item.style.background = 'transparent'
      })
    }

    /**
     * 向已打开的 [role=menu] 注入"重新生成标题"菜单项（幂等）。
     * - 参数类型：无。
     * - 返回值：无。
     * - 调用样例：由 MutationObserver 回调调用。
     */
    function ensureMenuItem() {
      const menu = document.querySelector('[role=menu]')
      if (!menu) return
      if (menu.querySelector('[data-session-title-regen]')) return
      const row = findOpenSessionRow()
      if (!row) return // 不是会话行菜单
      // 行容器：官方每行都是 `div > button[role=menuitem]`，注入项必须自带这一层，
      // 否则会破坏第三方按「最后一个 menuitem 的 parentElement」做的整行克隆（见上方注释）。
      const wrap = document.createElement('div')
      const item = document.createElement('button')
      item.type = 'button'
      item.setAttribute('role', 'menuitem')
      item.setAttribute('data-session-title-regen', '1')
      item.style.cssText = [
        'display:flex', 'align-items:center', 'gap:8px', 'width:100%',
        'padding:6px 12px', 'border:none', 'background:transparent',
        'color:var(--dsw-alias-label-primary,inherit)',
        'font:inherit', 'font-size:13px', 'line-height:20px',
        'text-align:left', 'border-radius:6px', 'cursor:pointer',
      ].join(';')
      // DeepSeek circular refresh icon (matches the ui-workspace regenerate
      // affordance glyph the user asked to mirror), 16x16 currentColor.
      // 图标槽：只占一个 span，与核心 .itemIcon 同形（inline-flex / flex:none），
      // 不依赖核心的 hash 类名。
      const icon = document.createElement('span')
      icon.style.cssText = 'display:inline-flex;align-items:center;flex:none'
      icon.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" style="flex:none"><path d="M7.92136 0.349152C10.3744 0.349234 12.5564 1.5052 13.9557 3.29894L15.1281 2.12759C15.3303 1.92546 15.6767 2.06943 15.6767 2.35538V5.53923C15.6766 5.71626 15.5329 5.85976 15.3559 5.86002H12.171C11.8854 5.8597 11.7426 5.51465 11.9443 5.31249L12.9641 4.29056C11.8237 2.74305 9.98908 1.74106 7.92136 1.74097C4.46436 1.74097 1.66233 4.543 1.66233 8C1.66233 11.457 4.46436 14.259 7.92136 14.259C11.3782 14.2589 14.1804 11.4569 14.1804 8H15.5722C15.5722 12.2251 12.1465 15.6507 7.92136 15.6508C3.69614 15.6508 0.270508 12.2252 0.270508 8C0.270508 3.77478 3.69614 0.349152 7.92136 0.349152Z" fill="currentColor"/></svg>'
      const label = document.createElement('span')
      label.setAttribute('data-session-title-regen-label', '1')
      label.textContent = __t('menu.regenerate')
      item.appendChild(icon)
      item.appendChild(label)
      bindMenuItemHover(item)
      item.addEventListener('click', () => {
        const title = readRowTitle(row)
        if (!title) return
        const sessionId = resolveSessionIdByTitle(title)
        if (!sessionId) {
          notify(false, __t('toast.noSession'))
          return
        }
        executeRegenerate(sessionId).then((result) => {
          if (result.ok) notify(true, __t('toast.success'), result.title)
          else notify(false, result.message || __t('toast.failed'))
        })
      })
      wrap.appendChild(item)
      insertMenuEntry(menu, wrap)
    }

    /** 语言切换时刷新已注入菜单项的文案。 */
    function refreshMenuLabel() {
      const labels = document.querySelectorAll('[data-session-title-regen-label]')
      for (let i = 0; i < labels.length; i++) {
        labels[i].textContent = __t('menu.regenerate')
      }
    }

    var __menuInstalled = false

    /** 安装菜单注入：一次性 MutationObserver 常驻观察 body。 */
    function installMenuInjection() {
      if (__menuInstalled) return
      __menuInstalled = true
      try { ensureMenuItem() } catch { /* never crash the UI */ }
      const observer = new MutationObserver(() => {
        try { ensureMenuItem() } catch { /* never crash the UI */ }
      })
      observer.observe(document.body, { childList: true, subtree: true })
    }

    // --- settings tab: 思考开关 / 推理强度 / max tokens ------------------------

    /** 设置分页的样式（主题 token，跟随核心明暗）。 */
    const STY = {
      wrap: { display: 'flex', flexDirection: 'column', gap: '14px', fontSize: '13px', lineHeight: 1.6 },
      card: { border: '1px solid var(--dsw-border,rgba(127,127,127,.25))', borderRadius: '10px', padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: '12px' },
      field: { display: 'flex', flexDirection: 'column', gap: '4px' },
      row: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
      label: { fontSize: '13px', fontWeight: 500 },
      hint: { color: 'var(--dsw-text-secondary,#8b8b8b)', fontSize: '12px' },
      input: { width: '120px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--dsw-border,rgba(127,127,127,.3))', background: 'transparent', color: 'inherit', font: 'inherit', boxSizing: 'border-box' },
      choice: { display: 'inline-flex', alignItems: 'center', gap: '4px', marginRight: '12px', cursor: 'pointer', fontSize: '13px' },
      btn: { padding: '5px 12px', borderRadius: '6px', border: '1px solid var(--dsw-border,rgba(127,127,127,.3))', background: 'transparent', color: 'inherit', cursor: 'pointer', font: 'inherit' },
      btnPrimary: { padding: '5px 12px', borderRadius: '6px', border: '1px solid var(--dsw-accent,#4c8bf5)', background: 'var(--dsw-accent,#4c8bf5)', color: '#fff', cursor: 'pointer', font: 'inherit' },
      ok: { color: 'var(--dsw-success,#2e9e5b)', fontSize: '12px' },
      bad: { color: 'var(--dsw-danger,#d9534f)', fontSize: '12px' },
    }

    function describeError(error) {
      return error && error.message ? String(error.message) : String(error)
    }

    function isPlainObject(value) {
      return !!value && typeof value === 'object' && !Array.isArray(value)
    }

    /** 把输入夹成 [min, max] 内的整数；非数字回落 fallback。 */
    function clampInt(value, min, max, fallback) {
      const n = typeof value === 'number' ? value : Number(value)
      if (!Number.isFinite(n)) return fallback
      const i = Math.trunc(n)
      if (i < min) return min
      if (i > max) return max
      return i
    }

    /** 单选里应选中的档位：不在可选表内（off / 空 / 非法）时回落 low。 */
    function activeEffortOf(effort) {
      return ACTIVE_EFFORT_OPTIONS.indexOf(effort) >= 0 ? effort : ACTIVE_EFFORT_OPTIONS[0]
    }

    /** 归一化 effort id：接受模型目录的小写 id（low/high/xhigh/minimal/...），非法值回落 off。 */
    function normalizeEffortId(value) {
      return typeof value === 'string' && /^[a-z][a-z0-9_-]{0,31}$/.test(value) ? value : 'off'
    }

    /** 设置是否等价（provider/model/思考/档位/夹取后的输出上限）。 */
    function sameSettings(a, b) {
      if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return a === b
      const left = a
      const right = b
      const tokens = (v) => clampInt(
        v && v.maxOutputTokens,
        MAX_OUTPUT_TOKENS_MIN,
        MAX_OUTPUT_TOKENS_MAX,
        SETTINGS_DEFAULTS.maxOutputTokens,
      )
      const text = (v) => (typeof v === 'string' ? v.trim() : '')
      const effort = (v) => (v && v.thinking === true ? normalizeEffortId(v.reasoningEffort) : 'off')
      return text(left.provider) === text(right.provider)
        && text(left.model) === text(right.model)
        && effort(left) === effort(right)
        && tokens(left) === tokens(right)
    }

    /** 「本次调用实际会发什么」回显：默认模型路由 + Effort + 输出上限。 */
    function effectiveSummary(value) {
      const thinking = !!value && value.thinking === true
      const tokens = clampInt(
        value && value.maxOutputTokens,
        MAX_OUTPUT_TOKENS_MIN,
        MAX_OUTPUT_TOKENS_MAX,
        SETTINGS_DEFAULTS.maxOutputTokens,
      )
      const provider = value && typeof value.provider === 'string' ? value.provider.trim() : ''
      const model = value && typeof value.model === 'string' ? value.model.trim() : ''
      const route = provider && model
        ? __t('settings.effectiveRoute') + provider + ' / ' + model
        : __t('settings.effectiveRouteFollow')
      const effortId = thinking ? (value && value.reasoningEffort && value.reasoningEffort !== 'off' ? value.reasoningEffort : activeEffortOf(value && value.reasoningEffort)) : 'off'
      const body = effortId !== 'off' ? 'reasoningEffort = ' + effortId : __t('settings.effectiveOff')
      return __t('settings.effective') + route + ' · ' + body + ' · ' + __t('settings.effectiveTokens') + String(tokens)
    }

    /** 逐候选读取客户端 remote.settings 控制器（真实 ctx 未注入时裸属性会抛）。 */
    function readRemoteSettings(scope) {
      if (!scope) return null
      try {
        if (typeof scope.get === 'function') {
          const viaGet = scope.get('remote.settings')
          if (viaGet) return viaGet
        }
      } catch { /* 未挂载的名字：下一个候选 */ }
      try {
        const viaKey = scope['remote.settings']
        if (viaKey) return viaKey
      } catch { /* guarded */ }
      let remote = null
      try { if (typeof scope.get === 'function') remote = scope.get('remote') || null } catch { /* 未注入 */ }
      if (!remote) { try { remote = scope.remote || null } catch { /* guarded */ } }
      if (remote) {
        try { const viaRemote = remote.settings || null; if (viaRemote) return viaRemote } catch { /* guarded */ }
      }
      try { if (scope.remote && scope.remote.settings) return scope.remote.settings } catch { /* guarded */ }
      try {
        if (typeof scope.get === 'function') {
          const shortGet = scope.get('settings')
          if (shortGet && typeof shortGet.describe === 'function') return shortGet
        }
      } catch { /* 未注入 */ }
      try {
        const viaProp = scope.settings || null
        if (viaProp && typeof viaProp.describe === 'function') return viaProp
      } catch { /* guarded */ }
      return null
    }

    /** 读取客户端 remote.models 控制器（0.3.0+；旧核心无此服务返回 null）。 */
    function readRemoteModels(scope) {
      if (!scope) return null
      try {
        if (typeof scope.get === 'function') {
          const viaGet = scope.get('remote.models')
          if (viaGet) return viaGet
        }
      } catch { /* 未注入 */ }
      try { const viaKey = scope['remote.models']; if (viaKey) return viaKey } catch { /* guarded */ }
      let remote = null
      try { if (typeof scope.get === 'function') remote = scope.get('remote') || null } catch { /* guarded */ }
      if (!remote) { try { remote = scope.remote || null } catch { /* guarded */ } }
      if (remote) {
        try { const viaRemote = remote.models || null; if (viaRemote && typeof viaRemote.catalog === 'function') return viaRemote } catch { /* guarded */ }
      }
      return null
    }

    /** 解 typert 信封 {ok,value} / {ok:false,error}。 */
    function unwrapResult(response) {
      if (response && typeof response === 'object' && 'ok' in response) {
        if (response.ok === false) {
          const err = response.error
          const message = (err && (err.message || err.code)) || 'settings-request-failed'
          const failure = new Error(String(message))
          failure.remoteError = err || null
          throw failure
        }
        return Object.prototype.hasOwnProperty.call(response, 'value') ? response.value : response
      }
      return response
    }

    /** 从 catalog 值中提取可用 provider 组（并保留旧对象容错）。 */
    function providerGroupsOf(catalog) {
      const groups = catalog && Array.isArray(catalog.groups) ? catalog.groups : []
      return groups.filter((g) => g && typeof g.id === 'string' && Array.isArray(g.models)).map((g) => ({
        id: g.id,
        name: typeof g.name === 'string' && g.name ? g.name : g.id,
        models: g.models.filter((m) => m && typeof m.id === 'string'),
      }))
    }

    /** 某模型的可选 effort：始终含 off；有 reasoning 元数据时用其 efforts（如 xhigh/minimal），无目录时回退内置档位。 */
    function effortIdsFor(model) {
      if (!model) return ['off'].concat(ACTIVE_EFFORT_OPTIONS)
      const ids = ['off']
      const reasoning = model.reasoning
      if (reasoning && Array.isArray(reasoning.efforts)) {
        for (const effort of reasoning.efforts) {
          if (effort && typeof effort.id === 'string' && effort.id && ids.indexOf(effort.id) < 0) ids.push(effort.id)
        }
      }
      return ids
    }

    /** 模型默认 effort：catalog 的 reasoning.defaultEffort 若可选则采用，否则 off。 */
    function defaultEffortFor(model) {
      const reasoning = model && model.reasoning
      const preferred = reasoning && typeof reasoning.defaultEffort === 'string' ? reasoning.defaultEffort : ''
      return preferred && effortIdsFor(model).indexOf(preferred) >= 0 ? preferred : 'off'
    }

    /** 读取设置：describe() → 找 ns === SETTINGS_NS 的那一行；顺带读取模型目录。 */
    function settingsFromRow(row) {
      const value = isPlainObject(row && row.value) ? row.value : {}
      const thinking = value.thinking === true
      const effort = normalizeEffortId(value.reasoningEffort)
      return {
        provider: typeof value.provider === 'string' ? value.provider.trim() : '',
        model: typeof value.model === 'string' ? value.model.trim() : '',
        thinking,
        reasoningEffort: thinking ? effort : 'off',
        maxOutputTokens: clampInt(value.maxOutputTokens, MAX_OUTPUT_TOKENS_MIN, MAX_OUTPUT_TOKENS_MAX, SETTINGS_DEFAULTS.maxOutputTokens),
      }
    }

    // Effective stored settings observed by this settings controller (used only to
    // express "follow the session route" as a full replace that drops provider/model;
    // a partial update can only merge and would keep the old route).
    const fullSettingsByController = new WeakMap()

    async function readSettings(settings) {
      if (!settings || typeof settings.describe !== 'function') throw new Error('settings-unavailable')
      const view = unwrapResult(await settings.describe())
      const namespaces = view && Array.isArray(view.namespaces) ? view.namespaces : []
      const row = namespaces.find((entry) => entry && entry.ns === SETTINGS_NS) || null
      if (row && isPlainObject(row.value)) fullSettingsByController.set(settings, Object.assign({}, row.value))
      return { settings: settingsFromRow(row), row }
    }

    /** 读取已有 provider/model/effort 目录。控制器缺席或调用失败抛可读错误。 */
    async function readModelCatalog(models) {
      if (!models || typeof models.catalog !== 'function') throw new Error('models-unavailable')
      const value = unwrapResult(await models.catalog())
      return { groups: providerGroupsOf(value), failures: value && Array.isArray(value.failures) ? value.failures : [] }
    }

    /**
     * 写一次设置：provider/model 留空表示跟随会话；reasoningEffort 非 off 时自动开启 thinking。
     * revision 是编辑基线，必须原样作为 settings.update 的第三参交给宿主；
     * 成功后把宿主返回的新 revision 挂在返回值的不可枚举 __revision 上，供下一次写入使用。
     */
    async function saveSettings(settings, patch, revision) {
      if (!settings || typeof settings.update !== 'function') throw new Error('settings-unavailable')
      const source = isPlainObject(patch) ? patch : {}
      const provider = typeof source.provider === 'string' ? source.provider.trim() : ''
      const model = typeof source.model === 'string' ? source.model.trim() : ''
      const effort = normalizeEffortId(source.reasoningEffort)
      // provider/model are optional in the profile schema and must be non-empty
      // when present; "follow the session default" is expressed by omitting them.
      const payload = {
        thinking: effort !== 'off',
        reasoningEffort: effort,
        maxOutputTokens: clampInt(source.maxOutputTokens, MAX_OUTPUT_TOKENS_MIN, MAX_OUTPUT_TOKENS_MAX, SETTINGS_DEFAULTS.maxOutputTokens),
      }
      if (provider.length > 0) payload.provider = provider
      if (model.length > 0) payload.model = model
      const snapshot = fullSettingsByController.get(settings)
      const clearProvider = provider.length === 0 && snapshot !== undefined && typeof snapshot.provider === 'string' && snapshot.provider.length > 0
      const clearModel = model.length === 0 && snapshot !== undefined && typeof snapshot.model === 'string' && snapshot.model.length > 0
      let result
      if ((clearProvider || clearModel) && typeof settings.replace === 'function') {
        // A partial update merges and cannot remove a stored key. Replacing the whole
        // section with the last observed effective values (edit baseline = revision)
        // clears provider/model without touching the other stored fields.
        const next = Object.assign({}, snapshot, {
          thinking: payload.thinking,
          reasoningEffort: payload.reasoningEffort,
          maxOutputTokens: payload.maxOutputTokens,
        })
        if (provider.length > 0) next.provider = provider
        else delete next.provider
        if (model.length > 0) next.model = model
        else delete next.model
        for (const key of ['provider', 'model']) if (next[key] === '') delete next[key]
        result = unwrapResult(await settings.replace(SETTINGS_NS, next, revision))
      } else {
        result = unwrapResult(await settings.update(SETTINGS_NS, payload, revision))
      }
      if (result && isPlainObject(result.settings)) fullSettingsByController.set(settings, Object.assign({}, result.settings))
      else if (result && isPlainObject(result.value) && isPlainObject(result.value.settings)) fullSettingsByController.set(settings, Object.assign({}, result.value.settings))
      else fullSettingsByController.delete(settings)
      const nextRevision = result && typeof result === 'object' && typeof result.revision === 'string' ? result.revision : undefined
      if (nextRevision !== undefined) Object.defineProperty(payload, '__revision', { value: nextRevision, enumerable: false, configurable: true })
      return payload
    }

    /** 档位文案（缺翻译时回落档位 id）。 */
    function effortLabel(id) {
      const text = __t('settings.effort.' + id)
      return text === 'settings.effort.' + id ? id : text
    }

    /**
     * 设置分页组件（槽位 settings.localPlugins.tab，无 props）。
     * - 参数类型：无。
     * - 返回值：React 元素。
     * - 调用样例：由 slots 以 settings.localPlugins.tab 注册。
     */
    function SettingsSection() {
      useLocaleRevision()
      const [draft, setDraft] = useState(null)
      const [catalog, setCatalog] = useState(null)
      const [catalogLoading, setCatalogLoading] = useState(false)
      const [catalogError, setCatalogError] = useState(null)
      const [busy, setBusy] = useState(null)
      const [notice, setNotice] = useState(null)
      const [failure, setFailure] = useState(null)
      const [baseline, setBaseline] = useState(null)
      const settingsRef = useRef(undefined)
      const revisionRef = useRef(undefined)

      const settingsOf = () => {
        if (settingsRef.current === undefined) settingsRef.current = readRemoteSettings(__ctx)
        return settingsRef.current
      }
      const modelsOf = () => __models || readRemoteModels(__ctx) || readRemoteModels(__scope)

      const load = useCallback(async () => {
        setBusy('load')
        setFailure(null)
        try {
          const result = await readSettings(settingsOf())
          revisionRef.current = result.row && typeof result.row.revision === 'string' ? result.row.revision : undefined
          setDraft(result.settings)
          setBaseline(result.settings)
          setNotice(null)
        } catch (error) {
          setFailure(describeError(error))
        } finally {
          setBusy(null)
        }
        setCatalogLoading(true)
        setCatalogError(null)
        try {
          const value = await readModelCatalog(modelsOf())
          setCatalog(value)
        } catch (error) {
          setCatalog(null)
          setCatalogError(describeError(error))
        } finally {
          setCatalogLoading(false)
        }
      }, [])

      useEffect(() => { load() }, [load])

      const save = useCallback(async () => {
        if (!draft) return
        setBusy('save')
        setNotice(null)
        setFailure(null)
        try {
          const saved = await saveSettings(settingsOf(), draft, revisionRef.current)
          if (saved && typeof saved.__revision === 'string') revisionRef.current = saved.__revision
          setDraft(saved)
          setBaseline(saved)
          setNotice(__t('settings.saved'))
        } catch (error) {
          setFailure(describeError(error))
        } finally {
          setBusy(null)
        }
      }, [draft])

      const restoreDefaults = useCallback(() => {
        setDraft(Object.assign({}, SETTINGS_DEFAULTS))
        setNotice(__t('settings.resetReady'))
        setFailure(null)
      }, [])

      const value = draft || SETTINGS_DEFAULTS
      const locked = busy !== null
      const patch = (bucket) => setDraft(Object.assign({}, value, bucket))
      const dirty = draft !== null && baseline !== null && !sameSettings(draft, baseline)
      const groups = catalog ? catalog.groups : []
      const selectedGroup = groups.find((g) => g.id === value.provider) || null
      const modelsInGroup = selectedGroup ? selectedGroup.models : []
      const selectedModel = modelsInGroup.find((m) => m.id === value.model) || null
      let effortIds = effortIdsFor(selectedModel)
      if (value.reasoningEffort !== 'off' && effortIds.indexOf(value.reasoningEffort) < 0) effortIds = effortIds.concat([value.reasoningEffort])
      const effortText = (id) => {
        const key = 'settings.effort.' + id
        const translated = __t(key)
        if (translated !== key) return translated
        const meta = selectedModel && selectedModel.reasoning && Array.isArray(selectedModel.reasoning.efforts)
          ? selectedModel.reasoning.efforts.find((e) => e && e.id === id)
          : null
        return (meta && typeof meta.name === 'string' && meta.name) || id
      }

      const fieldBox = (key, label, control, hint) => React.createElement('div', { key, style: STY.field }, [
        React.createElement('div', { key: 'label', style: STY.label }, label),
        control,
        hint ? React.createElement('div', { key: 'hint', style: STY.hint }, hint) : null,
      ])
      const selectStyle = Object.assign({}, STY.input, { width: '100%', maxWidth: '420px' })

      const providerOptions = [React.createElement('option', { key: 'session', value: '' }, __t('settings.providerSession'))]
      for (const group of groups) {
        providerOptions.push(React.createElement('option', { key: group.id, value: group.id }, group.name === group.id ? group.id : group.name + ' (' + group.id + ')'))
      }
      if (value.provider && !groups.some((g) => g.id === value.provider)) {
        providerOptions.push(React.createElement('option', { key: 'saved-provider', value: value.provider }, value.provider + __t('settings.savedModelOption')))
      }
      const providerField = fieldBox('provider', __t('settings.provider'), React.createElement('select', {
        value: value.provider || '',
        disabled: locked,
        style: selectStyle,
        onChange: (event) => {
          const provider = event && event.target ? String(event.target.value || '') : ''
          if (!provider) { patch({ provider: '', model: '', thinking: false, reasoningEffort: 'off' }); return }
          const group = groups.find((g) => g.id === provider) || null
          const models = group ? group.models : []
          const nextModel = models.find((m) => m.id === value.model) || models[0] || null
          const effort = nextModel ? defaultEffortFor(nextModel) : 'off'
          patch({ provider, model: nextModel ? nextModel.id : '', thinking: effort !== 'off', reasoningEffort: effort })
        },
      }, providerOptions), __t('settings.providerHint'))

      const modelOptions = []
      if (!value.provider) {
        modelOptions.push(React.createElement('option', { key: 'follow', value: '' }, __t('settings.modelFollow')))
      } else if (modelsInGroup.length === 0) {
        modelOptions.push(React.createElement('option', { key: 'pick', value: '' }, __t('settings.modelPickProvider')))
      } else {
        for (const model of modelsInGroup) {
          modelOptions.push(React.createElement('option', { key: model.id, value: model.id }, typeof model.name === 'string' && model.name && model.name !== model.id ? model.name + ' (' + model.id + ')' : model.id))
        }
      }
      if (value.model && !modelsInGroup.some((m) => m.id === value.model)) {
        modelOptions.push(React.createElement('option', { key: 'saved-model', value: value.model }, value.model + __t('settings.savedModelOption')))
      }
      const modelField = fieldBox('model', __t('settings.model'), React.createElement('select', {
        value: value.model || '',
        disabled: locked || !value.provider,
        style: selectStyle,
        onChange: (event) => {
          const modelId = event && event.target ? String(event.target.value || '') : ''
          const model = modelsInGroup.find((m) => m.id === modelId) || null
          if (!model) { patch({ model: modelId }); return }
          let effort = normalizeEffortId(value.reasoningEffort)
          if (effortIdsFor(model).indexOf(effort) < 0) effort = defaultEffortFor(model)
          patch({ model: modelId, reasoningEffort: effort, thinking: effort !== 'off' })
        },
      }, modelOptions), __t('settings.modelHint'))

      const effortField = fieldBox('effort', __t('settings.effort'), React.createElement('select', {
        value: value.reasoningEffort || 'off',
        disabled: locked,
        style: selectStyle,
        onChange: (event) => {
          const effort = normalizeEffortId(event && event.target ? String(event.target.value || '') : 'off')
          patch({ reasoningEffort: effort, thinking: effort !== 'off' })
        },
      }, effortIds.map((id) => React.createElement('option', { key: id, value: id }, effortText(id)))), __t('settings.effortHint'))

      const catalogNote = catalogLoading
        ? React.createElement('div', { key: 'catalog-loading', style: STY.hint }, __t('settings.catalogLoading'))
        : catalogError
          ? React.createElement('div', { key: 'catalog-error', style: STY.bad }, __t('settings.catalogError') + catalogError + ' · ' + __t('settings.catalogFallback'))
          : !catalog
            ? React.createElement('div', { key: 'catalog-fallback', style: STY.hint }, __t('settings.catalogFallback'))
            : null

      const statusLine = React.createElement('div', { key: 'status', style: STY.field }, [
        React.createElement('div', { key: 'dirty', style: dirty ? STY.ok : STY.hint }, dirty ? __t('settings.dirty') : __t('settings.clean')),
        React.createElement('div', { key: 'effective', style: STY.hint }, effectiveSummary(value)),
      ])

      const tokenField = fieldBox('tokens', __t('settings.maxTokens'), React.createElement('input', {
        type: 'number',
        min: MAX_OUTPUT_TOKENS_MIN,
        max: MAX_OUTPUT_TOKENS_MAX,
        value: String(value.maxOutputTokens),
        disabled: locked,
        style: STY.input,
        onChange: (event) => patch({ maxOutputTokens: event && event.target ? event.target.value : '' }),
        onBlur: () => patch({ maxOutputTokens: clampInt(value.maxOutputTokens, MAX_OUTPUT_TOKENS_MIN, MAX_OUTPUT_TOKENS_MAX, SETTINGS_DEFAULTS.maxOutputTokens) }),
      }), __t('settings.maxTokensHint'))

      const actions = React.createElement('div', { key: 'actions', style: STY.row }, [
        React.createElement('button', { key: 'save', type: 'button', style: STY.btnPrimary, disabled: locked || !draft, onClick: save },
          busy === 'save' ? __t('settings.saving') : __t('settings.save')),
        React.createElement('button', { key: 'reset', type: 'button', style: STY.btn, disabled: locked, onClick: restoreDefaults }, __t('settings.reset')),
        React.createElement('button', { key: 'reload', type: 'button', style: STY.btn, disabled: locked, onClick: load }, __t('settings.reload')),
      ])

      return React.createElement('div', { style: STY.wrap }, [
        React.createElement('div', { key: 'card', style: STY.card }, [
          React.createElement('div', { key: 'intro', style: STY.hint }, __t('settings.intro')),
          providerField,
          modelField,
          effortField,
          catalogNote,
          tokenField,
          React.createElement('div', { key: 'sep', style: { borderTop: '1px solid var(--dsw-border,rgba(127,127,127,.25))' } }),
          statusLine,
        ]),
        actions,
        notice ? React.createElement('div', { key: 'notice', style: STY.ok }, notice) : null,
        failure ? React.createElement('div', { key: 'failure', style: STY.bad }, __t('settings.error') + failure) : null,
      ])
    }

    // --- feedback overlay host -------------------------------------------------

    /**
     * shell.overlay 占位：监听结果事件并渲染一条 Toast。
     * - 参数类型：无（槽位组件）。
     * - 返回值：React 元素（无事件时 null）。
     * - 调用样例：由 slots 以 shell.overlay 注册。
     */
    function TitleFeedbackHost() {
      const [toast, setToast] = useState(null) // {seq, ok, message}
      const seqRef = useRef(0)

      useEffect(() => {
        const handler = (e) => {
          const d = (e && e.detail) || {}
          seqRef.current += 1
          setToast({
            seq: seqRef.current,
            ok: d.ok === true,
            message: (d.ok ? (d.title || '') : (d.message || '')),
          })
        }
        window.addEventListener(RESULT_EVENT, handler)
        return () => window.removeEventListener(RESULT_EVENT, handler)
      }, [])

      if (!toast) return null
      const text = toast.ok
        ? __t('toast.success') + toast.message
        : (toast.message || __t('toast.failed'))
      const icon = toast.ok
        ? React.createElement(IconCheckOutline16, { size: 14 })
        : React.createElement(IconWarningOutline16, { size: 14 })
      return React.createElement(Toast, {
        key: toast.seq,
        text,
        icon,
        onDone: () => setToast(null),
      })
    }

    // --- apply ----------------------------------------------------------------

    /** 接管 locale 服务并注册中英文字典。 */
    function adoptLocale(locale, ctx) {
      if (!locale) return
      __locale = locale
      try {
        if (typeof locale.register === 'function') {
          ctx.effect(() => locale.register(NS, { zh: zhDict, en: enDict }))
        }
      } catch { /* namespace already registered: keep the existing copy */ }
    }

    /**
     * 客户端插件入口：注册头部按钮、反馈 overlay 与菜单注入。
     * - 参数类型：ctx -- Context（client root）。
     * - 返回值：无。
     * - 调用样例：由 dsh-client-modules 按 inject/apply 约定调用。
     */
    function apply(ctx) {
      __ctx = ctx
      // remote.commands 是 dotted 控制器：必须经 ctx.get('remote.commands') 或
      // 注入作用域取得，直接读 bare `remote` 根的 .commands 会抛 without inject。
      __commands = __readCommands(__ctx)
      if (!__commands) {
        ctx.inject(['remote.commands'], (sub) => {
          __scope = sub
          __commands = __readCommands(sub)
        })
      }
      __models = readRemoteModels(__ctx)
      if (!__models) {
        try {
          ctx.inject(['remote.models'], (sub) => { __models = readRemoteModels(sub) })
        } catch { /* 旧核心没有模型目录服务：设置页回退内置档位 */ }
      }
      __sessionsSvc = __lookup('sessions')
      if (!__sessionsSvc) {
        ctx.inject(['sessions'], (sub) => {
          __scope = sub
          __sessionsSvc = sub.sessions
        })
      }
      adoptLocale(ctx.get('locale'), ctx)
      if (!__locale) {
        ctx.inject(['locale'], (sub) => {
          __scope = sub
          adoptLocale(__readService(sub, 'locale') || sub.locale, ctx)
          refreshMenuLabel()
        })
      }
      ctx.on('locale/change', refreshMenuLabel)
      ctx.slots.inject(SLOT, () => ctx.slots.register({
        name: SLOT,
        id: ROW_ID,
        order: ROW_ORDER,
        ...(__locale ? { locale: NS } : {}),
      }, RegenerateTitleButton))
      ctx.slots.inject(OVERLAY_SLOT, () => ctx.slots.register({
        name: OVERLAY_SLOT,
        id: OVERLAY_ID,
        order: 100,
        ...(__locale ? { locale: NS } : {}),
      }, TitleFeedbackHost))
      // 核心「本地插件」页里的分页（本插件只贡献这一个 tab，不占用设置导航行）。
      ctx.slots.inject(TAB_SLOT, () => ctx.slots.register({
        name: TAB_SLOT,
        id: TAB_ID,
        order: TAB_ORDER,
        label: () => __t('tab.title'),
        ...(__locale ? { locale: NS } : {}),
      }, SettingsSection))
      installMenuInjection()
    }

    // Test-only hooks: exposed only when the harness sets window.__DSH_TEST__,
    // so the logic harness can drive the module-scoped helpers without a
    // browser (see test/bundle.test.mjs). `reset` clears the module-level
    // service handles so each harness boot starts from a clean slate. Inert
    // in production (apply runs once per page life).
    if (typeof window !== 'undefined' && window.__DSH_TEST__) {
      window.__sessionTitleRegenTest = {
        executeRegenerate,
        resolveSessionIdByTitle,
        ensureMenuItem,
        findOpenSessionRow,
        readRowTitle,
        __t,
        SettingsSection,
        settingsFromRow,
        readSettings,
        saveSettings,
        readRemoteSettings,
        readRemoteModels,
        normalizeEffortId,
        providerGroupsOf,
        effortIdsFor,
        defaultEffortFor,
        readModelCatalog,
        unwrapResult,
        clampInt,
        activeEffortOf,
        sameSettings,
        effectiveSummary,
        TAB_SLOT,
        SETTINGS_NS,
        EFFORT_OPTIONS,
        ACTIVE_EFFORT_OPTIONS,
        SETTINGS_DEFAULTS,
        reset() {
          __scope = null
          __ctx = null
          __commands = null
          __sessionsSvc = null
          __models = null
          __locale = null
          __menuInstalled = false
        },
      }
    }

    // The loader gates apply() until `slots` exists; remote/sessions/locale
    // are resolved independently above through deferred injects.
    return { apply, inject: ['slots'] }
      },
      "sidebar-footer-stack": (require) => {
    const MARKER = '/* dsh-sidebar-footer-stack */'
    const STYLE_ID = 'dsh-sidebar-footer-stack'
    const FOOT_AREA_SELECTOR = '[class*="_footArea"]'
    const FOOTER_ACTIONS_SELECTOR = '[class*="_footerActions"]'

    const doc = () => (typeof document === 'undefined' ? null : document)

    /** The stylesheet the host half put in <head>, or null when this page never got it. */
    function findInjectedStyle() {
      const d = doc()
      if (!d) return null
      try {
        if (typeof d.getElementById === 'function') {
          const byId = d.getElementById(STYLE_ID)
          if (byId) return byId
        }
        const styles = typeof d.querySelectorAll === 'function' ? d.querySelectorAll('style') : []
        for (const node of Array.from(styles)) {
          if (node && typeof node.textContent === 'string' && node.textContent.indexOf(MARKER) >= 0) return node
        }
      } catch {
        // Managed-DOM quirks must never break the panel.
      }
      return null
    }

    /**
     * 真正的 footer 条目列表：槽位只有一个子元素且它自己还有子元素时，那个子元素
     * 是核心的包装层，条目在它里面；否则直接子元素就是条目。
     * @param {Element} actions footerActions 容器
     * @returns {Element[]}
     */
    function itemsOf(actions) {
      const kids = actions && actions.children ? Array.from(actions.children) : []
      if (kids.length === 1) {
        const sole = kids[0]
        const inner = sole && sole.children ? Array.from(sole.children) : []
        if (inner.length > 0) return inner
      }
      return kids
    }

    /** One read-only snapshot of the footer slot. Never throws. */
    function snapshot() {
      const d = doc()
      const out = {
        installed: false,
        hasFootArea: false,
        hasFooterActions: false,
        count: 0,
        entries: [],
        flexDirection: null,
        width: null,
        stacked: false,
        single: false,
      }
      try {
        out.installed = findInjectedStyle() !== null
        const foot = d && typeof d.querySelector === 'function' ? d.querySelector(FOOT_AREA_SELECTOR) : null
        out.hasFootArea = !!foot
        const actions = foot && typeof foot.querySelector === 'function' ? foot.querySelector(FOOTER_ACTIONS_SELECTOR) : null
        out.hasFooterActions = !!actions
        if (actions) {
          const view = typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
            ? window.getComputedStyle(actions)
            : null
          if (view) {
            out.flexDirection = view.flexDirection || null
            out.width = view.width || null
          }
          const items = itemsOf(actions)
          out.count = items.length
          out.single = out.count <= 1
          out.entries = items.map((node) => {
            let box = null
            try {
              if (node && typeof node.getBoundingClientRect === 'function') {
                const rect = node.getBoundingClientRect()
                box = { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) }
              }
            } catch {
              box = null
            }
            return {
              className: (node && node.className ? String(node.className) : '').slice(0, 80),
              box,
            }
          })
          // 几何判断比读 flexDirection 可靠：竖排时第二个条目的 y 一定大于第一个。
          // 隐藏/未布局（宽 0）时退回 flexDirection 判断。
          const first = out.entries[0] && out.entries[0].box
          const second = out.entries[1] && out.entries[1].box
          if (first && second && first.w > 0 && second.w > 0) {
            out.stacked = second.y > first.y
          } else {
            out.stacked = out.flexDirection === 'column'
          }
        }
      } catch {
        // 观测失败时按「未生效」上报，不抛给宿主。
      }
      return out
    }

    /** Human-readable verdict for DevTools / support threads (zh). */
    function report() {
      const state = snapshot()
      if (!state.installed) {
        return { ...state, ok: false, note: '页面里没有本插件的 <style>：Web 端刷新页面，桌面端重启 DSH Desktop。' }
      }
      if (!state.hasFootArea) {
        return { ...state, ok: false, note: '没找到侧边栏 footer 容器：核心类名后缀变了，或当前 UI 不渲染 footer（Windows 标题栏模式下收起侧边栏会隐藏 footArea）。' }
      }
      if (!state.hasFooterActions) {
        return { ...state, ok: false, note: 'footArea 在，但里面没有 footerActions：核心结构变了，或侧边栏正处于收起动画中。' }
      }
      if (state.single) {
        return { ...state, ok: true, note: 'footer 只有 ' + state.count + ' 个条目，按设计保持核心居中布局。' }
      }
      if (state.stacked) {
        return { ...state, ok: true, note: '已竖排：' + state.count + ' 个条目各占一行，容器宽 ' + state.width + '。' }
      }
      return {
        ...state,
        ok: false,
        note: '样式已注入但仍横向（条目 ' + state.count + ' 个，容器宽 ' + state.width + '）：可能有插件覆盖了 flex-direction，或核心 DOM 结构变了。',
      }
    }

    function apply() {
      if (typeof window === 'undefined') return
      window.__dshSidebarFooterStack = {
        marker: MARKER,
        styleId: STYLE_ID,
        snapshot,
        report,
        itemsOf,
        styleEl: findInjectedStyle,
      }
      try {
        const state = snapshot()
        if (!state.installed) {
          console.warn('[dsh-sidebar-footer-stack] 未找到注入的样式；Web 端刷新页面、桌面端重启 DSH Desktop。')
        } else if (state.hasFooterActions && !state.single && !state.stacked) {
          console.warn('[dsh-sidebar-footer-stack] 样式已在，但 footer 仍横向（' + state.count + ' 个条目）；在 DevTools 里跑 window.__dshSidebarFooterStack.report() 看原因。')
        }
      } catch {
        // 诊断绝不打扰页面。
      }
    }

    return { apply, inject: [] }
      },
      "terminal-font": (require) => {
    const React = require('react')
    const { useCallback, useEffect, useRef, useState } = React

    // --- constants ------------------------------------------------------------

    const NS = 'terminal-font'
    const SETTINGS_NS = 'terminal-font'
    const TAB_SLOT = 'settings.localPlugins.tab'
    const TAB_ID = 'terminal-font'
    const TAB_ORDER = 46

    const MONO_FAMILY = 'DSH Terminal Mono'
    const CJK_FAMILY = 'DSH Terminal CJK'
    const STYLE_MARKER = '/* dsh-terminal-font */'
    const TERMINAL_FONT_SIZE_PX = 13
    /** Consolas advance: 1126/2048 em — the cell width the injected CSS must preserve. */
    const CONSOLAS_ADVANCE_EM = 1126 / 2048
    const SIZE_ADJUST_MIN = 10
    const SIZE_ADJUST_MAX = 400
    const CELL_TOLERANCE_PX = 0.05

    const SETTINGS_DEFAULTS = {
      enabled: true,
      monoFont: '0xProto Nerd Font Mono, 0xProto Nerd Font',
      cjkFont: 'Sarasa Term SC Nerd',
      monoSizeAdjust: 88.6781,
      cjkSizeAdjust: 109.9609,
    }

    // --- locale ---------------------------------------------------------------

    const zhDict = {
      'tab.title': '终端字体',
      'intro': '侧边栏终端（xterm）用核心硬编码的 Consolas 字体栈，Powerline / Nerd Font 图标会显示成豆腐块。本插件往页面注入两条带 size-adjust 的 @font-face，把本地 Nerd Font 的字符宽度归一到 Consolas 13px 的单元格宽度，所以列宽与光标位置不变。',
      'diag.title': '诊断',
      'diag.refresh': '重新检测',
      'diag.running': '检测中…',
      'diag.injected': 'CSS 注入',
      'diag.injectedYes': '已注入',
      'diag.injectedNo': '未注入（Web 端刷新页面；桌面端需重启 DSH Desktop）',
      'diag.fontMono': 'Nerd Font 字形',
      'diag.fontCjk': '中文字体',
      'diag.fontSize': '终端字号',
  'diag.fontSizeValue': '{v}px（由核心固定）',
  'diag.cell': '终端单元格宽度',
      'diag.cellValue': '实测 {m}px / 目标 {t}px',
      'diag.cellMismatch': '实测与目标不一致：字号或字体栈被改过？',
      'diag.noTerminal': '未检测到终端（先打开侧边栏终端再检测）',
      'diag.stack': '终端字体栈',
      'diag.status.loaded': '已加载',
      'diag.status.loading': '加载中',
      'diag.status.unloaded': '未加载',
      'diag.status.error': '加载失败（本机没装这个字体？）',
      'diag.status.missing': '未声明（CSS 未注入，或字体族名不匹配）',
      'settings.title': '设置',
      'settings.enabled': '启用注入',
      'settings.enabledHint': '关掉后页面回到核心字体栈。',
      'settings.monoFont': '等宽 / Nerd Font 候选',
      'settings.monoFontHint': '逗号分隔，按顺序 local() 匹配，命中即用。',
      'settings.cjkFont': '中文字体候选',
      'settings.cjkFontHint': '同上；全角宽度会被缩放到 2 个单元格。',
      'settings.monoAdjust': '等宽 size-adjust (%)',
      'settings.monoAdjustHint': '88.6781 让 0xProto Nerd Font（advance 0.62em）对齐 Consolas 13px。',
      'settings.cjkAdjust': '中文 size-adjust (%)',
      'settings.cjkAdjustHint': '109.9609 让 Sarasa Term SC Nerd（advance 0.5em）对齐 Consolas 13px。',
      'settings.save': '保存',
      'settings.saving': '保存中…',
      'settings.reset': '恢复默认',
      'settings.reload': '重新读取',
      'settings.dirty': '● 有未保存改动',
      'settings.clean': '与已保存值一致',
      'settings.savedHint': '已保存：Web 端刷新页面生效，桌面端需重启 DSH Desktop。',
      'settings.error': '设置请求失败：',
    }

    const enDict = {
      'tab.title': 'Terminal font',
      'intro': 'The sidebar terminal (xterm) uses the core hard-coded Consolas stack, so Powerline / Nerd Font glyphs render as tofu. This plugin injects two @font-face rules with size-adjust that normalize a locally installed Nerd Font to the Consolas 13px cell width, keeping columns and the cursor on the same grid.',
      'diag.title': 'Diagnostics',
      'diag.refresh': 'Re-check',
      'diag.running': 'Checking…',
      'diag.injected': 'CSS injection',
      'diag.injectedYes': 'injected',
      'diag.injectedNo': 'not injected (reload the page; Desktop needs a DSH Desktop restart)',
      'diag.fontMono': 'Nerd Font glyphs',
      'diag.fontCjk': 'CJK face',
      'diag.fontSize': 'Font size',
  'diag.fontSizeValue': '{v}px (fixed by the core)',
  'diag.cell': 'Terminal cell width',
      'diag.cellValue': 'measured {m}px / target {t}px',
      'diag.cellMismatch': 'Measured width differs from the target: font-size or stack changed?',
      'diag.noTerminal': 'No terminal found (open the sidebar terminal, then re-check)',
      'diag.stack': 'Terminal font stack',
      'diag.status.loaded': 'loaded',
      'diag.status.loading': 'loading',
      'diag.status.unloaded': 'not loaded yet',
      'diag.status.error': 'failed to load (font not installed?)',
      'diag.status.missing': 'not declared (CSS not injected, or family name mismatch)',
      'settings.title': 'Settings',
      'settings.enabled': 'Enable injection',
      'settings.enabledHint': 'Off returns the page to the core font stack.',
      'settings.monoFont': 'Mono / Nerd Font candidates',
      'settings.monoFontHint': 'Comma separated; local() is tried in order, first hit wins.',
      'settings.cjkFont': 'CJK candidates',
      'settings.cjkFontHint': 'Same syntax; full-width glyphs scale to 2 cells.',
      'settings.monoAdjust': 'Mono size-adjust (%)',
      'settings.monoAdjustHint': '88.6781 aligns 0xProto Nerd Font (0.62em advance) to Consolas 13px.',
      'settings.cjkAdjust': 'CJK size-adjust (%)',
      'settings.cjkAdjustHint': '109.9609 aligns Sarasa Term SC Nerd (0.5em advance) to Consolas 13px.',
      'settings.save': 'Save',
      'settings.saving': 'Saving…',
      'settings.reset': 'Restore defaults',
      'settings.reload': 'Reload',
      'settings.dirty': '● Unsaved changes',
      'settings.clean': 'Matches the saved value',
      'settings.savedHint': 'Saved: reload the page on web, restart DSH Desktop otherwise.',
      'settings.error': 'Settings request failed: ',
    }

    var __locale = null
    var __ctx = null
    var __scope = null

    function localeFallbackLang() {
      if (typeof navigator === 'undefined') return 'zh'
      for (const tag of (navigator.languages || []).concat([navigator.language])) {
        const primary = String(tag || '').toLowerCase().split('-')[0]
        if (primary === 'zh' || primary === 'en') return primary
      }
      return 'zh'
    }

    /** 解析一条文案：优先 locale 服务，回退浏览器语言嗅探字典。 */
    function __t(key) {
      if (__locale && typeof __locale.translate === 'function') {
        const text = __locale.translate(NS, key)
        if (typeof text === 'string' && text !== key) return text
      }
      return (localeFallbackLang() === 'en' ? enDict : zhDict)[key] || key
    }

    /** 文案模板：把 {name} 占位符换成实参。 */
    function __tf(key, params) {
      let text = __t(key)
      const source = params && typeof params === 'object' ? params : {}
      for (const name_ of Object.keys(source)) {
        text = text.split('{' + name_ + '}').join(String(source[name_]))
      }
      return text
    }

    /** 随 locale 快照变化重渲染。 */
    function useLocaleRevision() {
      const [, setRev] = useState(0)
      useEffect(() => {
        if (!__locale || typeof __locale.subscribe !== 'function') return undefined
        return __locale.subscribe(() => setRev((v) => v + 1))
      }, [])
    }

    // --- diagnostics (pure enough to unit-test with a stub document) -----------

    function clampNumber(value, min, max, fallback) {
      const n = typeof value === 'number' ? value : Number(value)
      if (!Number.isFinite(n)) return fallback
      if (n < min) return min
      if (n > max) return max
      return n
    }

    function normalizeFaceName(value) {
      return String(value || '').replace(/^["']/, '').replace(/["']$/, '').toLowerCase()
    }

    /** 页面 <head> / <body> 里是否存在本插件注入的样式（看 marker 注释）。 */
    function styleInjected(doc) {
      try {
        if (!doc || typeof doc.querySelectorAll !== 'function') return false
        for (const node of doc.querySelectorAll('style')) {
          if (String((node && node.textContent) || '').indexOf(STYLE_MARKER) >= 0) return true
        }
      } catch { /* 探测失败按未注入处理 */ }
      return false
    }

    /** 收集当前文档里已声明的 FontFace（FontFaceSet 是 iterable）。 */
    function collectFontFaces(doc) {
      const faces = []
      try {
        const fonts = doc && doc.fonts
        if (!fonts) return faces
        if (typeof fonts.forEach === 'function') {
          fonts.forEach((face) => faces.push(face))
          return faces
        }
        if (typeof fonts[Symbol.iterator] === 'function') {
          for (const face of fonts) faces.push(face)
        }
      } catch { /* 按空集合处理 */ }
      return faces
    }

    /** 某个注入 family 的 FontFace 状态；没有声明返回 'missing'。 */
    function pickFaceStatus(faces, family) {
      const wanted = normalizeFaceName(family)
      let found = null
      for (const face of faces || []) {
        if (normalizeFaceName(face && face.family) === wanted) found = face
      }
      if (!found) return 'missing'
      const status = String(found.status || '')
      return status === 'loaded' || status === 'loading' || status === 'error' ? status : 'unloaded'
    }

    /**
     * 触发 local() 源解析并回报两个 family 的状态。
     * load() 是让浏览器真正去解析 @font-face 的唯一手段：没装字体时 FontFace 会落到 'error'。
     */
    async function probeFonts(doc) {
      const fonts = doc && doc.fonts
      const trigger = async (family) => {
        try {
          if (fonts && typeof fonts.load === 'function') await fonts.load('13px "' + family + '"', 'W')
        } catch { /* 加载失败由 status 反映 */ }
      }
      await trigger(MONO_FAMILY)
      await trigger(CJK_FAMILY)
      const faces = collectFontFaces(doc)
      return { mono: pickFaceStatus(faces, MONO_FAMILY), cjk: pickFaceStatus(faces, CJK_FAMILY) }
    }

    /** 终端文本宿主的真实字号与字体栈（没开终端时 null）。 */
    function readTerminalProbe(doc) {
      try {
        if (!doc || typeof doc.querySelector !== 'function') return null
        const el = doc.querySelector('.xterm-rows') || doc.querySelector('.xterm')
        if (!el) return null
        const view = doc.defaultView || (typeof window !== 'undefined' ? window : null)
        if (!view || typeof view.getComputedStyle !== 'function') return null
        const style = view.getComputedStyle(el)
        const size = Number.parseFloat(style && style.fontSize)
        return {
          fontFamily: (style && style.fontFamily) || '',
          fontSizePx: Number.isFinite(size) ? size : TERMINAL_FONT_SIZE_PX,
        }
      } catch { return null }
    }

    /**
     * 用离屏 span 在真实渲染路径上量单元格宽度（canvas measureText 不保证应用 size-adjust）。
     * - 参数类型：doc -- Document；fontFamily -- computed font-family 串；fontSizePx -- number。
     * - 返回值：number | null —— 单字符平均宽度，量不到返回 null。
     * - 调用样例：measureCellWidth(document, getComputedStyle(el).fontFamily, 13)
     */
    function measureCellWidth(doc, fontFamily, fontSizePx, sample) {
      try {
        if (!doc || typeof doc.createElement !== 'function' || !doc.body) return null
        const glyph = typeof sample === 'string' && sample ? sample : 'M'
        const repeats = 32
        const span = doc.createElement('span')
        span.textContent = new Array(repeats + 1).join(glyph)
        span.style.cssText = 'position:absolute;left:-9999px;top:0;visibility:hidden;white-space:pre;'
          + 'font-family:' + fontFamily + ';font-size:' + fontSizePx + 'px;line-height:normal;'
        doc.body.appendChild(span)
        let width = 0
        try {
          const rect = typeof span.getBoundingClientRect === 'function' ? span.getBoundingClientRect() : null
          width = rect && rect.width ? rect.width / repeats : 0
        } finally {
          if (doc.body.removeChild) doc.body.removeChild(span)
        }
        return Number.isFinite(width) && width > 0 ? width : null
      } catch { return null }
    }

    /** 一次完整探测：注入态 + 两个 family 状态 + 单元格宽度（异步，含字体加载）。 */
    async function runDiagnostics(doc) {
      const target = doc || (typeof document !== 'undefined' ? document : null)
      const injected = styleInjected(target)
      const faces = await probeFonts(target)
      const terminal = readTerminalProbe(target)
      const measured = terminal ? measureCellWidth(target, terminal.fontFamily, terminal.fontSizePx) : null
      const expected = terminal ? terminal.fontSizePx * CONSOLAS_ADVANCE_EM : null
      const cellOk = measured !== null && expected !== null && Math.abs(measured - expected) <= CELL_TOLERANCE_PX
      return { injected, faces, terminal, measured, expected, cellOk }
    }

    /** 宽度显示：保留 3 位小数（7.1474609375 -> "7.147"）。 */
    function formatPx(value) {
      if (!Number.isFinite(value)) return '—'
      return String(Math.round(value * 1000) / 1000)
    }

    // --- settings service ------------------------------------------------------

    /**
     * 逐候选读取客户端 remote.settings 控制器：每个候选各自 try —— 真身 ctx 对
     * 未注入的裸属性会抛 `cannot get property "settings" without inject`。
     */
    function readRemoteSettings(scope) {
      if (!scope) return null
      try {
        if (typeof scope.get === 'function') {
          const viaGet = scope.get('remote.settings')
          if (viaGet) return viaGet
        }
      } catch { /* 未挂载的名字：下一个候选 */ }
      try {
        const viaKey = scope['remote.settings']
        if (viaKey) return viaKey
      } catch { /* guarded */ }
      let remote = null
      try { if (typeof scope.get === 'function') remote = scope.get('remote') || null } catch { /* 未注入 */ }
      if (!remote) { try { remote = scope.remote || null } catch { /* guarded */ } }
      if (remote) {
        try { const viaRemote = remote.settings || null; if (viaRemote) return viaRemote } catch { /* guarded */ }
      }
      try {
        if (typeof scope.get === 'function') {
          const shortGet = scope.get('settings')
          if (shortGet && typeof shortGet.describe === 'function') return shortGet
        }
      } catch { /* 未注入 */ }
      try {
        const viaProp = scope.settings || null
        if (viaProp && typeof viaProp.describe === 'function') return viaProp
      } catch { /* guarded */ }
      return null
    }

    /** 解 typert 信封 {ok,value} / {ok:false,error}。 */
    function unwrapResult(response) {
      if (response && typeof response === 'object' && 'ok' in response) {
        if (response.ok === false) {
          const err = response.error
          const message = (err && (err.message || err.code)) || 'settings-request-failed'
          const failure = new Error(String(message))
          failure.remoteError = err || null
          throw failure
        }
        return Object.prototype.hasOwnProperty.call(response, 'value') ? response.value : response
      }
      return response
    }

    function isPlainObject(value) {
      return !!value && typeof value === 'object' && !Array.isArray(value)
    }

    /** describe() 里本命名空间那一行 → 五个设置项（缺字段/非法值回落默认）。 */
    function settingsFromRow(row) {
      const value = isPlainObject(row && row.value) ? row.value : {}
      const source = value.settings && isPlainObject(value.settings) ? value.settings : value
      return {
        enabled: source.enabled !== false,
        monoFont: typeof source.monoFont === 'string' ? source.monoFont : SETTINGS_DEFAULTS.monoFont,
        cjkFont: typeof source.cjkFont === 'string' ? source.cjkFont : SETTINGS_DEFAULTS.cjkFont,
        monoSizeAdjust: clampNumber(source.monoSizeAdjust, SIZE_ADJUST_MIN, SIZE_ADJUST_MAX, SETTINGS_DEFAULTS.monoSizeAdjust),
        cjkSizeAdjust: clampNumber(source.cjkSizeAdjust, SIZE_ADJUST_MIN, SIZE_ADJUST_MAX, SETTINGS_DEFAULTS.cjkSizeAdjust),
      }
    }

    /** 读一次设置：describe() → 找 ns === SETTINGS_NS 的那一行。 */
    async function readSettings(settings) {
      if (!settings || typeof settings.describe !== 'function') throw new Error('settings-unavailable')
      const view = unwrapResult(await settings.describe())
      const namespaces = view && Array.isArray(view.namespaces) ? view.namespaces : []
      const row = namespaces.find((entry) => entry && entry.ns === SETTINGS_NS) || null
      return { settings: settingsFromRow(row), row }
    }

    /**
     * 写一次设置（标量键，深合并即可）。
     * revision 是编辑基线：必须原样作为 settings.update 的第三参传给宿主；
     * 保存成功后宿主返回的新 revision 挂在返回值的不可枚举 __revision 上，
     * 调用方用它作为下一次写入的基线（旧调用方不传 revision 时保持 undefined，
     * 写失败由 unwrapResult 抛出，绝不自动换新 revision 重试）。
     */
    async function saveSettings(settings, patch, revision) {
      if (!settings || typeof settings.update !== 'function') throw new Error('settings-unavailable')
      const source = isPlainObject(patch) ? patch : {}
      const payload = {
        enabled: source.enabled !== false,
        monoFont: typeof source.monoFont === 'string' ? source.monoFont : SETTINGS_DEFAULTS.monoFont,
        cjkFont: typeof source.cjkFont === 'string' ? source.cjkFont : SETTINGS_DEFAULTS.cjkFont,
        monoSizeAdjust: clampNumber(source.monoSizeAdjust, SIZE_ADJUST_MIN, SIZE_ADJUST_MAX, SETTINGS_DEFAULTS.monoSizeAdjust),
        cjkSizeAdjust: clampNumber(source.cjkSizeAdjust, SIZE_ADJUST_MIN, SIZE_ADJUST_MAX, SETTINGS_DEFAULTS.cjkSizeAdjust),
      }
      const result = unwrapResult(await settings.update(SETTINGS_NS, payload, revision))
      const nextRevision = result && typeof result === 'object' && typeof result.revision === 'string' ? result.revision : undefined
      if (nextRevision !== undefined) Object.defineProperty(payload, '__revision', { value: nextRevision, enumerable: false, configurable: true })
      return payload
    }

    /** 五项设置是否等价（size-adjust 按夹取后的数值比较）。 */
    function sameSettings(a, b) {
      const left = isPlainObject(a) ? a : {}
      const right = isPlainObject(b) ? b : {}
      return (left.enabled !== false) === (right.enabled !== false)
        && String(left.monoFont || '') === String(right.monoFont || '')
        && String(left.cjkFont || '') === String(right.cjkFont || '')
        && clampNumber(left.monoSizeAdjust, SIZE_ADJUST_MIN, SIZE_ADJUST_MAX, SETTINGS_DEFAULTS.monoSizeAdjust)
          === clampNumber(right.monoSizeAdjust, SIZE_ADJUST_MIN, SIZE_ADJUST_MAX, SETTINGS_DEFAULTS.monoSizeAdjust)
        && clampNumber(left.cjkSizeAdjust, SIZE_ADJUST_MIN, SIZE_ADJUST_MAX, SETTINGS_DEFAULTS.cjkSizeAdjust)
          === clampNumber(right.cjkSizeAdjust, SIZE_ADJUST_MIN, SIZE_ADJUST_MAX, SETTINGS_DEFAULTS.cjkSizeAdjust)
    }

    // --- styles ----------------------------------------------------------------

    const STY = {
      wrap: { display: 'flex', flexDirection: 'column', gap: '14px', fontSize: '13px', lineHeight: 1.6 },
      card: { border: '1px solid var(--dsw-border,rgba(127,127,127,.25))', borderRadius: '10px', padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: '10px' },
      field: { display: 'flex', flexDirection: 'column', gap: '4px' },
      row: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
      title: { fontSize: '13px', fontWeight: 600 },
      label: { fontSize: '13px', fontWeight: 500 },
      hint: { color: 'var(--dsw-text-secondary,#8b8b8b)', fontSize: '12px' },
      mono: { fontFamily: 'ui-monospace, Consolas, monospace', fontSize: '12px', wordBreak: 'break-all' },
      input: { width: '100%', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--dsw-border,rgba(127,127,127,.3))', background: 'transparent', color: 'inherit', font: 'inherit', boxSizing: 'border-box' },
      num: { width: '120px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--dsw-border,rgba(127,127,127,.3))', background: 'transparent', color: 'inherit', font: 'inherit', boxSizing: 'border-box' },
      btn: { padding: '5px 12px', borderRadius: '6px', border: '1px solid var(--dsw-border,rgba(127,127,127,.3))', background: 'transparent', color: 'inherit', cursor: 'pointer', font: 'inherit' },
      btnPrimary: { padding: '5px 12px', borderRadius: '6px', border: '1px solid var(--dsw-accent,#4c8bf5)', background: 'var(--dsw-accent,#4c8bf5)', color: '#fff', cursor: 'pointer', font: 'inherit' },
      ok: { color: 'var(--dsw-success,#2e9e5b)', fontSize: '12px' },
      bad: { color: 'var(--dsw-danger,#d9534f)', fontSize: '12px' },
    }

    /** 一行诊断：左标签 + 右值（值可带语气色）。 */
    function diagRow(key, label, value, tone) {
      return React.createElement('div', { key, style: STY.row }, [
        React.createElement('span', { key: 'l', style: Object.assign({}, STY.hint, { minWidth: '132px' }) }, label),
        React.createElement('span', { key: 'v', style: tone === 'ok' ? STY.ok : (tone === 'bad' ? STY.bad : Object.assign({}, STY.mono)) }, value),
      ])
    }

    /**
     * 设置分页组件（槽位 settings.localPlugins.tab，无 props）。
     * - 参数类型：无。
     * - 返回值：React 元素。
     * - 调用样例：由 slots 以 settings.localPlugins.tab 注册。
     */
    function SettingsSection() {
      useLocaleRevision()
      const [diag, setDiag] = useState(null)
      const [probing, setProbing] = useState(true)
      const [draft, setDraft] = useState(null)
      const [baseline, setBaseline] = useState(null)
      const [busy, setBusy] = useState(null)
      const [notice, setNotice] = useState(null)
      const [failure, setFailure] = useState(null)
      const settingsRef = useRef(undefined)
      const revisionRef = useRef(undefined)

      const settingsOf = () => {
        if (settingsRef.current === undefined) settingsRef.current = readRemoteSettings(__ctx)
        return settingsRef.current
      }

      const recheck = useCallback(async () => {
        setProbing(true)
        try {
          const result = await runDiagnostics(typeof document !== 'undefined' ? document : null)
          setDiag(result)
        } catch (error) {
          setDiag({ error: error && error.message ? String(error.message) : String(error) })
        } finally {
          setProbing(false)
        }
      }, [])

      const load = useCallback(async () => {
        setBusy('load')
        setFailure(null)
        try {
          const result = await readSettings(settingsOf())
          revisionRef.current = result.row && typeof result.row.revision === 'string' ? result.row.revision : undefined
          setDraft(result.settings)
          setBaseline(result.settings)
          setNotice(null)
        } catch (error) {
          setFailure(error && error.message ? String(error.message) : String(error))
        } finally {
          setBusy(null)
        }
      }, [])

      useEffect(() => { recheck() }, [recheck])
      useEffect(() => { load() }, [load])

      const save = useCallback(async () => {
        if (!draft) return
        setBusy('save')
        setNotice(null)
        setFailure(null)
        try {
          const saved = await saveSettings(settingsOf(), draft, revisionRef.current)
          if (saved && typeof saved.__revision === 'string') revisionRef.current = saved.__revision
          setDraft(saved)
          setBaseline(saved)
          setNotice(__t('settings.savedHint'))
        } catch (error) {
          setFailure(error && error.message ? String(error.message) : String(error))
        } finally {
          setBusy(null)
        }
      }, [draft])

      const value = draft || SETTINGS_DEFAULTS
      const locked = busy !== null
      const patch = (bucket) => setDraft(Object.assign({}, value, bucket))
      const dirty = draft !== null && baseline !== null && !sameSettings(draft, baseline)

      const statusOf = (status) => __t('diag.status.' + status)

      const diagCard = React.createElement('div', { key: 'diag', style: STY.card }, [
        React.createElement('div', { key: 'head', style: STY.row }, [
          React.createElement('span', { key: 't', style: STY.title }, __t('diag.title')),
          React.createElement('button', {
            key: 'refresh', type: 'button', style: STY.btn, disabled: probing, onClick: recheck,
          }, probing ? __t('diag.running') : __t('diag.refresh')),
        ]),
        !diag ? React.createElement('div', { key: 'wait', style: STY.hint }, __t('diag.running')) : null,
        diag && diag.error ? React.createElement('div', { key: 'err', style: STY.bad }, diag.error) : null,
        diag && !diag.error ? diagRow('inj', __t('diag.injected'),
          diag.injected ? __t('diag.injectedYes') : __t('diag.injectedNo'),
          diag.injected ? 'ok' : 'bad') : null,
        diag && !diag.error ? diagRow('mono', __t('diag.fontMono'), MONO_FAMILY + ' · ' + statusOf(diag.faces.mono),
          diag.faces.mono === 'loaded' ? 'ok' : 'bad') : null,
        diag && !diag.error ? diagRow('cjk', __t('diag.fontCjk'), CJK_FAMILY + ' · ' + statusOf(diag.faces.cjk),
          diag.faces.cjk === 'loaded' ? 'ok' : 'bad') : null,
        diag && !diag.error ? diagRow('size', __t('diag.fontSize'),
          diag.terminal ? __tf('diag.fontSizeValue', { v: formatPx(diag.terminal.fontSizePx) }) : __t('diag.noTerminal'),
          null) : null,
        diag && !diag.error ? diagRow('cell', __t('diag.cell'),
          diag.terminal
            ? __tf('diag.cellValue', { m: formatPx(diag.measured), t: formatPx(diag.expected) })
            : __t('diag.noTerminal'),
          diag.terminal ? (diag.cellOk ? 'ok' : 'bad') : null) : null,
        diag && !diag.error && diag.terminal && !diag.cellOk
          ? React.createElement('div', { key: 'cellhint', style: STY.hint }, __t('diag.cellMismatch')) : null,
        diag && !diag.error && diag.terminal
          ? React.createElement('div', { key: 'stack', style: STY.field }, [
              React.createElement('div', { key: 'l', style: STY.hint }, __t('diag.stack')),
              React.createElement('div', { key: 'v', style: STY.mono }, diag.terminal.fontFamily),
            ]) : null,
      ])

      const settingsCard = React.createElement('div', { key: 'settings', style: STY.card }, [
        React.createElement('div', { key: 't', style: STY.title }, __t('settings.title')),
        React.createElement('label', { key: 'enabled', style: STY.row }, [
          React.createElement('input', {
            key: 'box', type: 'checkbox', checked: value.enabled !== false, disabled: locked,
            style: { margin: 0 },
            onChange: (event) => patch({ enabled: !!(event && event.target && event.target.checked) }),
          }),
          React.createElement('span', { key: 'l', style: STY.label }, __t('settings.enabled')),
        ]),
        React.createElement('div', { key: 'enabledHint', style: STY.hint }, __t('settings.enabledHint')),
        React.createElement('div', { key: 'mono', style: STY.field }, [
          React.createElement('div', { key: 'l', style: STY.label }, __t('settings.monoFont')),
          React.createElement('input', {
            key: 'i', type: 'text', value: String(value.monoFont), disabled: locked, style: STY.input,
            onChange: (event) => patch({ monoFont: event && event.target ? event.target.value : '' }),
          }),
          React.createElement('div', { key: 'h', style: STY.hint }, __t('settings.monoFontHint')),
        ]),
        React.createElement('div', { key: 'cjk', style: STY.field }, [
          React.createElement('div', { key: 'l', style: STY.label }, __t('settings.cjkFont')),
          React.createElement('input', {
            key: 'i', type: 'text', value: String(value.cjkFont), disabled: locked, style: STY.input,
            onChange: (event) => patch({ cjkFont: event && event.target ? event.target.value : '' }),
          }),
          React.createElement('div', { key: 'h', style: STY.hint }, __t('settings.cjkFontHint')),
        ]),
        React.createElement('div', { key: 'adjusts', style: STY.row }, [
          React.createElement('div', { key: 'ma', style: STY.field }, [
            React.createElement('div', { key: 'l', style: STY.label }, __t('settings.monoAdjust')),
            React.createElement('input', {
              key: 'i', type: 'number', min: SIZE_ADJUST_MIN, max: SIZE_ADJUST_MAX, step: '0.0001',
              value: String(value.monoSizeAdjust), disabled: locked, style: STY.num,
              onChange: (event) => patch({ monoSizeAdjust: event && event.target ? event.target.value : '' }),
              onBlur: () => patch({ monoSizeAdjust: clampNumber(value.monoSizeAdjust, SIZE_ADJUST_MIN, SIZE_ADJUST_MAX, SETTINGS_DEFAULTS.monoSizeAdjust) }),
            }),
          ]),
          React.createElement('div', { key: 'ca', style: STY.field }, [
            React.createElement('div', { key: 'l', style: STY.label }, __t('settings.cjkAdjust')),
            React.createElement('input', {
              key: 'i', type: 'number', min: SIZE_ADJUST_MIN, max: SIZE_ADJUST_MAX, step: '0.0001',
              value: String(value.cjkSizeAdjust), disabled: locked, style: STY.num,
              onChange: (event) => patch({ cjkSizeAdjust: event && event.target ? event.target.value : '' }),
              onBlur: () => patch({ cjkSizeAdjust: clampNumber(value.cjkSizeAdjust, SIZE_ADJUST_MIN, SIZE_ADJUST_MAX, SETTINGS_DEFAULTS.cjkSizeAdjust) }),
            }),
          ]),
        ]),
        React.createElement('div', { key: 'mh', style: STY.hint }, __t('settings.monoAdjustHint') + ' ' + __t('settings.cjkAdjustHint')),
        React.createElement('div', { key: 'sep', style: { borderTop: '1px solid var(--dsw-border,rgba(127,127,127,.25))' } }),
        React.createElement('div', { key: 'dirty', style: dirty ? STY.ok : STY.hint }, dirty ? __t('settings.dirty') : __t('settings.clean')),
      ])

      const actions = React.createElement('div', { key: 'actions', style: STY.row }, [
        React.createElement('button', { key: 'save', type: 'button', style: STY.btnPrimary, disabled: locked || !draft, onClick: save },
          busy === 'save' ? __t('settings.saving') : __t('settings.save')),
        React.createElement('button', {
          key: 'reset', type: 'button', style: STY.btn, disabled: locked,
          onClick: () => patch(Object.assign({}, SETTINGS_DEFAULTS)),
        }, __t('settings.reset')),
        React.createElement('button', { key: 'reload', type: 'button', style: STY.btn, disabled: locked, onClick: load }, __t('settings.reload')),
      ])

      return React.createElement('div', { style: STY.wrap }, [
        React.createElement('div', { key: 'intro', style: STY.card }, React.createElement('div', { style: STY.hint }, __t('intro'))),
        diagCard,
        settingsCard,
        actions,
        notice ? React.createElement('div', { key: 'notice', style: STY.ok }, notice) : null,
        failure ? React.createElement('div', { key: 'failure', style: STY.bad }, __t('settings.error') + failure) : null,
      ])
    }

    // --- apply -----------------------------------------------------------------

    /** 接管 locale 服务并注册中英文字典。 */
    function adoptLocale(locale, ctx) {
      if (!locale) return
      __locale = locale
      try {
        if (typeof locale.register === 'function') {
          ctx.effect(() => locale.register(NS, { zh: zhDict, en: enDict }))
        }
      } catch { /* namespace already registered: keep the existing copy */ }
    }

    /**
     * 客户端插件入口：注册设置分页。
     * - 参数类型：ctx -- Context（client root）。
     * - 返回值：无。
     * - 调用样例：由 dsh-client-modules 按 inject/apply 约定调用。
     */
    function apply(ctx) {
      __ctx = ctx
      adoptLocale(ctx.get('locale'), ctx)
      if (!__locale) {
        ctx.inject(['locale'], (sub) => {
          __scope = sub
          let locale = null
          try { locale = typeof sub.get === 'function' ? sub.get('locale') : null } catch { /* guarded */ }
          adoptLocale(locale || sub.locale, ctx)
        })
      }
      ctx.slots.inject(TAB_SLOT, () => ctx.slots.register({
        name: TAB_SLOT,
        id: TAB_ID,
        order: TAB_ORDER,
        label: () => __t('tab.title'),
        ...(__locale ? { locale: NS } : {}),
      }, SettingsSection))
    }

    // Test-only hooks: exposed only when the harness sets window.__DSH_TEST__, so the
    // logic harness can drive the module-scoped helpers without a browser.
    if (typeof window !== 'undefined' && window.__DSH_TEST__) {
      window.__terminalFontTest = {
        runDiagnostics,
        styleInjected,
        collectFontFaces,
        pickFaceStatus,
        probeFonts,
        readTerminalProbe,
        measureCellWidth,
        settingsFromRow,
        readSettings,
        saveSettings,
        readRemoteSettings,
        unwrapResult,
        sameSettings,
        clampNumber,
        formatPx,
        __t,
        __tf,
        SettingsSection,
        TAB_SLOT,
        TAB_ID,
        TAB_ORDER,
        SETTINGS_NS,
        MONO_FAMILY,
        CJK_FAMILY,
        STYLE_MARKER,
        SETTINGS_DEFAULTS,
        zhDict,
        enDict,
        reset() {
          __ctx = null
          __scope = null
          __locale = null
        },
      }
    }

    // The loader gates apply() until slots exists; locale is resolved independently
    // above through a deferred inject.
    return { apply, inject: ['slots'] }
      },
    }
    const React = require('react')
    const { useCallback, useEffect, useRef, useState } = React

    // --- copy ---------------------------------------------------------------
    const NS = 'dshPluginManager'
    const zhDict = {
      nav: '本地插件',
      intro: '管理本仓库子插件目录（sub-plugins/）下的 dsh-* 子插件在 profile 中的激活状态。',
      repoRoot: '仓库目录',
      pluginsRoot: '子插件目录',
      profile: '目标 profile',
      refresh: '刷新',
      reload: '刷新页面使界面生效',
      reloadHint: '客户端界面需要在刷新页面后出现/消失。',
      migrate: '一键接管/迁移',
      migrateNeed: '检测到子插件仍以旧布局安装，请先迁移。',
      migrateConfirm: '将本地子插件收敛为管理器统一管理（devDependencies + 管理器维护的激活行），并备份 profile 文件。继续？',
      migrateBusy: '迁移中…',
      remove: '移除',
      removeConfirm: '将删除激活行并从 devDependencies 摘除该插件（可随时重新启用）。继续？',
      busy: '处理中…',
      enableAll: '全部开启',
      disableAll: '全部关闭',
      workingAll: '处理中…',
      batchConfirmOn: '将开启全部 {n} 个本地插件（未安装的会先自动装依赖，可能需要几秒到几十秒）。继续？',
      batchConfirmOff: '将停用全部 {n} 个本地插件（激活行与依赖保留，可随时再开启）。继续？',
      batchSkipLegacy: '另有 {n} 个插件仍以旧布局安装，会被跳过——请先「一键接管/迁移」。',
      batchDoneOn: '已开启 {n} 个本地插件',
      batchDoneOff: '已停用 {n} 个本地插件',
      batchInstalled: '（其中 {n} 个为新装依赖）',
      batchFailed: '失败 {n} 项：',
      enableAllHint: '把本仓库全部受管本地插件打开（未安装的会自动装依赖，只跑一次安装）',
      disableAllHint: '把本仓库全部受管本地插件停用（保留激活行与依赖，可随时再开启）',
      removeAll: '全部移除',
      linkBanner: '检测到 {n} 处依赖待修复：{m} 处可自动修复、{k} 处需人工处理',
      linkStaleBadge: '依赖待修复',
      linkManual: '需人工处理',
      relink: '修复依赖',
      relinkBusy: '修复中…',
      relinkDone: '已修复 {n} 处依赖',
      relinkNoop: '没有需要修复的依赖',
      relinkFailed: '修复依赖失败',
      autoRelinkOff: '自动修复依赖已关闭（可在设置页重新打开）',
      uninstallTitle: '卸载管理器（含全部子插件）',
      uninstallBody: '将删除 {rows} 条激活行、{deps} 个依赖键 + 管理器自身，并执行一次 pnpm install；源码目录保留。命令不会自动执行，请复制后到终端运行：',
      uninstallCopy: '复制卸载命令',
      uninstallCopied: '已复制卸载命令——请到终端运行（本面板不会自动执行）',
      uninstallManual: '剪贴板不可用，请手动复制上面那条命令',
      removeAllConfirm: '将删除全部 {n} 个本地插件的激活行与 devDependencies 依赖链接（源码目录保留，可随时重新开启）。插件会立刻停止运行。继续？',
      removeAllHint: '清空本仓库全部受管本地插件的激活行与依赖链接——迁移/换机器后残留的旧绝对路径也会一并清掉，重新开启时会按当前目录重新定位',
      removeAllDone: '已移除 {n} 个本地插件的激活行与依赖',
      removeAllDiscarded: '（{n} 次未落盘的开关操作随行一起作废）',
      applying: '正在应用（宿主正在重应用配置树，界面可能短暂无响应）…',
      stateActive: '已激活',
      stateDisabled: '已停用',
      stateLegacy: '旧布局',
      stateUninstalled: '未激活',
      stateInactive: '未激活(仅依赖)',
      stateInvalid: '非插件目录',
      noPlugins: '子插件目录（sub-plugins/）没有发现 dsh-* 子插件。',
      error: '出错',
      hostDown: '插件宿主没有响应（HTTP {status}）：宿主半没有挂载 /__dsh-plugin-manager 路由。请重启 DSH 后重试；若仍然如此，打开「设置 → 插件」查看 dsh-plugin-manager 条目的状态与报错。',
      hostNotJson: '插件宿主返回了非 JSON 响应（HTTP {status}）：端点未注册或已被回滚。',
      hostOffline: '连接插件宿主失败（{reason}）：DSH 可能正在重启，稍后点「刷新」重试。',
      hasClientTag: '带界面',
    }
    const enDict = {
      nav: 'Local plugins',
      intro: "Manage the dsh-* plugins under this repo's sub-plugins/ directory in the current profile.",
      repoRoot: 'Repo root',
      pluginsRoot: 'Plugins root',
      profile: 'Profile',
      refresh: 'Refresh',
      reload: 'Reload page to apply UI changes',
      reloadHint: 'Client UI appears/disappears after a page reload.',
      migrate: 'Take over / migrate',
      migrateNeed: 'Plugins are still installed the legacy way — migrate first.',
      migrateConfirm: 'Adopt all local plugins into the manager model (devDependencies + manager-owned rows) with profile backups. Continue?',
      migrateBusy: 'Migrating…',
      remove: 'Remove',
      removeConfirm: 'This deletes the activation row and drops the devDependency (can be re-enabled anytime). Continue?',
      busy: 'Working…',
      enableAll: 'Enable all',
      disableAll: 'Disable all',
      workingAll: 'Working…',
      batchConfirmOn: 'Enable all {n} local plugins (missing ones install their dependency first; this can take a while). Continue?',
      batchConfirmOff: 'Disable all {n} local plugins (rows and dependencies are kept, re-enable anytime). Continue?',
      batchSkipLegacy: '{n} plugin(s) still use the legacy layout and will be skipped — migrate first.',
      batchDoneOn: 'Enabled {n} local plugin(s)',
      batchDoneOff: 'Disabled {n} local plugin(s)',
      batchInstalled: ' ({n} newly installed)',
      batchFailed: '{n} failed: ',
      enableAllHint: 'Enable every managed local plugin of this repo (missing ones install their dependency first, in a single install pass)',
      disableAllHint: 'Disable every managed local plugin of this repo (rows and dependencies are kept, re-enable anytime)',
      removeAll: 'Remove all',
      linkBanner: '{n} dependency declaration(s) need repair: {m} repairable automatically, {k} need manual attention',
      linkStaleBadge: 'needs repair',
      linkManual: 'needs manual attention',
      relink: 'Repair dependencies',
      relinkBusy: 'Repairing…',
      relinkDone: 'Repaired {n} declaration(s)',
      relinkNoop: 'Nothing to repair',
      relinkFailed: 'Repair failed',
      autoRelinkOff: 'Automatic dependency repair is off (enable it in Settings)',
      uninstallTitle: 'Uninstall the manager (with every sub-plugin)',
      uninstallBody: 'Removes {rows} activation row(s), {deps} dependency key(s) plus the manager itself, then runs one pnpm install; source directories are kept. The command never runs automatically — copy it and run it in a terminal:',
      uninstallCopy: 'Copy uninstall command',
      uninstallCopied: 'Uninstall command copied — run it in a terminal (this panel never executes it)',
      uninstallManual: 'Clipboard unavailable — copy the command above manually',
      removeAllConfirm: 'This deletes the activation rows and devDependency entries of all {n} local plugins (sources are kept and can be re-enabled anytime). They stop running immediately. Continue?',
      removeAllHint: 'Clear every managed local plugin of this repo — including stale absolute paths left behind by a move/machine change; re-enabling relocates them from the current directory',
      removeAllDone: 'Removed the rows and dependencies of {n} local plugin(s)',
      removeAllDiscarded: ' ({n} unflushed switch(es) discarded with them)',
      applying: 'Applying (the host is re-applying its config tree; the UI may briefly stall)…',
      stateActive: 'Active',
      stateDisabled: 'Disabled',
      stateLegacy: 'Legacy',
      stateUninstalled: 'Inactive',
      stateInactive: 'Inactive (dep only)',
      stateInvalid: 'Not a plugin',
      noPlugins: 'No dsh-* plugins found under sub-plugins/.',
      error: 'Error',
      hostDown: 'The plugin host did not answer (HTTP {status}): its /__dsh-plugin-manager route is not mounted. Restart DSH and retry; if this persists, open Settings > Plugins and check the dsh-plugin-manager entry state.',
      hostNotJson: 'The plugin host returned a non-JSON response (HTTP {status}): the endpoint is not registered or was rolled back.',
      hostOffline: 'Could not reach the plugin host ({reason}): DSH may be restarting; retry with Refresh in a moment.',
      hasClientTag: 'UI',
    }
    const t = (key) => {
      const lang = (typeof navigator !== 'undefined' && (navigator.language || navigator.languages && navigator.languages[0]) || 'zh')
      const dict = String(lang).toLowerCase().startsWith('en') ? enDict : zhDict
      return dict[key] || key
    }

    // --- styling helpers ----------------------------------------------------
    const S = {
      page: { maxWidth: 780, color: 'var(--dsw-alias-label-primary)', display: 'flex', flexDirection: 'column', gap: 12 },
      heading: { margin: 0, fontSize: 18, fontWeight: 600 },
      tabs: { display: 'flex', alignItems: 'flex-end', gap: 22, borderBottom: '.5px solid var(--dsw-alias-border-l2)', marginTop: 2 },
      tab: { position: 'relative', border: 0, padding: '7px 1px 9px', background: 'transparent', color: 'var(--dsw-alias-label-tertiary)', font: 'inherit', fontSize: 13, lineHeight: '20px', cursor: 'pointer' },
      tabActive: { position: 'relative', border: 0, padding: '7px 1px 9px', background: 'transparent', color: 'var(--dsw-alias-label-primary)', font: 'inherit', fontSize: 13, lineHeight: '20px', cursor: 'pointer', boxShadow: 'inset 0 -2px 0 0 var(--dsw-alias-label-primary)' },
      intro: { margin: 0, color: 'var(--dsw-alias-label-tertiary)', fontSize: 13 },
      metaRow: { display: 'flex', flexWrap: 'wrap', gap: '6px 18px', color: 'var(--dsw-alias-label-tertiary)', fontSize: 12, fontFamily: 'var(--ds-font-family-code, monospace)' },
      banner: { border: '.5px solid var(--dsw-alias-border-l4)', background: 'var(--dsw-alias-bg-layer-3)', borderRadius: 12, padding: '10px 14px', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 },
      bannerWarn: { borderColor: 'color-mix(in srgb, var(--dsw-alias-state-warning-primary,#b45309) 45%, transparent)' },
      bannerOk: { borderColor: 'color-mix(in srgb, var(--dsw-alias-state-success-primary) 45%, transparent)' },
      list: { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 },
      card: { border: '.5px solid var(--dsw-alias-border-l4)', background: 'var(--dsw-alias-bg-layer-3)', borderRadius: 14, padding: '12px 14px', display: 'flex', gap: 12, alignItems: 'center' },
      cardInvalid: { opacity: .55 },
      dot: { width: 8, height: 8, borderRadius: '50%', flex: 'none' },
      dotActive: { background: 'var(--dsw-alias-state-success-primary)' },
      dotDisabled: { background: 'var(--dsw-alias-label-tertiary)' },
      dotLegacy: { background: 'var(--dsw-alias-state-warning-primary,#b45309)' },
      dotUninstalled: { background: 'var(--dsw-alias-label-dimmed)' },
      body: { minWidth: 0, flex: 1, display: 'flex', flexDirection: 'column', gap: 3 },
      titleRow: { display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' },
      title: { margin: 0, fontSize: 14, fontWeight: 600 },
      badge: { color: 'var(--dsw-alias-label-tertiary)', fontFamily: 'var(--ds-font-family-code, monospace)', fontSize: 11 },
      desc: { margin: 0, color: 'var(--dsw-alias-label-tertiary)', fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      state: { fontSize: 12, whiteSpace: 'nowrap' },
      stateColor: (st) => st === 'active' ? 'var(--dsw-alias-state-success-primary)'
        : st === 'legacy' ? 'var(--dsw-alias-state-warning-primary,#b45309)'
          : st === 'invalid' ? 'var(--dsw-alias-state-error-primary)'
            : 'var(--dsw-alias-label-tertiary)',
      actions: { display: 'flex', alignItems: 'center', gap: 8, flex: 'none' },
      toolbar: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
      toolbarGroup: { display: 'flex', alignItems: 'center', gap: 8 },
      button: { font: 'inherit', cursor: 'pointer', color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-layer-1)', border: '.5px solid var(--dsw-alias-border-l3)', borderRadius: 8, padding: '4px 12px', fontSize: 12 },
      buttonPrimary: { background: 'var(--dsw-alias-label-primary)', color: 'var(--dsw-alias-bg-layer-3)', border: 'none' },
      buttonDanger: { color: 'var(--dsw-alias-state-error-primary)', borderColor: 'color-mix(in srgb, var(--dsw-alias-state-error-primary) 40%, transparent)' },
      buttonDisabled: { opacity: .4, cursor: 'default' },
      switch: { boxSizing: 'border-box', width: 36, height: 20, borderRadius: 10, padding: 2, background: 'var(--dsw-alias-border-l3)', cursor: 'pointer', border: 'none', flex: 'none', position: 'relative' },
      switchOn: { background: 'var(--dsw-alias-brand-primary)' },
      thumb: { boxSizing: 'border-box', width: 16, height: 16, borderRadius: '50%', background: 'var(--dsw-alias-label-primary-foreground)', display: 'block', transition: 'transform .12s' },
      hint: { color: 'var(--dsw-alias-label-tertiary)', fontSize: 12, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' },
      err: { color: 'var(--dsw-alias-state-error-primary)', fontSize: 12, margin: 0 },
      notice: { margin: 0, fontSize: 13 },
      empty: { color: 'var(--dsw-alias-label-tertiary)', margin: 0, fontSize: 13 },
    }
    const Row = ({ children, style }) => React.createElement('div', { style }, children)

    // --- pure helpers (exposed for the harness) -----------------------------
    const stateText = (st) => ({
      active: t('stateActive'),
      disabled: t('stateDisabled'),
      legacy: t('stateLegacy'),
      uninstalled: t('stateUninstalled'),
      inactive: t('stateInactive'),
      invalid: t('stateInvalid'),
    }[st] || st)

    // 批量按钮上的数量：宿主 /list 已带 batchCounts（权威口径，由 host-core 的
    // batchPlan 算出）；这里保留一个同规则的本地兜底，只在拿到旧宿主半（没有该
    // 字段）时使用。规则改动必须与 host-core 的 batchPlan 同步。
    const localBatchCounts = (plugins) => {
      const one = (enabled) => {
        let count = 0
        let skippedLegacy = 0
        let skippedInactive = 0
        let skippedInvalid = 0
        for (const p of Array.isArray(plugins) ? plugins : []) {
          if (!p || typeof p.dir !== 'string') continue
          if (!p.valid || p.state === 'invalid') { skippedInvalid += 1; continue }
          if (p.state === 'legacy' || p.legacyBundle === true) { skippedLegacy += 1; continue }
          if (p.state === 'active') { if (!enabled) count += 1; continue }
          if (p.state === 'disabled' || p.state === 'uninstalled') { if (enabled) count += 1; continue }
          if (p.state === 'inactive') skippedInactive += 1
        }
        return { count, skippedLegacy, skippedInactive, skippedInvalid }
      }
      // 「全部移除」的兜底口径与 host-core 的 removePlan 一致：有痕迹（装过或有行）才计数。
      const removable = () => {
        let count = 0
        let skippedLegacy = 0
        let skippedInvalid = 0
        for (const p of Array.isArray(plugins) ? plugins : []) {
          if (!p || typeof p.dir !== 'string') continue
          if (!p.valid || p.state === 'invalid') { skippedInvalid += 1; continue }
          if (p.state === 'legacy' || p.legacyBundle === true) { skippedLegacy += 1; continue }
          if (p.installed === true || p.hasRow === true) count += 1
        }
        return { count, skippedLegacy, skippedInactive: 0, skippedInvalid }
      }
      return { enable: one(true), disable: one(false), remove: removable() }
    }

    const API = '/__dsh-plugin-manager'
    // 「应用生效」判据：写请求返回 ≠ 变更已生效。主机把连点合并成一次
    // cordis.patch.yml 写入，写入会让 DSH 核心重应用整棵配置树并独占宿主
    // 事件循环约 1 秒（实测 681–1184 ms），期间所有请求都在排队。因此只要
    // 「还有未落盘的意图」或「探测往返仍然很慢」，就继续显示正在应用。
    const HOST_IDLE_RTT_MS = 250
    const APPLY_POLL_MS = 120
    const APPLY_MAX_MS = 12000

    // --- panel component ----------------------------------------------------
    /** Child slot of the local-plugins settings entry: one tab per local plugin panel. */
    const LOCAL_TAB_SLOT = 'settings.localPlugins.tab'
    /** Client ctx captured at apply time (the tab ledger lives on the slot registry). */
    let __slotsCtx = null

    /**
     * 功能作用：从槽位台账读出「本地插件」入口下的 tab 行（id/order/label），与核心
     *           ui-settings-plugins 的 useTabs 同口径（order 升序、label 惰性求值）。
     * 参数：无（用模块级 __slotsCtx）
     * 返回值：Array -- [{ id, order, label }]
     * 调用样例：const rows = localTabRows()
     */
    function localTabRows() {
      const slots = __slotsCtx && __slotsCtx.slots
      if (!slots || typeof slots.entries !== 'function') return []
      return slots.entries(LOCAL_TAB_SLOT)
        .map((entry) => {
          const options = (entry && entry.options) || {}
          const label = typeof options.label === 'function' ? options.label() : options.label
          return { id: options.id, order: options.order === undefined ? 0 : options.order, label: label || options.id }
        })
        .filter((row) => typeof row.id === 'string' && row.id !== '')
        .sort((a, b) => (a.order === b.order ? (a.id < b.id ? -1 : 1) : a.order - b.order))
    }

    /**
     * 功能作用：设置页一级入口「本地插件」的壳——渲染 tab 栏与当前面板（子槽 renderSlot(…, { only })），
     *           首个选中的 tab 首次挂载后保持挂载（切换不丢本地草稿），与核心「插件」页同款行为。
     * 参数：
     *   props: object -- 槽位标准 props（用到 renderSlot）
     * 返回值：
     *   React 元素
     * 调用样例：
     *   ctx.slots.register({ name: 'settings.section', id: 'local-plugins', ... }, LocalPluginsSection)
     */
    function LocalPluginsSection(props) {
      const [, force] = React.useState(0)
      React.useEffect(() => {
        const slots = __slotsCtx && __slotsCtx.slots
        if (!slots || typeof slots.subscribe !== 'function') return undefined
        const off = slots.subscribe(LOCAL_TAB_SLOT, () => force((n) => n + 1))
        return () => { try { off() } catch { /* already gone */ } }
      }, [])
      const rows = localTabRows()
      const [active, setActive] = React.useState(undefined)
      const [visited, setVisited] = React.useState({})
      const current = rows.some((row) => row.id === active) ? active : (rows[0] ? rows[0].id : undefined)
      React.useEffect(() => {
        if (current === undefined) return
        setVisited((prev) => (prev[current] === true ? prev : { ...prev, [current]: true }))
      }, [current])
      const renderSlot = props && props.renderSlot
      if (rows.length === 0) return React.createElement('p', { style: S.empty }, t('noPlugins'))
      return React.createElement('div', { style: S.page },
        React.createElement('h3', { style: S.heading }, t('nav')),
        React.createElement('div', { style: S.tabs, role: 'tablist', 'aria-label': t('nav') },
          rows.map((row) => React.createElement('button', {
            key: row.id,
            type: 'button',
            role: 'tab',
            'aria-selected': row.id === current,
            'data-active': row.id === current ? 'true' : 'false',
            style: row.id === current ? S.tabActive : S.tab,
            onClick: () => setActive(row.id),
          }, row.label)),
        ),
        rows.filter((row) => row.id === current || visited[row.id] === true).map((row) => React.createElement('div', {
          key: row.id,
          role: 'tabpanel',
          style: { display: row.id === current ? 'flex' : 'none', flexDirection: 'column' },
        }, typeof renderSlot === 'function' ? renderSlot(LOCAL_TAB_SLOT, {}, { only: row.id }) : null)),
      )
    }

    /** Ids in `selected` that a batch enable/disable would actually change. */
    function batchTargetsOf(features, selected, enabled) {
      const want = enabled === true
      return Array.isArray(features)
        ? features.filter((f) => f && selected && selected[f.id] === true && (f.enabled === true) !== want).map((f) => f.id)
        : []
    }

    /**
     * Redacted, read-only configuration view for one built-in feature.
     * Shows where the effective value comes from, the revision the view was
     * read at, the redacted effective settings, and offers disk reload plus
     * whole-record / single-field reset. Writes always carry the revision this
     * panel actually read; a conflict is surfaced and never retried silently.
     */
    function FeatureSettingsPanel(props) {
      const featureId = props.featureId
      const [env, setEnv] = useState(null)
      const [busy, setBusy] = useState(null)
      const [error, setError] = useState(null)
      const [notice, setNotice] = useState(null)
      const [refreshRequired, setRefreshRequired] = useState(false)
      const load = useCallback(async () => {
        setBusy('load')
        try {
          const res = await fetch(API + '/feature-settings?id=' + encodeURIComponent(featureId), { cache: 'no-store' })
          const json = await res.json().catch(() => null)
          if (!res.ok || !json || json.ok !== true) {
            const e = json && json.error
            throw new Error((e && (e.message || e.code)) || ('HTTP ' + res.status))
          }
          const value = json.value || null
          setEnv(value)
          setRefreshRequired(!!(value && value.refreshRequired === true))
          setError(null)
        } catch (e) { setError((e && e.message) || String(e)) }
        finally { setBusy(null) }
      }, [featureId])
      useEffect(() => { load() }, [load])
      const post = async (action, extra) => {
        try {
          const body = Object.assign({ id: featureId, action }, extra || {})
          const res = await fetch(API + '/feature-settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
          const json = await res.json().catch(() => null)
          if (!json || typeof json !== 'object') throw new Error('HTTP ' + res.status)
          return json
        } catch (e) { setError((e && e.message) || String(e)); return null }
      }
      const describe = async () => {
        const res = await fetch(API + '/feature-settings?id=' + encodeURIComponent(featureId), { cache: 'no-store' })
        const json = await res.json().catch(() => null)
        if (!res.ok || !json || json.ok !== true || !json.value) {
          const e = json && json.error
          throw new Error((e && (e.message || e.code)) || ('HTTP ' + res.status))
        }
        return json.value
      }
      const applyResult = async (json, okText) => {
        if (json && json.ok === true && json.value) {
          const value = json.value
          // This panel only ever renders the browser-facing describe view. A
          // mutation result is an internal envelope, so re-read the redacted
          // envelope before showing values; notice/refresh come from the action.
          let view = null
          try { view = await describe() } catch (e) {
            setNotice(typeof okText === 'function' ? okText(value) : okText)
            setRefreshRequired(value.refreshRequired === true)
            setError('已保存，但重新读取脱敏配置失败：' + ((e && e.message) || String(e)))
            return false
          }
          setEnv(view)
          setRefreshRequired(value.refreshRequired === true)
          setError(null)
          setNotice(typeof okText === 'function' ? okText(value) : okText)
          return true
        }
        const e = (json && json.error) || {}
        if (json && json.value && typeof json.value === 'object') {
          try { setEnv(await describe()) } catch { /* keep the last redacted view */ }
        }
        if (e.refreshRequired === true) setRefreshRequired(true)
        setNotice(null)
        setError((e.code ? '[' + e.code + '] ' : '') + (e.message || 'request failed'))
        return false
      }
      const reload = async () => {
        setBusy('reload'); setError(null); setNotice(null)
        try {
          const json = await post('reload')
          if (json) await applyResult(json, (v) => v.changed === true ? '已从磁盘重新读取配置' : '配置未变化（已是最新）')
        } finally { setBusy(null) }
      }
      const resetAll = async () => {
        if (!env) return
        setBusy('reset'); setError(null); setNotice(null)
        try {
          const json = await post('reset', { expectedRevision: env.revision })
          if (json) await applyResult(json, '已重置为默认值')
        } finally { setBusy(null) }
      }
      const resetField = async (field) => {
        if (!env) return
        setBusy('reset:' + field); setError(null); setNotice(null)
        try {
          const json = await post('reset', { expectedRevision: env.revision, field })
          if (json) await applyResult(json, '已重置「' + field + '」为默认值')
        } finally { setBusy(null) }
      }
      const locked = busy !== null
      const panelBtn = { padding: '3px 9px', borderRadius: 7, border: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.35))', background: 'transparent', color: 'inherit', cursor: locked ? 'not-allowed' : 'pointer', fontSize: 12 }
      const overridden = env && Array.isArray(env.overriddenKeys) ? env.overriddenKeys : []
      const values = env ? JSON.stringify(env.settings, null, 2) : ''
      return React.createElement('div', { 'data-feature-settings': featureId, style: { marginTop: 4, padding: '10px 12px', border: '1px dashed var(--dsw-alias-border-l2, rgba(127,127,127,.35))', borderRadius: 8, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12, lineHeight: 1.6 } },
        React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
          React.createElement('strong', { style: { fontSize: 13 } }, '配置状态（脱敏）'),
          React.createElement('span', { style: { flex: 1 } }),
          React.createElement('button', { type: 'button', 'data-settings-action': 'reload', disabled: locked, onClick: reload, style: panelBtn }, busy === 'reload' ? '重载中…' : '重载'),
          React.createElement('button', { type: 'button', 'data-settings-action': 'reset', disabled: locked || !env || overridden.length === 0, onClick: resetAll, style: Object.assign({}, panelBtn, (locked || !env || overridden.length === 0) ? { opacity: .45 } : {}) }, busy === 'reset' ? '重置中…' : '重置为默认'),
        ),
        error ? React.createElement('div', { role: 'alert', 'data-settings-error': 'true', style: { color: 'var(--dsw-alias-color-danger, #c62828)' } }, '设置请求失败：' + error) : null,
        notice ? React.createElement('div', { role: 'status', 'data-settings-notice': 'true', style: { color: 'var(--dsw-alias-color-success, #2e7d32)' } }, notice) : null,
        refreshRequired ? React.createElement('div', { role: 'status', 'data-settings-refresh': 'true', style: { color: 'var(--dsw-alias-color-warning, #b26a00)' } },
          '配置已变更，需要刷新页面使界面生效。',
          React.createElement('button', { type: 'button', 'data-settings-action': 'refresh-page', onClick: () => { try { if (typeof location !== 'undefined' && location && typeof location.reload === 'function') location.reload() } catch { /* reload is best-effort */ } }, style: Object.assign({}, panelBtn, { marginLeft: 8 }) }, '刷新页面'),
        ) : null,
        !env && !error ? React.createElement('div', null, '读取中…') : null,
        env ? React.createElement('div', { 'data-settings-summary': 'true', style: { display: 'grid', gridTemplateColumns: 'auto 1fr', columnGap: 10, rowGap: 2 } },
          React.createElement('span', { style: { opacity: .7 } }, '来源'),
          React.createElement('span', { 'data-settings-source': env.source || '' }, env.source === 'file' ? '配置文件（' + env.source + '）' : '默认值（' + env.source + '）'),
          React.createElement('span', { style: { opacity: .7 } }, '修订'),
          React.createElement('code', { 'data-settings-revision': env.revision || '' }, String(env.revision || '')),
          React.createElement('span', { style: { opacity: .7 } }, '覆盖项'),
          React.createElement('span', { 'data-settings-overridden': overridden.join(',') }, overridden.length > 0 ? overridden.join('、') : '无（全部为默认值）'),
        ) : null,
        overridden.length > 0 ? React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
          React.createElement('span', { style: { opacity: .7 } }, '单项重置：'),
          overridden.map((field) => React.createElement('button', {
            key: field, type: 'button', 'data-settings-reset-field': field, disabled: locked, onClick: () => resetField(field),
            style: panelBtn,
          }, busy === 'reset:' + field ? field + ' 重置中…' : '重置 ' + field)),
        ) : null,
        env ? React.createElement('div', null,
          React.createElement('div', { style: { opacity: .7, marginBottom: 2 } }, '当前有效值（脱敏）：'),
          React.createElement('pre', { 'data-settings-values': 'true', style: { margin: 0, padding: 8, borderRadius: 6, background: 'var(--dsw-alias-bg-secondary, rgba(127,127,127,.08))', overflowX: 'auto', fontSize: 12, lineHeight: 1.5 } }, values),
        ) : null,
      )
    }

    /** Built-in feature switches — the manager's own first tab. */
    function BuiltinFeaturesPanel() {
      const [features, setFeatures] = useState([])
      const [selected, setSelected] = useState({})
      const [err, setErr] = useState(null)
      const [busy, setBusy] = useState(null) // feature id | 'batch-enable' | 'batch-disable'
      const [notice, setNotice] = useState(null)
      const [loaded, setLoaded] = useState(false)
      const [expanded, setExpanded] = useState({})
      const load = useCallback(async () => {
        try {
          const res = await fetch(API + '/features', { cache: 'no-store' })
          const json = await res.json().catch(() => null)
          if (!res.ok || !json || json.ok !== true) throw new Error((json && json.error) || ('HTTP ' + res.status))
          const list = (json.data && json.data.features) || []
          setFeatures(list)
          setErr(null)
        } catch (e) { setErr((e && e.message) || String(e)) }
        finally { setLoaded(true) }
      }, [])
      useEffect(() => { load() }, [load])
      const toggle = useCallback(async (f) => {
        setBusy(f.id); setNotice(null)
        try {
          const res = await fetch(API + '/set-feature-enabled', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: f.id, enabled: !f.enabled }) })
          const json = await res.json().catch(() => null)
          if (!res.ok || !json || json.ok !== true) throw new Error((json && json.error) || ('HTTP ' + res.status))
          setFeatures((json.data && json.data.features) || [])
          setNotice({ type: 'ok', text: (!f.enabled ? '已启用「' : '已停用「') + f.label + '」' + (f.enabled ? '。若其界面仍显示，请刷新页面。' : '。若其界面仍显示，请刷新页面。') })
        } catch (e) { setNotice({ type: 'err', text: (e && e.message) || String(e) }); await load() }
        finally { setBusy(null) }
      }, [load])
      const toggleSelected = useCallback((f) => {
        setSelected((prev) => {
          const next = Object.assign({}, prev || {})
          if (next[f.id] === true) delete next[f.id]; else next[f.id] = true
          return next
        })
      }, [])
      const selectAll = useCallback(() => {
        setSelected((prev) => {
          const next = Object.assign({}, prev || {})
          for (const f of features) next[f.id] = true
          return next
        })
      }, [features])
      const clearSelection = useCallback(() => setSelected({}), [])
      const runBatch = useCallback(async (enabled) => {
        const ids = batchTargetsOf(features, selected, enabled)
        if (ids.length === 0) return
        setBusy(enabled ? 'batch-enable' : 'batch-disable')
        setNotice(null)
        try {
          const res = await fetch(API + '/set-features-enabled', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids, enabled }) })
          const json = await res.json().catch(() => null)
          if (!res.ok || !json || json.ok !== true) throw new Error((json && json.error) || ('HTTP ' + res.status))
          setFeatures((json.data && json.data.features) || [])
          setSelected({})
          setNotice({ type: 'ok', text: (enabled ? '已批量启用 ' : '已批量停用 ') + ids.length + ' 个功能。若其界面仍显示，请刷新页面。' })
        } catch (e) { setNotice({ type: 'err', text: (e && e.message) || String(e) }); await load() }
        finally { setBusy(null) }
      }, [features, selected, load])
      const selectedIds = features.filter((f) => selected && selected[f.id] === true).map((f) => f.id)
      const enableTargets = batchTargetsOf(features, selected, true)
      const disableTargets = batchTargetsOf(features, selected, false)
      const allSelected = features.length > 0 && selectedIds.length === features.length
      const someSelected = selectedIds.length > 0
      const locked = busy !== null
      const box = { display: 'flex', flexDirection: 'column', gap: 12, padding: '4px 2px 16px' }
      const row = { display: 'flex', alignItems: 'center', gap: 14, padding: '12px 14px', border: '1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.22))', borderRadius: 10 }
      const badge = (on) => ({ fontSize: 12, padding: '2px 8px', borderRadius: 999, border: '1px solid currentColor', color: on ? 'var(--dsw-alias-color-success, #2e7d32)' : 'var(--dsw-alias-text-tertiary, #888)', whiteSpace: 'nowrap' })
      const toolBtn = { padding: '5px 11px', borderRadius: 8, border: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.35))', background: 'transparent', color: 'inherit', cursor: 'pointer', fontSize: 13 }
      const toolBtnDisabled = { opacity: .45, cursor: 'not-allowed' }
      const toolBtnPrimary = { padding: '5px 11px', borderRadius: 8, border: '1px solid var(--dsw-alias-brand-primary, #2f6fed)', background: 'var(--dsw-alias-brand-primary, #2f6fed)', color: '#fff', cursor: 'pointer', fontSize: 13 }
      const toolbar = React.createElement('div', { role: 'toolbar', 'aria-label': '批量管理内置功能', style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', padding: '2px 0' } },
        React.createElement('button', { type: 'button', disabled: locked || !loaded || features.length === 0 || allSelected, onClick: selectAll, style: Object.assign({}, toolBtn, (locked || !loaded || features.length === 0 || allSelected) ? toolBtnDisabled : {}) }, '全选'),
        React.createElement('button', { type: 'button', disabled: locked || !someSelected, onClick: clearSelection, style: Object.assign({}, toolBtn, (locked || !someSelected) ? toolBtnDisabled : {}) }, '取消全选'),
        React.createElement('span', { style: { fontSize: 12, opacity: .7 } }, '已选 ' + selectedIds.length + ' / ' + features.length),
        React.createElement('span', { style: { flex: 1 } }),
        React.createElement('button', { type: 'button', disabled: locked || enableTargets.length === 0, onClick: () => runBatch(true), style: Object.assign({}, toolBtnPrimary, (locked || enableTargets.length === 0) ? toolBtnDisabled : {}) }, busy === 'batch-enable' ? '批量开启中…' : '批量开启 (' + enableTargets.length + ')'),
        React.createElement('button', { type: 'button', disabled: locked || disableTargets.length === 0, onClick: () => runBatch(false), style: Object.assign({}, toolBtn, (locked || disableTargets.length === 0) ? toolBtnDisabled : {}) }, busy === 'batch-disable' ? '批量关闭中…' : '批量关闭 (' + disableTargets.length + ')'),
      )
      return React.createElement('div', { style: box },
        React.createElement('div', { style: { fontSize: 13, lineHeight: 1.65, color: 'var(--dsw-alias-text-secondary, inherit)' } },
          '以下功能已内置在 dsh-plugin-manager 中，不再安装为独立子插件。开关状态仅保存在当前 profile 的 ',
          React.createElement('code', null, '.plugin-manager/features.json'),
          '；不再改写 profile 依赖或激活行，卸载管理器即一并移除。',
        ),
        err ? React.createElement('div', { role: 'alert', style: { color: 'var(--dsw-alias-color-danger, #c62828)' } }, '加载失败：' + err) : null,
        notice ? React.createElement('div', { role: 'status', style: { fontSize: 13, color: notice.type === 'err' ? 'var(--dsw-alias-color-danger, #c62828)' : 'var(--dsw-alias-color-success, #2e7d32)' } }, notice.text) : null,
        !loaded ? React.createElement('div', null, '加载中…') : toolbar,
        features.map((f) => {
          const open = expanded[f.id] === true
          return React.createElement('div', { key: f.id, 'data-feature-row': f.id, style: { display: 'flex', flexDirection: 'column' } },
            React.createElement('div', { style: row },
              React.createElement('input', {
                type: 'checkbox', checked: selected[f.id] === true, disabled: locked, 'aria-label': '选择 ' + f.label,
                onChange: () => toggleSelected(f), style: { margin: 0, width: 16, height: 16, cursor: locked ? 'not-allowed' : 'pointer', flexShrink: 0 },
              }),
              React.createElement('div', { style: { flex: 1, minWidth: 0 } },
                React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
                  React.createElement('strong', null, f.label),
                  React.createElement('span', { style: { fontSize: 12, opacity: .65, fontFamily: 'monospace' } }, f.id),
                  React.createElement('span', { style: badge(f.enabled) }, f.enabled ? (f.active ? '已启用' : '已启用 · 未激活') : '已关闭'),
                ),
                React.createElement('div', { style: { marginTop: 4, fontSize: 13, lineHeight: 1.55, color: 'var(--dsw-alias-text-secondary, inherit)' } }, f.description),
                f.error ? React.createElement('div', { style: { marginTop: 4, fontSize: 12, color: 'var(--dsw-alias-color-danger, #c62828)' } }, '错误：' + f.error) : null,
              ),
              React.createElement('button', {
                type: 'button', 'data-settings-toggle': f.id, 'aria-expanded': open ? 'true' : 'false', 'aria-label': (open ? '收起配置 ' : '配置 ') + f.label,
                disabled: locked, onClick: () => setExpanded((prev) => { const next = Object.assign({}, prev || {}); if (next[f.id] === true) delete next[f.id]; else next[f.id] = true; return next }),
                style: Object.assign({}, toolBtn, locked ? toolBtnDisabled : {}),
              }, open ? '收起配置' : '配置'),
              React.createElement('button', {
                type: 'button', role: 'switch', 'aria-checked': f.enabled ? 'true' : 'false', 'aria-label': (f.enabled ? '停用 ' : '启用 ') + f.label,
                disabled: locked, onClick: () => toggle(f),
                style: { minWidth: 64, padding: '5px 12px', borderRadius: 999, border: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.35))', cursor: locked ? 'not-allowed' : 'pointer', opacity: locked && busy !== f.id ? .6 : 1, background: f.enabled ? 'var(--dsw-alias-brand-primary, #2f6fed)' : 'transparent', color: f.enabled ? '#fff' : 'inherit' },
              }, busy === f.id ? '…' : (f.enabled ? '停用' : '启用')),
            ),
            open ? React.createElement(FeatureSettingsPanel, { key: 'settings-' + f.id, featureId: f.id }) : null,
          )
        }),
      )
    }

    /** Wrap one embedded feature client so its settings calls hit manager state. */
    function __wrapFeatureContext(ctx, featureId) {
      const rawGet = (name) => { try { return typeof ctx.get === 'function' ? ctx.get(name) : undefined } catch { return undefined } }
      const owns = (ns) => ns === undefined || ns === null || ns === featureId || ns === ('dsh-' + featureId)
      const realSettings = () => { const r = rawGet('remote.settings'); return r && typeof r === 'object' ? r : null }
      const getEnvelope = async () => {
        try { const res = await fetch(API + '/feature-settings?id=' + encodeURIComponent(featureId)); return await res.json() } catch (e) { return { ok: false, error: { code: 'network', message: (e && e.message) || String(e) } } }
      }
      // A write's edit baseline is the revision the caller read earlier. It is
      // forwarded verbatim as the top-level expectedRevision; the bridge never
      // reads a fresh revision on the caller's behalf and never retries a 409.
      const revisionOf = (revision, extra) => {
        if (typeof revision === 'string') return revision
        if (revision && typeof revision === 'object') {
          if (typeof revision.expectedRevision === 'string') return revision.expectedRevision
          if (typeof revision.revision === 'string') return revision.revision
        }
        if (extra && typeof extra.expectedRevision === 'string') return extra.expectedRevision
        return undefined
      }
      const mutate = async (action, ns, payload, extra) => {
        const body = { id: featureId, action, patch: payload, ns }
        if (extra && typeof extra === 'object') {
          if (typeof extra.expectedRevision === 'string') body.expectedRevision = extra.expectedRevision
          if (typeof extra.field === 'string') body.field = extra.field
        }
        try {
          const res = await fetch(API + '/feature-settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
          const json = await res.json()
          return json && typeof json === 'object' ? json : { ok: false, error: { code: 'invalid-response', message: 'settings response is not JSON' } }
        } catch (e) { return { ok: false, error: { code: 'network', message: (e && e.message) || String(e) } } }
      }
      const unsupported = () => ({ ok: false, error: { code: 'unsupported', message: 'settings unavailable' } })
      const settingsProxy = {
        describe: async () => getEnvelope(),
        update: async (ns, patch, revision, extra) => {
          if (owns(ns)) return mutate('update', ns, patch, { expectedRevision: revisionOf(revision, extra) })
          const r = realSettings(); return r && typeof r.update === 'function' ? r.update(ns, patch, revision) : unsupported()
        },
        replace: async (ns, section, revision, extra) => {
          if (owns(ns)) return mutate('replace', ns, section, { expectedRevision: revisionOf(revision, extra) })
          const r = realSettings(); return r && typeof r.replace === 'function' ? r.replace(ns, section, revision) : unsupported()
        },
        reset: async (ns, fieldOrOptions, revision) => {
          if (!owns(ns)) return unsupported()
          let field
          let rev = revision
          if (typeof fieldOrOptions === 'string') field = fieldOrOptions
          else if (fieldOrOptions && typeof fieldOrOptions === 'object') {
            if (typeof fieldOrOptions.field === 'string') field = fieldOrOptions.field
            if (rev === undefined) rev = revisionOf(fieldOrOptions)
          }
          return mutate('reset', ns, undefined, { expectedRevision: revisionOf(rev), field })
        },
        reload: async (ns, options) => {
          if (!owns(ns)) return unsupported()
          const extra = {}
          if (typeof options === 'string') extra.expectedRevision = options
          else if (options && typeof options === 'object' && typeof options.expectedRevision === 'string') extra.expectedRevision = options.expectedRevision
          return mutate('reload', ns, undefined, extra)
        },
        importOnce: async (ns, values, revision, extra) => {
          if (!owns(ns)) return { ok: false, error: { code: 'import-not-allowed', message: 'browser preference import is not allowed for this namespace' } }
          return mutate('importOnce', ns, values, { expectedRevision: revisionOf(revision, extra) })
        },
        mutate: async (...args) => { const r = realSettings(); if (r && typeof r.mutate === 'function') return r.mutate(...args); return unsupported() },
      }
      const wrapRemote = (remote) => {
        const base = remote && typeof remote === 'object' ? remote : {}
        return new Proxy(base, { get(target, prop) { if (prop === 'settings') return settingsProxy; const v = Reflect.get(target, prop, target); return typeof v === 'function' ? v.bind(target) : v } })
      }
      const wrapCtx = (c) => new Proxy(c, {
        get(target, prop) {
          if (prop === 'get') return (name) => { if (name === 'remote.settings' || name === 'settings') return settingsProxy; if (name === 'remote') return wrapRemote(rawGet('remote')); return rawGet(name) }
          if (prop === 'remote') return wrapRemote(rawGet('remote'))
          if (prop === 'inject') return (names, cb) => target.inject(names, (sub) => cb(wrapCtx(sub)))
          const v = Reflect.get(target, prop, target)
          return typeof v === 'function' ? v.bind(target) : v
        },
        set(target, prop, value) { target[prop] = value; return true },
      })
      return wrapCtx(ctx)
    }

    /** Apply the embedded clients of enabled features (host state decides which). */
    function __mountBuiltinFeatureClients(ctx) {
      const factories = (typeof __BUILTIN_FEATURE_FACTORIES__ !== 'undefined' && __BUILTIN_FEATURE_FACTORIES__) || {}
      const start = (id) => {
        const factory = factories[id]
        if (typeof factory !== 'function') return
        try {
          const mod = factory(require)
          if (mod && typeof mod.apply === 'function') mod.apply(__wrapFeatureContext(ctx, id))
        } catch (e) { try { console.warn('[dsh-plugin-manager] built-in feature client failed: ' + id, e) } catch {} }
      }
      try {
        fetch(API + '/features', { cache: 'no-store' }).then((r) => r.json()).then((json) => {
          const list = (json && json.data && json.data.features) || []
          for (const f of list) if (f && f.enabled === true) start(f.id)
        }).catch(() => {})
      } catch { /* offline panel still works */ }
    }

    /** The manager's own panel — first tab of the local-plugins entry. */
    function LocalPluginsPanel() {
      const [data, setData] = useState(null)
      const [err, setErr] = useState(null)
      const [busy, setBusy] = useState(null) // 'migrate' | dir name
      const [notice, setNotice] = useState(null) // {type:'ok'|'err'|'warn', text}
      const [needReload, setNeedReload] = useState(false)
      const [applying, setApplying] = useState(false)
      const seq = useRef(0)
      const applySeq = useRef(0)

      const load = useCallback(async () => {
        const id = ++seq.current
        try {
          // The panel ships in the client bundle, which loads independently of the
          // host half. When the host half never mounted its routes, /list answers
          // 404 with an EMPTY body, and res.json() used to throw the bare
          // "Unexpected end of JSON input" — a message naming neither the endpoint
          // nor the fix. Classify the transport first, then parse defensively.
          let res = null
          try {
            res = await fetch(`${API}/list`)
          } catch (e) {
            throw new Error(t('hostOffline').replace('{reason}', (e && e.message) || String(e)))
          }
          let json = null
          try { json = await res.json() } catch { json = null }
          if (id !== seq.current) return
          if (!res.ok) {
            const detail = (json && json.error) || (res.status === 404 ? t('hostDown') : t('hostNotJson'))
            throw new Error(String(detail).replace('{status}', String(res.status)))
          }
          if (!json || json.ok !== true) throw new Error((json && json.error) || `HTTP ${res.status}`)
          setData(json.data)
          setErr(null)
        } catch (e) {
          if (id !== seq.current) return
          setErr((e && e.message) || String(e))
        }
      }, [])

      useEffect(() => { load() }, [load])

      const settle = useCallback(async () => {
        const id = ++applySeq.current
        setApplying(true)
        try {
          const t0 = Date.now()
          for (;;) {
            let queued = 0
            let rtt = Infinity
            const s = Date.now()
            try {
              const res = await fetch(`${API}/status`, { cache: 'no-store' })
              const json = await res.json()
              rtt = Date.now() - s
              queued = Number(json.pendingWrites || 0)
            } catch { /* host busy or restarting: keep waiting */ }
            if (queued === 0 && rtt <= HOST_IDLE_RTT_MS) return
            if (Date.now() - t0 > APPLY_MAX_MS) return
            await new Promise((r) => setTimeout(r, APPLY_POLL_MS))
          }
        } finally {
          if (id === applySeq.current) setApplying(false)
        }
      }, [])

      const run = useCallback(async (path, body, what) => {
        setBusy(what)
        setNotice(null)
        try {
          const res = await fetch(path, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body || {}),
          })
          const json = await res.json().catch(() => ({}))
          if (!res.ok || json.ok === false) {
            throw new Error(json.error || `HTTP ${res.status}`)
          }
          setData(json.data || null)
          // The response already carries the requested state (the host overlays
          // queued intents); the flush and the core re-application behind it are
          // what the user experiences as the stall.
          await settle()
          void load()
          return json
        } catch (e) {
          setNotice({ type: 'err', text: `${t('error')}: ${(e && e.message) || String(e)}` })
          return null
        } finally {
          setBusy(null)
        }
      }, [settle, load])

      const toggle = (plugin) => {
        const target = !plugin.active
        const what = `${plugin.dir}:${target ? 'on' : 'off'}`
        run(`${API}/set-enabled`, { dir: plugin.dir, enabled: target }, what).then((json) => {
          if (!json) return
          if (plugin.hasClient) {
            setNeedReload(true)
            setNotice({ type: 'ok', text: `${t('reload')}（${plugin.name}）` })
          } else {
            setNotice({ type: 'ok', text: `${plugin.name} ${target ? t('stateActive') : t('stateDisabled')}` })
          }
        })
      }

      const remove = (plugin) => {
        if (typeof window !== 'undefined' && window.confirm && !window.confirm(`${plugin.name}：${t('removeConfirm')}`)) return
        run(`${API}/remove`, { dir: plugin.dir }, plugin.dir).then((json) => {
          if (!json) return
          if (plugin.hasClient) setNeedReload(true)
          setNotice({ type: 'ok', text: `${plugin.name} ${t('stateUninstalled')}` })
        })
      }

      const migrate = () => {
        if (typeof window !== 'undefined' && window.confirm && !window.confirm(t('migrateConfirm'))) return
        run(`${API}/migrate`, {}, 'migrate').then((json) => {
          if (!json) return
          setNeedReload(true)
          setNotice({ type: 'ok', text: `${t('migrate')} ✓ · ${t('reloadHint')}` })
        })
      }

      const plugins = (data && data.plugins) || []
      const legacyDetected = data ? data.legacyDetected : false
      const batchCounts = (data && data.batchCounts) || localBatchCounts(plugins)
      // Dependency-repair face: the host reports (read-only) every plugin whose
      // declaration is not what this repo needs (a leftover workspace:* key or an
      // absolute link: spec instead of the relative profile mirror) and repairs
      // the determinable ones; this panel shows what it found and offers the
      // same action.
      const repairPlan = (data && data.repairPlan) || { count: 0, manualCount: 0, auto: [], manual: [] }
      const staleTotal = (repairPlan.count || 0) + (repairPlan.manualCount || 0)
      const autoRelinkOn = data ? data.autoRelinkEnabled !== false : true
      const relink = () => {
        run(`${API}/repair`, {}, 'relink').then((json) => {
          if (!json) return
          const info = json.relink || {}
          const failed = info.failed || []
          if (failed.length > 0) {
            setNotice({ type: 'err', text: `${t('relinkFailed')}: ${failed.map((f) => f.name || f.dir).join(', ')}` })
            return
          }
          if (info.noop) { setNotice({ type: 'ok', text: t('relinkNoop') }); return }
          setNotice({ type: 'ok', text: t('relinkDone').replace('{n}', String((info.relinked || []).length)) })
        })
      }
      const isStale = (p) => p.depState === 'stale-mismatch' || p.depState === 'stale-target-missing'
      // The uninstall command is copied, never executed here: removing the manager
      // is destructive and needs pnpm, so it stays a terminal action.
      const uninstall = (data && data.uninstall) || null
      const copyUninstall = () => {
        const command = (uninstall && uninstall.command) || ''
        const clipboard = typeof navigator !== 'undefined' && navigator.clipboard ? navigator.clipboard : null
        if (clipboard && typeof clipboard.writeText === 'function') {
          clipboard.writeText(command).then(
            () => setNotice({ type: 'ok', text: t('uninstallCopied') }),
            () => setNotice({ type: 'ok', text: t('uninstallManual') }),
          )
          return
        }
        setNotice({ type: 'ok', text: t('uninstallManual') })
      }

      // 批量动作：宿主一次安装 + 一次写入；这里只负责确认、发起与逐项结果呈现。
      // mode: 'on' 全部开启 | 'off' 全部关闭 | 'remove' 全部移除（破坏性）。
      const runBatch = (mode) => {
        const enabled = mode === 'on'
        const removing = mode === 'remove'
        const info = (enabled ? batchCounts.enable : removing ? batchCounts.remove : batchCounts.disable) || { count: 0 }
        const n = info.count || 0
        if (n === 0) return
        let msg = (enabled ? t('batchConfirmOn') : removing ? t('removeAllConfirm') : t('batchConfirmOff')).replace('{n}', String(n))
        if (info.skippedLegacy > 0) msg += `\n${t('batchSkipLegacy').replace('{n}', String(info.skippedLegacy))}`
        if (typeof window !== 'undefined' && window.confirm && !window.confirm(msg)) return
        const url = removing ? `${API}/remove-all` : `${API}/set-all-enabled`
        run(url, removing ? {} : { enabled }, removing ? 'all:remove' : enabled ? 'all:on' : 'all:off').then((json) => {
          if (!json) return
          const results = json.results || []
          const counts = json.counts || {}
          const applied = results.filter((r) => r.outcome === 'applied')
          const failed = results.filter((r) => r.outcome === 'failed')
          const skippedLegacy = results.filter((r) => r.outcome === 'skipped' && r.reason === 'legacy-layout').length
          const lines = [(enabled ? t('batchDoneOn') : removing ? t('removeAllDone') : t('batchDoneOff')).replace('{n}', String(applied.length))]
          if (counts.installed > 0) lines[0] += t('batchInstalled').replace('{n}', String(counts.installed))
          // 合并窗口里被作废的开关操作要如实说明，不能静默吞掉用户刚点的动作。
          if (removing && Number(json.discardedIntents || 0) > 0) {
            lines[0] += t('removeAllDiscarded').replace('{n}', String(json.discardedIntents))
          }
          if (skippedLegacy > 0) lines.push(t('batchSkipLegacy').replace('{n}', String(skippedLegacy)))
          // 带浏览器界面的子插件被改动后，界面要刷新一次才会出现/消失（沿用既有约定，不自动刷新）。
          if (applied.some((r) => r.hasClient)) {
            setNeedReload(true)
            lines.push(t('reload'))
          }
          if (failed.length > 0) {
            lines.push(`${t('batchFailed').replace('{n}', String(failed.length))}${failed.map((f) => `${f.name}（${f.error || f.reason}）`).join('、')}`)
          }
          setNotice({ type: failed.length > 0 ? 'err' : 'ok', text: lines.join(' ') })
        })
      }

      const batchButton = (mode) => {
        const enabled = mode === 'on'
        const removing = mode === 'remove'
        const info = (enabled ? batchCounts.enable : removing ? batchCounts.remove : batchCounts.disable) || { count: 0 }
        const n = info.count || 0
        const base = enabled ? t('enableAll') : removing ? t('removeAll') : t('disableAll')
        const label = `${base} (${n})`
        // 只有被点的那一个显示「处理中…」，其余保持置灰可读。
        const running = busy === (removing ? 'all:remove' : enabled ? 'all:on' : 'all:off')
        return React.createElement('button', {
          style: { ...S.button, ...(removing ? S.buttonDanger : {}), ...(n === 0 ? S.buttonDisabled : {}) },
          disabled: Boolean(busy) || n === 0,
          title: enabled ? t('enableAllHint') : removing ? t('removeAllHint') : t('disableAllHint'),
          onClick: () => runBatch(mode),
        }, running ? t('workingAll') : label)
      }

      const isBusy = (p) => busy === p.dir || busy === 'migrate' || (typeof busy === 'string' && busy.indexOf('all') === 0)

      return React.createElement('div', { style: S.page },
        React.createElement('h3', { style: S.heading }, t('nav')),
        React.createElement('p', { style: S.intro }, t('intro')),
        React.createElement('div', { style: S.metaRow },
          data && React.createElement('span', null, `${t('repoRoot')}: ${data.repoRoot}`),
          data && data.pluginsRoot && data.pluginsRoot !== data.repoRoot
            && React.createElement('span', null, `${t('pluginsRoot')}: ${data.pluginsRoot}`),
          data && React.createElement('span', null, `${t('profile')}: ${data.profileName}`),
        ),
        err && React.createElement('p', { style: S.err }, `${t('error')}: ${err}`),
        data && data.yamlError && React.createElement('p', { style: { ...S.err, marginTop: 0 } }, `YAML: ${data.yamlError}`),
        applying && React.createElement('div', { style: S.banner },
          React.createElement('span', { style: { flex: 1, fontSize: 13 } }, t('applying')),
        ),
        notice && React.createElement('div', { style: { ...S.banner, ...(notice.type === 'err' ? S.bannerWarn : S.bannerOk) } },
          React.createElement('p', { style: S.notice }, notice.text),
          needReload && React.createElement('button', { style: S.button, onClick: () => { if (typeof window !== 'undefined') window.location.reload() } }, t('refresh')),
        ),
        data && legacyDetected && React.createElement('div', { style: { ...S.banner, ...S.bannerWarn } },
          React.createElement('span', { style: { flex: 1, fontSize: 13 } }, t('migrateNeed')),
          React.createElement('button', {
            style: { ...S.button, ...S.buttonPrimary },
            disabled: Boolean(busy),
            onClick: migrate,
          }, busy === 'migrate' ? t('migrateBusy') : t('migrate')),
        ),
        staleTotal > 0 && React.createElement('div', { style: { ...S.banner, ...S.bannerWarn } },
          React.createElement('div', { style: { flex: 1, display: 'flex', flexDirection: 'column', gap: 4 } },
            React.createElement('span', { style: { fontSize: 13 } },
              t('linkBanner')
                .replace('{n}', String(staleTotal))
                .replace('{m}', String(repairPlan.count || 0))
                .replace('{k}', String(repairPlan.manualCount || 0))),
            !autoRelinkOn && React.createElement('span', { style: { fontSize: 12 } }, t('autoRelinkOff')),
            (repairPlan.auto || []).slice(0, 3).map((p) => React.createElement('span', { key: 'auto-' + p.dir, style: { fontSize: 12 } },
              `${p.name}: ${p.declared || '—'} → ${p.expected || ''}`)),
            (repairPlan.manual || []).slice(0, 3).map((p) => React.createElement('span', { key: 'manual-' + p.dir, style: { fontSize: 12 } },
              `${p.name}: ${p.reason || ''}`)),
          ),
          (repairPlan.count || 0) > 0 && React.createElement('button', {
            style: { ...S.button, ...S.buttonPrimary },
            disabled: Boolean(busy) || staleTotal === 0,
            onClick: relink,
          }, busy === 'relink' ? t('relinkBusy') : t('relink')),
        ),
        React.createElement('div', { style: S.toolbar },
          React.createElement('div', { style: S.toolbarGroup }, batchButton('on'), batchButton('off'), batchButton('remove')),
          React.createElement('button', { style: S.button, onClick: load, disabled: Boolean(busy) }, t('refresh')),
        ),
        uninstall && React.createElement('div', { style: S.banner },
          React.createElement('div', { style: { flex: 1, display: 'flex', flexDirection: 'column', gap: 4 } },
            React.createElement('span', { style: { fontSize: 13 } }, t('uninstallTitle')),
            React.createElement('span', { style: { fontSize: 12 } },
              t('uninstallBody')
                .replace('{rows}', String((uninstall.willRemove && uninstall.willRemove.rows) || 0))
                .replace('{deps}', String((uninstall.willRemove && uninstall.willRemove.deps) || 0))),
            React.createElement('code', { style: { fontSize: 12, wordBreak: 'break-all' } }, uninstall.command),
          ),
          React.createElement('button', { style: S.button, onClick: copyUninstall }, t('uninstallCopy')),
        ),
        plugins.length === 0
          ? React.createElement('p', { style: S.empty }, t('noPlugins'))
          : React.createElement('ul', { style: S.list }, plugins.map((p) => {
              const legacy = p.legacyBundle === true || p.state === 'legacy'
              const stateLabel = legacy ? t('stateLegacy') : stateText(p.state)
              return React.createElement('li', { key: p.dir, style: { ...S.card, ...(p.state === 'invalid' ? S.cardInvalid : {}) } },
                React.createElement('span', {
                  style: { ...S.dot, ...(legacy ? S.dotLegacy : ({ active: S.dotActive, disabled: S.dotDisabled, uninstalled: S.dotUninstalled, inactive: S.dotUninstalled, invalid: S.dotDisabled }[p.state] || S.dotDisabled)) },
                  title: stateLabel,
                }),
                React.createElement('div', { style: S.body },
                  React.createElement('div', { style: S.titleRow },
                    React.createElement('p', { style: S.title }, p.name || p.dir),
                    React.createElement('span', { style: S.badge }, p.dir),
                    p.hasClient && React.createElement('span', { style: S.badge }, t('hasClientTag')),
                  ),
                  p.description ? React.createElement('p', { style: S.desc }, p.description) : null,
                ),
                React.createElement('span', { style: { ...S.state, color: legacy ? S.stateColor('legacy') : S.stateColor(p.state) } }, stateLabel),
                isStale(p) && React.createElement('span', { style: S.badge, title: p.depDeclared || '' }, t('linkStaleBadge')),
                React.createElement('div', { style: S.actions },
                  p.state === 'invalid'
                    ? null
                    : legacy
                      ? React.createElement('button', { style: { ...S.button, ...S.buttonDisabled }, disabled: true }, t('stateLegacy'))
                      : React.createElement('button', {
                          'aria-checked': p.active,
                          role: 'switch',
                          disabled: isBusy(p),
                          title: p.active ? t('stateDisabled') : t('stateActive'),
                          style: { ...S.switch, ...(p.active ? S.switchOn : {}) },
                          onClick: () => toggle(p),
                        }, React.createElement('span', { style: { ...S.thumb, transform: p.active ? 'translateX(16px)' : 'none' } })),
                  (!legacy && (p.state === 'active' || p.state === 'disabled' || p.state === 'inactive'))
                    ? React.createElement('button', {
                        style: { ...S.button, ...S.buttonDanger },
                        disabled: isBusy(p),
                        onClick: () => remove(p),
                      }, t('remove'))
                    : null,
                ),
              )
            }),
          ),
      )
    }

    // --- registration --------------------------------------------------------
    function apply(ctx) {
      // One tab inside the core "Plugins" settings page (ui-settings-plugins owns
      // the single Plugins nav entry + tab chrome); no Settings nav row of our own.
      // One settings nav entry「本地插件」owned here; every local plugin contributes a
      // tab into the child slot this entry declares (no extra Settings nav rows).
      __slotsCtx = ctx
      ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: 'local-plugins',
        order: 16,
        label: () => t('nav'),
        children: { [LOCAL_TAB_SLOT]: { kind: 'list', scope: 'root' } },
      }, LocalPluginsSection))
      ctx.slots.inject(LOCAL_TAB_SLOT, () => ctx.slots.register({
        name: LOCAL_TAB_SLOT,
        id: 'plugins',
        order: 0,
        label: () => t('nav'),
      }, BuiltinFeaturesPanel))
      __mountBuiltinFeatureClients(ctx)
    }

    // Test-only hooks (window.__DSH_TEST__ is set by test/bundle.test.mjs only).
    if (typeof window !== 'undefined' && window.__DSH_TEST__) {
      window.__dshPluginManagerTest = { stateText, API, NS, localBatchCounts, batchTargetsOf, BuiltinFeaturesPanel, FeatureSettingsPanel, __wrapFeatureContext }
    }

    return { apply, inject: ['slots'] }
  },
})
//# sourceURL=/dsh-plugin-manager/src/client.js

//# sourceURL=/dsh-plugin-manager/src/client.js
