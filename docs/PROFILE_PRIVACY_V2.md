# 个人主页隐私设置 V2

## Scope
- The existing settings API stores a six-value profile-history setting. Clients that update legacy boolean fields can continue doing so without overwriting the range.
- The server authenticates the visitor, applies existing module and relationship rules, and filters profile post lists, totals, collections and their covers before pagination. The owner does not have a time cutoff. This does not turn a community post private, change its detail URL, or alter statistics.
- The lower bound is inclusive. Three days is a rolling 72 hours. Month ranges go back 1, 3, or 6 calendar months at the same time in Beijing (UTC+8), clamped at the end of the target month. The immutable post creation time is the original authored time; moderation approval can change the existing publication timestamp. Scheduled or reviewed posts must still pass existing publication rules. For scheduled posts, the range consequently measures original authorship, not scheduled activation.
- Viewer, owner and settings revision distinguish displayed pages. Visitor post payloads are never persisted or shared; on returning to the tab/page, old content is hidden pending a fresh no-store response. New requests honor changes immediately. This cannot recall an already viewed or copied page on another device.

## Migration and rollout
- Add a non-null enum with default ALL in the existing settings table. No UPDATE, DELETE or rewrite of post data. The pre-migration application can ignore the added column. Bring the schema forward before starting this application build; do not use skip-db for this rollout.
- Rehearsed against an isolated MySQL database containing an old settings row; the row retained its prior boolean while receiving ALL, and a later legacy boolean update did not replace its THREE_DAYS choice.
- Prior to any authorized production roll-out, verify backup/recovery evidence and server/worker version gates. Once users choose restricted values, rolling back to a version that does not understand the range would widen access to homepage history. Retain the column and prefer a forward fix; any emergency code rollback after users have set ranges must continue enforcing the same rules or temporarily disable visitor homepage post listings. No rollback may remove stored user preferences.

## Verification
- Scope, migration and time-window verification were done with isolated synthetic accounts/posts, not production data. Real browser screenshots of the settings form are Chromium 1280 (light) and WebKit 390 (dark mobile viewport); neither constitutes a native app or real-handset test.
- Isolated HTTP checks exercised six range values, owner, stranger, both ways of blocking, single and mutual follows, legacy settings changes, first/second pages, collection counts and restricted explicit cover fallback. All production and final CI statuses must be reported separately.
