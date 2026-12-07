import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const shared = readFileSync('components/posts/PostComposerHeader.tsx', 'utf8')
const styles = readFileSync('app/globals.css', 'utf8')
const create = readFileSync('components/PostCreateForm.tsx', 'utf8')
const edit = readFileSync('components/PostEditForm.tsx', 'utf8')

test('mobile composer dialogs stay in the native top layer and listen to the visual viewport', () => {
  assert.match(shared, /element\.showModal\(\)/)
  assert.match(shared, /expanded && \(inline \?/);
  assert.match(shared, /createPortal/)
  assert.doesNotMatch(shared, /onInvalidCapture/)
  for (const event of ['resize', 'scroll']) {
    assert.ok(shared.includes("viewport.addEventListener('" + event + "', sync)"))
    assert.ok(shared.includes("viewport.removeEventListener('" + event + "', sync)"))
  }
  assert.match(styles, /\.post-composer-setting-sheet:modal[^{}]*\{[^}]*--composer-view-height/)
  assert.match(styles, /\.post-composer-setting-sheet:modal \.post-composer-setting-body \{[^}]*overflow: auto/)
  assert.match(styles, /html:has\(\.post-composer-setting-sheet:modal, \.post-composer-conflict:modal\) \{ overflow: hidden; \}/)
})

test('mobile publishing settings stage choices while both forms preserve the editor', () => {
  assert.match(shared, /onMobileConfirm=\{\(\) => \{ if \(draft\?\.changed\) onApply\(draft\.value\) \}\}/)
  assert.match(shared, /onMobileClose=\{\(\) => setDraft\(null\)\}/)
  for (const form of [create, edit]) {
    assert.match(form, /<PostComposerValueSetting[^>]+icon="board"/)
    assert.match(form, /<PostComposerValueSetting[^>]+icon="visibility"/)
    assert.match(form, /<RichTextEditor[\s\S]+className="post-composer-quick-tools/)
  }
})

test('cloud replacement remounts only the editor; keeping the live form does not overwrite it', () => {
  assert.match(create, /applyDraftPayload\(conflict\.latest\)\s*setEditorRevision/)
  assert.match(create, /<RichTextEditor\s+key=\{editorRevision\}/)
  const keep = create.slice(create.indexOf('  function keepLocalDraft()'), create.indexOf('  async function saveDraftNow()'))
  assert.match(keep, /const local = currentPayload\(\)/)
  assert.match(keep, /draftVersionRef\.current = conflict\.latest\.version/)
  assert.match(keep, /saveServerDraftRef\.current\(local\)/)
  assert.doesNotMatch(keep, /applyDraftPayload|setEditorRevision/)
})
