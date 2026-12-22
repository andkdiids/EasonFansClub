# Angel Gift CD music foundation (not enabled)

This checkpoint adds no route, schema, source inventory, player state, or production entitlement. The physical display/play toggle remains separate. No songs were requested or copied.

## Future adapter contract

- Derive current account and campaign/prize browseability from existing server auth and prize projection. Never infer access from client-supplied badge/song IDs or ownership claims. The same deny-by-default gate must run before metadata and on every GET/HEAD/Range to the exact protected revision path.
- Resolve only an immutable, verified **private preclipped** asset. Its measured playable interval (including encoding padding) must fit the requested and authorized intervals and 60 seconds. Never accept `MusicSong.previewUrl` as evidence or fall back to EasMUSIC's default/full resolver.
- Persist and audit the rights holder/licensor, authorization reference and confirmation date, recording/version and approved clip revision, permitted site/use/audience/territory, grant dates and revocation, approved interval, and any conditions on hosting, transforms or background/cross-route playback before enabling actual tracks. Missing, unclear and expired evidence is not authorization.
- Decide rights/binding/availability with trusted server rows, not flags from the browser. Stream authorization must resolve viewer and revision again via existing protected streaming primitives; do not expose object keys, signed storage URLs or source credentials.
- One instance of the ownership helper in the shared root music provider. Stage and verify while previous music continues. Invoke `commitCdAfterSeatedAndSpinning` only after the mechanical cue; it grants source ownership, **not** a playing indicator. Reflect actual `playing` / `pause` / `ended` events. A blocked browser gesture leaves the valid disc loaded with an explicit play button. Resume is current-lease only and must not reset elapsed time; replay must revalidate the same clip revision and has no automatic repeat/advance.
- Pause, resume, stop and delayed media events must check the lease before touching the shared element. Identity invalidation must abort preflight, stop/detach the current source synchronously and clear private playback state/cache. Do not persist media URLs. Normal internal navigation and collapsing UI leave the root owner intact.

For a future right-of-disc level meter, use the root player analyzer only when the current lease is the confirmed CD source, actually playing and visible. Keep the meter flat/idle for paused, empty, blocked or unavailable playback; do not synthesize signal or label fallback motion as measured audio.

## Focused test

`node --import tsx --test tests/angel-gift-cd-audio-foundation.test.ts`

The tests cover synthetic grants, range/duration **policy** (not HTTP streaming), uniform denial, direct URL rejection, stale operation and wrong-lease behavior, mechanical cue, replay, and identity reset. End-to-end stream/real provider/mobile acceptance remains to be built.