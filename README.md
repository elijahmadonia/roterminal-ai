<p align="center"><img src="icon.png" width="96" height="96" alt="RoTerminal"></p>

# RoTerminal for AI

Live data on every Roblox game, inside your AI. Players right now, each game's history, the games climbing fastest, Roblox's charts, what developers are making, genres and studios. From [roterminal.co](https://roterminal.co).

Ask things like:

- What Roblox games are trending right now?
- What Roblox game should I build next?
- How is Grow a Garden doing, and who are its rivals?
- Is horror taking off?

Free to start, no account needed.

## Connect your assistant

Add `https://roterminal.co/mcp` as a remote MCP server. Public research works without signing in. Try asking “Which Roblox games gained the most players in the past 24 hours? Show the numbers and link to each game.”

## Try the CLI

With Node.js 18 or later, run the current CLI directly from RoTerminal. These commands check your access, inspect a tool and preview setup. They leave your assistant settings unchanged.

```sh
npx --yes https://roterminal.co/roterminal.tgz access --json
npx --yes https://roterminal.co/roterminal.tgz tools game_build --json
npx --yes https://roterminal.co/roterminal.tgz setup --dry-run
```

Review the preview before running `npx --yes https://roterminal.co/roterminal.tgz setup`. Setup can update your detected apps, install skills and start sign-in.

## Install it

| Where | How |
|---|---|
| **Supported desktop apps** | [Preview setup](#try-the-cli) before connecting |
| **Claude Code** (plugin: skill + connector) | `/plugin marketplace add elijahmadonia/roterminal-ai` then `/plugin install roterminal@roterminal` |
| **Claude** (web, desktop, phone) | Customize → Connectors → Add custom connector → `https://roterminal.co/mcp`, and pick "Sign in when needed" |
| **Any coding agent** (skill) | `npx skills add elijahmadonia/roterminal-ai` |
| **Claude Code** (connector only) | `claude mcp add --transport http roterminal https://roterminal.co/mcp` |
| **Codex** | `codex mcp add roterminal --url https://roterminal.co/mcp` |
| **Cursor** | [Add to Cursor](https://roterminal.co/add-to-cursor) |
| **Gemini CLI** | `gemini extensions install https://github.com/elijahmadonia/roterminal-ai` |
| **Your terminal** | `npx --yes https://roterminal.co/roterminal.tgz game "Grow a Garden"` |

## What's in here

- `skills/roterminal/SKILL.md`: tells your agent when and how to use RoTerminal. It uses the connector's tools when they're there, and the `roterminal` command only when they aren't.
- `.mcp.json`: the connector, `https://roterminal.co/mcp` (remote MCP, OAuth for personal tools and authorized game analytics).
- `.claude-plugin/`: the Claude Code plugin and its marketplace.
- `.cursor-plugin/`: the Cursor plugin.
- `.antigravity-plugin/`, `mcp_config.json`: the Antigravity plugin.
- `gemini-extension.json`, `GEMINI.md`: the Gemini CLI extension.
- `server.json`: the official MCP Registry listing.
- `cli/`: the CLI source. The [release package](https://github.com/elijahmadonia/roterminal-ai/releases/tag/v0.2.2) also includes the JavaScript SDK and TypeScript declarations.

[Explore the commands, tools and reply formats](https://roterminal.co/agents.md)

## Access

The connector sends tool arguments to roterminal.co. Use read-only access for research. Check `access` for sign-in, write scope and remaining daily calls. Use `my_games` to confirm roles. Keep API keys out of prompts. Drafts stay pending until you review them in RoTerminal. Only share game code with your explicit approval.

Public research works without an account. Authorized analytics for your own games are free. On other games, Free includes up to 30 days of player history and the latest update. See [current limits](https://roterminal.co/docs/rate-limits).

## Try it

Ask for a comparison with a specific time range, a chart breakdown by country or a first playtest for an original game idea. Pass a full RoTerminal build link to keep its selected parts and project.

Check the current CLI with `npx --yes https://roterminal.co/roterminal.tgz --version`. To use a specific version, [download CLI and JavaScript 0.8.1 or Python 0.5.0](https://github.com/elijahmadonia/roterminal-ai/releases/tag/v0.2.2). The release includes installation commands and SHA-256 checksums.

[Read the connection guide](https://roterminal.co/docs/agents).

## Privacy

[See what RoTerminal keeps when an AI app is connected](https://roterminal.co/privacy).

RoTerminal isn't affiliated with Roblox Corporation.
