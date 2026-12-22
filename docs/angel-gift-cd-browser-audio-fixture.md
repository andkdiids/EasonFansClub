# CD browser media checkpoint (isolated fixtures only)

The test bundles the frozen CD deck and drag hook without changing the product files, runs the dormant delivery factory only on loopback, and confirms a real browser decodes a self-generated 9-second PCM WAV on a single HTMLAudioElement. The analyzer reads the genuine signal before a zero-gain node so the machine's speakers remain silent. No media other than local synthetic fixtures is loaded.

Covered: mouse/touch drop; fully seated optical well and a non-identity rotor transform before the cue; forced NotAllowedError and actual trusted click retry without another preflight; genuine native playing and nonzero visible signal; pause with flat meter and resume from elapsed position; in-document route/collapse persistence; replacement and stale control rejection; alternate fixture-source takeover on the same audio element; and identity invalidation detaching the assigned source. A stable requestPlay callback is necessary so level rerenders cannot restart the deck's two-frame cue.

Windows Chromium desktop and emulated 390×844 touch pass. This is browser simulation, not a physical-phone or Safari acceptance. The packaged Windows WebKit probe was attempted but lacks AudioContext (and the initial full test failed native audio decode), so the suite reports it as unsupported rather than passed. Synthetic takeover and History API navigation are not proof of the production EasMUSIC owner, Next route lifecycle, phone speaker output or locked-screen behavior. The real MusicPlayerProvider is intentionally unchanged; before activation it must integrate scoped listening, queue/events, identity and a private verified grant/asset reader. Real-song playback remains disabled.

Run on Windows:
```powershell
$env:ANGEL_GIFT_CD_AUDIO_BROWSER='1'
$env:ANGEL_GIFT_CD_AUDIO_WEBKIT='1'
node --import tsx --test tests/angel-gift-cd-audio-integration-browser.test.ts
```