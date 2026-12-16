---
name: game-analytics
description: Instrument Roblox AnalyticsService events (onboarding funnels, economy flows, custom events) so you and RoTerminal can track player behavior inside your game.
---

# See inside the game

Most Roblox games send nothing about what happens inside them, so every answer stops at players, playtime, and Robux. Roblox's `AnalyticsService` fixes that with no outside service: the events stay in Roblox's analytics, the owner sees them in Creator Hub, and RoTerminal reads them through the owner's connection (`my_game_numbers` part `inside`). No player IDs ever leave Roblox.

**Start from the question.** Ask the owner what they most need to know about this game: usually where new players leave, whether the core loop gets repeated, and whether the economy inflates. Each event should answer one of those. Read the game's code first (with Roblox Studio's own MCP server, if connected) and find where each moment already happens.

**Onboarding, first.** One funnel of the first few minutes, steps in order, each logged right after the player completes it, once per player: `AnalyticsService:LogOnboardingFunnelStepEvent(player, step, "Step name")`. Steps start at 1 and follow the real path: joined, first action of the core loop, first reward, first upgrade or purchase screen. Six to ten steps.

**Loops that repeat.** A shop, a round, an upgrade path: `AnalyticsService:LogFunnelStepEvent(player, "Shop", funnelSessionId, step, "Step name")`, with `HttpService:GenerateGUID()` as the session ID for each run (or `<playerId>-<itemId>` for an upgrade path).

**The economy.** Every currency in and out, from the server, after the balance changes: `AnalyticsService:LogEconomyEvent(player, Enum.AnalyticsEconomyFlowType.Source or .Sink, "Coins", amount, balanceAfter, Enum.AnalyticsEconomyTransactionType.Gameplay.Name, "ItemSku")`. Amounts are always positive. Use the transaction types that fit (`Gameplay`, `Shop`, `IAP`, `TimedReward`, `Onboarding`, `ContextualPurchase`) and an item SKU for anything bought, so the owner can see what players spend on.

**Moments that matter.** `AnalyticsService:LogCustomEvent(player, "RebirthDone")`, or with a value (`"RoundLength", seconds`). Rebirths, deaths by cause, a boss beaten, a trade, a pet hatched. Batch noisy events as a value rather than one event each.

**Roblox's limits.** 10 funnels, 100 steps per funnel, 100 custom event names, 10 currencies, 3 custom fields (put variants like class or level in a custom field, not in the name), and `120 + 20 × players` events per minute for the whole game. Progression events (`LogProgressionEvent`) don't reach apps: use a funnel or custom event instead. Server scripts only.

**Ship it.** Publishing is always the owner's call. Verify events arrive with Creator Hub's View Events tool; Roblox's charts take about a day. Then read `my_game_numbers` part `inside` again: RoTerminal has them as soon as Roblox does.

**Names are forever.** Use clear names now (`"TutorialDone"`, not `"evt3"`): they appear to the owner, in Creator Hub, and in RoTerminal. Write down what was added and why so the next session knows.
