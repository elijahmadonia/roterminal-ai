# RoTerminal for Claude

Live data on every Roblox game, inside Claude. Players right now, each game's history, the games climbing fastest, Roblox's charts in 60 countries, what developers are making, genres and studios. From [roterminal.co](https://roterminal.co).

Ask things like:

- What Roblox games are trending right now?
- What Roblox game should I build next?
- How is Grow a Garden doing, and who are its rivals?
- Is horror taking off?

Free to start, no account needed. Sign in to RoTerminal to bring in your own games: once you connect them on Roblox's own screen, Claude can read their numbers from Roblox's analytics.

## What's included

- **RoTerminal connector:** connects to RoTerminal's remote data service (`https://roterminal.co/mcp`) with OAuth sign-in for personal tools and authorized game analytics.
- **RoTerminal research skill:** guides Claude on choosing the right RoTerminal tool and citing links and time ranges clearly.
- **Roblox game analytics skill:** shows how to instrument Roblox's own `AnalyticsService` events (funnels, economy, custom events) so you can inspect player behavior.

## Access

The connector sends tool arguments to roterminal.co. Use read-only access for research. Check `access` for sign-in status, write scope and remaining daily calls. Use `my_games` to confirm roles. Drafts stay pending until you review them in RoTerminal. Only share game code with your explicit approval.

Public research works without an account. Authorized analytics for your own games are free. Free includes full player history and 7 days of updates. Visible active listings include full public research. See [current limits](https://roterminal.co/docs/rate-limits).

## Privacy and support

- Privacy policy: [roterminal.co/privacy](https://roterminal.co/privacy)
- Help and setup guide: [roterminal.co/help/claude-and-chatgpt](https://roterminal.co/help/claude-and-chatgpt)
- Support: support@roterminal.co

RoTerminal isn't affiliated with Roblox Corporation.
