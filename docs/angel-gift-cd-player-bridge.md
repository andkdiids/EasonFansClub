# Dormant CD media bridge

The CD bridge uses a root-owned audio element and the separate #536 rights/ownership primitives. No production caller instantiates it. It has no fallback audio transport and does not discover tracks.

A reviewed root adapter must:

1. Pass the real root element and an authorized private-clip resolver. Call preflight only for a selected disc; it leaves existing playback intact. Apply the pending ready state to the matching deck serial, then pass the deck's seated-and-spinning cue to commit.
2. Forward actual media events for the active element. While CD owns it, do not reuse the EasMUSIC queue, seek/reroute, auto-advance, listening identity or generic mini player. Keep progress on the element when merely paused or collapsed. A rejected autoplay stays loaded with a manual play control. Ended requires explicit replay authorization, not native repeat or next.
3. Resolve EasMUSIC's next source before taking over a playing CD. Takeover must record the displaced owner's progress under its own identity, detach/rebind old source before attaching new, and handle the provider's existing element rebuild for non-CORS URLs without overlapping audio. Older promises must not pause the currently reused element.
4. Bind verified viewer, browser group and generation to root lifetime; subscribe to same-tab and cross-tab invalidation before enabling. On invalidation abort pending authorization, detach playback, clear owner-scoped data and wait for verified new scope.
5. Use the root analyzer only when `canSampleLevels(isVisible)` is true. No synthesized meter. Empty, paused, blocked, ended or hidden stays flat.

The existing provider still has separate event/queue, listening and source rebuilding paths. Wiring those together without the actual protected route and authoritative identity adapter would be riskier than this dormant bridge. Tests use one fake shared element, no real songs, and do not count as browser, stream or release acceptance.