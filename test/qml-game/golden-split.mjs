// Written by `UPDATE_GOLDEN=1 node --test test/game-split.test.mjs`.
// (level key, simHash) of qmlScript() after N steps on the lazy world over the embedded starter split;
// the bundled pack B gives the same sequence (game-split.test.mjs, test 1).
export const SPLIT_GOLDEN = {
  "script": "showcase@0",
  "checkpoints": [
    {
      "step": 0,
      "hash": "swamp-1 9ae72f07"
    },
    {
      "step": 1,
      "hash": "swamp-1 90b8864e"
    },
    {
      "step": 60,
      "hash": "swamp-1 8f1547f8"
    },
    {
      "step": 300,
      "hash": "swamp-1 6d2cd82f"
    },
    {
      "step": 600,
      "hash": "lab-1 35524397"
    },
    {
      "step": 900,
      "hash": "lab-1 7c71c775"
    },
    {
      "step": 1200,
      "hash": "lab-1 a777cce2"
    },
    {
      "step": 1806,
      "hash": "sewers-1 92fb8ed8"
    }
  ],
  "exits": 2,
  "key": "sewers-1",
  "status": 1,
  "score": 940
}
