/** UI navigation only; the server still verifies the opaque cookie and view
 * for either current-account or all-account revocation. No credentials stored. */
export function openWebAccountLogoutSelection() {
  if (typeof document === 'undefined' || document.documentElement.dataset.ecfcAccountView !== '1') return false
  window.location.assign('/settings/accounts#logout')
  return true
}
