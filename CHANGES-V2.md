# LNS Browser: reading lez-chunk format 2 (branch `chunk-v2-read`)

Spec: `~/logos/zone-study/chunk-v2/SPEC.md` (Version 2). Reference: `chunk-v2/core/src/lib.rs`.
No version bump, no lgx. Base: browser 0.5.6 / core 0.4.4 @ 9834594.

## What changed

- `basecamp-module/rust-lib/src/lez_chunk.rs`
  - Manifest v2 decode: after `piece_txs`, `encoding: u8` and `original_size: u64`. Any other
    version decodes with the v1 layout and is refused. Encodings other than 0 or 1 are refused.
  - Pieces up to 458,752 bytes in v2. A v1 manifest still allows only 65,536.
    `MAX_INSTRUCTION_BYTES` went from 256 KiB to 512 KiB so a full-size piece gets through the decoder.
  - encoding 1: every piece and the Merkle root are checked over the STORED bytes first. Then
    zstd is decompressed with a hard cap of `original_size`. It stops one byte past the cap and
    refuses, and nothing is allocated from `original_size`. Then the length must equal
    `original_size` and the SHA-256 must equal `file_sha256`.
  - The 8 MiB browser limit and `max_bytes` now apply to both the stored size and `original_size`.
    Both are checked before any piece is fetched.
  - Program ids are a list. The manifest may be sent to any listed program. Every piece must go to
    the same program as the manifest (SPEC "Reading" step 2), and that program is reported as `program_id`.
    `LezTxFetcher::fetch_tx_instruction` now takes the accepted list and returns the program called.
  - The media size probe returns `original_size`.
- `src/cache.rs`: the disk cache stores the verified STORED bytes as `lezchunk-<root>.bin`, the same
  file name as before, so existing v1 cache files stay valid. A read re-checks the length and the
  Merkle root. `lez_chunk` then decodes and checks the length and SHA-256, exactly as for a fresh fetch.
- `src/lib.rs`
  - `LezSource.program_ids`; `active_lez_chunk_target` returns the profile's list, or the LNS
    `chunk.program` override as a list of one.
  - Page info (`lez_chunk` JSON) has `size` = file size, plus `stored_size`, `version` and `encoding`.
- Network constants: `programs.lez_chunk` is now a LIST in `networks/lez-testnet.json` and its byte-identical
  copy `basecamp-module/rust-lib/networks/lez-testnet.json`. Both programs are accepted:
  - `G6P3usoP91WiTi8ZnvtMLfPgayK5z8wCtoXqC4uJmCHE` (format 1);
  - `Gh1qTEPBjXcSTrWFuyG5vH3WqtKYesMCHoALGCjKCRVb` (format 2 lean program, deployed on the
    LEZ testnet 2026-12-07, blocks 8761-8767; added in its own commit).
  - `programs.lez_chunk_note` next to the list says what each id is and to keep old ids when
    adding new ones (JSON has no comments).
  - Parsers: `network.rs`, `src/network.js` and QML `networkFromCore`. They read a list, or a single
    string from older or user profiles, take at most 8 entries and drop duplicates. `network.rs`
    and `src/network.js` refuse a bad id. `networkFromCore` drops it silently, as it already did for one id.
- `basecamp/qml/logic.mjs`
  - `networkFromCore`, as above.
  - Page info: a zstd file adds "Stored: N bytes, zstd (format 2)".
  - The CID format and all other QML are unchanged.
- Dependency: `zstd = "=0.14.5"`, default features off, the version the ChunkTech tools use. It
  builds C (zstd-sys) through `cc`. The nix plugin build with it passed (see Results). Note: the zstd decoder's window limit is left at the library default (up to
  128 MiB for a hostile frame header). The output cap does not bound it.
- Tests and fixtures: `testdata/lez-chunk-vectors.json` is replaced by `chunk-v2/vectors.json`, a
  superset that adds `v1_manifests` and `v2_vectors`. New Rust tests:
  - v1 manifest bytes decode byte for byte; v2 vectors decode, verify and decompress.
  - Zip bomb, wrong `original_size` (too small and too big), corrupted piece, wrong SHA-256, and
    unknown version or encoding: all refused.
  - Piece caps (64 KiB in v1, 448 KiB in v2, one piece at the cap through the Borsh and RPC decoders).
  - Mock-RPC v2 zstd reads, including a 300 KB single piece. The second read comes from the cache
    and holds the stored bytes.
  - Program list: a second listed id is accepted; pieces on a different program are refused; an
    unlisted id is refused.
  - A v2 zstd page through the unified CID path in `lib.rs`.
  - JS: profile list parsing, `networkFromCore`, page info.
- `README.md` and `AGENT.md` describe format 2 and the list.

