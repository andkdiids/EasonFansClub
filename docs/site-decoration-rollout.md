# Admin-controlled seasonal decoration

- This update adds no database columns, batch rewrite or production default activation. Old pack configurations and account accessibility preferences are preserved.
- In Theme Decoration Management, choose an already published public pack and press Apply to all site. Switching the selector alone does not change production. Disable global decoration clears only the sitewide selection.
- For the existing official Christmas pack, Apply updated Christmas artwork replaces built-in stock placements with the finished design; uploads and pack scheduling, description, identity, publication and global selection are preserved. It does not publish a draft or activate an unselected pack.
- Server-rendered pages and the public decoration read endpoint share the same public-only selection and Beijing schedule. A stored personal pack cannot select different artwork for the Web shell. Intentional Classic and per-effect motion/accessibility preferences still apply locally.
- Saving a change notifies open same-origin tabs. Visible clients also refresh on focus/reconnect or at most every 120–135 seconds plus one request budget (8 seconds); background tabs do not poll and reconcile when returning. A known end time retires decorations locally even if the refresh fails. Guest responses have no cookies/personal values and are not cached by CDN.
- Existing dark/light and Entertainment palettes remain separate. Browser fixtures use isolated synthetic data; iOS and Android physical devices, WeChat and cross-domain sign-in are separate smoke checks.
