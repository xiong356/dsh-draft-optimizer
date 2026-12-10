/**
 * dsh-draft-optimizer 客户端半区(Ui Platform bundle)。
 *
 * 负责:
 *  1. 向两个互补插槽注入同一个 24x24 小按钮(id=draft-optimizer,order=90):
 *     - conversation.composer.dock:有会话、已进入 active 的对话(输入框下方 dock);
 *     - conversation.hero.options:新建对话窗口(空白会话 hero 屏,“新建会话”行右侧)。
 *     原因:hero 变体的 composer 不渲染 composer.dock,而 hero.options 只在 hero 渲染,
 *     两者互斥,按钮在任一相位都只出现一次;
 *  2. 两态切换:
 *     - 空闲(空心星):点击读取当前草稿,经 remote.draftOptimizer.optimize() 请求优化,
 *       成功后用 inputActions.setDraft() 原地替换,并进入“已优化”态(实心星);
 *     - 已优化(实心星):草稿仍等于写入的优化稿时,再点直接用 setDraft() 恢复优化前原文;
 *     - 恢复后再次点击会重新调用模型生成新版本,不复用上一次结果;
 *  3. 状态只保存在客户端内存中、按 sessionId 隔离,不写 localStorage/后端;
 *     手动改动优化稿会立即退出优化态,并提示可再次点击优化;
 *  4. 忙碌 spinner、空草稿禁用、成功/失败/冲突提示(2.5s 自动消失)。
 */
