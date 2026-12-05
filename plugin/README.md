# RoTerminal for Claude

Live data on every Roblox game, inside Claude. Players right now, each game's history, the games climbing fastest, Roblox's charts in 60 countries, what developers are making, genres and studios. From [roterminal.co](https://roterminal.co).

Ask things like:

- What Roblox games are trending right now?
- What Roblox game should I build next?
- How is Grow a Garden doing, and who are its rivals?
- Is horror taking off?

Free to start, no account needed. Sign in to RoTerminal to bring in your own games: once you connect them on Roblox's own screen, Claude can read their numbers from Roblox's analytics.

## What's in this plugin

- `.mcp.json`: RoTerminal's connector, `https://roterminal.co/mcp` (remote MCP; OAuth sign-in only when you ask about your own games).
- `skills/roterminal/SKILL.md`: tells Claude when and how to use RoTerminal. It uses the connector's tools when they're there, and the `roterminal` command from npm only when they aren't.
- `skills/game-analytics/SKILL.md`: how to read a Roblox game's analytics events (funnels, economy, custom events).

Every tool and reply format: [roterminal.co/agents.md](https://roterminal.co/agents.md)

## What it sends

The connector and the skills talk only to roterminal.co. The skill can run the `roterminal` command from npm, which sends your question to roterminal.co and nothing else. RoTerminal never writes anything to Roblox, never asks for your Roblox password, and never posts, lists or buys anything for you.

## Limits

Without an account an address gets 50 calls a day. Signing in (free) gives 100, and paid plans more. Every answer links back to its page on roterminal.co.

## Privacy

What RoTerminal keeps, including when an AI app is connected: [roterminal.co/privacy](https://roterminal.co/privacy)

Support: support@roterminal.co

RoTerminal isn't affiliated with Roblox Corporation.
