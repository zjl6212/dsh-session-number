window.__ModuleLoader__.load({
  id: '@local/dsh-session-number',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    let cache = null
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

    const findRow = (map) => {
      const key = String(location.hash || location.pathname || '')
      let found = null
      const match = key.match(/session-([0-9a-f-]{8,})/i)
      if (match) found = map.get(match[1].replace(/^session-/, ''))
      if (!found) {
        const parts = key.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i)
        if (parts) found = map.get(parts[1])
      }
      if (found) return found

      const bodyText = `${document.title || ''}\n${document.body?.innerText || ''}`
      // Fallback 1: host prefixes newly renamed titles with "会话NN：".
      const numbered = bodyText.match(/会话\s*(\d+)\s*[：:]/)
      if (numbered) return { no: Number(numbered[1]) }
      // Fallback 2: match the visible session title against the registry titles.
      for (const row of map.values()) {
        const title = String(row.title || '').replace(/\s+/g, ' ').trim()
        if (title.length >= 8 && bodyText.includes(title.slice(0, 20))) return row
      }
      return null
    }

    // Only the first real user message in a session claims the badge.
    const claimedSources = new WeakSet()

    function NumberBadge(props) {
      const owner = props || {}
      const [no, setNo] = React.useState(0)

      React.useEffect(() => {
        if (owner.kind !== 'user') return
        const source = owner.source
        if (!source || typeof source !== 'object') return
        let alive = true
        loadRegistry().then((map) => {
          if (!alive || claimedSources.has(source)) return
          const found = findRow(map)
          if (!found) return
          const value = Number(found.no) || 0
          if (!value) return
          claimedSources.add(source)
          setNo(value)
        })
        return () => { alive = false }
      }, [])

      if (!no) return null
      return h('span', {
        style: {
          color: '#d92b2b',
          fontWeight: 700,
          marginRight: 8,
          fontSize: '1em',
        },
      }, `会话${String(no).padStart(2, '0')}：`)
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('conversation.chat.user.before', () => ctx.slots.register({
          name: 'conversation.chat.user.before',
          id: 'dsh-session-number',
          order: 10,
        }, NumberBadge))
      },
    }
  },
})
