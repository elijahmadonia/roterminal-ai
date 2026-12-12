# RoTerminal for Claude

Live data on every Roblox game, inside Claude. Players right now, each game's history, the games climbing fastest, Roblox's charts in 60 countries, what developers are making, genres and studios. From [roterminal.co](https://roterminal.co).

Ask things like:

- What Roblox games are trending right now?
- What Roblox game should I build next?
- How is Grow a Garden doing, and who are its rivals?
- Is horror taking off?

Free to start, no account needed. Sign in to RoTerminal to bring in your own games: once you connect them on Roblox's own screen, Claude can read their numbers from Roblox's analytics.

## What's in this plugin

- `.mcp.json`: RoTerminal's connector, `https://roterminal.co/mcp` (remote MCP; OAuth for personal tools and authorized game analytics).
- `skills/roterminal/SKILL.md`: tells Claude when and how to use RoTerminal. It uses the connector's tools when they're there, and the `roterminal` command from npm only when they aren't.
- `skills/game-analytics/SKILL.md`: how to read a Roblox game's analytics events (funnels, economy, custom events).

[Explore the tools and reply formats](https://roterminal.co/agents.md)

## Access

The connector sends tool arguments to roterminal.co. Use read-only access for research. Check `access` for sign-in, write scope and remaining daily calls. Use `my_games` to confirm roles. Keep API keys out of prompts. Drafts stay pending until you review them in RoTerminal. Only share game code with your explicit approval.

Public research works without an account. Authorized analytics for your own games are free. On other games, Free includes up to 30 days of player history and the latest update. See [current limits](https://roterminal.co/docs/rate-limits).

## Try it

Ask for a comparison with a specific time range, a chart breakdown by country or a first playtest for an original game idea. Pass a full RoTerminal build link to keep its selected parts and project.

Run `npx -y roterminal --version` to check your client. With CLI 0.8.0, `npx -y roterminal tools --json` lists current tools and `npx -y roterminal access --json` checks your connection without using a daily call.

[Download the CLI, JavaScript SDK and Python package](https://github.com/elijahmadonia/roterminal-ai/releases/tag/v0.2.1) or follow the [setup guide](https://roterminal.co/docs/agents).

## Privacy

[See what RoTerminal keeps when an AI app is connected](https://roterminal.co/privacy).

Support: support@roterminal.co

RoTerminal isn't affiliated with Roblox Corporation.
