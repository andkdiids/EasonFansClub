import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

test('both create and edit use one attachment workspace above the title', () => {
  for (const path of ['components/PostCreateForm.tsx','components/PostEditForm.tsx']) {
    const source = readFileSync(path,'utf8')
    assert.equal((source.match(/styles\.desktopMedia/g)||[]).length,1)
    assert.equal((source.match(/<ContentImageUploader\b/g)||[]).length,1)
    assert.ok(source.indexOf('styles.desktopMedia') < source.indexOf('<ComposerTitleField'))
    assert.match(source,/onWorkflowPhotos=\{workflow\.mobile \? setWorkflowPhotos : undefined\}/)
  }
})
