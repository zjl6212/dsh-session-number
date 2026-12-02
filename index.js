import fs from 'node:fs'

export const inject = ['webServer', 'systemPrompt']

const REGISTRY = 'C:/Users/Administrator/.dsh-autostart/session_catalog.json'

function normalizeId(id) {
  return String(id || '').replace(/^session-/, '')
}

function label(no) {
  return `会话${String(no).padStart(2, '0')}：`
}

export function apply(ctx) {
  let registry = []
  try {
    const raw = fs.readFileSync(REGISTRY, 'utf8')
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) registry = parsed
  } catch {}

  const byId = new Map()
  let maxNo = 0
  for (const row of registry) {
    const key = normalizeId(row.id)
    if (!key) continue
    byId.set(key, row)
    const n = Number(row.no) || 0
    if (n > maxNo) maxNo = n
  }

  const sortedRows = () => [...byId.values()].sort((a, b) => (a.no || 0) - (b.no || 0))

  const persist = () => {
    try {
      fs.writeFileSync(REGISTRY, JSON.stringify(sortedRows(), null, 2), 'utf8')
    } catch {}
  }

  const getOrCreate = (session) => {
    const rawId = session && session.id ? String(session.id) : ''
    const key = normalizeId(rawId)
    if (!key) return null
    let row = byId.get(key)
    if (row) return row
    const createdAt = Number(session.createdAt) || Date.now()
    row = {
      no: ++maxNo,
      id: rawId,
      cwd: (session.cwd && String(session.cwd)) || '',
      createdAt,
      iso: new Date(createdAt).toISOString(),
      title: '',
      turns: 0,
      steps: 0,
    }
    byId.set(key, row)
    persist()
    return row
  }

  // Assign a stable number to every newly created session and prefix its title.
  ctx.on('agent/created', ({ agent }) => {
    try {
      const session = agent && agent.session
      const row = getOrCreate(session)
      if (!row || !session) return
      const prefix = label(row.no)
      const titles = ctx.get('sessionTitle')
      if (!titles || typeof titles.rename !== 'function') return
      let current = ''
      try {
        if (typeof titles.titleOf === 'function') current = titles.titleOf(session) || ''
      } catch {}
      if (typeof current !== 'string') current = ''
      if (current.startsWith(prefix)) return
      const next = prefix + (current || row.title || '新会话')
      const result = titles.rename(session, next)
      if (result && typeof result.catch === 'function') result.catch(() => {})
    } catch {}
  })

  // Teach every new session how numbering works.
  ctx.effect(() => ctx.systemPrompt.section({
    name: 'session-number',
    order: -1000,
    text: () => {
      const recent = sortedRows().slice(-60).map((r) => {
        const title = (r.title || '').replace(/\s+/g, ' ').trim()
        return `${label(r.no)}${title || r.id}`
      })
      return [
        '会话编号规则（全局默认）：每个会话按创建顺序编号，显示为「会话NN：」，NN 为两位序号。',
        '当用户说「会话NN」或引用编号时，指的就是下表对应序号的会话；回复里可用「会话NN：」指代。',
        '当前编号表（最近 60 条，按序号升序）：',
        ...recent,
      ].join('\n')
    },
  }))

  // Local HTTP API for the Web client badge and for lookups.
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: '/session-number',
    handler: (req, res) => {
      try {
        const url = new URL(req.url || '/', 'http://localhost')
        let pathname = url.pathname.replace(/^\/session-number/, '')
        if (!pathname || pathname === '/') pathname = '/registry'
        res.setHeader('Content-Type', 'application/json; charset=utf-8')

        if (pathname === '/registry') {
          res.end(JSON.stringify(sortedRows()))
          return
        }

        if (pathname === '/lookup') {
          const text = (url.searchParams.get('text') || '').trim()
          const id = normalizeId(url.searchParams.get('id') || '')
          let row = id ? byId.get(id) : null
          if (!row && text) {
            const needle = text.replace(/\s+/g, ' ').trim().slice(0, 18)
            row = sortedRows().find((r) => {
              const title = (r.title || '').replace(/\s+/g, ' ').trim()
              return title && needle && (title.includes(needle) || needle.includes(title.slice(0, 18)))
            }) || null
          }
          res.end(JSON.stringify(row ? { no: row.no, label: label(row.no), id: row.id, title: row.title } : {}))
          return
        }

        res.statusCode = 404
        res.end(JSON.stringify({ ok: false, error: 'not found' }))
      } catch (error) {
        res.statusCode = 500
        res.end(JSON.stringify({ ok: false, error: String(error && error.message || error) }))
      }
    },
  }))
}
