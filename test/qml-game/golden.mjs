// Written by `UPDATE_GOLDEN=1 node --test test/game.test.mjs`.
// World hashes ("<level> <hash>") of qmlScript() after N steps; sim.ts and hsim.h agree (game.test.mjs).
export const GOLDEN = {
  "script": "showcase@0",
  "steps": 1806,
  "checkpoints": [
    {
      "step": 0,
      "hash": "0 e3e0d3da"
    },
    {
      "step": 1,
      "hash": "0 eac1a8a1"
    },
    {
      "step": 60,
      "hash": "0 8754c29c"
    },
    {
      "step": 300,
      "hash": "0 5138c4e5"
    },
    {
      "step": 600,
      "hash": "1 e13d084e"
    },
    {
      "step": 900,
      "hash": "1 8761e437"
    },
    {
      "step": 1200,
      "hash": "1 2a37bbfa"
    },
    {
      "step": 1806,
      "hash": "2 e565194e"
    }
  ],
  "exits": 2,
  "level": 2,
  "status": 1,
  "score": 940
}
