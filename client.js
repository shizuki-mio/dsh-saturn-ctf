/**
 * dsh-saturn-ctf — browser half.
 *
 * Adds a "Saturn" entry to the sidebar panel list and a main panel where the
 * user can fill in the Saturn model provider (API key, base URL, protocol,
 * models) without touching ~/.saturn by hand. The panel talks to the Host
 * routes registered by index.js under /dsh-saturn-ctf/*.
 */
window.__ModuleLoader__.load({
  id: 'dsh-saturn-ctf',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback } = React

    const NS = 'saturnCtf'
    const PANEL_ID = 'saturn-ctf'
    const API = 'dsh-saturn-ctf'

    const zh = {
      'panel.title': 'Saturn CTF',
      'panel.subtitle': '配置 Saturn 的模型服务（API Key），供 CTF / 渗透测试派发使用。',
      'panel.loading': '正在读取 Saturn 配置…',
      'panel.loadFailed': '读取 Saturn 配置失败：{error}',
      'panel.notInstalled': '未找到 saturn 命令。请先安装 Saturn CLI 并在 PATH 中可用（或配置 saturnBin）。',
      'panel.current': '当前服务',
      'panel.currentDefault': '默认模型：{profile}',
      'panel.noProvider': '还没有可用的模型服务，填写下面的表单添加一个。',
      'panel.ready': '可用',
      'panel.missingKey': '缺少密钥',
      'panel.addTitle': '填写 API Key',
      'panel.provider': '服务名称',
      'panel.providerHint': '字母、数字、- 或 _，例如 deepseek',
      'panel.baseUrl': '接口地址（Base URL）',
      'panel.protocol': '协议',
      'panel.models': '模型 ID',
      'panel.modelsHint': '逗号分隔，例如 deepseek-chat,deepseek-reasoner',
      'panel.defaultModel': '默认模型',
      'panel.defaultModelHint': '留空则用列表第一个',
      'panel.apiKey': 'API Key',
      'panel.apiKeyHint': '只保存在本机 Saturn 配置里，不会上传到别处',
      'panel.makeDefault': '设为默认模型',
      'panel.save': '保存',
      'panel.saving': '保存中…',
      'panel.saved': '已保存：{provider}',
      'panel.test': '测试连接',
      'panel.testing': '测试中…',
      'panel.testOk': '连接正常：{profile}',
      'panel.testFail': '测试失败：{error}',
      'panel.useDefault': '设为默认',
      'panel.useOk': '已设为默认：{profile}',
      'panel.errorRequired': '请填写服务名称、接口地址、模型和 API Key',
      'panel.presets': '快捷填充',
      'preset.deepseek': 'DeepSeek',
      'preset.openai': 'OpenAI',
      'preset.anthropic': 'Anthropic',
      'preset.gemini': 'Google Gemini',
      'preset.openrouter': 'OpenRouter',
    }
    const en = {
      'panel.title': 'Saturn CTF',
      'panel.subtitle': 'Configure the Saturn model provider (API key) used for CTF / pentest dispatch.',
      'panel.loading': 'Reading Saturn configuration…',
      'panel.loadFailed': 'Failed to read Saturn configuration: {error}',
      'panel.notInstalled': 'The saturn command was not found. Install the Saturn CLI and put it on PATH (or set saturnBin).',
      'panel.current': 'Current providers',
      'panel.currentDefault': 'Default model: {profile}',
      'panel.noProvider': 'No model provider yet. Fill in the form below to add one.',
      'panel.ready': 'ready',
      'panel.missingKey': 'missing key',
      'panel.addTitle': 'Fill in an API key',
      'panel.provider': 'Provider name',
      'panel.providerHint': 'Letters, digits, - or _, e.g. deepseek',
      'panel.baseUrl': 'Base URL',
      'panel.protocol': 'Protocol',
      'panel.models': 'Model IDs',
      'panel.modelsHint': 'Comma separated, e.g. deepseek-chat,deepseek-reasoner',
      'panel.defaultModel': 'Default model',
      'panel.defaultModelHint': 'Leave empty to use the first model',
      'panel.apiKey': 'API key',
      'panel.apiKeyHint': 'Stored only in the local Saturn config, never uploaded anywhere else',
      'panel.makeDefault': 'Make it the default model',
      'panel.save': 'Save',
      'panel.saving': 'Saving…',
      'panel.saved': 'Saved: {provider}',
      'panel.test': 'Test connection',
      'panel.testing': 'Testing…',
      'panel.testOk': 'Connection OK: {profile}',
      'panel.testFail': 'Test failed: {error}',
      'panel.useDefault': 'Make default',
      'panel.useOk': 'Default set: {profile}',
      'panel.errorRequired': 'Fill in provider name, base URL, models and API key',
      'panel.presets': 'Quick fill',
      'preset.deepseek': 'DeepSeek',
      'preset.openai': 'OpenAI',
      'preset.anthropic': 'Anthropic',
      'preset.gemini': 'Google Gemini',
      'preset.openrouter': 'OpenRouter',
    }

    const PRESETS = {
      deepseek: { provider: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', protocol: 'openai-chat', models: 'deepseek-chat,deepseek-reasoner' },
      openai: { provider: 'openai', baseUrl: 'https://api.openai.com/v1', protocol: 'openai-responses', models: 'gpt-4.1' },
      anthropic: { provider: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', protocol: 'anthropic', models: 'claude-sonnet-4-5' },
      gemini: { provider: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', protocol: 'gemini', models: 'gemini-2.5-flash' },
      openrouter: { provider: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1', protocol: 'openai-responses', models: 'deepseek/deepseek-chat' },
    }

    const styles = {
      page: {
        boxSizing: 'border-box',
        height: '100%',
        overflowY: 'auto',
        padding: '28px clamp(20px, 4vw, 48px) 48px',
        color: 'var(--dsw-alias-label-primary)',
        background: 'var(--dsw-alias-bg-base)',
      },
      column: { maxWidth: '760px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '20px' },
      h1: { margin: 0, fontSize: '20px', fontWeight: 600, lineHeight: '28px' },
      subtitle: { margin: '4px 0 0', fontSize: '13px', lineHeight: '20px', color: 'var(--dsw-alias-label-secondary)' },
      card: {
        border: '0.5px solid var(--dsw-alias-border-l2)',
        borderRadius: '12px',
        background: 'var(--dsw-alias-bg-layer-1)',
        padding: '16px 18px',
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
      },
      cardTitle: { margin: 0, fontSize: '14px', fontWeight: 600 },
      row: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' },
      rowMain: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 },
      profileName: { fontSize: '13px', fontFamily: 'var(--ds-font-family-code, monospace)' },
      profileMeta: { fontSize: '12px', color: 'var(--dsw-alias-label-tertiary)', overflowWrap: 'anywhere' },
      badge: { fontSize: '12px', padding: '2px 8px', borderRadius: '999px', whiteSpace: 'nowrap' },
      badgeOk: { background: 'color-mix(in srgb, var(--dsw-alias-state-success-primary) 14%, transparent)', color: 'var(--dsw-alias-state-success-primary)' },
      badgeBad: { background: 'color-mix(in srgb, var(--dsw-alias-state-error-primary) 12%, transparent)', color: 'var(--dsw-alias-state-error-primary)' },
      field: { display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '13px' },
      label: { fontSize: '13px', fontWeight: 500 },
      hint: { fontSize: '12px', color: 'var(--dsw-alias-label-tertiary)' },
      input: {
        boxSizing: 'border-box',
        width: '100%',
        height: '38px',
        padding: '0 12px',
        border: '0.5px solid var(--dsw-alias-border-l2)',
        borderRadius: '8px',
        background: 'var(--dsw-alias-bg-base)',
        color: 'var(--dsw-alias-label-primary)',
        font: 'inherit',
        fontSize: '13px',
        outline: 'none',
      },
      grid2: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '12px' },
      presets: { display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' },
      presetBtn: {
        cursor: 'pointer',
        fontSize: '12px',
        padding: '4px 10px',
        borderRadius: '999px',
        border: '0.5px solid var(--dsw-alias-border-l2)',
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)',
      },
      actions: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' },
      primaryBtn: {
        cursor: 'pointer',
        height: '34px',
        padding: '0 16px',
        borderRadius: '8px',
        border: 'none',
        background: 'var(--dsw-alias-button-primary-fill, var(--dsw-alias-brand-primary))',
        color: 'var(--dsw-alias-label-on-color, #fff)',
        font: 'inherit',
        fontSize: '13px',
        fontWeight: 500,
      },
      ghostBtn: {
        cursor: 'pointer',
        height: '30px',
        padding: '0 12px',
        borderRadius: '8px',
        border: '0.5px solid var(--dsw-alias-border-l2)',
        background: 'transparent',
        color: 'var(--dsw-alias-label-primary)',
        font: 'inherit',
        fontSize: '12px',
      },
      notice: { fontSize: '13px', lineHeight: '20px', padding: '10px 12px', borderRadius: '8px', overflowWrap: 'anywhere' },
      noticeOk: { background: 'color-mix(in srgb, var(--dsw-alias-state-success-primary) 12%, transparent)', color: 'var(--dsw-alias-state-success-primary)' },
      noticeErr: { background: 'color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent)', color: 'var(--dsw-alias-state-error-primary)' },
      noticeInfo: { background: 'var(--dsw-alias-bg-layer-2)', color: 'var(--dsw-alias-label-secondary)' },
    }

    function format(template, params) {
      return String(template).replace(/\{(\w+)\}/g, (m, name) => (params && name in params ? String(params[name]) : m))
    }

    async function postJson(path, body) {
      const response = await fetch(`${API}/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      let payload
      try { payload = await response.json() } catch { payload = undefined }
      if (!response.ok) {
        throw new Error(payload && payload.error ? payload.error : `HTTP ${response.status}`)
      }
      return payload
    }

    function SaturnIcon({ size }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 36 36', fill: 'none', 'aria-hidden': true,
      },
        h('ellipse', { cx: 18, cy: 19, rx: 14, ry: 5.2, stroke: 'currentColor', strokeWidth: 1.6, transform: 'rotate(-18 18 19)' }),
        h('circle', { cx: 18, cy: 19, r: 7.6, fill: 'currentColor' }),
        h('path', { d: 'M24.5 4.5v8.2', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }),
        h('path', { d: 'M24.5 4.9l6 1.7-6 1.9V4.9z', fill: 'currentColor' }),
      )
    }

    function Field(props) {
      const { label, hint, children } = props
      return h('label', { style: styles.field },
        h('span', { style: styles.label }, label),
        children,
        hint ? h('span', { style: styles.hint }, hint) : null,
      )
    }

    function SaturnPanel({ t }) {
      const [state, setState] = useState(null)
      const [loadError, setLoadError] = useState('')
      const [loading, setLoading] = useState(true)
      const [form, setForm] = useState({ provider: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', protocol: 'openai-chat', models: 'deepseek-chat,deepseek-reasoner', defaultModel: '', apiKey: '', makeDefault: true })
      const [saving, setSaving] = useState(false)
      const [testing, setTesting] = useState('')
      const [message, setMessage] = useState(null)

      const load = useCallback(async () => {
        setLoading(true)
        setLoadError('')
        try {
          const response = await fetch(`${API}/state`, { headers: { accept: 'application/json' } })
          const payload = await response.json().catch(() => undefined)
          if (!response.ok || !payload) throw new Error(payload && payload.error ? payload.error : `HTTP ${response.status}`)
          if (!payload.ok) {
            setLoadError(payload.error || 'unknown error')
            setState(null)
          } else {
            setState(payload)
          }
        } catch (error) {
          setLoadError(String(error && error.message ? error.message : error))
          setState(null)
        } finally {
          setLoading(false)
        }
      }, [])

      useEffect(() => { load() }, [load])

      const set = (key) => (event) => {
        const value = event && event.target ? event.target.value : event
        setForm(prev => ({ ...prev, [key]: value }))
      }

      const applyPreset = (name) => {
        const preset = PRESETS[name]
        if (!preset) return
        setForm(prev => ({ ...prev, ...preset }))
      }

      const save = async () => {
        const models = form.models.split(',').map(m => m.trim()).filter(Boolean)
        if (!form.provider.trim() || !form.baseUrl.trim() || models.length === 0 || !form.apiKey.trim()) {
          setMessage({ tone: 'err', text: t('panel.errorRequired') })
          return
        }
        setSaving(true)
        setMessage(null)
        try {
          const result = await postJson('provider', {
            provider: form.provider.trim(),
            baseUrl: form.baseUrl.trim(),
            protocol: form.protocol,
            models,
            defaultModel: form.defaultModel.trim(),
            apiKey: form.apiKey.trim(),
            makeDefault: form.makeDefault,
          })
          if (!result || !result.ok) throw new Error(result && result.error ? result.error : 'save failed')
          if (result.state) setState(result.state)
          else await load()
          setForm(prev => ({ ...prev, apiKey: '' }))
          setMessage({ tone: 'ok', text: format(t('panel.saved'), { provider: result.provider }) })
        } catch (error) {
          setMessage({ tone: 'err', text: String(error && error.message ? error.message : error) })
        } finally {
          setSaving(false)
        }
      }

      const test = async (profile) => {
        setTesting(profile)
        setMessage(null)
        try {
          const result = await postJson('test', { profile })
          if (!result || !result.ok) throw new Error(result && result.error ? result.error : 'test failed')
          setMessage({ tone: 'ok', text: format(t('panel.testOk'), { profile: result.profile || profile }) })
        } catch (error) {
          setMessage({ tone: 'err', text: format(t('panel.testFail'), { error: String(error && error.message ? error.message : error) }) })
        } finally {
          setTesting('')
        }
      }

      const makeDefault = async (profile) => {
        setMessage(null)
        try {
          const result = await postJson('default', { profile })
          if (!result || !result.ok) throw new Error(result && result.error ? result.error : 'failed')
          await load()
          setMessage({ tone: 'ok', text: format(t('panel.useOk'), { profile: result.profile || profile }) })
        } catch (error) {
          setMessage({ tone: 'err', text: String(error && error.message ? error.message : error) })
        }
      }

      const providers = state && Array.isArray(state.providers) ? state.providers : []
      const profiles = state && Array.isArray(state.profiles) ? state.profiles : []
      const metaOf = (name) => profiles.find(p => p.name === name)

      return h('section', { style: styles.page },
        h('div', { style: styles.column },
          h('header', null,
            h('h1', { style: styles.h1 }, t('panel.title')),
            h('p', { style: styles.subtitle }, t('panel.subtitle')),
          ),
          loading ? h('div', { style: { ...styles.notice, ...styles.noticeInfo } }, t('panel.loading')) : null,
          loadError ? h('div', { style: { ...styles.notice, ...styles.noticeErr } }, format(t('panel.loadFailed'), { error: loadError })) : null,
          !loading && !loadError && state && providers.length === 0
            ? h('div', { style: { ...styles.notice, ...styles.noticeInfo } }, t('panel.noProvider'))
            : null,
          !loading && !loadError && state && providers.length > 0
            ? h('div', { style: styles.card },
              h('h2', { style: styles.cardTitle }, t('panel.current')),
              state.defaultProfile
                ? h('div', { style: styles.profileMeta }, format(t('panel.currentDefault'), { profile: state.defaultProfile }))
                : null,
              providers.map(provider => {
                const meta = metaOf(provider.profile)
                const details = meta ? `${meta.protocol} · ${meta.baseURL}` : provider.model
                return h('div', { key: provider.profile, style: styles.row },
                  h('div', { style: styles.rowMain },
                    h('span', { style: styles.profileName }, provider.profile),
                    h('span', { style: styles.profileMeta }, details),
                  ),
                  h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 } },
                    h('span', { style: { ...styles.badge, ...(provider.configured ? styles.badgeOk : styles.badgeBad) } }, provider.configured ? t('panel.ready') : t('panel.missingKey')),
                    h('button', {
                      type: 'button', style: styles.ghostBtn, disabled: testing !== '',
                      onClick: () => test(provider.profile),
                    }, testing === provider.profile ? t('panel.testing') : t('panel.test')),
                    provider.selected ? null : h('button', {
                      type: 'button', style: styles.ghostBtn,
                      onClick: () => makeDefault(provider.profile),
                    }, t('panel.useDefault')),
                  ),
                )
              }),
            )
            : null,
          h('div', { style: styles.card },
            h('h2', { style: styles.cardTitle }, t('panel.addTitle')),
            h('div', { style: styles.presets },
              h('span', { style: styles.hint }, t('panel.presets')),
              Object.keys(PRESETS).map(name => h('button', {
                key: name, type: 'button', style: styles.presetBtn, onClick: () => applyPreset(name),
              }, t(`preset.${name}`))),
            ),
            h('div', { style: styles.grid2 },
              h(Field, { label: t('panel.provider'), hint: t('panel.providerHint') },
                h('input', { style: styles.input, type: 'text', value: form.provider, onChange: set('provider'), spellCheck: false, autoComplete: 'off' })),
              h(Field, { label: t('panel.protocol') },
                h('select', { style: styles.input, value: form.protocol, onChange: set('protocol') },
                  ['openai-chat', 'openai-responses', 'anthropic', 'gemini'].map(p => h('option', { key: p, value: p }, p)))),
            ),
            h(Field, { label: t('panel.baseUrl') },
              h('input', { style: styles.input, type: 'text', value: form.baseUrl, onChange: set('baseUrl'), spellCheck: false, autoComplete: 'off' })),
            h(Field, { label: t('panel.models'), hint: t('panel.modelsHint') },
              h('input', { style: styles.input, type: 'text', value: form.models, onChange: set('models'), spellCheck: false, autoComplete: 'off' })),
            h(Field, { label: t('panel.defaultModel'), hint: t('panel.defaultModelHint') },
              h('input', { style: styles.input, type: 'text', value: form.defaultModel, onChange: set('defaultModel'), spellCheck: false, autoComplete: 'off' })),
            h(Field, { label: t('panel.apiKey'), hint: t('panel.apiKeyHint') },
              h('input', { style: styles.input, type: 'password', value: form.apiKey, onChange: set('apiKey'), autoComplete: 'new-password', spellCheck: false })),
            h('label', { style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', cursor: 'pointer' } },
              h('input', { type: 'checkbox', checked: form.makeDefault, onChange: e => setForm(prev => ({ ...prev, makeDefault: e.target.checked })) }),
              h('span', null, t('panel.makeDefault')),
            ),
            h('div', { style: styles.actions },
              h('button', { type: 'button', style: styles.primaryBtn, disabled: saving, onClick: save }, saving ? t('panel.saving') : t('panel.save')),
              message ? h('span', { style: { ...styles.notice, ...(message.tone === 'ok' ? styles.noticeOk : styles.noticeErr), padding: '6px 10px' } }, message.text) : null,
            ),
          ),
        ),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'saturn-ctf: dictionaries')
        const t = ctx.locale.bind(NS)
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: PANEL_ID, order: 12, locale: NS, label: () => t('panel.title'),
        }, SaturnIcon))
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main', key: PANEL_ID, locale: NS,
        }, SaturnPanel))
      },
    }
  },
})
