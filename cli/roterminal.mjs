#!/usr/bin/env node
// roterminal: live data on every Roblox game, in your terminal and your AI
// agent (server/agent.ts serves it as /roterminal.tgz, so `npx` runs it).
// One file, no dependencies, Node 18 and up.
//
// For people it draws: the number, a line of the week, what to run next.
// For agents (Claude Code, Codex, Cursor… or --json) it answers in JSON,
// the way Vercel's CLI does: { status, data, link, next }, where status is
// ok, error or action_required (a person has to do something first).

import { readFileSync, writeFileSync, mkdirSync, existsSync, appendFileSync, rmSync, statSync, copyFileSync } from 'node:fs'
import { homedir, hostname } from 'node:os'
import { join, dirname } from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'

const VERSION = '0.8.1'
const API = (process.env.ROTERMINAL_API || 'https://roterminal.co').replace(/\/$/, '')
const SITE = 'roterminal.co'
const env = process.env

// ---------- who's running it ----------

const AGENT = env.CLAUDECODE || env.CLAUDE_CODE_ENTRYPOINT ? 'claude-code' : env.CURSOR_AGENT ? 'cursor' : env.CODEX_SANDBOX || env.CODEX_SANDBOX_NETWORK_DISABLED ? 'codex' : env.GEMINI_CLI ? 'gemini' : env.OPENCODE ? 'opencode' : env.AI_AGENT ? 'agent' : null
const AGENT_NAME = { 'claude-code': 'Claude Code', cursor: 'Cursor', codex: 'Codex', gemini: 'Gemini CLI', opencode: 'OpenCode', agent: 'An AI agent' }

// ---------- arguments ----------

const argv = process.argv.slice(2)
const flags = Object.create(null)
const words = []
for (let i = 0; i < argv.length; i++) {
  const a = argv[i]
  if (a === '--') {
    words.push(...argv.slice(i + 1))
    break
  }
  if (a.startsWith('--')) {
    const [k, v] = a.slice(2).split(/=(.*)/s)
    const key = k.replace(/-/g, '_')
    if (v !== undefined) flags[key] = v
    else if (['json', 'pretty', 'no_color', 'week', 'global', 'help', 'version', 'with_key', 'yes', 'roblox', 'before', 'hourly', 'history', 'asked', 'dry_run', 'studio', 'no_studio', 'no_login', 'no_open', 'rows'].includes(key)) flags[key] = true
    else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) flags[key] = argv[++i]
    else flags[key] = true
  } else if (a === '-h') flags.help = true
  else if (a === '-v') flags.version = true
  else if (a === '-w') flags.week = true
  else words.push(a)
}
const JSON_OUT = Boolean(flags.json || (AGENT && !flags.pretty))
const TTY = Boolean(process.stdout.isTTY)
const COLOR = TTY && !JSON_OUT && !flags.no_color && !env.NO_COLOR && env.TERM !== 'dumb'

// ---------- looks ----------