window.__ModuleLoader__.load({
  id: 'dsh-draft-optimizer',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback, useRef } = React

    const STRINGS = {
      zh: {
        title: '优化提示词',
        restore: '恢复原文',
        optimizing: '优化中…',
        done: '已优化 ✓',
        restored: '已恢复原文',
        failed: '优化失败',
        conflict: '草稿已变化，未替换',
        empty: '草稿为空',
        drift: '草稿已修改，可再次点击优化'
      },
      en: {
        title: 'Optimize prompt',
        restore: 'Restore original',
        optimizing: 'Optimizing…',
        done: 'Optimized ✓',
        restored: 'Original restored',
        failed: 'Optimization failed',
        conflict: 'Draft changed, not replaced',
        empty: 'Draft is empty',
        drift: 'Draft edited — click to optimize again'
      }
    }
    const lang =
      typeof navigator !== 'undefined' && /^zh/i.test(navigator.language || '') ? 'zh' : 'en'
    const T = STRINGS[lang] || STRINGS.en

    // ---- remote descriptors(客户端宽松 schema,与 host 清单同构) ----
    const loose = (parse) => ({ parse })
    const codec = (name, schema) => ({
      mode: 'strict',
      typeSymbol: 'dsh-draft-optimizer#' + name,
      schema,
      create: () => schema
    })
    const param = (name, schema, acceptsUndefined) => ({
      name,
      wire: name,
      source: 'json',
      codec: codec(name, schema),
      ...(acceptsUndefined ? { acceptsUndefined: true } : {})
    })
    const ON = {
      package: 'dsh-draft-optimizer',
      descriptors: [
        {
          id: 'dsh-draft-optimizer#draftOptimizer/optimize',
          service: 'draftOptimizer',
          namespace: 'draftOptimizer',
          method: 'optimize',
          invocation: { kind: 'direct' },
          parameters: [
            param('text', loose((v) => v)),
            param('sessionId', loose((v) => v), true)
          ],
          result: codec('OptimizeResult', loose((v) => v))
        }
      ]
    }

    // ---- 两态记录 ----
    // key: sessionId;value: { original, optimized }。
    // 只放内存,刷新/切换会话后自然丢失;限制条数,避免长期驻留的页面无限增长。
    const records = new Map()
    const MAX_RECORDS = 20
    const sessionKey = (sessionId) =>
      typeof sessionId === 'string' && sessionId ? sessionId : '__default__'
    const readRecord = (key) => records.get(key) || null
    const writeRecord = (key, value) => {
      records.delete(key)
      records.set(key, value)
      while (records.size > MAX_RECORDS) {
        const oldest = records.keys().next()
        if (oldest.done) break
        records.delete(oldest.value)
      }
    }
    // 只忽略行尾空白与 CRLF 差异,避免 setDraft 归一化造成“刚优化就被判为手动改动”。
    const normalizeText = (value) =>
      String(value == null ? '' : value)
        .replace(/\r\n?/g, '\n')
        .trim()
    const sameText = (a, b) => normalizeText(a) === normalizeText(b)
    const decide = (record, draft) =>
      record && sameText(draft, record.optimized) ? 'restore' : 'optimize'

    // 空心/实心共用一条五角星路径;stroke-linejoin=round 让尖角带圆角。
    const STAR_PATH =
      'M12 2.4L14.47 8.6L21.13 9.03L15.99 13.3L17.64 19.76L12 16.2L6.36 19.76L8.01 13.3L2.87 9.03L9.53 8.6Z'

    const STYLE = `
.po-wrap{display:inline-flex;align-items:center;gap:6px;height:28px;margin-left:4px;flex:0 0 auto}
.po-btn{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border:none;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary,#8a8f98);cursor:pointer;outline:none;transition:color .15s ease,background-color .15s ease}
.po-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12));color:var(--dsw-alias-label-primary,#e5e5e5)}
.po-btn:disabled{opacity:.4;cursor:default}
.po-btn.po-on{color:var(--dsw-alias-brand-primary,var(--dsw-alias-label-link,#4d6bfe));background:var(--dsw-alias-interactive-bg-hover,rgba(77,107,254,.12));background:color-mix(in srgb,currentColor 12%,transparent)}
.po-btn.po-on:hover:not(:disabled){color:var(--dsw-alias-brand-primary,var(--dsw-alias-label-link,#4d6bfe));background:color-mix(in srgb,currentColor 18%,transparent)}
.po-icon{display:block;transform-origin:center;animation:po-pop .26s cubic-bezier(.2,.9,.3,1.35)}
@keyframes po-pop{0%{transform:scale(.72) rotate(-16deg)}60%{transform:scale(1.12) rotate(3deg)}100%{transform:scale(1) rotate(0)}}
.po-spinner{width:12px;height:12px;border-radius:50%;border:1.5px solid var(--dsw-alias-interactive-border,rgba(128,128,128,.35));border-top-color:var(--dsw-alias-label-primary,#e5e5e5);animation:po-spin .8s linear infinite}
@keyframes po-spin{to{transform:rotate(360deg)}}
.po-notice{font-size:12px;line-height:20px;color:var(--dsw-alias-label-secondary,#8a8f98);white-space:nowrap;user-select:none}
.po-notice.po-error{color:var(--dsw-alias-label-danger,#e5534b)}
.po-notice.po-drift{color:var(--dsw-alias-label-secondary,#8a8f98)}
@media (prefers-reduced-motion:reduce){.po-icon{animation:none}.po-btn{transition:none}.po-spinner{animation:none}}
`

    function starIcon(filled) {
      return h(
        'svg',
        {
          key: filled ? 'star-on' : 'star-off',
          className: 'po-icon',
          viewBox: '0 0 24 24',
          width: 15,
          height: 15,
          'aria-hidden': true,
          focusable: 'false'
        },
        h('path', {
          d: STAR_PATH,
          fill: filled ? 'currentColor' : 'none',
          stroke: 'currentColor',
          strokeWidth: 1.6,
          strokeLinejoin: 'round',
          strokeLinecap: 'round'
        })
      )
    }

    function DraftOptimizerButton({ optimize, useInput, inputActions, sessionId }) {
      const key = sessionKey(sessionId)
      // records 是模块级 Map,不触发 React 更新;bump 用来在写记录/删记录后重渲染。
      const [, bump] = useState(0)
      const [busy, setBusy] = useState(false)
      const [notice, setNotice] = useState(null)
      const busyRef = useRef(false)
      // 刚写入草稿、等待 useInput 同步的短暂窗口:{ key, text, until }。
      const pendingRef = useRef(null)
      // 优化完成写入后,避免“草稿还没同步回来”被误判为手动改动。
      const suppressRef = useRef(null)

      const draft = typeof useInput === 'function' ? useInput((s) => (s ? s.draft || '' : '')) : ''
      // 始终指向最近一次渲染的草稿:即使宿主没有 useInput.getSnapshot,
      // 模型 await 期间用户改动也能在 readDraft() 里读到,不会被旧闭包覆盖。
      const draftRef = useRef(draft)
      draftRef.current = draft
      const record = readRecord(key)
      const optimized = Boolean(record) && sameText(draft, record.optimized)
      const empty = !draft || draft.trim() === ''

      const readDraft = useCallback(() => {
        if (useInput && typeof useInput.getSnapshot === 'function') {
          const snap = useInput.getSnapshot()
          return snap ? snap.draft || '' : ''
        }
        return draftRef.current
      }, [useInput])

      useEffect(() => {
        if (!notice) return undefined
        const id = setTimeout(() => setNotice(null), 2500)
        return () => clearTimeout(id)
      }, [notice])

      // 手动改动优化稿 → 立即退出优化态,提示可再次点击;绝不把用户修改覆盖回原文。
      useEffect(() => {
        const rec = readRecord(key)
        if (!rec) return
        const sup = suppressRef.current
        if (sup && sup.key === key) {
          if (sameText(draft, sup.text)) {
            // 写入的优化稿已经同步到输入框，解除保护。
            suppressRef.current = null
            return
          }
          if (sameText(draft, sup.from)) {
            // 仍是写入前的旧值：等待 useInput 同步；带上限，避免 setDraft 静默失败时一直卡住。
            if (Date.now() < sup.until) return
            suppressRef.current = null
          } else {
            // 既不是旧值也不是写入值，说明用户在等待同步的窗口里真的改了草稿。
            suppressRef.current = null
          }
        }
        // 草稿被清空(发送后/手动删除)时静默丢弃记录,不打扰用户。
        if (!String(draft || '').trim()) {
          records.delete(key)
          bump((n) => n + 1)
          return
        }
        if (!sameText(draft, rec.optimized)) {
          records.delete(key)
          setNotice({ kind: 'drift', text: T.drift })
          bump((n) => n + 1)
        }
      }, [draft, key, bump])

      const onClick = useCallback(async () => {
        if (busyRef.current) return
        const current = readDraft()

        // 上一次 setDraft 的写入尚未反映到草稿时,忽略这次点击,避免把旧稿再优化一遍。
        // from = 写入前的值;若草稿已变成第三个值,说明用户手动改过,放行本次点击。
        const pending = pendingRef.current
        if (pending && pending.key === key) {
          if (Date.now() >= pending.until) {
            pendingRef.current = null
          } else if (sameText(current, pending.text)) {
            pendingRef.current = null
          } else if (sameText(current, pending.from)) {
            return
          } else {
            pendingRef.current = null
          }
        }

        if (!current || !String(current).trim()) {
          setNotice({ kind: 'error', text: T.empty })
          return
        }

        const rec = readRecord(key)
        if (rec && decide(rec, current) === 'restore') {
          if (!inputActions || typeof inputActions.setDraft !== 'function') {
            setNotice({ kind: 'error', text: T.failed })
            return
          }
          try {
            inputActions.setDraft(rec.original)
          } catch (err) {
            setNotice({ kind: 'error', text: T.failed })
            return
          }
          // 写入成功后再丢弃记录,setDraft 抛错时仍保留可重试的还原状态。
          records.delete(key)
          suppressRef.current = null
          pendingRef.current = { key, from: rec.optimized, text: rec.original, until: Date.now() + 500 }
          setNotice({ kind: 'done', text: T.restored })
          bump((n) => n + 1)
          return
        }

        // 有记录但草稿被手动改过:先退出旧状态,再基于当前文本重新生成。
        if (rec) records.delete(key)

        const snapshot = current
        busyRef.current = true
        setBusy(true)
        setNotice(null)
        try {
          const value = await optimize(snapshot, sessionId)
          const text = value && typeof value.text === 'string' ? value.text.trim() : ''
          if (!text) {
            setNotice({ kind: 'error', text: T.failed })
            return
          }
          if (!inputActions || typeof inputActions.setDraft !== 'function') {
            setNotice({ kind: 'error', text: T.failed })
            return
          }
          // 等待模型期间用户可能改了草稿:此时不覆盖,保留用户输入。
          const latest = readDraft()
          if (!sameText(latest, snapshot)) {
            setNotice({ kind: 'error', text: T.conflict })
            return
          }
          suppressRef.current = { key, from: snapshot, text, until: Date.now() + 2000 }
          pendingRef.current = { key, from: snapshot, text, until: Date.now() + 500 }
          inputActions.setDraft(text)
          writeRecord(key, { original: snapshot, optimized: text })
          const ms = value && typeof value.ms === 'number' ? value.ms : 0
          setNotice({ kind: 'done', text: T.done + (ms > 0 ? ' ' + (ms / 1000).toFixed(1) + 's' : '') })
          bump((n) => n + 1)
        } catch (err) {
          const msg = err && err.message ? String(err.message) : ''
          setNotice({ kind: 'error', text: T.failed + (msg ? '：' + msg : '') })
        } finally {
          busyRef.current = false
          setBusy(false)
        }
      }, [busyRef, pendingRef, readDraft, key, inputActions, optimize, sessionId, bump])

      const disabled = busy || empty
      const label = busy ? T.optimizing : optimized ? T.restore : T.title
      return h(
        'div',
        { className: 'po-wrap' },
        h(
          'button',
          {
            type: 'button',
            className: 'po-btn' + (optimized ? ' po-on' : '') + (busy ? ' po-busy' : ''),
            disabled,
            onClick,
            'aria-label': label,
            'aria-pressed': optimized,
            'aria-busy': busy,
            'data-state': optimized ? 'optimized' : 'idle',
            title: empty ? T.empty : label
          },
          busy ? h('span', { className: 'po-spinner' }) : starIcon(optimized)
        ),
        notice
          ? h(
              'span',
              {
                className:
                  'po-notice' +
                  (notice.kind === 'error' ? ' po-error' : '') +
                  (notice.kind === 'drift' ? ' po-drift' : ''),
                role: 'status',
                'aria-live': 'polite'
              },
              notice.text
            )
          : null
      )
    }

    return {
      inject: ['slots', 'remote'],
      apply(ctx) {
        // 样式:注入一次,注销时清理。
        const styleEl = document.createElement('style')
        styleEl.textContent = STYLE
        document.head.appendChild(styleEl)
        ctx.effect(
          () => () => {
            styleEl.remove()
          },
          'draft-optimizer: styles'
        )

        const s = ctx.remote
        if (s && typeof s.$mount === 'function') {
          const mount = s.$mount(ON)
          const contribute = typeof mount.then === 'function' ? mount : Promise.resolve(mount)
          contribute
            .then((dispose) => {
              if (dispose) {
                ctx.effect(
                  () => () => {
                    dispose()
                  },
                  'draft-optimizer: remote contribution'
                )
              }
            })
            .catch((err) => {
              console.warn('[draft-optimizer] remote 挂载失败', err)
            })
        } else {
          console.warn('[draft-optimizer] remote 不可用，点击优化将在运行时重试')
        }

        // remote 命名空间可能晚于模块加载就绪:懒解析 + 每次点击时重试。
        let api = ctx.get ? ctx.get('remote.draftOptimizer') : undefined
        let mountedOnce = false
        const ensureApi = () => {
          if (!api) api = ctx.get ? ctx.get('remote.draftOptimizer') : undefined
          return api || undefined
        }

        async function call(method, args) {
          let target = ensureApi()
          if (!target && s && typeof s.$mount === 'function' && !mountedOnce) {
            // 首次挂载可能晚于点击:现场重挂一次再取。
            mountedOnce = true
            try {
              const dispose = await s.$mount(ON)
              if (dispose) {
                ctx.effect(
                  () => () => {
                    dispose()
                  },
                  'draft-optimizer: remote contribution (retry)'
                )
              }
            } catch (err) {
              console.warn('[draft-optimizer] remote 挂载重试失败', err)
            }
            target = ensureApi()
          }
          if (!target) {
            throw new Error('optimizer service unavailable (remote.draftOptimizer)')
          }
          const res = await target[method](...args)
          if (res === null || typeof res !== 'object' || res.ok !== true) {
            throw new Error(res && res.error && res.error.message ? res.error.message : 'RPC failed')
          }
          return res.value
        }

        // 同一个按钮注册到两个相位互斥的插槽:
        //  - composer.dock 只在 active 对话(输入框下方 dock)渲染;
        //  - hero.options 只在新建对话(空白会话 hero 屏)渲染,位于 workspace/preset 控件右侧。
        // 两个插槽都由 ui-conversation 提供 session 作用域,因此组件同样拿到
        // useInput / inputActions / sessionId 三个标准 props。
        const registerInto = (slot) =>
          ctx.slots.inject(
            slot,
            () =>
              ctx.slots.register(
                {
                  name: slot,
                  id: 'draft-optimizer',
                  order: 90,
                  inject: () => ({ optimize: (text, sessionId) => call('optimize', [text, sessionId]) })
                },
                DraftOptimizerButton
              )
          )

        registerInto('conversation.composer.dock')
        registerInto('conversation.hero.options')
      },
      // 仅供 tests/manifest.test.mjs 直接验证两态判定;DSH 不使用这个字段。
      __test: { records, readRecord, writeRecord, sameText, decide, sessionKey, clear: () => records.clear() }
    }
  }
})