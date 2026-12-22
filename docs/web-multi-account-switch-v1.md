# Web account switching V1: implementation contract

Do not enable the feature from a partial integration. The existing Web JWT and mobile Bearer sessions remain unchanged until the Web-only account container is fully integrated and verified. No forced logout. Default off.

- A browser gets an opaque HttpOnly, Secure, SameSite container cookie. Store its high-entropy handle digest server-side, not a password and not a frontend token. The database owns active slot and positive monotonically increasing view generation; each slot has independent expiry, last-used time and original authentication evidence. Always revalidate account status and password invalidation; never renew away revocation. Do not use a dormant legacy cookie as a fallback once a browser is enrolled.
- Add/reverify must go through the same credential parsing, authentication, rate limits and any additional requirements as the existing Web login. Reuse the authenticated old session on initial enrollment without sending the user back to login. Only replace the active identity once the new account is validated and stored. Enforce max slots and duplicate UID atomically.
- Use a transaction/CAS for switch, remove, add and logout. Each mutating Web business request from an enrolled browser must carry the generation captured when the operation was initiated. Resolve authoritative slot before admitting the write. Reject stale/missing generation before business logic; already-admitted writes keep their original request identity. Inventory direct fetch, non-fetch forms, background tasks and WebSocket entry points before setting the flag; never let a shared browser credential substitute for old-tab intent.
- Route all cookie auth (Node/RSC plus socket upgrade and any sidecar) through the same container decision. Principal/durable revocation checks are separate from view generation. Do not change mobile Bearer behavior. Introduce a server-safe handoff for active identity; never grant admin rights from a previous account cache.
- On switch, stop old sockets, abort or discard old reads, retire client caches and protect unsaved work without moving drafts between UIDs. Broadcast a non-secret identity-change signal; refresh on focus, return from BFCache and reconnect. Initially use full navigation if a safe SPA transition cannot be proved. No cross-account private cache, Service Worker, account-token retention or auto-retry of a financial mutation.
- Release only after isolated two-account tests for browser restarts, multi-tab races, already-admitted writes, drafts, admin demotion, token expiry/revocation, account reauthentication, notifications and rewards. Preserve service behavior when the feature flag is off.

## Container lifecycle checkpoint

The internal store owns establishment, slot replacement, switching and scoped revocation; it is not exposed from a route. Database tests exercise separate synthetic browser containers, one successful concurrent switch or add, independent logout, and revoked-slot replay rejection. Mutations require the browser group ID **and** its exact generation; a generation alone can repeat after a new browser session. This pair is only a view precondition and must never substitute for authentication, be accepted from the query string, or contain the opaque cookie value.

The integration must bind server-issued proof to the same validated login and preserve original authentication time. For fresh credentials, capture the authentication start time before checking credentials, then re-check durable revocation and current eligibility when saving. An existing legacy login may be adopted only after it is fully validated and its remaining original expiry is known; no storage migration should extend a legacy login or silently enroll from a request that carries only a UID. Private role decisions must use the current user's permission state and must never be authorized by an inactive account.

### Dormant Node request fence

The HTTP wrapper is tested through a real loopback HTTP server and wired to
the custom Node entry in the development branch. A single hard readiness gate
keeps cookie issuance and enrolled admission disabled. A saved-account request cannot use a
header as authority: the cookie resolves the actual actor and the page's group
and generation only serve as preconditions. AsyncLocalStorage keeps the admitted
actor stable even if a different request switches the container. Missing or
repeated group cookies and stale tab assertions fail closed (including an old
tab's assertion after re-entering the legacy flow). The explicit management
endpoint remains independently gated and checks its own authority. Slot
validity has been moved out of the legacy credential adapter to avoid an auth
import cycle.

Both Node cookie readers consult the admitted actor and bypass the shared
user cache for that request; without scope, an enrolled cookie cannot fall
back to the legacy JWT. Legacy-only sockets retain their existing handler.

Before enabling: verify
no-cache enforcement through Next and the reverse proxy, and add explicit
top-level document bootstrap without giving API/RSC reads a bypass based on
request headers. Audit legacy cookie-only mutation routes, both origins, static
assets, auth/middleware redirects, and realtime cancellation. Test the production
server entry in a standalone isolated browser/database run. Keep management
hard-disabled until the UI and release gates pass.

### Dormant browser transport

Management requests do not carry credentials anywhere other than the original
same-origin JSON POST and the browser-managed HttpOnly cookie. The adapter
does not replay failed mutations; a lost response, unexpected server response
or generation conflict requires explicit state reconciliation. Nonsecret
account-view values must be captured per page or interaction; the current
generation must not be read from mutable shared state right before an earlier
interaction sends its request. Cross-tab messages carry only an invalidation
signal and never carry credentials, account data or the view. No UI consumes
this transport yet. Add browser lifecycle and cached-content checks before use.

### Dormant account settings UI

AccountSwitcherPanel receives an initial snapshot and required callbacks to
preserve drafts, reload identity and reconcile uncertain outcomes. Management
actions disable immediately while in flight. Sending a password clears the
input and keeps it only in the in-flight submission. No component is mounted
in existing application routes, no entry is enabled, and no shared avatar
identity or full account credentials are used for saved account rows.

Before mounting, translate validated management response data to the panel
snapshot, validate current UID and rendering context, and implement full
navigation/reconciliation, draft and private-cache cleanup. Use the current
settings menu before its legacy sign-out entry, remaining hidden if the
runtime gates are closed.

### Gated settings entry checkpoint (2026-12-22)
The own-profile settings menu has a server-gated full-document link before logout. The new settings page rejects incomplete activation with 404 even when the environment flag is set. Its document snapshot pins the validated legacy owner or active group/generation and UID; list requests with stale group/version fail before returning account metadata, and legacy establishment requires the original actor as a precondition, never as a credential. Confirmed changes perform a best-effort navigation-cache clear and broadcast only an invalidation signal before full document replacement. An uncertain result never replays a mutation. The document draft registry/choice dialog is not yet registered with all composers and the enrolled ingress/Edge/RSC bootstrap, realtime, cross-tab draft preservation, private cache and music lifecycle are not complete. Do not enable or publish this partial integration.

### Internal Edge admission checkpoint (2026-12-22)
The custom Node ingress strips externally supplied internal admission headers, resolves the opaque group cookie, and fences any API/RSC read or write with the pinned document view. It permits a canonical GET /settings/accounts document only after server-side active actor resolution, and canonical public Next build assets without a private actor. Node signs a 15-second domain-separated proof of cookie fingerprint, method and path for the Edge middleware; Edge checks proof and cookie before bypassing the legacy JWT check, strips it downstream, and returns no-store. No valid proof means no enrolled access. Real loopback HTTP and direct NextRequest middleware tests cover forged headers, stale view, unverified actor, mutation masquerading as navigation, RSC queries and path traversal. This is not a production Next App Router integration test. The hard gate remains closed; browser client transport, recovery, real Next render and realtime/cross-tab isolation still need full verification.
