import fs from 'node:fs'

export const inject = ['webServer', 'systemPrompt']

const REGISTRY = 'C:/Users/Administrator/.dsh-autostart/session_catalog.json'
const DEFAULT_ROUTE = { provider: 'workbuddy', model: 'hy4flash-free' }

function normalizeId(id) {
  return String(id || '').replace(/^session-/, '')
}

function label(no) {
  return `会话${String(no).padStart(2, '0')}：`
}

// 标题已带「会话NN：」前缀则跳过，避免重复加前缀
function hasPrefix(title) {
  return /^会话\s*\d+\s*[：:]/.test(title || '')
}

// 占位标题：空、裸「新会话」、「会话NN：新会话」或只剩前缀
function isPinnedPlaceholder(title) {
  const s = String(title || '').trim()
  if (!s) return true
  if (s === '新会话') return true
  return /^会话\s*\d+\s*[：:]\s*(新会话)?$/.test(s)
}

export function apply(ctx) {
  let registry = []
  try {
    const parsed = JSON.parse(fs.readFileSync(REGISTRY, 'utf8'))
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

  const titles = () => ctx.get('sessionTitle')
  const titleCache = new Map()

  // 把 content（文本 block 数组或字符串）抽成文本
  const textOf = (c) => {
    if (Array.isArray(c)) {
      return c.filter((b) => b && (b.type === 'text' || !b.type) && b.text).map((b) => b.text).join('\n').trim()
    }
    if (typeof c === 'string') return c.trim()
    return ''
  }

  // 从会话事件日志里提取用户文本消息（含历史回放的旧会话）
  const userTexts = (session) => {
    const out = []
    try {
      const events = typeof session.snapshotEvents === 'function' ? session.snapshotEvents() : []
      for (const ev of events) {
        if (!ev) continue
        const data = ev.data || {}
        // 路径 A：user/message 事件（新会话常见）
        if (ev.type === 'user/message') {
          if (data.source && data.source.kind !== 'user') continue
          const t = textOf(data.content)
          if (t) out.push(t)
          continue
        }
        // 路径 B：agent/inbox/spliced 事件（历史回放旧会话），用户消息在 inserted 数组
        if (ev.type === 'agent/inbox/spliced' && Array.isArray(data.inserted)) {
          for (const it of data.inserted) {
            const inner = it && it.message ? it.message : it
            if (!inner || inner.role !== 'user') continue
            const t = textOf(inner.content)
            if (t) out.push(t)
          }
        }
      }
    } catch {}
    return out
  }

  // 收集会话内每条真人提问的 durable 唯一标识（user/message 的 source.rpcId），按事件顺序。
  // 客户端据此把当前消息映射到「会话NN-K」的 K。
  const userMessageIds = (session) => {
    const out = []
    const seen = new Set()
    try {
      const events = typeof session.snapshotEvents === 'function' ? session.snapshotEvents() : []
      for (const ev of events) {
        if (!ev || ev.type !== 'user/message') continue
        const src = ev.data && ev.data.source
        if (!src || src.kind !== 'user') continue
        const rid = src.rpcId
        if (!rid || seen.has(rid)) continue
        seen.add(rid)
        out.push(String(rid))
      }
    } catch {}
    return out
  }

  // 会话主请求路由；restored 会话无路由时回退到默认模型
  const routeOf = (session) => {
    try {
      const header = typeof session.requestHeader === 'function' ? session.requestHeader() : undefined
      const config = header && header.config
      if (config && config.provider && config.model) {
        return { provider: config.provider, model: config.model }
      }
    } catch {}
    return DEFAULT_ROUTE
  }

  // 用 LLM 生成一句核心摘要；失败返回 null，不污染标题
  const summarize = async (session, routeHint) => {
    const texts = userTexts(session)
    if (!texts.length) return null
    const llm = ctx.get('llm')
    if (!llm || typeof llm.stream !== 'function') return null
    const input = texts.slice(0, 8).join('\n').slice(0, 3000)
    const provider = (routeHint && routeHint.provider) || DEFAULT_ROUTE.provider
    const model = (routeHint && routeHint.model) || DEFAULT_ROUTE.model
    const system = [
      '请用一句简短的中文总结下面这段对话的核心主题，约 10 个字。',
      '只输出标题本身，不要引号、编号、前缀、解释或标点。',
    ].join('\n')
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 30000)
    let out = ''
    try {
      for await (const chunk of llm.stream({
        provider,
        model,
        messages: [{ role: 'user', content: [{ type: 'text', text: input }] }],
        system,
        maxTokens: 96,
        signal: controller.signal,
      })) {
        if (chunk && chunk.type === 'text-delta' && chunk.text) out += chunk.text
      }
    } catch {
      return null
    } finally {
      clearTimeout(timer)
    }
    out = String(out)
      .trim()
      .split(/\r?\n/)[0]
      .replace(/^[\*#"'`\s]+|[\*#"'`\s]+$/g, '')
      .trim()
    return out || null
  }

  const commitSummary = (session, row, summary) => {
    if (!summary) return
    const t = titles()
    if (!t || typeof t.rename !== 'function') return
    try {
      t.rename(session, label(row.no) + summary)
      row.title = summary
      persist()
    } catch {}
  }

  const inflight = new Set()

  // 确保会话标题带编号且非占位：占位→LLM 生成摘要；已有摘要→补编号前缀
  const ensureSummary = (session) => {
    if (!session) return
    const key = normalizeId(session.id)
    if (!key || inflight.has(key)) return
    const row = getOrCreate(session)
    if (!row) return
    const t = titles()
    const snap = t && typeof t.get === 'function' ? t.get(session) : null
    const current = String((snap && snap.title) || '').trim()
    if (!isPinnedPlaceholder(current)) {
      // 已有摘要但缺编号前缀 → 补上（幂等）
      if (!hasPrefix(current)) commitSummary(session, row, current)
      return
    }
    // 占位标题 → 用会话内容生成摘要（异步，避免阻塞事件派发）
    inflight.add(key)
    Promise.resolve(summarize(session, routeOf(session)))
      .then((summary) => {
        // 生成期间用户可能已手动改名，复核仍是占位再写入
        const t2 = titles()
        const snap2 = t2 && typeof t2.get === 'function' ? t2.get(session) : null
        const now = String((snap2 && snap2.title) || '').trim()
        if (isPinnedPlaceholder(now)) commitSummary(session, row, summary)
      })
      .catch(() => {})
      .finally(() => inflight.delete(key))
  }

  // 每次打开/创建会话都会触发 agent/created —— 主触发点
  ctx.on('agent/created', ({ agent }) => {
    try {
      if (agent && agent.session) ensureSummary(agent.session)
    } catch {}
  })

  // 会话首次进入 store（含历史回放恢复）也检查一次
  ctx.on('session/created', (session) => {
    try {
      ensureSummary(session)
    } catch {}
  })

  // 原生 provider 产出摘要（新会话首条消息路径）→ 补编号前缀
  ctx.on('session/event', (session, event) => {
    try {
      if (!event || !session) return
      if (event.type !== 'session/title') return
      const data = event.data || {}
      const source = data.source || {}
      if (source.kind !== 'provider') return
      const summary = String(data.title || '').trim()
      if (!summary || hasPrefix(summary)) return
      const row = getOrCreate(session)
      if (!row) return
      commitSummary(session, row, summary)
    } catch {}
  })

  // 编号表注入 system prompt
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
        '同一会话内若有多轮提问，每条用户提问按顺序追加二级编号，显示为「会话NN-K：」，K 为该会话内提问的序号（从 1 开始）。',
        '当用户说「会话NN」或「会话NN-K」时，指的就是下表对应序号的会话，或该会话内第 K 轮提问；回复里可用「会话NN：」或「会话NN-K：」指代。',
        '当前编号表（最近 60 条，按序号升序）：',
        ...recent,
      ].join('\n')
    },
  }))

  // 本地 HTTP API：badge 数据、查找、标题诊断、手动摘要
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

        if (pathname === '/titles') {
          const out = {}
          for (const [key, value] of titleCache) out[key] = value
          res.end(JSON.stringify(out))
          return
        }

        if (pathname === '/debugevents') {
          const id = normalizeId(url.searchParams.get('id') || '')
          const sessions = ctx.get('sessions')
          let session = null
          if (sessions && typeof sessions.list === 'function') {
            for (const s of sessions.list()) {
              if (normalizeId(s.id) === id) { session = s; break }
            }
          }
          if (!session) { res.end(JSON.stringify({ ok: false, error: 'not live' })); return }
          let events = []
          try { events = session.snapshotEvents() || [] } catch {}
          const shape = events.map((ev) => {
            const d = ev.data || {}
            let contentShape = null
            if (Array.isArray(d.content)) {
              contentShape = d.content.map((b) => ({ type: b && b.type, hasText: !!(b && b.text), keys: b && typeof b === 'object' ? Object.keys(b) : [] }))
            } else if (d.content && typeof d.content === 'object') {
              contentShape = { kind: 'object', keys: Object.keys(d.content) }
            } else if (typeof d.content === 'string') {
              contentShape = { kind: 'string', head: d.content.slice(0, 60) }
            }
            let insertedShape = null
            if (ev.type === 'agent/inbox/spliced' && Array.isArray(d.inserted)) {
              insertedShape = d.inserted.map((it) => {
                const inner = it && it.message ? it.message : it
                const c = inner && inner.content
                let text = null
                if (Array.isArray(c)) text = c.filter((b) => b && b.type === 'text' && b.text).map((b) => b.text).join('\n').slice(0, 120)
                else if (typeof c === 'string') text = c.slice(0, 120)
                return { itKeys: it && typeof it === 'object' ? Object.keys(it) : [], role: inner && inner.role, text }
              })
            }
            return { type: ev.type, source: d.source, role: d.role, contentShape, dataKeys: Object.keys(d), insertedShape }
          })
          const sessionMethods = []
          try { for (const k in session) { if (typeof session[k] === 'function') sessionMethods.push(k) } } catch {}
          const proto = Object.getPrototypeOf(session)
          try { for (const k of Object.getOwnPropertyNames(proto)) { if (typeof session[k] === 'function' && !sessionMethods.includes(k)) sessionMethods.push(k) } } catch {}
          res.end(JSON.stringify({ ok: true, count: events.length, sessionMethods, events: shape }, null, 2))
          return
        }

        if (pathname === '/userids') {
          const id = normalizeId(url.searchParams.get('id') || '')
          const sessions = ctx.get('sessions')
          let session = null
          if (sessions && typeof sessions.list === 'function') {
            for (const s of sessions.list()) {
              if (normalizeId(s.id) === id) { session = s; break }
            }
          }
          if (!session) { res.end(JSON.stringify({ ok: false, ids: [], id })); return }
          res.end(JSON.stringify({ ok: true, ids: userMessageIds(session), id }))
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

        if (pathname === '/summarize') {
          const id = normalizeId(url.searchParams.get('id') || '')
          const row = id ? byId.get(id) : null
          const sessions = ctx.get('sessions')
          let session = null
          if (sessions && typeof sessions.list === 'function') {
            for (const s of sessions.list()) {
              if (normalizeId(s.id) === id) { session = s; break }
            }
          }
          if (!row || !session) {
            res.end(JSON.stringify({ ok: false, error: 'session not live or not numbered', id }))
            return
          }
          let eventCount = -1
          try { eventCount = (session.snapshotEvents() || []).length } catch {}
          const texts = userTexts(session)
          const llm = ctx.get('llm')
          const route = routeOf(session)
          Promise.resolve(summarize(session, route)).then((summary) => {
            if (summary) commitSummary(session, row, summary)
            res.end(JSON.stringify({ ok: !!summary, no: row.no, label: label(row.no), title: row.title, id: row.id, debug: { eventCount, userTextCount: texts.length, firstText: (texts[0] || '').slice(0, 100), llmOk: !!(llm && typeof llm.stream === 'function'), route } }))
          }).catch((err) => {
            res.statusCode = 500
            res.end(JSON.stringify({ ok: false, error: String(err && err.message || err) }))
          })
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
