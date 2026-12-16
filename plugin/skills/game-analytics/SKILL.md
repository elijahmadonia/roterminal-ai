---
name: game-analytics
description: Instrument Roblox AnalyticsService events (onboarding funnels, economy flows, custom events) so you and RoTerminal can track player behavior inside your game.
---

# See inside the game

Most Roblox games send nothing about what happens inside them, so every answer stops at players, playtime, and Robux. Roblox's AnalyticsService fixes that with no outside service: the events stay in Roblox's analytics, the owner sees them in Creator Hub, and RoTerminal reads them through the owner's connection (`my_game_numbers` part `inside`). No player IDs ever leave Roblox.

**Start from the question.** Ask the owner what they most need to know about this game: usually where new players leave, whether the core loop gets repeated, and whether the economy inflates. Each event should answer one of those. Read the game's code first (with Roblox Studio's own MCP server, if connected) and find where each moment already happens.

**Onboarding, first.** Log one funnel for the first few minutes with steps in order, recorded right after the player completes each step once per player using `LogOnboardingFunnelStepEvent` (player, step number starting at 1, and step name). Follow the real path: joined, first action of the core loop, first reward, first upgrade or purchase screen. Keep it to six to ten steps.

**Loops that repeat.** For a shop, a round, or an upgrade path, use `LogFunnelStepEvent` (player, funnel name, session GUID, step number, and step name) with a unique session ID generated per run (or a player-plus-item key for an upgrade path).

**The economy.** Log every currency change from the server after the balance updates using `LogEconomyEvent` (player, Source or Sink flow type, currency name, positive amount, balance after, transaction type such as Gameplay, Shop, IAP, TimedReward, Onboarding, or ContextualPurchase, and an item SKU for anything purchased) so the owner can see what players spend on.

**Moments that matter.** Use `LogCustomEvent` for key milestones like rebirths, boss defeats, trades, or hatched pets, optionally with a numeric value such as round length in seconds. Batch noisy events as a numeric value rather than firing one event per tick.

**Roblox's limits.** Up to 10 funnels, 100 steps per funnel, 100 custom event names, 10 currencies, 3 custom fields (put variants like class or level in a custom field, not in the name), and `120 + 20 × players` events per minute for the whole game. Avoid progression events because they do not surface to connected apps; use funnels or custom events instead. Fire all events from server scripts only.

**Ship it.** Publishing is always the owner's call. Verify events arrive with Creator Hub's View Events tool; Roblox's charts take about a day. Then read `my_game_numbers` part `inside` again: RoTerminal has them as soon as Roblox does.

**Names are forever.** Use clear names now (like "TutorialDone", not "evt3"): they appear to the owner, in Creator Hub, and in RoTerminal. Write down what was added and why so the next session knows.