## Build / test

- JS (laptop): `npm test` in the worktree, with `node_modules` present.
- Rust, Mac mini only: `cd /Volumes/exos162/logos/neon-build-pc/chunkv2-browser/basecamp-module/rust-lib && cargo +1.100.0 test --offline`.
  The Mini's default rustc (1.85) is too old for the existing icu deps.
  - Rsync the worktree there first, excluding target, `.git` and node_modules.
  - `basecamp-module/logos-rust-sdk-src` is gitignored. The browser's usual copy
    (`/Volumes/Bitcoin/logos-build/sdk-stage`) was not mounted, so the tests used the same
    logos-rust-sdk 0.3.0 from a Names worktree. Tests don't call the SDK.

## Results

- Rust (Mini, 2026-12-07, `cargo +1.100.0 test --offline`): **119 passed, 0 failed, 2 ignored**
  (the 2 ignored are the existing live-testnet tests). All new tests pass: v1/v2 vectors, zip bomb,
  unknown version/encoding, piece caps, mock-RPC v2 + cache, program list, and the v2 CID path in
  lib.rs. No new warnings in the changed files (4 older warnings remain).
- `Cargo.lock` was regenerated offline on the Mini. It only adds zstd 0.14.5, zstd-safe 8.4.0,
  zstd-sys 2.2.0+zstd.1.6.0, jobserver, pkg-config, getrandom 0.4.3 and r-efi.
- Plugin build (DONE, no lgx): `nix build .#lib --accept-flake-config` (fallback on) in a clean copy
  of `basecamp-module` on the Mini (`/Volumes/exos162/logos/neon-build-pc/chunkv2-browser-nix`):
  exit 0, `lns_browser_core_plugin.dylib` 0.4.4, 10.9 MB.
  - zstd-sys 2.2.0 (libzstd 1.6.0) was built and linked statically. Its `ZSTD_*` symbols are local
    (`t`), not exported, so they can't clash with another libzstd in Basecamp.
  - No new warnings.
  - The repo has no `basecamp-module/flake.lock`; nix made one on the Mini, and it is not committed.
  - `verify_and_reassemble` and `verify_raw_pieces` are only used by tests now, so they are
    marked `#[allow(dead_code)]`.
- Live format 2 read (DONE): CID `zz3MgqSM5AzPQMtbnmETiw71PuVnGmx9U83j8AyonzxCZD1dAipc7`
  (manifest tx `e72135d0…b208`, program `Gh1qTEP…KCRVb`, zstd, 2 pieces of 64 KiB, 86,832
  stored bytes, blocks 8780-8785).
  - The browser's real client (`LezChunkClient`), using the built-in profile's list, reads it from
    the testnet RPC: 748,544 bytes, SHA-256 `6ef034f7…d9da`, both as expected. That is the
    `--ignored` test `live_testnet_v2_zstd_file_over_the_network`, which passed on the Mini.
  - Its three `getTransaction` answers are saved in `testdata/lez-live/` (118 KB).
    `live_testnet_v2_zstd_file_reads_through_the_real_client` reads them offline: through the
    HTTP client, from the cache, refused when only `G6P3uso…` is listed, and refused with one bit
    flipped in a real piece.
  - Rust after this: 120 passed, 0 failed, 3 ignored.
- JS (laptop, `npm test`): **123 passed, 0 failed**. The QML test folders (`test/qml-*`) don't touch lez-chunk.

## Notes

- `network_get`'s `lez_chunk` is now an array (QML reads both forms).
- The page-info "Stored:" line (commit 0ad90ed) goes beyond the brief and can be dropped on its own.
- `logic.mjs` line 816 holds gateway code at this commit; nothing there is lez-chunk.
- No user profile `~/.config/lns-browser/networks/` exists on the MacBook or the Mini, so nothing
  overrides the built-in list (a user `lez-testnet.json` would replace the whole profile).
- To test on the Mini, the gitignored `logos-rust-sdk-src` (0.3.0) was copied from a Names worktree
  (`logos-names-imported-2`), because the browser's staged copy was not mounted.
- My first cargo run overlapped an Android Gradle test on the Mini for about a minute before I
  stopped it. The real run started on an idle Mini.

## Still to do

1. Done: the format 2 program `Gh1qTEP…KCRVb` is in the list. Any later program goes into BOTH
   copies of `lez-testnet.json` (`npm test` checks that they match).
2. Version bump (core 0.4.4 → next, browser 0.5.6 → next), Linux and Mac lgx, release, install on
   MacBook + Mini.
3. Done: the live v2 read (see Results). The v1 live fixture test still passes.
4. The lgx builds (`.#lgx-portable`, Mac and Linux), with the version bump.
