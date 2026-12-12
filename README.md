<p align="center"><img src="icon.png" width="96" height="96" alt="RoTerminal"></p>

# RoTerminal for AI

Live data on every Roblox game, inside your AI. Players right now, each game's history, the games climbing fastest, Roblox's charts, what developers are making, genres and studios. From [roterminal.co](https://roterminal.co).

Ask things like:

- What Roblox games are trending right now?
- What Roblox game should I build next?
- How is Grow a Garden doing, and who are its rivals?
- Is horror taking off?

Free to start, no account needed.

## The fastest way

Paste this into Claude Code, Codex or Cursor:

```
Run npx roterminal. What Roblox games are trending right now?
```

## Get started

- Preview supported apps with `npx -y roterminal setup --dry-run`. Run `npx -y roterminal setup` to connect them.
- In Claude and ChatGPT, a game, a list or players over time show as RoTerminal's own card in the chat.
- Signed in, your AI can read your alerts, follow games and studios, and draft a post, listing or offer that you finish in RoTerminal.
- Webhooks send your alerts to your own server or a Discord channel: Settings → Developer → Webhooks on roterminal.co.
- Plugins for Cursor and Antigravity.

## Install it

| Where | How |
|---|---|
| **Supported desktop apps** | `npx -y roterminal setup` |
| **Claude Code** (plugin: skill + connector) | `/plugin marketplace add elijahmadonia/roterminal-ai` then `/plugin install roterminal@roterminal` |
| **Claude** (web, desktop, phone) | Customize → Connectors → Add custom connector → `https://roterminal.co/mcp`, and pick "Sign in when needed" |
| **Any coding agent** (skill) | `npx skills add elijahmadonia/roterminal-ai` |
| **Claude Code** (connector only) | `claude mcp add --transport http roterminal https://roterminal.co/mcp` |
| **Codex** | `codex mcp add roterminal --url https://roterminal.co/mcp` |
| **Cursor** | [Add to Cursor](https://roterminal.co/add-to-cursor) |
| **Gemini CLI** | `gemini extensions install https://github.com/elijahmadonia/roterminal-ai` |
| **Your terminal** | `npx roterminal "grow a garden"` |

## What's in here

- `skills/roterminal/SKILL.md`: tells your agent when and how to use RoTerminal. It uses the connector's tools when they're there, and the `roterminal` command only when they aren't.
- `.mcp.json`: the connector, `https://roterminal.co/mcp` (remote MCP, OAuth for personal tools and authorized game analytics).
- `.claude-plugin/`: the Claude Code plugin and its marketplace.
- `.cursor-plugin/`: the Cursor plugin.
- `.antigravity-plugin/`, `mcp_config.json`: the Antigravity plugin.
- `gemini-extension.json`, `GEMINI.md`: the Gemini CLI extension.
- `server.json`: the official MCP Registry listing.
- `cli/`: the source of the `roterminal` command on npm.

[Explore the commands, tools and reply formats](https://roterminal.co/agents.md)

## Access

The connector sends tool arguments to roterminal.co. Use read-only access for research. Check `access` for sign-in, write scope and remaining daily calls. Use `my_games` to confirm roles. Keep API keys out of prompts. Drafts stay pending until you review them in RoTerminal. Only share game code with your explicit approval.

Public research works without an account. Authorized analytics for your own games are free. On other games, Free includes up to 30 days of player history and the latest update. See [current limits](https://roterminal.co/docs/rate-limits).

## Try it

Ask for a comparison with a specific time range, a chart breakdown by country or a first playtest for an original game idea. Pass a full RoTerminal build link to keep its selected parts and project.

Run `npx -y roterminal --version` to check your client. With CLI 0.8.0, `npx -y roterminal tools --json` lists current tools and `npx -y roterminal access --json` checks your connection without using a daily call.

[Download the CLI, JavaScript SDK and Python package](https://github.com/elijahmadonia/roterminal-ai/releases/tag/v0.2.1) or follow the [setup guide](https://roterminal.co/docs/agents).

## Privacy

[See what RoTerminal keeps when an AI app is connected](https://roterminal.co/privacy).

RoTerminal isn't affiliated with Roblox Corporation.
