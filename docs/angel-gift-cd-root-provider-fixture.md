# Root MusicPlayerProvider fixture: owned-media event seam

This draft supplies a narrowly opt-in `ownedMediaObserver` prop. No application/root layout passes it. There is no site setting, environment flag, provider swap, live route, grant, or music activation. The default browser behavior remains the current EasMUSIC path. The opt-in provider suppresses legacy processing only for events that the injected observer explicitly owns for the current element, including legacy queue advance and listening-segment start.

The fixture mounts the real `MusicPlayerProvider` and production CD deck, with the loopback delivery factory, generated tones, actual native HTMLAudioElement and Chromium system output muted. Its Next shim is only reactive pathname/History API (and a placeholder for Next Image). It is not a real Next navigation or native-device test.

- **Unintegrated characterization**: default provider browser behavior is reproduced, including a known collision if the CD bridge independently repurposes its element. The root still labels the CD as legacy A, and CD native end incorrectly advances legacy A → B. This case passes only when the boundary is reproduced; it is not success for integration.
- **Opt-in comparison**: the fixture supplies a synchronous owned-media event observer. CD reaches native end; existing queue does not start B. An explicit, fixture-authorized takeover invokes the actual provider, starts B and retains the same shared element. Normal route-state change retains the player and does not restart elapsed time.

The event seam is not a complete single-owner integration. Before adding an actual caller, guard all command/seek/prepare and async play/rebuild paths; preserve old-owner progress and flush listening under its original actor; keep UI metadata and mini players owner-scoped. Trusted browser/account invalidation, production authorized physical clip lookup, rights evidence and build/browser verification are still required. See the separate CD browser fixture for forced-autoplay rejection, direct retry with no duplicate preflight, real analyser samples/flat meter, bridge account invalidation and mobile touch simulation.

```powershell
$env:ANGEL_GIFT_CD_ROOT_BROWSER='1'
node --import tsx --test tests/angel-gift-cd-root-provider-browser.test.ts
```