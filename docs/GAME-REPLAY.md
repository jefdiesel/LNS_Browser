# Game replays and the Finisher claim (Names Browser game player), v1

For the Finisher NFT: the player records every engine step of a run, shows a finish screen when the whole game is won,
and hands the run to an app that stores it and claims (the Pioneers app). The Browser itself stores nothing and has no
wallet code. The referee replays the run with its own engine and never trusts the numbers the player shows.

## 1. Replay format `lns-game-replay/1`

UTF-8 JSON, one object:

```json
{
  "format": "lns-game-replay/1",
  "game_id": "fe1ceb2d5b6231c208f69ac7aabaf102",
  "game_sha256": "<64 hex: sha256 of the game.hpk bytes the run used>",
  "root": "<CID of the lns-links/1 root list the game was opened from>",
  "name": "gauntletrun",
  "look": 3,
  "engine": "lns-sim/2",
  "browser": "0.7.2",
  "rate": 60,
  "start": "<level key the run began in: the game's own start level>",
  "steps": 15234,
  "runs": [[2, 40], [6, 12], [0, 3]],
  "end": { "status": "WON", "key": "<level key of the last level>", "score": 1120, "coins": 87, "lives": 4, "hash": "<worldHashText()>" }
}
```

- `game_id`: the game file's id (v3 split games; the `game:<id>` pick key without the prefix). v1 claims only v3 games.
- `root`: the root list pinned when the game opened. Level and art files are resolved from it, so the run is bound to exact bytes.
- `name`: the LNS name if the game was opened by name, else `""`. Informational.
- `look`: the character index picked last. Art only; it does not change play.
- `engine`: the version of the game rules the run was played on (`RULES` in sim.mjs). It changes whenever sim.mjs's
  behaviour changes (a test pins sim.mjs's SHA-256 to it), so a referee refuses a run recorded on rules it doesn't
  have instead of misjudging it. Rules so far:
  - `lns-sim/1`: the first rules (Browser 0.6.0 to 0.6.3).
  - `lns-sim/2` (Browser 0.6.4): lifts, platforms moving up and down, hold their rider and catch a player falling onto
    them. Rules 1 dropped a rider within a few frames on a lift whose top sits between pixels. A level whose platforms
    all move sideways plays exactly the same under both.
  A referee replays a run under the rules it names, and keeps every older rules version for runs recorded under it.
  The Browser plays and records new runs on the newest rules.
- `browser`: the Names Browser version that recorded the run. Informational, for debugging.
- `rate`: engine steps per second (60). Time = `steps / rate`.
- `start`: the key of the level the run began in. Always the game's own start level (its level 0, e.g. a hub), never
  a fixed key: a run starts there when the game opens, after `restart()`, or after "start over" from game over.
- `runs`: run-length list of `[input, count]`, `count >= 1`, the counts sum to `steps`. `input` is one step's input:
  - bits 0–7: the engine input byte (`1` left, `2` right, `4` jump; the rest as sim.mjs defines);
  - `256` retry: spend a life before this step (the player's automatic retry after DEAD / TIME UP is recorded as this
    marker on the step where it happened, so a replay needs no timer of its own);
  - `512` continue in this level, `1024` start over from level 1: only at game over, before this step.
- `end`: what the player saw when it stopped recording. The referee may compare it, never trusts it.

**Replaying** (the definition): start the game at its own start level (check it is `start`); for each step, in order, apply the markers exactly as
GamePlayer `stepWith()` does (512, then 1024, then 256), then `worldStep(levels, w, input & 255)` — or, for a split
game, the split-game step over the same files. No automatic retry, no clock, no rendering. A step the player could not
take (a level still loading) is never recorded, so every recorded step is a real engine step.

## 2. When the player offers a claim

- The game is a v3 split game with a game id, opened from a root list.
- The run ends in the engine's `WON` status, however the level's objective is met: a goal tile, or an objective such as
  "collect every chip within 160 s". An exit to another level is a crossing, not a win. The run started at the game's
  own start level in this sitting. Pausing is fine (paused frames are not steps).
- The replay JSON is at most 256 KiB. A longer run is not sent: the screen says "Run too long to claim".
  Inside Basecamp the limit is lower: Basecamp hands at most 65,536 characters of one string to another app, so the
  Browser sends a replay of at most 65,536 bytes (a 10-level world is expected at 10–30 KB).
- The finish screen shows: time (m:ss.cc from steps / 60), chips, score, lives, and a **Claim your Finisher NFT**
  button. The button turns to "Opening Logos Pioneers…" and disables at once, then shows the plain result
  ("Sent to Logos Pioneers" / the reason it failed). A failed claim (no Logos Pioneers yet, a cancel, a refusal) can be tried again; once one is sent, the run is done.

## 3. The handoff intent `lez.game.finish` v1

Provided by the claiming app (Logos Pioneers), `"handoff": true`. The Browser calls it with string params (Basecamp
refuses integers from QML):

| param | type | required | value |
| --- | --- | --- | --- |
| `version` | string | yes | `"1"` |
| `game_root` | string | yes | root list CID |
| `game_id` | string | yes | 32 hex |
| `name` | string | no | LNS name or `""` |
| `title` | string | no | the game's title |
| `replay` | string | yes | the `lns-game-replay/1` JSON text |

The provider stores the replay (ChunkTech), picks the player's account (main account pre-ticked), and submits
`{game root, game id, replay CID, player account}` to the referee, all under one Names approval. Result object:
`{ "ok": true|false, "message": "<plain text for the person>", "replay_cid": "<cid or empty>" }`. The Browser shows
`message` under the button. If no app provides the intent, the Browser says "To claim, install or update Logos Pioneers (0.7.2 or later)".

Size: about 8–10 bytes of JSON per run of equal inputs; a 10-level world is expected at 10–30 KB.
