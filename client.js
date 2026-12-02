window.__ModuleLoader__.load({
  id: '@local/dsh-session-number',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    let cache = null
    const summarized = new Set()
    const useridsCache = new Map()
    const loadRegistry = () => {
      if (cache) return cache
      cache = fetch('/session-number/registry')
        .then((r) => r.json())
        .then((rows) => {
          const map = new Map()
          const list = Array.isArray(rows) ? rows : []
          for (const row of list) {
            const key = String(row.id || '').replace(/^session-/, '')
            if (key) map.set(key, row)
          }
          return map
        })
        .catch(() => new Map())
      return cache
    }

    const norm = (id) => String(id || '').replace(/^session-/, '')

    // 兜底：仅用 URL/UUID 精确匹配；不扫 innerText，避免命中已渲染的编号标签造成自引用。
    const findRowByContext = (map) => {
      const key = String(location.hash || location.pathname || '')
      const match = key.match(/session-([0-9a-f-]{8,})/i)
      if (match) {
        const found = map.get(norm(match[1]))
        if (found) return found
      }
      const parts = key.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i)
      if (parts) return map.get(parts[1]) || null
      return null
    }

    // chain slot 的 owner（source/kind）经 select 作为 matched 传入组件；
    // sessionId 属于 standardProps，位于组件顶层 props。
    function NumberBadge(props) {
      const matched = (props && props.matched) || {}
      const sessionKey = norm(props && props.sessionId)
      const source = matched.source || {}
      const rpcId = source.rpcId ? String(source.rpcId) : ''
      const [no, setNo] = React.useState(0)
      const [subNo, setSubNo] = React.useState(0)

      React.useEffect(() => {
        if (matched.kind !== 'user') return
        let alive = true
        loadRegistry().then((map) => {
          if (!alive) return
          // 首选当前会话 id 精确匹配 —— 点开任意（含旧）会话都能命中编号。
          let found = sessionKey ? map.get(sessionKey) : null
          if (!found) found = findRowByContext(map)
          if (!found) return
          const value = Number(found.no) || 0
          if (!value) return
          setNo(value)
          // 旧占位标题：点开会话（纯浏览不发 user/message）时主动触发后端摘要。
          const key = norm(found.id || sessionKey)
          if (key && !summarized.has(key) && !found.title) {
            summarized.add(key)
            fetch('/session-number/summarize?id=' + encodeURIComponent(key))
              .then((r) => r.json())
              .then((res) => { if (res && res.ok) cache = null })
              .catch(() => { summarized.delete(key) })
          }
        })
        return () => { alive = false }
      }, [sessionKey])

      // 二级编号：当前消息的 rpcId 在该会话真人提问序列里的位置 +1。
      React.useEffect(() => {
        if (matched.kind !== 'user') return
        if (!sessionKey || !rpcId) { setSubNo(0); return }
        let alive = true
        const lookup = (ids) => {
          const idx = ids.findIndex((x) => String(x) === rpcId)
          if (idx >= 0) { setSubNo(idx + 1); return true }
          return false
        }
        // 强制拉新数据并覆盖该会话缓存（新提问会追加 rpcId，旧缓存会漏）。
        const fetchFresh = () => {
          const p = fetch('/session-number/userids?id=' + encodeURIComponent(sessionKey))
            .then((r) => r.json())
            .catch(() => ({ ok: false, ids: [] }))
          useridsCache.set(sessionKey, p)
          return p
        }
        let promise = useridsCache.get(sessionKey)
        if (!promise) promise = fetchFresh()
        promise.then((data) => {
          if (!alive) return
          const ids = data && Array.isArray(data.ids) ? data.ids : []
          if (lookup(ids)) return
          // 缓存里没有该 rpcId（刚发的新提问 / 首条加载）→ 强制刷新一次再查。
          return fetchFresh().then((d2) => {
            if (!alive) return
            const ids2 = d2 && Array.isArray(d2.ids) ? d2.ids : []
            if (!lookup(ids2)) setSubNo(0)
          })
        })
        return () => { alive = false }
      }, [sessionKey, rpcId])

      if (!no) return null
      const suffix = subNo > 0 ? `-${subNo}` : ''
      return h('span', {
        style: {
          color: '#d92b2b',
          fontWeight: 700,
          marginRight: 8,
          fontSize: '1em',
        },
      }, `会话${String(no).padStart(2, '0')}${suffix}：`)
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('conversation.chat.user.before', () => ctx.slots.register({
          name: 'conversation.chat.user.before',
          id: 'dsh-session-number',
          order: 10,
          // chain slot 要求 select；对所有 user 消息认领该装饰。
          select: (owner) => owner && owner.kind === 'user' ? owner : null,
        }, NumberBadge))
      },
    }
  },
})