const paint = (code) => (s) => (COLOR ? `\x1b[${code}m${s}\x1b[0m` : String(s))
const c = { bold: paint('1'), dim: paint('2'), green: paint('32'), red: paint('31'), cyan: paint('36'), yellow: paint('33'), gray: paint('90'), blue: paint('34') }
const n = (x) => (x == null ? '' : Number(x).toLocaleString('en-US'))
const short = (x) => {
  if (x == null) return ''
  const v = Number(x)
  if (v >= 1e9) return `${(v / 1e9).toFixed(v >= 1e10 ? 0 : 1).replace(/\.0$/, '')}B`
  if (v >= 1e6) return `${(v / 1e6).toFixed(v >= 1e7 ? 1 : 2).replace(/\.?0+$/, '')}M`
  if (v >= 1e4) return `${Math.round(v / 1e3)}K`
  if (v >= 1e3) return `${(v / 1e3).toFixed(1).replace(/\.0$/, '')}K`
  return String(Math.round(v))
}
// "+12%" green, "-3%" red.
const change = (s) => (!s ? '' : String(s).startsWith('-') || String(s).startsWith('−') ? c.red(s) : c.green(s))
const BARS = '▁▂▃▄▅▆▇█'
function spark(vals, width = 42) {
  if (!Array.isArray(vals) || vals.length < 2) return ''
  let v = vals
  if (v.length > width) v = Array.from({ length: width }, (_, k) => vals[Math.floor((k * vals.length) / width)])
  const lo = Math.min(...v)
  const hi = Math.max(...v)
  const line = v.map((x) => BARS[hi === lo ? 3 : Math.min(7, Math.floor(((x - lo) / (hi - lo)) * 7.999))]).join('')
  return v.at(-1) >= v[0] ? c.green(line) : c.red(line)
}
// How wide a name is on screen (emoji take two).
const wid = (s) => [...String(s)].reduce((w, ch) => {
  const p = ch.codePointAt(0)
  return w + (p === 0xfe0f || (p >= 0x300 && p < 0x370) ? 0 : p >= 0x1f000 || (p >= 0x2600 && p <= 0x27bf) || (p >= 0x3000 && p <= 0x9fff) ? 2 : 1)
}, 0)
function fit(s, w) {
  s = String(s ?? '')
  if (wid(s) <= w) return s + ' '.repeat(w - wid(s))
  let out = ''
  for (const ch of s) {
    if (wid(out + ch) > w - 1) break
    out += ch
  }
  return out + '…' + ' '.repeat(Math.max(0, w - wid(out) - 1))
}
const pad = (s, w) => ' '.repeat(Math.max(0, w - wid(s))) + s
const link = (url) => {
  const shown = String(url).replace(/^https?:\/\//, '')
  return COLOR && env.TERM_PROGRAM !== 'Apple_Terminal' ? `\x1b]8;;${url}\x07${c.cyan(shown)}\x1b]8;;\x07` : c.cyan(shown)
}
const out = (s = '') => process.stdout.write(s + '\n')

// ---------- the key ----------

const DIR = join(env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'roterminal')
// Never forward a saved key or pairing secret to a different API endpoint.
const suffix = API === 'https://roterminal.co' ? '' : '-' + createHash('sha256').update(API).digest('hex').slice(0, 16)
const AUTH = join(DIR, `auth${suffix}.json`)
const PENDING = join(DIR, `pending${suffix}.json`)
const readJSON = (f) => {
  try {
    return JSON.parse(readFileSync(f, 'utf8'))
  } catch {
    return null
  }
}
const saveJSON = (f, v) => {
  mkdirSync(DIR, { recursive: true, mode: 0o700 })
  writeFileSync(f, JSON.stringify(v, null, 2), { mode: 0o600 })
}
// An API key from Settings → Developer (on a server), else the one `login` saved.
const envKey = env.ROTERMINAL_API_KEY || env.ROTERMINAL_TOKEN
const token = () => envKey || readJSON(AUTH)?.token || null

// ---------- asking RoTerminal ----------

async function call(path, body, method = 'POST') {
  const t = token()
  try {
    const r = await fetch(`${API}${path}`, {
      method,
      headers: { 'content-type': 'application/json', 'user-agent': `roterminal/${VERSION} node/${process.versions.node}`, 'x-roterminal-agent': AGENT ? `cli/${AGENT}` : 'cli', ...(t ? { authorization: `Bearer ${t}` } : {}) },
      body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
      signal: AbortSignal.timeout(path === '/api/agent/ask_robot' ? 60_000 : 25_000),
    })
    const txt = await r.text()
    try {
      const data = JSON.parse(txt)
      if (data && typeof data === 'object' && !Array.isArray(data) && (r.ok || data.status === 'error' || data.status === 'action_required' || data.state === 'slow')) return data
    } catch {}
    const retryable = r.status >= 500 || r.status === 429 || r.ok
    const retry = r.headers.get('retry-after')
    return { status: 'error', reason: r.status === 429 ? 'rate_limited' : 'api_error', message: `RoTerminal answered ${r.status}.${retryable ? ' Try again in a moment.' : ''}`, retryable, http_status: r.status, ...(retry && /^\d+$/.test(retry) ? { retry_after: Number(retry) } : {}) }
  } catch (e) {
    return { status: 'error', reason: 'network', message: `Can’t reach ${SITE}. Check your connection and try again.`, retryable: true }
  }
}
async function tool(name, input) {
  const reply = await call(`/api/agent/${name}`, input)
  if (!['ok', 'action_required', 'error'].includes(reply.status)) return { status: 'error', reason: 'api_error', message: 'Unexpected response from RoTerminal.', retryable: false }
  return reply
}

// ---------- printing a reply ----------

function finish(r, draw) {
  if (JSON_OUT) {
    out(JSON.stringify(r, null, 2))
    process.exitCode = exitOf(r)
    return
  }
  out()
  if (r.status === 'ok') draw(r.data ?? {}, r)
  else trouble(r)
  if (r.status === 'ok') foot(r)
  out()
  process.exitCode = exitOf(r)
}
// 0 worked, 1 didn't, 4 a person has to sign in first (gh's codes).
const exitOf = (r) => (r.status === 'ok' ? 0 : ['login_required', 'authentication_required'].includes(r.reason) ? 4 : 1)

function trouble(r) {
  const head = r.status === 'action_required' ? c.yellow('●') : c.red('●')
  out(`  ${head} ${r.message ?? 'Something went wrong.'}`)
  if (r.verification_uri && r.reason !== 'login_required') out(`    ${link(r.verification_uri)}`)
  for (const x of (r.next ?? []).slice(0, 2)) out(`    ${c.dim('Run')} ${c.bold(x.command)}`)
}

function foot(r) {
  if (r.locked) out(`\n  ${c.yellow('◆')} ${r.locked.message}${r.locked.upgrade ? ` ${c.dim('→')} ${link(r.locked.upgrade)}` : ''}`)
  if (r.link) out(`\n  ${c.dim('→')} ${link(r.link)}`)
  const nx = (r.next ?? []).slice(0, 2)
  if (nx.length) {
    out()
    nx.forEach((x, k) => out(`  ${c.dim(k ? '    ' : 'Next')}  ${x.command}`))
  }
  const u = r.usage
  if (u?.limit && u.plan === 'No account' && u.used >= u.limit * 0.6) out(`\n  ${c.dim(`${u.limit - u.used} of ${u.limit} free calls left today. Sign in (free) for more:`)} roterminal login`)
}

// A list of games, one line each.
function rows(list, o = {}) {
  if (!list?.length) return out(`  ${c.dim('Nothing here right now.')}`)
  const nameW = Math.min(30, Math.max(12, ...list.map((g) => wid(g.name ?? ''))))
  for (const [k, g] of list.entries()) {
    const place = c.dim(pad(String(g.place ?? k + 1), 3))
    const ch = o.change ? o.change(g) : g.change_24h ?? g.change ?? ''
    const line = g.spark ? spark(g.spark, 12) : ''
    out(`  ${place}  ${fit(g.name, nameW)}  ${pad(n(g.playing_now), 10)}  ${pad(change(ch), COLOR ? 16 : 7)}  ${line}${line ? '  ' : ''}${c.dim(o.extra ? o.extra(g) : g.genre ?? '')}`)
  }
}

// ---------- the views ----------

function drawGame(d) {
  const top = [d.developer, d.genre, d.came_out ? `out ${d.came_out}` : null].filter(Boolean).join(c.dim(' · '))
  out(`  ${c.bold(d.name)}`)
  if (top) out(`  ${c.dim(top)}`)
  out()
  const place = d.place_on_roblox_by_players ? `${String(d.place_on_roblox_by_players).replace(/ of .*/, '')} on Roblox` : ''
  out(`  ${c.green('●')} ${c.bold(n(d.playing_now))} playing   ${d.change_24h ? `${change(d.change_24h)} ${c.dim('on a day ago')}   ` : ''}${c.dim(place)}`)
  if (d.spark_7d) {
    const hi = d.high_last_14_days?.players ?? Math.max(...d.spark_7d)
    out(`  ${spark(d.spark_7d)}  ${c.dim(`7 days · high ${short(hi)}`)}`)
  }
  out()
  const facts = []
  const m = d.momentum
  if (m) facts.push(['Momentum', m.average_last_7_days ? `${m.stage}: ${short(m.average_last_7_days)} on average this week, ${change(m.against_the_7_days_before)} on the week before` : `${m.stage}: ${change(m.last_24_hours_against_the_same_day_a_week_before)} on the same day last week`])
  if (d.genre_place) facts.push(['In its genre', d.genre_place])
  const up = (d.updates ?? [])[0]
  if (up) facts.push(['Last update', [up.at, up.title && up.title !== 'New version published' ? `“${up.title}”` : null, up.players_after_update ? `players ${change(up.players_after_update)} after` : null].filter(Boolean).join(c.dim(' · '))])
  const riv = (d.rivals_in_genre ?? []).slice(0, 3)
  if (riv.length) facts.push(['Rivals', riv.map((x) => `${x.name} ${c.dim(short(x.playing_now))}`).join(c.dim('  ·  '))])
  if (d.studio?.name) facts.push(['Made by', [d.studio.name, d.studio.verified ? c.blue('✓') : null, d.studio.games > 1 ? c.dim(`${d.studio.games} games`) : null].filter(Boolean).join(' ')])
  if (d.likes) facts.push(['Likes', `${d.likes}${d.visits ? c.dim(` · ${short(d.visits)} visits`) : ''}`])
  for (const [k, v] of facts) out(`  ${c.dim(fit(k, 13))} ${v}`)
  if (d.did_you_mean?.length) out(`\n  ${c.dim('Or did you mean')} ${d.did_you_mean.map((g) => g.name).join(c.dim(', '))}`)
}

function drawList(d) {
  if (d.list) out(`  ${c.bold(d.list)}${d.genre ? c.dim(` · ${d.genre}`) : ''}`)
  if (d.matched != null) out(`  ${c.bold(`${n(d.matched)} games match`)}${d.theme ? c.dim(` · about ${d.theme}`) : ''}`)
  if (d.query) out(`  ${c.bold(`Games matching “${d.query}”`)}`)
  out()
  const week = d.games?.[0]?.a_week_ago != null
  rows(d.games, { change: (g) => g.change ?? g.change_24h ?? '', extra: (g) => [g.genre, week ? null : g.came_out ? `out ${g.came_out}` : null].filter(Boolean).join(' · ') })
}

function drawMarket(d) {
  out(`  ${c.bold({ small: 'Early breakouts', fast: 'Fast climbers', large: 'Big surges' }[d.screen] ?? 'Market scan')}  ${c.dim([d.range, d.as_of].filter(Boolean).join(' · '))}`)
  if (d.rule) out(`  ${c.dim(d.rule)}`)
  if (d.warming) out(`  ${c.yellow('Data is still loading. Check again in a moment.')}`)
  if (!d.games.length) return d.warming ? undefined : out('  No games matched. Try a different window or genre.')
  out(`  Showing ${n(d.games.length)} of ${n(d.matching)} matches by player gain.\n`)
  const w = Math.min(28, Math.max(12, ...d.games.map(g => wid(g.name))))
  const row = (name, start, now, gain, pct) => `  ${fit(name, w)} ${pad(start, 9)} ${pad(now, 9)} ${pad(gain, 9)} ${pad(pct, 9)}`
  out(c.dim(row('Game', 'Start', 'Now', 'Gain', 'Growth')))
  for (const g of d.games) out(row(g.name, n(g.base), n(g.playing), '+' + n(g.gain), n(g.growth_pct) + '%'))
}

function drawPlans(d) {
  const { plan, calls_today: calls, base_allowance: base } = d.yours
  out(`  ${c.bold(plan)}${calls ? ` · ${n(calls.used)} of ${n(calls.limit)} calls today` : ''}`)
  if (base) out(`  ${c.dim(`${n(base.ai_calls_a_day)} calls and ${n(base.history_games_a_day)} game histories per day · ${n(base.active_routines)} active routines`)}`)
  if (d.yours.billed_by || d.yours.note) out(`  ${d.yours.billed_by ?? d.yours.note}`)
  const row = (name, month, year, calls, games, routines) => `  ${fit(name, 10)} ${pad(month, 12)} ${pad(year, 10)} ${pad(calls, 9)} ${pad(games, 10)} ${pad(routines, 8)}`
  out('\n' + c.dim(row('Plan', 'Month', 'Year', 'Calls/day', 'Games/day', 'Routines')))
  for (const p of d.plans) out(row(p.plan, p.price, p.price_year_usd == null ? '—' : (p.price.startsWith('From') ? 'From ' : '') + '$' + n(p.price_year_usd), n(p.ai_calls_a_day), n(p.history_games_a_day), n(p.active_routines)))
  out(`\n  ${c.dim('Games/day counts distinct games with history. Prices in USD. Yearly plans are paid up front.')}`)
  const studio = d.plans.find(p => p.plan === 'Studio')
  if (studio?.additional_seat_month_usd != null) out(`  Studio includes one user. Each extra seat is $${n(studio.additional_seat_month_usd)} monthly or $${n(studio.additional_seat_year_usd)} yearly.`)
  if (studio?.yearly_link) out('  Review Studio on the web with upgrade --studios --cycle month or upgrade --studios --cycle year.')
  out('  Contact RoTerminal for Business. Use --json for all benefits and plan links.')
  if (d.every_plan) out(`  ${d.every_plan}`)
}

function drawDraft(d) {
  if (d.drafts && !d.drafts.length) return out('  No drafts yet.')
  for (const item of d.drafts ?? [d]) {
    out(`  ${c.bold(item.kind)}  ${item.status}  ${c.dim(item.id)}`)
    if (item.text || item.game?.name) out(`    ${item.text ?? item.game.name}`)
    if (item.cannot_now) out(`    ${c.yellow(item.cannot_now)}`)
  }
}

function drawTrends(d) {
  if (d.note && !d.trends) return out(`  ${d.note}`)
  out(`  ${c.bold('What developers are making')}  ${c.dim('new games a month, against the month before')}`)
  out()
  const w = Math.min(22, Math.max(8, ...d.trends.map((t) => wid(t.word))))
  for (const t of d.trends) {
    const ch = t.new_games_30_days_before ? `${t.new_games_last_30_days >= t.new_games_30_days_before ? '+' : '-'}${Math.round(Math.abs(t.new_games_last_30_days / t.new_games_30_days_before - 1) * 100)}%` : 'new'
    out(`  ${fit(t.word, w)}  ${pad(n(t.new_games_last_30_days), 6)} ${c.dim('new')}  ${pad(change(ch), COLOR ? 15 : 6)}  ${pad(short(t.playing_now), 6)} ${c.dim('playing')}  ${t.biggest_game ? c.dim(`biggest: ${t.biggest_game.name}`) : ''}`)
  }
}

function drawCompare(d) {
  const w = Math.min(28, Math.max(10, ...d.games.map((g) => wid(g.name))))
  for (const g of d.games) {
    out(`  ${c.bold(fit(g.name, w))}  ${pad(n(g.playing_now), 10)}  ${pad(change(g.change_24h ?? ''), COLOR ? 16 : 7)}  ${g.spark_7d ? spark(g.spark_7d, 24) : ''}`)
    const bits = [g.momentum?.stage, g.genre_place, g.latest_update?.players_after_update ? `last update ${g.latest_update.players_after_update}` : null].filter(Boolean)
    if (bits.length) out(`  ${' '.repeat(w)}  ${c.dim(bits.join(' · '))}`)
  }
  const lead = [...d.games].sort((a, b) => (b.playing_now ?? 0) - (a.playing_now ?? 0))
  if (lead.length > 1 && lead[1].playing_now) out(`\n  ${c.dim(`${lead[0].name} has ${(lead[0].playing_now / lead[1].playing_now).toFixed(1)}x the players of ${lead[1].name} right now.`)}`)
}

function drawStudio(d) {
  out(`  ${c.bold(d.name)}${d.verified ? ` ${c.blue('✓')}` : ''}  ${c.dim(d.kind ?? '')}`)
  const line = [d.owner ? `owned by ${d.owner}` : null, d.members ? `${short(d.members)} members` : null, d.place_among_developers ? `${d.place_among_developers} developers` : null].filter(Boolean)
  if (line.length) out(`  ${c.dim(line.join(' · '))}`)
  out(`\n  ${c.green('●')} ${c.bold(n(d.playing_their_games_now))} playing their ${d.games_in_all ?? ''} games${d.visits_in_all ? c.dim(` · ${short(d.visits_in_all)} visits`) : ''}`)
  out()
  rows(d.games, { extra: (g) => g.genre ?? '' })
}

function drawRoblox(d) {
  out(`  ${c.green('●')} ${c.bold(n(d.playing_now_on_all_of_roblox))} playing on Roblox right now`)
  const bits = [d.change_on_a_week_ago ? `${change(d.change_on_a_week_ago)} on this time last week` : null, d.high_last_24h ? `today’s high ${short(d.high_last_24h.players)}` : null].filter(Boolean)
  if (bits.length) out(`  ${c.dim(bits.join(c.dim(' · ')))}`)
  const days = (d.days ?? []).slice().reverse()
  if (days.length > 1) out(`  ${spark(days.map((x) => x.average))}  ${c.dim(`${days.length} days`)}`)
}

function drawGenres(d) {
  out(`  ${c.bold('Genres now')}`)
  out()
  const w = Math.min(26, Math.max(8, ...d.genres.map((g) => wid(g.name))))
  for (const g of d.genres) out(`  ${fit(g.name, w)}  ${pad(n(g.playing_now), 10)}  ${pad(g.share_of_players ?? '', 5)}  ${pad(change(g.change_24h ?? ''), COLOR ? 16 : 7)}  ${c.dim(g.biggest?.[0]?.name ?? '')}`)
}

// A move on a chart since yesterday: ▲3, ▼2, NEW.
const moved = (g) => (g.new_today ? c.yellow('NEW') : g.move > 0 ? c.green(`▲${g.move}`) : g.move < 0 ? c.red(`▼${-g.move}`) : g.move === 0 ? c.dim('=') : '')

function drawCharts(d) {
  if (d.places) return drawGameCharts(d)
  if (d.charts) {
    out(`  ${c.bold('Roblox’s charts')}`)
    out()
    for (const x of d.charts) out(`  ${fit(x.id, 22)}  ${x.name}  ${c.dim(x.what_it_ranks ?? '')}`)
    if (d.countries?.length) out(`
  ${c.dim(`In ${d.countries.length} countries: put one in front, like`)} charts jp-up-and-coming ${c.dim('or add')} --country br`)
    if (d.devices?.length) out(`  ${c.dim('On one device:')} --device ${d.devices.map((x) => x.id).filter((x) => x !== 'all').join(c.dim('|'))}`)
    return
  }
  out(`  ${c.bold(d.label ?? d.chart ?? 'Chart')}  ${c.dim([d.where, d.read_at ? `read ${d.read_at}` : null].filter(Boolean).join(' · '))}`)
  out()
  rows(d.games, { change: (g) => '', extra: (g) => [moved(g), g.best_place && g.best_place < g.place ? c.dim(`best #${g.best_place}`) : null, g.days_on_chart ? c.dim(`${g.days_on_chart}d on`) : null].filter(Boolean).join('  ') })
}

// [hundred-api 11-28] A week of the RoTerminal 100: its awards, then each game's place, units, move, best and weeks on it.
function drawHundred(d) {
  out(`  ${c.bold(d.chart ?? 'RoTerminal 100')}  ${c.dim([d.week_of, d.latest ? 'the latest week' : null, d.games_charted ? `${n(d.games_charted)} games charted` : null].filter(Boolean).join(' · '))}`)
  const a = d.awards ?? {}
  const won = [a.number_one ? `No. 1: ${a.number_one.name ?? a.number_one.id}${a.number_one.weeks_at_1 > 1 ? ` (${a.number_one.weeks_at_1} weeks)` : ''}` : null, a.top_debut ? `Top debut: ${a.top_debut.name ?? a.top_debut.id} at #${a.top_debut.place}` : null, a.biggest_gainer ? `Biggest gainer: ${a.biggest_gainer.name ?? a.biggest_gainer.id}` : null, a.biggest_climber ? `Biggest climber: ${a.biggest_climber.name ?? a.biggest_climber.id}, #${a.biggest_climber.from_place} to #${a.biggest_climber.place}` : null].filter(Boolean)
  if (won.length) out(`  ${c.dim(won.join(' · '))}`)
  out()
  if (!d.games?.length) return out(`  ${c.dim('Nothing here right now.')}`)
  const w = Math.min(30, Math.max(12, ...d.games.map((g) => wid(g.name ?? String(g.id)))))
  for (const g of d.games) {
    // (The chart's own first week has no last week: no moves, as the site's rows.)
    const mv = d.week === '2026-10-12' ? '' : g.last_week == null ? c.yellow('NEW') : g.last_week > g.place ? c.green(`▲${g.last_week - g.place}`) : g.last_week < g.place ? c.red(`▼${g.place - g.last_week}`) : c.dim('=')
    const bits = [g.best_place < g.place ? `best #${g.best_place}` : null, g.weeks_on_it > 1 ? `${g.weeks_on_it} weeks on it` : null, g.weeks_at_1 > 0 && g.place === 1 ? `${g.weeks_at_1} at #1` : null].filter(Boolean).join(' · ')
    out(`  ${c.dim(pad(String(g.place), 3))}  ${fit(g.name ?? String(g.id), w)}  ${pad(n(g.units), 7)} ${c.dim('units')}  ${pad(mv, COLOR ? 14 : 4)}  ${c.dim(bits)}`)
  }
}

// Every place a game holds on the charts: each chart, worldwide then its countries.
function drawGameCharts(d) {
  out(`  ${c.bold(d.name)}  ${c.dim(`on Roblox’s charts now${d.device && d.device !== 'all' ? ` · ${d.device}` : ''}`)}`)
  out()
  if (!d.places.length) return out(`  ${c.dim('Not on any of Roblox’s charts right now.')}`)
  const w = Math.min(24, Math.max(12, ...(d.by_chart ?? []).map((x) => wid(x.chart))))
  for (const x of d.by_chart ?? []) {
    const world = x.place_worldwide ? `${c.bold(`#${x.place_worldwide}`)} worldwide` : c.dim('not worldwide')
    const bits = [x.countries_on_it ? `on in ${x.countries_on_it} countries` : null, x.top_10_in_countries ? `top 10 in ${x.top_10_in_countries}` : null, x.number_one_in?.length ? `#1 in ${x.number_one_in.slice(0, 3).join(', ')}${x.number_one_in.length > 3 ? ` +${x.number_one_in.length - 3}` : ''}` : null].filter(Boolean)
    out(`  ${fit(x.chart, w)}  ${world}  ${c.dim(bits.join(' · '))}`)
    const here = d.places.filter((p) => p.chart === x.chart && p.country)
    const shown = here.slice(0, 8).map((p) => `${p.country} #${p.place}${p.move ? ` ${moved(p)}` : p.new_today ? ` ${moved(p)}` : ''}`)
    if (shown.length) out(`  ${' '.repeat(w)}  ${shown.join(c.dim('  '))}${here.length > 8 ? c.dim(`  +${here.length - 8} more`) : ''}`)
  }
  const h = d.history
  if (h?.points?.length > 1) {
    const ps = h.points.map((p) => p.place)
    const on = ps.filter((v) => v != null)
    out(`\n  ${c.dim(h.label)}  ${spark(ps.map((v) => (v == null ? 0 : 101 - v)), 30)}  ${c.dim(`best #${Math.min(...on)}`)}`)
  }
}

function drawUpdates(d) {
  out(`  ${c.bold(d.name)}  ${c.dim([`${d.updates_since_tracking_began ?? 0} updates since Sep 27`, d.typical_change ? `typical ${d.typical_change}` : null].filter(Boolean).join(' · '))}`)
  out()
  if (!d.updates?.length) return out(`  ${c.dim('No updates since tracking began.')}`)
  for (const u of d.updates) {
    const title = u.title && u.title !== 'New version published' ? `“${u.title}”` : c.dim('new version')
    const res = u.measuring ? c.dim('measuring') : u.change ? `${change(u.change)} ${c.dim(`${short(u.players_before)} → ${short(u.players_after)}`)}` : ''
    out(`  ${fit(u.at, 22)}  ${pad(res, COLOR ? 30 : 20)}  ${title}${u.versions_published > 1 ? c.dim(` ×${u.versions_published}`) : ''}`)
  }
}

function drawDays(d) {
  out(`  ${c.bold(d.name)}  ${c.dim('day by day, New York time')}`)
  out()
  const days = d.days ?? []
  if (days.length > 1) out(`  ${spark(days.slice().reverse().map((x) => x.average ?? 0))}\n`)
  for (const x of days) out(`  ${fit(x.day, 18)} ${pad(n(x.average), 10)} ${c.dim('avg')} ${pad(n(x.peak), 10)} ${c.dim('peak')}${x.partial ? c.dim('  (part of the day)') : ''}${x.what_happened ? `  ${c.yellow(x.what_happened)}` : ''}`)
}

function drawMe(d) {
  if (!d.games?.length) return out(`  ${d.note ?? 'No games yet.'}`)
  out(`  ${c.bold('Your games')}`)
  out()
  const w = Math.min(28, Math.max(10, ...d.games.map((g) => wid(g.name))))
  for (const g of d.games) {
    out(`  ${c.bold(fit(g.name, w))}  ${pad(n(g.playing_now), 10)}  ${g.change_on_usual ? `${change(g.change_on_usual)} ${c.dim('on usual')}` : ''}`)
    if (g.latest_update) out(`  ${' '.repeat(w)}  ${c.dim(`update ${g.latest_update.at}${g.latest_update.players_after ? ` · players ${g.latest_update.players_after} after` : ''}`)}`)
    for (const a of g.alerts_today ?? []) out(`  ${' '.repeat(w)}  ${c.yellow('●')} ${a.title} ${c.dim(a.at)}`)
  }
}

// RoBot's tools (find, dossier, series, track…): the answer's plain facts
// and lists, then each dataset as a short table. --json has all of it.
function drawAny(d) {
  const plain = (v) => v == null || ['string', 'number', 'boolean'].includes(typeof v)
  const said = (v) => (typeof v === 'number' ? n(v) : String(v))
  const facts = Object.entries(d).filter(([k, v]) => plain(v) && v !== '' && !/^(link|href|url|page|id)$/.test(k))
  for (const [k, v] of facts.slice(0, 14)) out(`  ${c.dim(fit(k.replace(/_/g, ' '), 18))} ${said(v)}`)
  // (A thing named inside, like find's best guess: its name and kind.)
  for (const [k, v] of Object.entries(d)) if (v && typeof v === 'object' && !Array.isArray(v) && (v.name ?? v.title)) out(`  ${c.dim(fit(k.replace(/_/g, ' '), 18))} ${c.bold(v.name ?? v.title)}${v.kind ? c.dim(`  ${v.kind}`) : ''}`)
  for (const [k, v] of Object.entries(d)) {
    if (k === 'datasets' || !Array.isArray(v) || !v.length) continue
    out(`\n  ${c.bold(k.replace(/_/g, ' '))}${v.length > 8 ? c.dim(`  ${v.length}`) : ''}`)
    for (const x of v.slice(0, 8)) {
      const bits = plain(x) ? [x] : [
        x.name ?? x.title ?? x.username ?? x.key ?? x.id ?? x.day ?? x.hour ?? x.source ?? x.metric ?? x.game,
        x.kind ?? x.role ?? x.genre ?? x.rel, x.playing_now ?? x.playing ?? x.value ?? x.played_in_these_days,
        x.average ?? x.highest, x.p_breakout == null ? null : `${n(x.p_breakout * 100)}% forecast`,
        x.p50 == null ? null : `median ${x.p50}`, x.median_lift == null ? null : `median lift ${x.median_lift}`,
      ].filter(y => y != null && y !== '' && plain(y))
      if (bits.length) out(`  ${c.dim('·')} ${bits.map(said).join(c.dim('  ·  '))}`)
    }
  }
  for (const t of d.datasets ?? []) {
    out(`\n  ${c.bold(t.title)}  ${c.dim(`${t.rows.length} rows`)}`)
    out(`  ${c.dim(t.columns.map((x) => fit(x, 12)).join(' '))}`)
    // Keep dates and fractions exact. A date like 20261212 isn't 20.3M,
    // and rounding a retention fraction to zero changes what it says.
    for (const r of t.rows.slice(-8)) out(`  ${r.map((x) => fit(x ?? '—', 12)).join(' ')}`)
  }
}

// A tool's input from the command line: the words, then each --flag
// (numbers as numbers, lists split on commas, --fill and --set as JSON).
const LISTS = ['ids', 'games', 'genres', 'words', 'studios', 'people', 'deliver']
function inputFrom(main, command = words[0]) {
  const i = {}
  for (const [k, v] of Object.entries(flags)) {
    if (['json', 'pretty', 'no_color', 'help', 'version'].includes(k)) continue
    if (['fill', 'set', 'input'].includes(k)) {
      try {
        const obj = JSON.parse(v)
        if (!obj || typeof obj !== 'object' || Array.isArray(obj) || Object.hasOwn(obj, '__proto__')) throw new Error()
        Object.assign(k === 'input' ? i : (i[k] = {}), obj)
      } catch {
        throw new Error(`--${k} must be a JSON object, like --${k} '{"game": "grow a garden"}'`)
      }
    } else if (command === 'intel_events' && k === 'game') {
      if (!/^[1-9]\d*$/.test(v) || !Number.isSafeInteger(Number(v))) throw new Error('Use a universe ID for --game.')
      i[k] = Number(v)
    } else if (['target', 'text', 'pitch', 'note', 'since', 'id', 'query', 'person', 'q', 'game', 'page', 'name', 'question'].includes(k)) i[k] = v
    else if (command === 'upgrade' && k === 'studios') i[k] = v === true || v === 'true'
    else if (LISTS.includes(k)) i[k] = String(v).split(',').map((x) => x.trim()).filter(Boolean)
    else i[k] = typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v === 'true' ? true : v === 'false' ? false : v
  }
  if (main && rest() && i[main] == null) i[main] = rest()
  return i
}
// track make game "grow a garden": the template's thing in its words.
function trackInput() {
  const i = inputFrom()
  i.action = words[1] ?? 'list'
  const more = words.slice(2)
  if (i.action === 'make' && (more.length || i.template)) {
    const named = !i.template
    if (named) i.template = more[0]
    const thing = named ? more.slice(1) : more
    const key = { game: 'game', 'due-diligence': 'game', compare: 'games', genre: 'genre', word: 'word', studio: 'studio' }[i.template]
    // (Its thing as the words after it, or as its own flag: --games a,b, --game x.)
    if (key && !i.fill && i[key] != null) {
      i.fill = { [key]: i[key] }
      delete i[key]
    } else if (key && !i.fill && thing.length) i.fill = { [key]: key === 'games' ? thing : thing.join(' ').trim() }
  } else if (more.length && ['show', 'refresh'].includes(i.action) && !i.ids && !i.folder) i.ids = more
  else if (more.length && !i.id && !i.folder && ['rename', 'remove', 'restore', 'move', 'set'].includes(i.action)) i.id = more[0]
  return i
}
function routineInput() {
  const i = inputFrom()
  i.action = words[1] ?? 'list'
  if (words[2] && !i.id && i.action !== 'create') i.id = words[2]
  if (i.action === 'create' && !i.question && words.length > 2) i.question = words.slice(2).join(' ')
  return i
}

// ---------- the live ticker ----------

async function watch(game) {
  const first = await tool('live', flags.games ? inputFrom() : { game: game || flags.game })
  if (JSON_OUT || !TTY || flags.games || first.status !== 'ok') return finish(first, (d) => d.games ? rows(d.games) : drawAny(d))
  const d0 = first.data
  const start = Date.now()
  let last = d0.playing_now
  let hi = last
  let lo = last
  const seen = [last]
  let shown = last
  const draw = (v) => {
    const diff = v - d0.playing_now
    const since = new Date(start).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
    const head = `  ${c.green('●')} ${c.bold(d0.name ?? 'Game')}  ${c.bold(n(Math.round(v)))} ${c.dim('playing')}${d0.place_on_roblox ? c.dim(`  #${d0.place_on_roblox} on Roblox`) : ''}`
    const tail = `  ${seen.length > 1 ? spark(seen, 40) : c.dim('▁')}  ${diff ? change(`${diff > 0 ? '+' : '-'}${n(Math.abs(Math.round(diff)))}`) : c.dim('±0')} ${c.dim(`since ${since}`)}`
    process.stdout.write(`\x1b[2K\r${head}\n\x1b[2K\r${tail}\x1b[1A\r`)
  }
  process.stdout.write('\x1b[?25l\n')
  draw(last)
  const stop = () => {
    const mins = Math.max(1, Math.round((Date.now() - start) / 60000))
    process.stdout.write(`\n\n\x1b[?25h\n  ${c.dim(`Watched ${mins} min · high ${n(hi)} · low ${n(lo)}`)}  ${link(`${API}/g/${d0.id}`)}\n\n`)
    process.exit(0)
  }
  process.on('SIGINT', stop)
  for (;;) {
    await new Promise((ok) => setTimeout(ok, 15_000))
    const r = await tool('live', { game: d0.id })
    if (r.status !== 'ok') continue
    const v = r.data.playing_now
    hi = Math.max(hi, v)
    lo = Math.min(lo, v)
    seen.push(v)
    if (seen.length > 40) seen.shift()
    // The number rolls to its new value, like the site's.
    const from = shown
    for (let k = 1; k <= 12; k++) {
      await new Promise((ok) => setTimeout(ok, 40))
      shown = from + ((v - from) * k) / 12
      draw(shown)
    }
    last = v
  }
}

// ---------- signing in ----------

function open(url) {
  if (flags.no_open || env.CI || env.SSH_CONNECTION) return false
  try {
    const cmd = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]]
    spawn(cmd[0], cmd[1], { stdio: 'ignore', detached: true }).on('error', () => {}).unref()
    return true
  } catch {
    return false
  }
}

