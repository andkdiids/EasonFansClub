# CD transport through real Next App Router (fixture only)

This test materializes a private, loopback-only Next 15 App Router project from an explicit source-file allowlist. It runs the actual repository MusicPlayerProvider, frozen deck, CD bridge and protected-preview handler, with real Next Link, RSC navigation, cookies and router.refresh. No production app route, layout or environment is loaded, and no production flag is created. The only media is internally generated PCM and browser speaker output is muted.

Verified in actual desktop Chromium: the authorized clip plays from the real Next range endpoint, retains the same element and elapsed position across /angel-gift → /easmusic without a document reload, then detaches old audio and recreates an empty owner when the **same synthetic viewer** changes account group and generation. A server read of the previous clip under the new scope is denied. The controller invalidates in layout cleanup before the parent player's passive cleanup can remove access to the old element. Recent-owner scope must be checked by the authenticated backend independently of component keys.

Next normalized its request URL to localhost while the browser Origin was the runner-bound 127.0.0.1. The test adapter maps only its exact known loopback port and hostnames, and leaves the delivery factory's Origin gate intact. A future deployment adapter must use trusted exact origin and validated reverse-proxy configuration; never trust a caller-provided Host/X-Forwarded-Host as authority. The current product root's degraded shell identity is not sufficient to authorize CD playback.

Not covered here: production root/provider activation, real production rights/catalog/storage, identity rollout, real mobile or Safari, external song or account. Prior separate browser tests cover Chromium touch emulation and event/queue comparison.

```powershell
$env:ANGEL_GIFT_CD_NEXT_QA='1'
node --import tsx --test tests/angel-gift-cd-next-real-router.test.ts
```