async function login() {
  let p = readJSON(PENDING)
  if (JSON_OUT && token() && (!p || envKey)) {
    const current = await call('/api/agent/whoami', null, 'GET')
    if (current.signed_in) return signedIn({ ...current, lookups: current.lookups_a_day })
    if (current.status === 'error') return finish(current, () => {})
  }
  if (envKey) return environmentKey()
  // The first machine-readable response must reach the human before they
  // can approve anything. On a repeat invocation check the SAME code once.
  if (JSON_OUT && p && p.until * 1000 >= Date.now()) {
    const r = await call('/api/agent/login/wait', { key: p.key })
    if (r.state === 'linked') return done(r)
    if (r.state === 'expired') p = null
    else if (r.status === 'error') return finish(r, () => {})
  }
  if (!p || p.until * 1000 < Date.now()) {
    const r = await call('/api/agent/login', { agent: AGENT ? AGENT_NAME[AGENT] : 'RoTerminal CLI', device: hostname().replace(/\.local$/, '').slice(0, 60) })
    if (!r.code || !r.key || !r.verification_uri || !r.until) {
      if (r.status === 'error') return finish(r, () => {})
      throw new Error('RoTerminal could not create a sign-in code. Run roterminal login again.')
    }
    p = { key: r.key, code: r.code, until: r.until, url: r.verification_uri }
    saveJSON(PENDING, p)
    if (!JSON_OUT) open(p.url)
  }
  const code = `${p.code.slice(0, 3)} ${p.code.slice(3)}`
  if (JSON_OUT) {
    return finish({ status: 'action_required', tool: 'login', reason: 'login_required', message: `Open ${p.url}, verify the code ${code} and tap Connect. Then run roterminal login --json again.`, verification_uri: p.url, code, expires_at: new Date(p.until * 1000).toISOString(), userActionRequired: true, retryable: true, next: [{ command: 'roterminal login --json', tool: 'login', input: {}, when: 'After they tap Connect' }] }, () => {})
  }
  out()
  out(`  ${c.bold('Connect RoTerminal')}`)
  out()
  out(`  ${c.dim('Open')}   ${link(p.url)}`)
  out(`  ${c.dim('Code')}   ${c.bold(code)}`)
  out()
  const frames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']
  let k = 0
  const spin = TTY ? setInterval(() => process.stdout.write(`\r  ${c.cyan(frames[k++ % frames.length])} ${c.dim('Waiting for you to tap Connect…')}`), 90) : null
  const r = await waitFor(p, p.until * 1000 - Date.now())
  if (spin) clearInterval(spin)
  if (TTY) process.stdout.write('\r\x1b[2K')
  if (!r) {
    rmSync(PENDING, { force: true })
    out(`  ${c.red('●')} The code expired. Run ${c.bold('roterminal login')} again.\n`)
    process.exitCode = 1
    return
  }
  done(r)
}

async function waitFor(p, ms) {
  const end = Date.now() + Math.max(0, ms)
  while (Date.now() < end) {
    const r = await call('/api/agent/login/wait', { key: p.key })
    if (r.state === 'linked') return r
    if (r.state === 'expired') return null
    await new Promise((ok) => setTimeout(ok, 2000))
  }
  return null
}

function done(r) {
  if (!r.token) throw new Error('Missing sign-in key. Run roterminal login again.')
  rmSync(PENDING, { force: true })
  saveJSON(AUTH, { token: r.token, user: r.user, plan: r.plan, at: new Date().toISOString() })
  signedIn(r)
}

function signedIn(r) {
  if (JSON_OUT) return out(JSON.stringify({ status: 'ok', tool: 'login', data: { user: r.user, plan: r.plan, lookups_a_day: r.lookups }, next: [{ command: 'roterminal me', tool: 'me', input: {}, when: 'Their own games now' }] }, null, 2))
  out(`  ${c.green('✓')} Signed in as ${c.bold(`@${r.user?.username ?? 'you'}`)} ${c.dim(`· ${r.plan} · ${n(r.lookups)} calls a day`)}`)
  out(`\n  ${c.dim('Next')}  roterminal me\n`)
}

function environmentKey() {
  return finish({ status: 'action_required', reason: 'environment_key', userActionRequired: true, retryable: false, message: 'An environment key overrides the saved login. Unset ROTERMINAL_API_KEY and ROTERMINAL_TOKEN before changing your CLI login. Manage API keys in Settings → Developer.', verification_uri: `${API}/account/developer` }, () => {})
}

async function logout() {
  // Never revoke a shared key supplied to a build or an agent in the environment.
  if (envKey) return environmentKey()
  if (token()) {
    const r = await call('/api/agent/unlink', {})
    if (!r.ok && r.http_status !== 401) return finish({ ...r, status: 'error', message: 'Could not confirm disconnection. Retry roterminal logout or revoke this computer’s key in Settings → Developer.', verification_uri: `${API}/account/developer` }, () => {})
  }
  rmSync(AUTH, { force: true })
  rmSync(PENDING, { force: true })
  if (JSON_OUT) return out(JSON.stringify({ status: 'ok', tool: 'logout', data: { signed_in: false } }, null, 2))
  out(`\n  ${c.green('✓')} Signed out. This key is disconnected.\n`)
}

// ---------- setting up an agent ----------

async function init() {
  let skill
  try {
    const r = await fetch(`${API}/skill.md`, { signal: AbortSignal.timeout(15_000) })
    skill = r.ok ? await r.text() : null
  } catch {}
  if (!skill) return finish({ status: 'error', reason: 'network', message: `Can’t reach ${SITE} to get the skill. Try again in a moment.`, retryable: true }, () => {})
  const base = flags.global ? join(homedir(), '.claude', 'skills', 'roterminal') : join(process.cwd(), '.claude', 'skills', 'roterminal')
  mkdirSync(base, { recursive: true })
  writeFileSync(join(base, 'SKILL.md'), skill)
  const wrote = [join(base, 'SKILL.md')]
  const agents = join(process.cwd(), 'AGENTS.md')
  if (!flags.global && existsSync(agents) && !/roterminal/i.test(readFileSync(agents, 'utf8'))) {
    appendFileSync(agents, `\n## Roblox data (RoTerminal)\n\nFor any question about Roblox games' players, growth, rivals or trends, and before and after shipping an update, use RoTerminal: \`npx -y roterminal <command> --json\` (\`help\` lists the commands). Cite the \`link\` in each answer.\n`)
    wrote.push(agents)
  }
  const r = { status: 'ok', tool: 'init', data: { wrote }, next: [{ command: 'roterminal login', tool: 'login', input: {}, when: 'Sign in (free) for more calls a day and your own games' }, { command: 'roterminal mcp', tool: 'mcp', input: {}, when: 'Add the connector to Claude, Codex or Cursor' }] }
  finish(r, (d) => {
    out(`  ${c.green('✓')} Your agent knows RoTerminal now.`)
    for (const f of d.wrote) out(`    ${c.dim(f.replace(homedir(), '~'))}`)
  })
}

// [agent-work 11-04] One step for a coding agent to work with Studio and RoBot:
// the connector, Roblox Studio's own server, and the skills, in this folder.
// RoTerminal ships nothing that reaches Roblox: Studio's server is Roblox's.
async function connect() {
  const studio = process.platform === 'win32' ? { command: 'cmd.exe', args: ['/c', '%LOCALAPPDATA%\\Roblox\\mcp.bat'] } : { command: '/Applications/RobloxStudio.app/Contents/MacOS/StudioMCP', args: [] }
  const home = flags.global ? homedir() : process.cwd()
  const wrote = []
  // (.mcp.json is Claude Code's, Cursor's its own folder's. What's there already stays.)
  // ([one-line-setup 11-25] setup's edit: in place, kept first as .bak-roterminal.)
  const merge = (file, entries) => {
    const r = editFile(
      file,
      (t) => {
        let now = { text: t, already: true }
        for (const [name, value] of Object.entries(entries)) {
          const x = withEntry(now.text, ['mcpServers'], name, value)
          if (!x) return null
          if (!x.already) now = { text: x.text }
        }
        return now
      },
      false,
    )
    if (r.status === 'added' || r.status === 'already') wrote.push(file)
  }
  const url = `${API}/mcp`
  if (!flags.global) merge(join(home, '.mcp.json'), { roterminal: { type: 'http', url }, Roblox_Studio: studio })
  merge(join(home, '.cursor', 'mcp.json'), { roterminal: { url }, Roblox_Studio: studio })
  const list = await fetch(`${API}/connect.md`, { signal: AbortSignal.timeout(15_000) }).then((r) => (r.ok ? r.text() : ''), () => '')
  for (const name of list.match(/<!-- skills: (.*?) -->/)?.[1].split(' ') ?? []) {
    try {
      const r = await fetch(`${API}/agent-skills/${name}.md`, { signal: AbortSignal.timeout(15_000) })
      if (!r.ok) continue
      const dir = join(home, '.claude', 'skills', name)
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'SKILL.md'), await r.text())
      wrote.push(join(dir, 'SKILL.md'))
    } catch {}
  }
  const left = ['Open Roblox Studio with your game, and in Assistant turn on Enable Studio as MCP server', 'In Studio, set your game’s MCP Permissions for what the job needs. Only you can do this', 'Start your agent. It asks you to sign in to RoTerminal the first time']
  finish({ status: 'ok', tool: 'connect', data: { wrote, then: left }, next: [] }, (d) => {
    out(`  ${c.green('✓')} Your agent can work with Studio and RoBot now.`)
    for (const f of d.wrote) out(`    ${c.dim(f.replace(homedir(), '~'))}`)
    out()
    for (const [i, w] of d.then.entries()) out(`  ${i + 1}. ${w}`)
    out(`\n  ${c.dim('Every AI app on this computer at once:')} roterminal setup`)
  })
}

function mcp() {
  const url = `${API}/mcp`
  if (flags.with_key && (JSON_OUT || AGENT || !TTY)) return finish({ status: 'error', reason: 'private_key', message: 'Keep keys out of agent transcripts and logs. Use roterminal mcp and sign in when prompted.', retryable: false }, () => {})
  const t = flags.with_key ? token() : null
  const header = t ? ` --header "Authorization: Bearer ${t}"` : ''
  const cursor = `cursor://anysphere.cursor-deeplink/mcp/install?name=roterminal&config=${encodeURIComponent(Buffer.from(JSON.stringify({ url })).toString('base64'))}`
  const ways = { claude_code: `claude mcp add --transport http roterminal ${url}${header}`, codex: `codex mcp add roterminal --url ${url}`, cursor, claude_and_chatgpt_apps: `Claude: Customize → Connectors → Add custom connector → ${url} (ChatGPT: Settings → Apps). Sign in when it asks.` }
  finish({ status: 'ok', tool: 'mcp', data: { url, ...ways }, next: [] }, () => {
    out(`  ${c.bold('Connect RoTerminal to your AI')}`)
    out()
    out(`  ${c.dim(fit('Claude Code', 14))}${ways.claude_code}`)
    out(`  ${c.dim(fit('Codex', 14))}${ways.codex}`)
    out(`  ${c.dim(fit('Cursor', 14))}${link(cursor)}`)
    out(`  ${c.dim(fit('Claude app', 14))}Customize → Connectors → Add custom connector → ${url}`)
    out(`\n  ${c.dim('Every AI app on this computer at once:')} roterminal setup`)
    out(`\n  ${c.dim('For your own games, sign in when your AI app asks.')}`)
  })
}

// ---------- setting up every AI app ----------

// [one-line-setup 11-25] `roterminal setup` (the owner: "one line sets up any
// AI"). Every AI app on this computer gets RoTerminal's connector, each the way
// its own docs say (read 11-25): a command when the app has one on PATH, else
// its config file, added to in place (comments and all), never touching
// another server's entry, the file kept first as <file>.bak-roterminal. The
// skills go where apps read them, Roblox Studio's own MCP server is offered
// when Studio is here, and it ends with one sign-in. Claude and ChatGPT add
// connectors only in their own settings: it says the one step and opens them.
// The line people copy is server/setup-line.ts SETUP; its ONE_APP has the same
// one-app steps for the site (change both).

const HOME = homedir()
const WIN = process.platform === 'win32'
const MAC = process.platform === 'darwin'
const APPDATA = env.APPDATA || join(HOME, 'AppData', 'Roaming')
const LOCAL = env.LOCALAPPDATA || join(HOME, 'AppData', 'Local')
const XDG = env.XDG_CONFIG_HOME || join(HOME, '.config')
const tilde = (f) => (f.startsWith(HOME) ? `~${f.slice(HOME.length)}` : f)
const NAME = 'roterminal'
const STUDIO = 'Roblox_Studio'
// The skills a person's AI reads (integrations/roterminal-ai/skills), as the site serves them.
const SKILLS = [['roterminal', '/skill.md'], ['game-analytics', '/agent-skills/game-analytics.md']]
// ~/.agents/skills: Codex's, and Cursor's, Gemini CLI's, OpenCode's and Devin's too.
const SHARED_SKILLS = join(HOME, '.agents', 'skills')

// A command on PATH, found without running anything.
function onPath(name) {
  const exts = WIN ? (env.PATHEXT || '.EXE;.CMD;.BAT').split(';') : ['']
  for (const d of (env.PATH || '').split(WIN ? ';' : ':')) {
    for (const x of d ? exts : []) {
      try {
        const f = join(d, name + x)
        if (statSync(f).isFile()) return f
      } catch {}
    }
  }
  return null
}
// An app in a Mac's Applications.
const macApp = (name) => MAC && (existsSync(`/Applications/${name}.app`) || existsSync(join(HOME, 'Applications', `${name}.app`)))

// Roblox Studio's own MCP server (create.roblox.com/docs/studio/mcp), when Studio is here.
function studioServer() {
  if (MAC) {
    const command = '/Applications/RobloxStudio.app/Contents/MacOS/StudioMCP'
    return existsSync(command) ? { command, args: [] } : null
  }
  if (WIN && existsSync(join(LOCAL, 'Roblox', 'mcp.bat'))) return { command: 'cmd.exe', args: ['/c', '%LOCALAPPDATA%\\Roblox\\mcp.bat'] }
  return null
}

// JSON with comments and trailing commas (VS Code's and Zed's settings are).
const gap = (s, i) => {
  for (;;) {
    while (i < s.length && /\s/.test(s[i])) i++
    if (s.startsWith('//', i)) i = s.includes('\n', i) ? s.indexOf('\n', i) + 1 : s.length
    else if (s.startsWith('/*', i)) i = s.includes('*/', i + 2) ? s.indexOf('*/', i + 2) + 2 : s.length
    else return i
  }
}
const strEnd = (s, i) => {
  for (i++; i < s.length; i++) {
    if (s[i] === '\\') i++
    else if (s[i] === '"') return i + 1
  }
  return -1
}
function parseJSONC(s) {
  let o = ''
  for (let i = 0; i < s.length; ) {
    const j = gap(s, i)
    if (j > i) {
      o += ' '
      i = j
    } else if (s[i] === '"') {
      const e = strEnd(s, i)
      if (e < 0) throw new Error('An unclosed string')
      o += s.slice(i, e)
      i = e
    } else if (s[i] === ',' && /[}\]]/.test(s[gap(s, i + 1)] ?? '')) i++
    else o += s[i++]
  }
  return o.trim() ? JSON.parse(o) : {}
}
// Where a value starting at i ends.
function valEnd(s, i) {
  if (s[i] === '"') return strEnd(s, i)
  if (s[i] !== '{' && s[i] !== '[') {
    while (i < s.length && !/[\s,\]}/]/.test(s[i])) i++
    return i
  }
  let depth = 0
  while (i < s.length) {
    i = gap(s, i)
    if (s[i] === '"') {
      i = strEnd(s, i)
      if (i < 0) return -1
      continue
    }
    if (s[i] === '{' || s[i] === '[') depth++
    else if (s[i] === '}' || s[i] === ']') {
      if (--depth === 0) return i + 1
    }
    i++
  }
  return -1
}
// An object's members (each key, where it starts, where its value is and ends) and its }.
function members(s, open) {
  const list = []
  let i = gap(s, open + 1)
  while (s[i] !== '}') {
    if (s[i] !== '"') return null
    const ke = strEnd(s, i)
    if (ke < 0) return null
    const colon = gap(s, ke)
    if (s[colon] !== ':') return null
    const at = gap(s, colon + 1)
    const end = valEnd(s, at)
    if (end < 0) return null
    list.push({ key: JSON.parse(s.slice(i, ke)), start: i, at, end })
    i = gap(s, end)
    if (s[i] === ',') i = gap(s, i + 1)
  }
  return { list, close: i }
}
// Ours, first in the object at `open`, in the file's own indent.
function insert(s, open, m, key, value) {
  const lineTo = (i) => s.slice(s.lastIndexOf('\n', i - 1) + 1, i)
  const unit = s.match(/\n([ \t]+)"/)?.[1] ?? '  '
  const own = lineTo(open).match(/^[ \t]*/)[0]
  const first = m.list[0]
  const lead = first ? lineTo(first.start) : own + unit
  // (On one line, {"a": 1}, or a file all on one: ours on it too.)
  if (/\S/.test(lead) || !/\n[ \t]*"/.test(s)) return `${s.slice(0, open + 1)}${JSON.stringify(key)}: ${JSON.stringify(value)}${first ? ', ' : ''}${s.slice(open + 1)}`
  const entry = `\n${lead}${JSON.stringify(key)}: ${JSON.stringify(value, null, unit).replace(/\n/g, `\n${lead}`)}`
  if (first) return `${s.slice(0, open + 1)}${entry},${s.slice(open + 1)}`
  const inside = s.slice(open + 1, m.close)
  return `${s.slice(0, open + 1)}${entry}${inside.trim() ? inside : `\n${own}`}${s.slice(m.close)}`
}
// A file's text with `name` added under keys (["mcpServers"], say):
// { text }, { already } when it's there, null when it can't be read as JSON.
function withEntry(text, keys, name, value) {
  const all = [...keys, name]
  const nest = (k) => all.slice(k + 1).reduceRight((v, x) => ({ [x]: v }), value)
  if (!text.trim()) return { text: `${JSON.stringify(nest(-1), null, 2)}\n` }
  let open = gap(text, 0)
  if (text[open] !== '{') return null
  for (let k = 0; k < all.length; k++) {
    const m = members(text, open)
    if (!m) return null
    const hit = m.list.find((x) => x.key === all[k])
    if (hit && k === all.length - 1) return { already: true, text }
    if (hit) {
      if (text[hit.at] !== '{') return null
      open = hit.at
      continue
    }
    const changed = insert(text, open, m, all[k], nest(k))
    // (What it wrote reads back, with ours in it, or nothing is written.)
    try {
      let v = parseJSONC(changed)
      for (const x of all) v = v?.[x]
      return v === undefined ? null : { text: changed }
    } catch {
      return null
    }
  }
  return null
}
const jsonHas = (file, keys) => {
  try {
    let v = parseJSONC(readFileSync(file, 'utf8'))
    for (const k of keys) v = v?.[k]
    return v != null
  } catch {
    return false
  }
}
// Codex's config.toml: our table at the end, unless one's there.
const tomlWith = (name, body) => (text) => {
  const key = `(?:"${name}"|${name})`
  if (new RegExp(`^\\s*\\[\\s*mcp_servers\\s*\\.\\s*${key}\\s*\\]`, 'm').test(text) || (/^\s*\[\s*mcp_servers\s*\]/m.test(text) && new RegExp(`^\\s*${key}\\s*=`, 'm').test(text))) return { already: true, text }
  return { text: `${text}${text && !text.endsWith('\n') ? '\n' : ''}${text.trim() ? '\n' : ''}[mcp_servers.${name}]\n${body}\n` }
}
const tomlHas = (file, name) => {
  try {
    return Boolean(tomlWith(name, '')(readFileSync(file, 'utf8')).already)
  } catch {
    return false
  }
}

// One change to one file: kept first as <file>.bak-roterminal (once a run).
const backedUp = new Set()
function editFile(file, change, dry) {
  let text = ''
  const was = existsSync(file)
  try {
    if (was) text = readFileSync(file, 'utf8')
  } catch (e) {
    return { status: 'failed', file, reason: `Couldn’t read ${tilde(file)} (${e.code ?? e.message})` }
  }
  const r = change(text)
  if (!r) return { status: 'failed', file, reason: `${tilde(file)} isn’t JSON it can read, so it was left as it is` }
  if (r.already) return { status: 'already', file }
  if (dry) return { status: 'would_add', file }
  try {
    mkdirSync(dirname(file), { recursive: true })
    if (was && !backedUp.has(file)) {
      copyFileSync(file, `${file}.bak-roterminal`)
      backedUp.add(file)
    }
    writeFileSync(file, r.text)
    return { status: 'added', file, backup: was ? `${file}.bak-roterminal` : null }
  } catch (e) {
    return { status: 'failed', file, reason: `Couldn’t write ${tilde(file)} (${e.code ?? e.message})` }
  }
}
const shown = (bin, args) => [bin.replace(/^.*[\\/]/, '').replace(/\.(exe|cmd|bat)$/i, ''), ...args].map((a) => (/^[\w@%+=:,./\\-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`)).join(' ')
// One of an app's own commands (claude mcp add …), unless it's set up already.
function runStep(step, dry) {
  const [bin, args] = step.run
  const command = shown(bin, args)
  if (step.done?.()) return { status: 'already', command }
  if (dry) return { status: 'would_add', command }
  const r = spawnSync(bin, args, { encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, shell: WIN && /\.(cmd|bat)$/i.test(bin) })
  const said = `${r.stdout ?? ''}\n${r.stderr ?? ''}`
  if (r.status === 0) return { status: 'added', command }
  if (/already exists/i.test(said)) return { status: 'already', command }
  const why = (r.error?.message || said).split('\n').map((x) => x.trim()).find(Boolean)
  return { status: 'failed', command, reason: why ? why.slice(0, 160) : `It stopped with code ${r.status}` }
}

// Every AI app this knows, whether it's here, and its steps: `connector`
// (RoTerminal) and `studio` (Roblox Studio's server) as a command, a file
// change or a step left for the person; `skills`, the folder it reads.
function aiApps(url, sv) {
  const file = (f, keys, name, value) => ({ file: f, change: (t) => withEntry(t, keys, name, value), by_hand: `add "${name}": ${JSON.stringify(value)} to "${keys.join('.')}" in ${tilde(f)}` })
  const studioArgs = sv?.args ?? []
  const stdio = sv && { command: sv.command, ...(studioArgs.length ? { args: studioArgs } : {}) }

  const claudeDir = env.CLAUDE_CONFIG_DIR || join(HOME, '.claude')
  const claudeJSON = env.CLAUDE_CONFIG_DIR ? join(env.CLAUDE_CONFIG_DIR, '.claude.json') : join(HOME, '.claude.json')
  // (Its own installer's places, for a shell whose PATH doesn't have them.)
  const claude = onPath('claude') || [join(HOME, '.local', 'bin', 'claude'), join(claudeDir, 'local', 'claude')].find((f) => !WIN && existsSync(f)) || null
  const codexDir = env.CODEX_HOME || join(HOME, '.codex')
  const codexToml = join(codexDir, 'config.toml')
  const codex = onPath('codex')
  const cursorFile = join(HOME, '.cursor', 'mcp.json')
  const vsDir = MAC ? join(HOME, 'Library', 'Application Support', 'Code', 'User') : WIN ? join(APPDATA, 'Code', 'User') : join(XDG, 'Code', 'User')
  const vsFile = join(vsDir, 'mcp.json')
  // (On Windows `code` is a .cmd, which can't take JSON safely: the file instead.)
  const code = WIN ? null : onPath('code')
  const copilotDir = env.COPILOT_HOME || join(HOME, '.copilot')
  const devinFile = join(XDG, 'devin', 'mcp_config.json')
  const devin = onPath('devin')
  const geminiFile = join(HOME, '.gemini', 'settings.json')
  const gemini = onPath('gemini')
  const agFile = join(HOME, '.gemini', 'config', 'mcp_config.json')
  const agOld = join(HOME, '.gemini', 'antigravity', 'mcp_config.json')
  const opencode = onPath('opencode')
  const ocFiles = [join(XDG, 'opencode', 'opencode.json'), join(XDG, 'opencode', 'opencode.jsonc')]
  const zedDir = WIN ? join(APPDATA, 'Zed') : join(XDG, 'zed')
  const desktopDir = MAC ? join(HOME, 'Library', 'Application Support', 'Claude') : WIN ? join(APPDATA, 'Claude') : null

  return [
    {
      id: 'claude-code',
      name: 'Claude Code',
      found: Boolean(claude) || existsSync(claudeDir),
      skills: join(claudeDir, 'skills'),
      connector: claude ? { run: [claude, ['mcp', 'add', '--transport', 'http', '--scope', 'user', NAME, url]], done: () => jsonHas(claudeJSON, ['mcpServers', NAME]) } : { left: `Claude Code: run claude mcp add --transport http --scope user ${NAME} ${url}` },
      studio: stdio && claude && { run: [claude, ['mcp', 'add', '--scope', 'user', STUDIO, '--', sv.command, ...studioArgs]], done: () => jsonHas(claudeJSON, ['mcpServers', STUDIO]) },
    },
    {
      id: 'codex',
      name: 'Codex',
      found: Boolean(codex) || existsSync(codexDir),
      skills: SHARED_SKILLS,
      connector: codex ? { run: [codex, ['mcp', 'add', NAME, '--url', url]], done: () => tomlHas(codexToml, NAME) } : { file: codexToml, change: tomlWith(NAME, `url = ${JSON.stringify(url)}`) },
      studio: stdio && (codex ? { run: [codex, ['mcp', 'add', STUDIO, '--', sv.command, ...studioArgs]], done: () => tomlHas(codexToml, STUDIO) } : { file: codexToml, change: tomlWith(STUDIO, `command = ${JSON.stringify(sv.command)}${studioArgs.length ? `\nargs = ${JSON.stringify(studioArgs)}` : ''}`) }),
    },
    {
      id: 'cursor',
      name: 'Cursor',
      found: existsSync(join(HOME, '.cursor')) || macApp('Cursor') || Boolean(onPath('cursor')),
      skills: SHARED_SKILLS,
      restart: true,
      connector: file(cursorFile, ['mcpServers'], NAME, { url }),
      studio: stdio && file(cursorFile, ['mcpServers'], STUDIO, stdio),
    },
    {
      id: 'vscode',
      name: 'VS Code',
      found: Boolean(code) || existsSync(vsDir) || macApp('Visual Studio Code'),
      connector: code ? { run: [code, ['--add-mcp', JSON.stringify({ name: NAME, type: 'http', url })]], done: () => jsonHas(vsFile, ['servers', NAME]), else: file(vsFile, ['servers'], NAME, { type: 'http', url }) } : file(vsFile, ['servers'], NAME, { type: 'http', url }),
      studio: stdio && (code ? { run: [code, ['--add-mcp', JSON.stringify({ name: STUDIO, type: 'stdio', ...stdio })]], done: () => jsonHas(vsFile, ['servers', STUDIO]), else: file(vsFile, ['servers'], STUDIO, { type: 'stdio', ...stdio }) } : file(vsFile, ['servers'], STUDIO, { type: 'stdio', ...stdio })),
    },
    // (~/.copilot/mcp-config.json: Copilot CLI's, and VS Code's Copilot agent's.)
    { id: 'copilot', name: 'GitHub Copilot', found: existsSync(copilotDir) || Boolean(onPath('copilot')), connector: file(join(copilotDir, 'mcp-config.json'), ['mcpServers'], NAME, { type: 'http', url, tools: ['*'] }) },
    { id: 'windsurf', name: 'Windsurf', found: existsSync(join(HOME, '.codeium', 'windsurf')) || macApp('Windsurf'), restart: true, connector: file(join(HOME, '.codeium', 'windsurf', 'mcp_config.json'), ['mcpServers'], NAME, { serverUrl: url }) },
    { id: 'devin', name: 'Devin', found: Boolean(devin) || existsSync(dirname(devinFile)) || macApp('Devin'), skills: SHARED_SKILLS, restart: true, connector: devin ? { run: [devin, ['mcp', 'add', '-s', 'user', NAME, url]], done: () => jsonHas(devinFile, ['mcpServers', NAME]) } : file(devinFile, ['mcpServers'], NAME, { url, transport: 'http' }) },
    { id: 'gemini', name: 'Gemini CLI', found: Boolean(gemini) || existsSync(geminiFile), skills: SHARED_SKILLS, connector: gemini ? { run: [gemini, ['mcp', 'add', '--transport', 'http', '--scope', 'user', NAME, url]], done: () => jsonHas(geminiFile, ['mcpServers', NAME]) } : file(geminiFile, ['mcpServers'], NAME, { httpUrl: url }) },
    {
      id: 'antigravity',
      name: 'Antigravity',
      found: Boolean(onPath('agy')) || macApp('Antigravity') || existsSync(dirname(agFile)) || existsSync(dirname(agOld)),
      restart: true,
      // (Its first versions read ~/.gemini/antigravity: that one too, when it's there.)
      connector: [file(agFile, ['mcpServers'], NAME, { serverUrl: url }), ...(existsSync(agOld) ? [file(agOld, ['mcpServers'], NAME, { serverUrl: url })] : [])],
    },
    {
      id: 'opencode',
      name: 'OpenCode',
      found: Boolean(opencode) || existsSync(join(XDG, 'opencode')),
      skills: SHARED_SKILLS,
      connector: opencode ? { run: [opencode, ['mcp', 'add', NAME, '--global', '--url', url]], done: () => ocFiles.some((f) => jsonHas(f, ['mcp', NAME]) || jsonHas(f, ['mcp', 'servers', NAME])) } : { left: `OpenCode: run opencode mcp add ${NAME} --global --url ${url}` },
    },
    { id: 'zed', name: 'Zed', found: existsSync(zedDir) || macApp('Zed'), connector: file(join(zedDir, 'settings.json'), ['context_servers'], NAME, { url }) },
    // Connectors only in their own settings (one step each); Studio's server in Claude's config file.
    {
      id: 'claude',
      name: 'Claude',
      web: true,
      found: macApp('Claude') || (WIN && Boolean(desktopDir) && existsSync(desktopDir)),
      restart: true,
      open: 'https://claude.ai/customize/connectors',
      connector: { left: `Claude: in Customize → Connectors, select + Add, then Add custom connector, and enter ${url}` },
      studio: stdio && desktopDir && file(join(desktopDir, 'claude_desktop_config.json'), ['mcpServers'], STUDIO, stdio),
    },
    { id: 'chatgpt', name: 'ChatGPT', web: true, found: macApp('ChatGPT'), open: 'https://chatgpt.com/plugins', connector: { left: `ChatGPT: in Plugins, select +, then Add custom MCP server, and enter ${url}` } },
  ]
}

// Each step done (or, with --dry-run, said): { status, file?, command?, reason?, left? }.
function doStep(step, dry) {
  if (!step) return null
  if (step.left) return { status: 'left', left: step.left }
  if (step.run) {
    const r = runStep(step, dry)
    // (A command that failed: the app's own file instead, when it has one.)
    if (r.status !== 'failed' || !step.else) return r
    const f = editFile(step.else.file, step.else.change, dry)
    return f.status === 'failed' ? r : { ...f, command: r.command }
  }
  const r = editFile(step.file, step.change, dry)
  return r.status === 'failed' && step.by_hand ? { ...r, by_hand: step.by_hand } : r
}
// Several steps' one answer: failed > added/updated > would_add > already > left.
function overall(rs) {
  const list = rs.filter(Boolean)
  for (const s of ['failed', 'added', 'would_add', 'already', 'left']) if (list.some((r) => r.status === s)) return s
  return null
}

// (Updated: newer skills replaced ours, none were new.)
function skillsSaid(sk) {
  const s = overall(sk.map((x) => ({ status: x.status === 'updated' ? 'added' : x.status })))
  return s === 'added' && !sk.some((x) => x.status === 'added') ? 'updated' : s
}

async function yesNo(q) {
  const { createInterface } = await import('node:readline/promises')
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    const a = (await rl.question(`  ${q} ${c.dim('(Y/n)')} `)).trim().toLowerCase()
    return a === '' || a.startsWith('y')
  } finally {
    rl.close()
  }
}

async function setup() {
  const dry = Boolean(flags.dry_run)
  const url = `${API}/mcp`
  const sv = studioServer()
  const apps = aiApps(url, sv)
  const found = apps.filter((a) => a.found)
  const canStudio = found.filter((a) => a.studio)
  const people = !JSON_OUT && TTY && Boolean(process.stdin.isTTY)
  if (!JSON_OUT) out(`\n  ${c.bold('Set up RoTerminal')}${dry ? c.dim('  · dry run: nothing is changed') : ''}\n`)

  // Roblox Studio's own server: asked for, once (--studio or --yes says yes, --no-studio no).
  let studio = Boolean(sv && canStudio.length && !flags.no_studio && (flags.studio || flags.yes || dry))
  const ask = Boolean(sv && canStudio.length && !flags.no_studio && !studio && people)
  if (ask) {
    studio = await yesNo(`Roblox Studio is on this computer. Add its MCP server to ${listOf(canStudio.map((a) => a.name))} too?`)
    out()
  }

  // The skills' words, from the site (so they're always the current ones).
  const texts = {}
  if (!dry)
    await Promise.all(
      SKILLS.map(async ([name, path]) => {
        try {
          const r = await fetch(`${API}${path}`, { headers: { 'user-agent': `roterminal/${VERSION}` }, signal: AbortSignal.timeout(15_000) })
          const t = r.ok ? await r.text() : ''
          if (/^---\nname: /.test(t)) texts[name] = t
        } catch {}
      }),
    )
  const skillDirs = new Map()
  for (const dir of new Set(found.map((a) => a.skills).filter(Boolean))) {
    skillDirs.set(
      dir,
      SKILLS.map(([name]) => {
        const f = join(dir, name, 'SKILL.md')
        if (dry) return { status: existsSync(f) ? 'already' : 'would_add', file: f, skill: name }
        if (!texts[name]) return { status: 'failed', file: f, skill: name, reason: `Couldn’t get the ${name} skill from ${SITE}` }
        // (Ours, so a newer one replaces it; the old one is kept beside it.)
        const r = editFile(f, (t) => (t === texts[name] ? { already: true, text: t } : { text: texts[name] }), false)
        return { ...r, status: r.status === 'added' && r.backup ? 'updated' : r.status, skill: name }
      }),
    )
  }

  const rows = found.map((a) => {
    const connector = (Array.isArray(a.connector) ? a.connector : [a.connector]).map((s) => doStep(s, dry))
    const st = studio && a.studio ? doStep(a.studio, dry) : null
    const sk = a.skills ? skillDirs.get(a.skills) : null
    return { id: a.id, name: a.name, web: Boolean(a.web), restart: Boolean(a.restart), open: a.open ?? null, connector: overall(connector), studio: st ? st.status : null, skills: sk ? skillsSaid(sk) : null, skills_folder: a.skills ?? null, steps: [...connector, ...(st ? [st] : [])], skill_files: sk ?? [] }
  })
  const opening = people && !dry && !flags.no_open && !env.CI && !env.SSH_CONNECTION
  const all = [...rows.flatMap((r) => r.steps), ...[...skillDirs.values()].flat()]

  // What's left for the person: the web apps' one step each, anything that
  // failed (with its own step), Studio's switch, and a restart.
  const left = []
  for (const a of apps.filter((x) => x.web)) left.push(`${a.connector.left}${opening && a.found ? ' (opened in your browser)' : ''}`)
  for (const r of rows) {
    for (const s of r.steps) {
      if (s.status === 'left' && !r.web) left.push(s.left)
      if (s.status === 'failed') left.push(`${r.name}: couldn’t add it (${s.reason}). ${s.by_hand ? `To do it yourself, ${s.by_hand}` : s.command ? `To do it yourself, run ${s.command}` : ''}`.trim())
    }
  }
  const noSkills = [...skillDirs.values()].flat().filter((s) => s.status === 'failed')
  if (noSkills.length) left.push(`Skills: ${noSkills[0].reason}. Run setup again in a moment to add them.`)
  if (rows.some((r) => r.studio && r.studio !== 'already')) left.push('Roblox Studio: open Assistant, then … → Manage MCP Servers, and turn on Enable Studio as MCP server.')
  const again = rows.filter((r) => r.restart && r.steps.some((s) => s.status === 'added'))
  if (again.length) left.push(`Restart ${listOf(again.map((r) => r.name))} if ${again.length > 1 ? 'they’re' : 'it’s'} open.`)

  const signedIn = Boolean(token())
  const backups = [...new Set(all.map((s) => s.backup).filter(Boolean))]
  const data = {
    dry_run: dry,
    connector: url,
    found: rows.map((r) => r.name),
    not_found: apps.filter((a) => !a.found).map((a) => a.name),
    apps: rows.map(({ steps, skill_files, ...r }) => ({ ...r, files: steps.map((s) => s.file).filter(Boolean), commands: steps.map((s) => s.command).filter(Boolean) })),
    skills: [...skillDirs.values()].flat().map((s) => ({ skill: s.skill, file: s.file, status: s.status })),
    roblox_studio: { installed: Boolean(sv), included: studio },
    backups,
    left,
    signed_in: signedIn,
  }
  const next = [
    ...(!signedIn && !dry ? [{ command: 'roterminal login', tool: 'login', input: {}, when: 'Sign in once (free) for more calls a day and your own games' }] : []),
    ...(sv && !studio && !flags.no_studio && canStudio.length ? [{ command: 'roterminal setup --studio', tool: 'setup', input: { studio: true }, when: `Also add Roblox Studio’s MCP server to ${listOf(canStudio.map((a) => a.name))}` }] : []),
    ...(dry ? [{ command: 'roterminal setup', tool: 'setup', input: {}, when: 'Make these changes' }] : []),
  ]
  const failed = all.some((s) => s.status === 'failed')
  const worked = all.some((s) => s.status === 'added' || s.status === 'updated' || s.status === 'already')
  if (JSON_OUT) {
    out(JSON.stringify({ status: 'ok', tool: 'setup', data, link: `${API}/docs/agents`, next }, null, 2))
    process.exitCode = failed && !worked ? 1 : 0
    return
  }

  // The checklist: what it found, what it did, what's left.
  const said = {
    connector: { added: 'Added RoTerminal', already: 'Already has RoTerminal', would_add: 'Would add RoTerminal', failed: 'Couldn’t add RoTerminal', left: 'One step left, below' },
    studio: { added: 'Added Roblox Studio', already: 'Already has Roblox Studio', would_add: 'Would add Roblox Studio', failed: 'Couldn’t add Roblox Studio' },
    skills: { added: 'Added the skills', updated: 'Updated the skills', already: 'Skills up to date', would_add: 'Would add the skills', failed: 'Couldn’t add the skills' },
  }
  out(rows.length ? `  Found ${listOf(rows.map((r) => r.name))}.` : '  No AI apps found on this computer.')
  out()
  for (const r of rows) {
    const bits = [r.connector && said.connector[r.connector], r.studio && said.studio[r.studio], r.skills && said.skills[r.skills]].filter(Boolean)
    const mark = r.connector === 'failed' || r.studio === 'failed' ? c.red('●') : r.connector === 'left' ? c.yellow('●') : c.green('✓')
    out(`  ${mark} ${fit(r.name, 15)} ${bits.join(c.dim(' · '))}`)
  }
  if (signedIn && !dry) out(`  ${c.green('✓')} ${fit('RoTerminal', 15)} Signed in`)
  if (left.length) {
    out(`\n  ${c.bold('Left for you')}`)
    left.forEach((x, i) => out(`  ${i + 1}. ${x}`))
  }
  const missing = apps.filter((a) => !a.found && !a.web).map((a) => a.name)
  const notes = [sv && canStudio.length && !studio && !ask && !flags.no_studio ? `Roblox Studio is here too: run setup again with --studio to add its MCP server to ${listOf(canStudio.map((a) => a.name))}.` : '', backups.length ? `Each file it changed was kept first beside it, as <file>.bak-roterminal (${backups.length}).` : '', missing.length ? `Not found here: ${missing.join(', ')}.` : ''].filter(Boolean)
  if (notes.length) out(`\n${notes.map((x) => `  ${c.dim(x)}`).join('\n')}`)
  out()
  process.exitCode = failed && !worked ? 1 : 0
  if (dry) return
  if (opening) for (const r of rows.filter((x) => x.web && x.open)) open(r.open)
  // One sign-in, the CLI's own (login above): skippable.
  if (!signedIn && !flags.no_login && people) await login()
}
const listOf = (xs) => (xs.length < 3 ? xs.join(' and ') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`)

// ---------- help ----------

// Every command: how it's run, what it does, its options and examples
// (gh's help: usage, commands, flags, examples, learn more). The docs'
// CLI page (server/docs-pages.ts CLI_GROUPS) lists the same commands.
const LIST = [['--genre <genre>', 'Only one genre, like simulation or tycoon'], ['--limit <n>', 'How many, 1 to 25 (default 10)']]
const CMDS = [
  { group: 'Games', name: 'game', use: '"<game>"', what: 'Everything on one game now, with its last 7 days', opts: [], eg: ['"grow a garden"', 'game 7436755782'] },
  { group: 'Games', name: 'game_build', use: 'game_build "<game or build link>"', what: 'A brief for an original prototype or project change', opts: [['--target <project>', 'new, current or a public universe id'], ['--parts <ids>', 'Comma-separated IDs from loop, progression, social, shop and visual. Omit to keep the linked selection.']], eg: ['game_build 7436755782', 'game_build "https://roterminal.co/g/7436755782?build=loop,visual&project=current"'] },
  { group: 'Games', name: 'watch', use: 'watch "<game>"', what: 'Live players every 15 seconds in a terminal, one snapshot with --json or a pipe', opts: [['--games <a,b>', 'A snapshot of up to 10 games at once']], eg: ['watch "grow a garden"', 'watch --games "grow a garden,steal a brainrot" --json'] },
  { group: 'Games', name: 'days', use: 'days "<game>"', what: 'Player history in New York days. Free includes 30 days on other games, Pro adds full tracked history', opts: [['--days <n>', 'How many days back, 1 to 400 (default 14)']], eg: ['days "grow a garden" --days 30'] },
  { group: 'Games', name: 'studio', use: 'studio "<game>"', what: 'Who makes it, and their other games', opts: [['--name <name>', 'A developer by name instead']], eg: ['studio "grow a garden"', 'studio --name "Gamer Robot Inc"'] },
  { group: 'Games', name: 'updates', use: 'updates "<game>"', what: 'Player activity after updates. Free previews the latest update on other games', opts: [['--limit <n>', 'How many, newest first, 1 to 50 (default 10)']], eg: ['updates "grow a garden"'] },
  { group: 'Games', name: 'compare', use: 'compare "<a>" "<b>"', what: 'Two to five games side by side', opts: [], eg: ['compare "grow a garden" "steal a brainrot"'] },
  { group: 'Games', name: 'search', use: 'search "<name>"', what: 'Find a game by its name', opts: [], eg: ['search "dandys world"'] },
  { group: 'Lists', name: 'rising', use: 'rising', what: 'The games gaining players fastest', opts: [['--week', 'Against a week ago instead of a day ago'], ...LIST], eg: ['rising', 'rising --week --genre tycoon'] },
  { group: 'Lists', name: 'market_scan', use: 'market_scan', what: 'Scan rising games by player gain across the market', opts: [['--screen <filter>', 'small for early breakouts, fast for fast climbers (default), large for big surges'], ['--range <window>', '1h, 6h, 24h (default) or 7d'], ['--genre <genre>', 'Exact genre name'], ['--limit <n>', 'Up to 25 on Studio or 500 on Business (default 25)']], eg: ['market_scan --screen fast --range 24h --limit 25', 'market_scan --screen small --range 6h --genre Tycoon --json'] },
  { group: 'Lists', name: 'top', use: 'top', what: 'The most played games now', opts: LIST, eg: ['top --genre simulation'] },
  { group: 'Lists', name: 'hundred', use: 'hundred [<week>]', what: 'The RoTerminal 100: the week’s 100 biggest games, by units', opts: [['--week <YYYY-MM-DD>', 'A past week, by its Monday (from 2026-10-12)'], ['--limit <n>', 'How many, 1 to 100 (default 25)']], eg: ['hundred', 'hundred --week 2026-11-16'] },
  { group: 'Lists', name: 'new', use: 'new', what: 'The most played games out in the last 30 days', opts: LIST, eg: ['new --limit 5'] },
  { group: 'Lists', name: 'screen', use: 'screen', what: 'Filter the 600 most played games by their numbers', opts: [['--theme <word>', 'Games about a word, like horror'], ['--genre <genre>', 'One genre'], ['--min-playing <n>', 'At least this many playing'], ['--min-change-7d <pct>', 'Up at least this much on a week ago'], ['--max-age <days>', 'Out within this many days'], ['--sort <by>', 'playing, change_24h, change_7d, newest or likes'], ['--limit <n>', 'How many, 1 to 25']], eg: ['screen --theme horror --max-age 30 --sort change_7d'] },
  { group: 'Lists', name: 'trends', use: 'trends [<word>]', what: 'What developers are making games about, or one word', opts: [['--limit <n>', 'How many words']], eg: ['trends', 'trends brainrot'] },
  { group: 'Lists', name: 'genres', use: 'genres', what: 'Every genre now', opts: [], eg: ['genres'] },
  { group: 'Lists', name: 'charts', use: 'charts [<chart> | "<game>"]', what: 'Roblox’s charts, one of them in any country, or every place a game holds', opts: [['--country <cc>', 'One country, like jp (or put it in front: jp-up-and-coming)'], ['--device <d>', 'computer, phone, tablet, console or vr'], ['--genre <g>', 'One genre’s Trending list, like rpg'], ['--game "<game>"', 'Every place a game holds, worldwide and in each country'], ['--limit <n>', 'How many games, up to 100']], eg: ['charts', 'charts jp-up-and-coming', 'charts top-earning --device phone', 'charts "grow a garden"'] },
  { group: 'Lists', name: 'roblox', use: 'roblox', what: 'Everyone playing Roblox right now', opts: [], eg: ['roblox'] },
  { group: 'Your account', name: 'login', use: 'login', what: 'Sign in for your own games and more calls', opts: [['--json', 'Get the approval link immediately. After tapping Connect, run login --json again'], ['--no-open', 'Print the link without opening a browser']], eg: ['login', 'login --json'] },
  { group: 'Your account', name: 'logout', use: 'logout', what: 'Sign out and disconnect this computer’s key', opts: [], eg: ['logout'] },
  { group: 'Your account', name: 'whoami', use: 'whoami', what: 'Who you’re signed in as, and your plan', opts: [], eg: ['whoami'] },
  { group: 'Your account', name: 'access', use: 'access', what: 'Check sign-in, write access and remaining daily calls shared across MCP, API and CLI', opts: [], eg: ['access', 'access --json'] },
  { group: 'Your account', name: 'usage', use: 'usage', what: 'Today’s calls, how many you get, when they reset', opts: [], eg: ['usage', 'usage --json'] },
  { group: 'Your account', name: 'me', use: 'me', what: 'Your own games: now against usual, your last update, alerts', opts: [], eg: ['me'] },
  { group: 'Look up', name: 'find', use: 'find "<name>"', what: 'What a name or link is: a game, studio, group, person or topic', opts: [['--context "<game or studio>"', 'Who or what it’s about, when known']], eg: ['find kuzu', 'find "lucky matt" --context "tribes 3v3"'] },
  { group: 'Look up', name: 'person', use: 'person "<name>"', what: 'A developer or member: studios, groups, games, posts', opts: [['--context "<game or studio>"', 'Where they work, when known']], eg: ['person "lucky matt" --context "tribes 3v3"'] },
  { group: 'Look up', name: 'dossier', use: 'dossier "<name>"', what: 'Everything public on games, studios and people, at once', opts: [['--games <a,b>', 'Up to 4 games'], ['--studios <a,b>', 'Up to 3 studios'], ['--people <a,b>', 'Up to 3 people']], eg: ['dossier "grow a garden"', 'dossier --games "grow a garden,steal a brainrot"'] },
  { group: 'Look up', name: 'series', use: 'series "<a>" "<b>"', what: 'Players over time, up to 8 lines, as rows', opts: [['--days <n>', 'Default 7. Free includes 30 days on other games across both periods'], ['--hours <n>', 'Or in hours'], ['--genres <a,b>', 'Genres’ games'], ['--words <a,b>', 'Trend words’ games'], ['--roblox', 'All of Roblox'], ['--before', 'One line: the stretch before too']], eg: ['series "grow a garden" "steal a brainrot" --days 7', 'series --roblox --hours 24'] },
  { group: 'Look up', name: 'page_cards', use: 'page_cards "<page>"', what: 'A page’s cards as data, or one card whole', opts: [['--card <key>', 'One card, from the list']], eg: ['page_cards "grow a garden"', 'page_cards "grow a garden" --card records'] },
  { group: 'Look up', name: 'how_roblox', use: 'how_roblox "<question>"', what: 'How Roblox works, from its own docs, each fact sourced', opts: [['--topic <t>', 'monetization, discovery, ads, analytics, rules…'], ['--action changes', 'What changed lately']], eg: ['how_roblox "devex rate"', 'how_roblox --action changes --topic monetization'] },
  { group: 'Look up', name: 'page', use: 'page [<path>]', what: 'Any page’s data, by its path; without one, every path there is', opts: [], eg: ['page', 'page /api/game/7709344486/insights', 'page "/api/jobs?role=scripter"'] },
  { group: 'Look up', name: 'posts', use: 'posts "<words>"', what: 'What was written about Roblox, from sources whose terms allow it (news, from GDELT)', opts: [['--game "<game>"', 'Only about one game'], ['--since <YYYY-MM-DD>', 'From'], ['--order <o>', 'relevant, newest, oldest or seen']], eg: ['posts "halloween event"', 'posts --game "grow a garden" --order newest'] },
  { group: 'Your games', name: 'my_games', use: 'my_games', what: 'Your games, your role, and what’s yours to read', opts: [], eg: ['my_games'] },
  { group: 'Your games', name: 'my_game_numbers', use: 'my_game_numbers "<game>"', what: 'Free connected analytics your role permits, including retention and playtime', opts: [], eg: ['my_game_numbers "my game"'] },
  { group: 'Your games', name: 'my_game_days', use: 'my_game_days "<game>" --metric <m>', what: 'One authorized Roblox analytics metric over time in UTC', opts: [['--metric <m>', 'Examples include dau, d1, rfy.qptr and fps. Run tools my_game_days for all metrics'], ['--days <n>', '1 to 400, up to 28 for metrics stored by hour'], ['--hourly', 'Hourly points on supported metrics, up to 7 days']], eg: ['my_game_days "my game" --metric d1 --days 30', 'my_game_days "my game" --metric fps --hourly --days 2'] },
  { group: 'Your games', name: 'my_game_sources', use: 'my_game_sources "<game>"', what: 'Split your connected analytics by source, audience, thumbnail or version', opts: [['--by <split>', 'Examples include source, country and version_crashes. Run tools my_game_sources for all splits'], ['--days <n>', '1 to 30']], eg: ['my_game_sources "my game" --by country', 'my_game_sources "my game" --by thumbnail_play_through'] },
  { group: 'Your games', name: 'my_update_grades', use: 'my_update_grades', what: 'Your studio team’s updates, graded', opts: [['--days <n>', '1 to 90']], eg: ['my_update_grades'] },
  { group: 'Your games', name: 'saved', use: 'saved [<ids>]', what: 'Your Saved: every folder and card, or a few cards whole', opts: [['--folder <name>', 'Only one folder'], ['--rows', 'With --folder: its cards whole, with their rows']], eg: ['saved', 'saved <id> <id>', 'saved --folder "My games" --rows'] },
  { group: 'Your games', name: 'track', use: 'track <action>', what: 'Change Saved: make, set, rename, remove, move, file', opts: [['--folder <name>', 'A folder'], ['--fill <json>', 'What fills a template'], ['--set <json>', 'How a card is shown']], eg: ['track make game "grow a garden"', 'track make genre Tycoon', 'track remove <id>'] },
  { group: 'Your games', name: 'routines', use: 'routines', what: 'Your routines: when each runs, its question, its last run', opts: [], eg: ['routines'] },
  { group: 'Your games', name: 'routine', use: 'routine <action>', what: 'Set up or change an alert or routine RoBot runs for you', opts: [['--name <name>', 'Its name'], ['--question "<q>"', 'What RoBot answers each run'], ['--every <when>', 'minutes, hour, day or week'], ['--at <HH:MM>', 'New York time']], eg: ['routine create --name "Morning" --every day --at 08:00 --question "How did my games do yesterday?"', 'routine pause <id>'] },
  { group: 'Your games', name: 'alerts', use: 'alerts', what: 'Your alerts, newest first: your games, what you follow, offers, routines', opts: [['--since <id>', 'Only newer than this alert (its id) or time'], ['--unseen', 'Only the ones you haven’t seen']], eg: ['alerts', 'alerts --since n123'] },
  { group: 'Your games', name: 'following', use: 'following', what: 'Everything you follow', opts: [], eg: ['following'] },
  { group: 'Your games', name: 'follow', use: 'follow "<game>"', what: 'Follow a game, studio, genre or word, to hear its big moments', opts: [['--kind <k>', 'game (default), studio, genre or trend']], eg: ['follow "grow a garden"', 'follow Tycoon --kind genre'] },
  { group: 'Your games', name: 'unfollow', use: 'unfollow "<game>"', what: 'Stop following a game, studio, genre or word', opts: [['--kind <k>', 'game (default), studio, genre or trend']], eg: ['unfollow "grow a garden"'] },
  { group: 'Your games', name: 'connect_game', use: 'connect_game', what: 'The link to connect your own games’ Roblox analytics', opts: [], eg: ['connect_game'] },
  // [ai-billing 11-26] Plans, and a link to pay (server/agent-billing.ts); neither counts as a call.
  { group: 'Your games', name: 'plans', use: 'plans', what: 'Compare monthly and yearly prices, research access and usage', opts: [], eg: ['plans'] },
  { group: 'Your games', name: 'upgrade', use: 'upgrade', what: 'Review Pro or Studio on roterminal.co, or contact us for Business', opts: [['--cycle <month|year>', 'Pro or Studio billing period. Yearly is paid in full.'], ['--price <usd>', 'Optional Pro monthly rate for the selected cycle'], ['--studios', 'Review Studio checkout on the web']], eg: ['upgrade', 'upgrade --cycle year', 'upgrade --studios --cycle year'] },
  { group: 'Your games', name: 'draft', use: 'draft --kind <kind>', what: 'Prepare a draft for review in RoTerminal. Only you can post, list or send it', opts: [['--kind post', 'Use --text and optionally --game'], ['--kind listing', 'Use --game and --price in whole USD, optionally --pitch'], ['--kind offer', 'Use --listing and --amount in whole USD, optionally --note']], eg: ['draft --kind post --text "The playtest starts tomorrow."'] },
  { group: 'Your games', name: 'draft_status', use: 'draft_status [<id>]', what: 'Check a draft or see your 10 latest drafts', opts: [['--id <id>', 'Draft ID from the review step']], eg: ['draft_status', 'draft_status --id abc123def456'] },
  { group: 'Tools', name: 'tools', use: 'tools [<name>]', what: 'Discover live tools, permissions and input schemas without running a tool', opts: [], eg: ['tools', 'tools market_scan --json'] },
  { group: 'Research', name: 'intel_brief', use: 'intel_brief', what: 'Market brief with breakout forecasts, events and benchmarks', opts: [['--limit <n>', '3 to 30 items per section']], eg: ['intel_brief --limit 10'] },
  { group: 'Research', name: 'intel_events', use: 'intel_events', what: 'Market events and their evidence', opts: [['--kind <kind>', 'Event type, such as STEALTH_LAUNCH'], ['--game <id>', 'Universe ID'], ['--min-severity <n>', '1 to 5'], ['--limit <n>', '1 to 100']], eg: ['intel_events --kind STEALTH_LAUNCH --min-severity 3'] },
  { group: 'Research', name: 'intel_breakouts', use: 'intel_breakouts', what: 'Seven-day breakout forecasts, contributing factors and forecast record', opts: [['--min-p <p>', 'Minimum probability from 0 to 1'], ['--limit <n>', '1 to 100']], eg: ['intel_breakouts --limit 20'] },
  { group: 'Research', name: 'intel_graph', use: 'intel_graph --id <id>', what: 'Connections between a game, studio, developer and related entities', opts: [['--kind <kind>', 'Entity type, game by default'], ['--id <id>', 'Entity ID, such as a universe ID']], eg: ['intel_graph --kind game --id 9520912689'] },
  { group: 'Research', name: 'intel_benchmarks', use: 'intel_benchmarks', what: 'Grouped benchmarks and comparable sales', opts: [['--genre <name>', 'One genre'], ['--metric <name>', 'One metric, such as d1 or session']], eg: ['intel_benchmarks --metric d1'] },
  { group: 'Research', name: 'intel_arbitrage', use: 'intel_arbitrage', what: 'Rising trends outside Roblox with few matches on Roblox', opts: [['--limit <n>', '1 to 100']], eg: ['intel_arbitrage --limit 25'] },
  { group: 'Tools', name: 'call', use: 'call <tool>', what: 'Run any tool from the live catalog by name', opts: [['--input <json>', 'The whole input as a JSON object']], eg: ['call find --query kuzu', 'call compare --input \'{"games":["grow a garden","steal a brainrot"]}\' --json'] },
  { group: 'Setup', name: 'setup', use: 'setup', what: 'Add RoTerminal to every AI app on this computer, with its skills, then sign in', opts: [['--dry-run', 'Say what it would change, and change nothing'], ['--studio', 'Add Roblox Studio’s MCP server too, without asking'], ['--no-studio', 'Leave Roblox Studio out'], ['--no-login', 'Don’t sign in at the end'], ['--no-open', 'Don’t open Claude’s and ChatGPT’s settings'], ['--json', 'Answer in JSON, asking nothing']], eg: ['setup', 'setup --dry-run', 'setup --studio --no-login'] },
  { group: 'Setup', name: 'init', use: 'init', what: 'Add the RoTerminal skill to your AI agent', opts: [['--global', 'For every project, not just this one']], eg: ['init', 'init --global'] },
  { group: 'Setup', name: 'connect', use: 'connect', what: 'Connect your coding agent to Roblox Studio and RoBot, with the skills', opts: [['--global', 'For every project, not just this one']], eg: ['connect'] },
  { group: 'Setup', name: 'mcp', use: 'mcp', what: 'The lines that add RoTerminal to Claude Code, Codex and Cursor', opts: [['--with-key', 'Show the Claude Code key in a private interactive terminal only']], eg: ['mcp'] },
  { group: 'Setup', name: 'open', use: 'open [<game>]', what: 'Open roterminal.co, or a game’s page, in your browser', opts: [], eg: ['open', 'open "grow a garden"'] },
  { group: 'Setup', name: 'docs', use: 'docs', what: 'Open the docs', opts: [], eg: ['docs'] },
  { group: 'Setup', name: 'completion', use: 'completion <zsh|bash|fish>', what: 'Tab completion for your shell', opts: [], eg: ['completion zsh'] },
]
const GLOBAL = [['--json', 'Answer in JSON (an AI agent gets it on its own)'], ['--pretty', 'Draw for people, even inside an agent'], ['--no-color', 'No colours (or set NO_COLOR)'], ['-h, --help', 'Help for a command'], ['-v, --version', 'The version']]
const head = (s) => c.bold(s.toUpperCase())
const cols = (rows, w) => rows.map(([a, b]) => `  ${c.cyan(fit(a, w))} ${b}`).join('\n')

function help(name) {
  const key = name?.replace(/-/g, '_')
  const cmd = key && CMDS.find((x) => x.name === key || (key === 'live' && x.name === 'watch') || (key === 'cards' && x.name === 'page_cards'))
  if (JSON_OUT) return finish({
    status: 'ok', tool: 'help', data: { version: VERSION, options: GLOBAL, commands: cmd ? [cmd] : CMDS },
    link: `${API}/docs/cli`, next: [{ command: 'roterminal tools --json', tool: 'tools', input: {}, when: 'Check current server tools and permissions' }],
  }, () => {})
  if (cmd) {
    out()
    out(`  ${cmd.what}.`)
    out()
    out(head('Usage'))
    out(`  roterminal ${cmd.use}${cmd.opts.length ? ' [options]' : ''}`)
    if (cmd.opts.length) {
      out()
      out(head('Options'))
      out(cols(cmd.opts, 24))
    }
    out()
    out(head('Examples'))
    for (const e of cmd.eg) out(`  ${c.dim('$')} roterminal ${e}`)
    out()
    out(`  ${c.dim('Learn more:')} ${link(`${API}/docs/cli#${cmd.group.toLowerCase().replace(/ /g, '-')}`)}`)
    out()
    return
  }
  out()
  out(`  ${c.bold('RoTerminal')} ${c.dim(`· live data on every Roblox game · v${VERSION}`)}`)
  out()
  out(head('Usage'))
  out(`  roterminal <command> [options]`)
  out(`  roterminal setup               ${c.dim('Start here: adds RoTerminal to every AI app on this computer')}`)
  for (const g of [...new Set(CMDS.map((x) => x.group))]) {
    out()
    out(head(g))
    out(cols(CMDS.filter((x) => x.group === g).map((x) => [x.use, x.what]), 30))
  }
  out()
  out(head('Options'))
  out(cols(GLOBAL, 30))
  out()
  out(head('Learn more'))
  out(`  roterminal help <command>   ${c.dim('one command’s options and examples')}`)
  out(`  ${link(`${API}/docs/cli`)}`)
  out()
}

// Keep the local command guide fast and offline. Ask the running server for
// schemas, including tools added after this CLI shipped.
async function tools() {
  const name = rest().toLowerCase().replace(/-/g, '_')
  const catalog = await call('/api/agent', null, 'GET')
  if (!Array.isArray(catalog.tools)) return finish(catalog.status === 'error' ? catalog : { status: 'error', reason: 'api_error', message: 'Tool catalog unavailable. Use roterminal help for local commands.', retryable: true }, () => {})
  const found = catalog.tools.find(t => t.name === name)
  if (name && !found) return finish({ status: 'error', reason: 'not_found', message: `No tool called “${name}” on this server.`, retryable: false, next: [{ command: 'roterminal tools', tool: 'tools', input: {}, when: 'List available tools' }] }, () => {})
  const access = t => [t.signed && 'sign-in', t.minimum_plan && `${t.minimum_plan}+`, t.writes && 'write', t.destructive && 'destructive', t.metered === false && 'no daily charge'].filter(Boolean).join(' · ')
  const data = found ?? {
    version: catalog.version, openapi: catalog.openapi, mcp: catalog.mcp,
    tools: catalog.tools.map(({ name, title, signed, writes, destructive, metered, minimum_plan, input }) => ({ name, title, signed, writes, destructive, metered, minimum_plan, required: input?.required ?? [] })),
  }
  finish({ status: 'ok', tool: 'tools', data, link: catalog.docs, next: found ? [] : [{ command: 'roterminal tools game', tool: 'tools', input: { name: 'game' }, when: 'Inspect a tool’s full input schema' }] }, () => {
    if (!found) {
      for (const t of catalog.tools) out(`  ${c.cyan(fit(t.name, 21))} ${t.title}  ${c.dim(access(t))}`)
      return out('\n  Run roterminal tools <name> for its inputs and roterminal call <name> to run it.')
    }
    out(`  ${c.bold(found.title)}  ${c.dim(access(found))}\n  ${found.description}\n`)
    for (const [key, p] of Object.entries(found.input?.properties ?? {})) {
      const arg = '--' + key.replace(/_/g, '-') + (found.input.required?.includes(key) ? ' *' : '')
      out(`  ${c.cyan(fit(arg, 22))} ${[p.enum?.join(', ') ?? p.type, p.description].filter(Boolean).join(' · ')}`)
    }
    out(`\n  ${c.dim('* required')}   roterminal call ${name} --input '<json>'`)
  })
}

// ---------- your day's calls ----------

async function usage() {
  const r = await call('/api/agent/whoami', null, 'GET')
  if (r.status !== 'ok') return finish(r, () => {})
  const data = { signed_in: r.signed_in, plan: r.plan, calls_today: r.calls_today ?? 0, calls_a_day: r.calls_a_day === undefined ? r.lookups_a_day : r.calls_a_day, resets_at: r.resets_at }
  finish({ status: 'ok', tool: 'usage', data, link: `${API}/account/developer`, next: r.signed_in ? [] : [{ command: 'roterminal login', tool: 'login', input: {}, when: 'Sign in (free) for more calls a day' }] }, (d) => {
    const lim = d.calls_a_day
    const p = lim ? Math.min(1, d.calls_today / lim) : 0
    const w = 30
    const full = Math.round(p * w)
    const bar = (p >= 0.8 ? c.yellow : c.blue)('█'.repeat(full)) + c.dim('░'.repeat(w - full))
    out(`  ${c.bold(n(d.calls_today))} ${c.dim(`of ${lim ? n(lim) : 'unlimited'} calls today`)}`)
    out(`  ${bar}`)
    const left = d.resets_at ? Math.max(0, Date.parse(d.resets_at) - Date.now()) : 0
    out(`  ${c.dim(`${d.plan} · resets in ${Math.floor(left / 3600_000)} hr ${Math.round((left % 3600_000) / 60_000)} min`)}`)
    if (!d.signed_in && lim) out(`\n  ${c.dim('Sign in (free) for more:')} roterminal login`)
  })
}

// ---------- the browser ----------

async function openPage() {
  const q = rest()
  let url = API
  if (q) {
    const r = await tool('search', { query: q })
    if (r.status !== 'ok') return finish(r, () => {})
    const g = r.data?.games?.[0]
    if (!g) return finish({ status: 'error', reason: 'not_found', message: `No Roblox game called “${q}” on RoTerminal.`, retryable: false }, () => {})
    url = `${API}/g/${g.id}`
  }
  const opened = open(url)
  finish({ status: 'ok', tool: 'open', data: { url, opened }, link: url, next: [] }, () => out(`  ${opened ? c.green('✓') + ' Opened' : 'Open'} ${link(url)}`))
}

// ---------- tab completion ----------

function completion() {
  const shell = (words[1] ?? '').toLowerCase()
  const names = [...CMDS.map((x) => x.name), 'help'].join(' ')
  const scripts = {
    zsh: `#compdef roterminal rt\n_roterminal() {\n  local -a cmds\n  cmds=(${CMDS.map((x) => `'${x.name}:${x.what.replace(/'/g, '')}'`).join(' ')} 'help:Every command')\n  if (( CURRENT == 2 )); then _describe 'command' cmds; else _arguments '*:: :->args'; fi\n}\ncompdef _roterminal roterminal rt\n`,
    bash: `_roterminal() {\n  local cur=\${COMP_WORDS[COMP_CWORD]}\n  if [ "$COMP_CWORD" -eq 1 ]; then COMPREPLY=( $(compgen -W "${names}" -- "$cur") ); fi\n}\ncomplete -F _roterminal roterminal rt\n`,
    fish: CMDS.map((x) => `complete -c roterminal -n '__fish_use_subcommand' -a ${x.name} -d '${x.what.replace(/'/g, '')}'`).join('\n') + '\n',
  }
  if (!Object.hasOwn(scripts, shell)) throw new Error('Choose roterminal completion zsh, bash or fish.')
  if (flags.json) return finish({ status: 'ok', tool: 'completion', data: { shell, script: scripts[shell] } }, () => {})
  process.stdout.write(scripts[shell])
}

// ---------- a newer version ----------

// Once a day, quietly: is there a newer roterminal? Said after the answer,
// on its own line, only to a person (never in JSON, never in CI).
async function updateNotice() {
  if (JSON_OUT || !TTY || env.CI || env.NO_UPDATE_NOTIFIER) return
  const f = join(DIR, 'update.json')
  const kept = readJSON(f)
  let latest = kept?.latest
  if (!kept || Date.now() - kept.at > 86400_000) {
    try {
      const r = await fetch('https://registry.npmjs.org/roterminal/latest', { signal: AbortSignal.timeout(1500) })
      latest = r.ok ? (await r.json()).version : latest
      saveJSON(f, { at: Date.now(), latest })
    } catch {}
  }
  const newer = (a, b) => {
    const x = String(a).split('.').map(Number)
    const y = String(b).split('.').map(Number)
    for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0)
    return false
  }
  if (latest && newer(latest, VERSION)) process.stderr.write(`  ${c.yellow('●')} ${c.dim(`roterminal ${latest} is out (you have ${VERSION}). Update:`)} npm install --global roterminal@latest\n\n`)
}

// ---------- the front door ----------

async function home() {
  const [r, t] = await Promise.all([tool('roblox', {}), tool('top', { limit: 5 })])
  if (JSON_OUT) {
    const failed = [r, t].find(result => result.status !== 'ok')
    const data = { roblox: r.data ?? null, most_played: t.data ?? null }
    return finish(failed ? { ...failed, tool: 'home', data } : { status: 'ok', tool: 'home', data, link: API, next: [{ command: 'roterminal "<game>"', tool: 'game', input: { game: '<name>' }, when: 'Everything on one game' }, { command: 'roterminal rising', tool: 'rising', input: {}, when: 'What’s climbing' }] }, () => {})
  }
  if (r.status !== 'ok') return finish(r, () => {})
  out()
  out(`  ${c.bold('RoTerminal')}`)
  out()
  drawRoblox(r.data)
  if (t.status === 'ok') {
    out()
    out(`  ${c.dim('Most played now')}`)
    rows(t.data.games, { extra: () => '' })
  } else {
    trouble(t)
    process.exitCode = exitOf(t)
  }
  out()
  out(`  ${c.dim('Try')}   roterminal "grow a garden"`)
  out(`        roterminal rising --week`)
  out(`        roterminal help`)
  out()
}

// ---------- commands ----------

const games = () => {
  // compare "a" "b", compare a vs b, compare a, b
  const joined = words.slice(1).join(' ')
  if (/\s+vs\.?\s+|,/.test(joined)) return joined.split(/\s+vs\.?\s+|,/).map((s) => s.trim()).filter(Boolean)
  return words.slice(1)
}
const rest = () => words.slice(1).join(' ').trim()
const lim = () => (flags.limit ? Number(flags.limit) : undefined)

const COMMANDS = {
  help: async () => help(words[1]?.toLowerCase()),
  tools,
  market_scan: async () => finish(await tool('market_scan', inputFrom()), drawMarket),
  ...Object.fromEntries(CMDS.filter(cmd => cmd.name.startsWith('intel_')).map(({ name }) => [name, async () => finish(await tool(name, inputFrom(undefined, name)), drawAny)])),
  rising: async () => finish(await tool('rising', { range: flags.week || flags.range === '7d' || rest() === 'week' ? '7d' : '24h', genre: flags.genre, limit: lim() }), drawList),
  top: async () => finish(await tool('top', { list: 'most_played', genre: flags.genre || rest() || undefined, limit: lim() }), drawList),
  // [hundred-api 11-28] The RoTerminal 100 (agent.ts hundred): `hundred`, `hundred 2026-11-16`, `hundred --week 2026-11-16`.
  hundred: async () => finish(await tool('hundred', { week: (typeof flags.week === 'string' ? flags.week : rest()) || undefined, limit: lim() ?? 25 }), drawHundred),
  new: async () => finish(await tool('top', { list: 'new', genre: flags.genre || rest() || undefined, limit: lim() }), drawList),
  trends: async () => finish(await tool('trends', { word: rest() || flags.word, limit: lim() }), drawTrends),
  compare: async () => finish(await tool('compare', { games: games() }), drawCompare),
  studio: async () => finish(await tool('studio', rest() ? { game: rest() } : { name: flags.name }), drawStudio),
  days: async () => finish(await tool('days', { game: rest(), days: flags.days ? Number(flags.days) : undefined }), drawDays),
  screen: async () =>
    finish(await tool('screen', { genre: flags.genre, theme: flags.theme || rest() || undefined, sort: flags.sort, min_playing: flags.min_playing, max_playing: flags.max_playing, max_age_days: flags.max_age ?? flags.max_age_days, min_change_24h: flags.min_change_24h, min_change_7d: flags.min_change_7d, min_like_pct: flags.min_likes ?? flags.min_like_pct, limit: lim() }), drawList),
  search: async () => finish(await tool('search', { query: rest() }), drawList),
  roblox: async () => finish(await tool('roblox', {}), drawRoblox),
  genres: async () => finish(await tool('genres', {}), drawGenres),
  charts: async () => finish(await tool('charts', { chart: rest() || flags.chart || undefined, game: flags.game || undefined, country: flags.country || undefined, device: flags.device || undefined, genre: flags.genre || undefined, limit: lim() }), drawCharts),
  updates: async () => finish(await tool('updates', { game: rest(), limit: lim() }), drawUpdates),
  me: async () => finish(await tool('me', {}), drawMe),
  // RoBot's own tools, outside (agent.ts [tool-parity 10-30]).
  find: async () => finish(await tool('find', inputFrom('query')), drawAny),
  person: async () => finish(await tool('person', inputFrom('person')), drawAny),
  dossier: async () => finish(await tool('dossier', inputFrom('name')), drawAny),
  game_build: async () => finish(await tool('game_build', inputFrom('game')), (d) => out(d.brief)),
  series: async () => finish(await tool('series', { ...inputFrom(), ...(words.length > 1 && !flags.games ? { games: games() } : {}) }), drawAny),
  page_cards: async () => finish(await tool('page_cards', inputFrom('page')), drawAny),
  cards: async () => finish(await tool('page_cards', inputFrom('page')), drawAny),
  how_roblox: async () => finish(await tool('how_roblox', inputFrom('q')), drawAny),
  page: async () => finish(await tool('page', inputFrom('path')), drawAny),
  posts: async () => finish(await tool('posts', inputFrom('q')), drawAny),
  my_games: async () => finish(await tool('my_games', {}), drawAny),
  my_game_numbers: async () => finish(await tool('my_game_numbers', inputFrom('game')), drawAny),
  my_game_days: async () => finish(await tool('my_game_days', inputFrom('game')), drawAny),
  my_game_sources: async () => finish(await tool('my_game_sources', inputFrom('game')), drawAny),
  my_update_grades: async () => finish(await tool('my_update_grades', inputFrom('game')), drawAny),
  // [directory 11-25] Reading Saved, routines and follows has its own tool (agent.ts saved,
  // routines, following); track list, routine list and follow --action list still work.
  saved: async () => {
    const i = inputFrom()
    if (words.length > 1 && !i.ids) i.ids = words.slice(1)
    finish(await tool('saved', i), drawAny)
  },
  routines: async () => finish(await tool('routines', {}), drawAny),
  following: async () => finish(await tool('following', {}), drawAny),
  track: async () => finish(await tool('track', trackInput()), drawAny),
  routine: async () => finish(await tool('routine', routineInput()), drawAny),
  // [agent-parity 11-25] Your alerts, following, connecting your games (agent.ts).
  alerts: async () => finish(await tool('alerts', inputFrom()), drawAny),
  follow: async () => finish(await tool('follow', inputFrom('target')), drawAny),
  unfollow: async () => finish(await tool('follow', { ...inputFrom('target'), action: 'unfollow' }), drawAny),
  connect_game: async () => finish(await tool('connect_game', inputFrom('game')), drawAny),
  draft: async () => finish(await tool('draft', inputFrom()), (d) => {
    out(`  ${c.yellow('Review required')}  ${c.dim('Nothing has been posted, listed or sent.')}`)
    if (d.draft) drawDraft(d.draft)
  }),
  draft_status: async () => finish(await tool('draft_status', inputFrom('id')), drawDraft),
  plans: async () => finish(await tool('plans', {}), drawPlans),
  upgrade: async () => finish(await tool('upgrade', inputFrom()), drawAny),
  // Any tool by its name, its input from flags (or --input '{json}').
  call: async () => {
    const name = String(words[1] ?? '').toLowerCase().replace(/-/g, '_')
    // The tool endpoint also hosts account operations. Those have their
    // own commands to protect the pairing secret and confirm disconnection.
    if (!/^[a-z_]+$/.test(name) || ['login', 'unlink', 'link', 'pair', 'keys', 'stats', 'whoami', 'usage'].includes(name)) throw new Error('Choose a tool from roterminal tools. For account commands, see roterminal help.')
    if (words.length > 2) throw new Error('Pass tool inputs as named flags or --input with a JSON object.')
    finish(await tool(name, inputFrom(undefined, name)), drawAny)
  },
  game: async () => finish(await tool('game', { game: rest() }), drawGame),
  watch: async () => watch(rest()),
  live: async () => watch(rest()),
  login,
  logout,
  access: async () => finish(await tool('access', {}), (d) => {
    const permission = d.signed_in ? d.can_write ? 'Read and write' : 'Read only' : 'Signed out'
    out(`  ${c.bold(permission)}  ${c.dim(d.plan ?? '')}`)
    if (d.calls_remaining != null) out(`  ${n(d.calls_remaining)} of ${n(d.calls_a_day)} calls left across MCP, API and CLI`)
    if (d.resets_at && d.calls_a_day != null) out(`  ${c.dim('Resets ' + new Date(d.resets_at).toLocaleString())}`)
    if (!d.signed_in) out(`\n  ${c.dim('For your own games')}  roterminal login`)
  }),
  whoami: async () => {
    const r = await call('/api/agent/whoami', null, 'GET')
    finish(r.status ? r : { status: 'ok', data: r }, () => out(r.signed_in ? `  Signed in as ${c.bold(`@${r.user.username}`)} ${c.dim(`· ${r.plan} · ${n(r.calls_today ?? 0)} of ${n(r.lookups_a_day)} calls today`)}` : `  Not signed in ${c.dim(`· ${n(r.calls_today ?? 0)} of ${n(r.lookups_a_day)} calls today`)} · roterminal login`))
  },
  usage,
  open: openPage,
  docs: async () => {
    const url = `${API}/docs`
    const opened = open(url)
    finish({ status: 'ok', tool: 'docs', data: { url, opened }, link: url, next: [] }, () => out(`  ${opened ? c.green('✓') + ' Opened' : 'Open'} ${link(url)}`))
  },
  completion: async () => completion(),
  init,
  setup,
  connect,
  mcp: async () => mcp(),
}

async function main() {
  if (flags.version) return out(flags.json ? JSON.stringify({ status: 'ok', tool: 'version', data: { version: VERSION } }) : VERSION)
  // roterminal --help, or roterminal <command> --help
  if (flags.help) return help(words[0]?.toLowerCase())
  if (!words.length) return home()
  const name = words[0].toLowerCase().replace(/-/g, '_')
  if (Object.hasOwn(COMMANDS, name)) return COMMANDS[name]()
  // A typed tool invocation must never silently become a game search.
  if (flags.input !== undefined || (/^[a-z]+(_[a-z]+)+$/.test(name) && Object.keys(flags).some(k => !['json', 'pretty', 'no_color'].includes(k)))) {
    throw new Error(`Use roterminal tools ${name} to check the live schema, then roterminal call ${name} with named flags or --input.`)
  }
  // Anything else is a game: roterminal grow a garden
  words.unshift('game')
  return COMMANDS.game()
}

main()
  .then(() => (words[0] === 'completion' || words[0] === 'watch' || words[0] === 'live' ? null : updateNotice()))
  .catch((e) => {
  if (JSON_OUT) out(JSON.stringify({ status: 'error', reason: 'cli_error', message: String(e?.message ?? e), retryable: false }))
  else out(`\n  ${c.red('●')} ${e?.message ?? e}\n`)
  process.exitCode = 1
})
