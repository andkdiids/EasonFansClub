import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const form = readFileSync('app/profile/ProfileSettingsForm.tsx', 'utf8')
const drawer = readFileSync('app/profile/ProfileEditorDrawer.tsx', 'utf8')
const backgroundEditor = readFileSync('components/ProfileBackgroundEditor.tsx', 'utf8')

test('无待保存资料时禁用保存，不发空 PATCH 也不伪造成功', () => {
  assert.match(form, /type="submit" disabled=\{busy \|\| !hasChanges/)
  const start = form.indexOf('if (Object.keys(payload).length === 0)')
  const end = form.indexOf('    savingRef.current = true', start)
  assert.ok(start >= 0 && end > start)
  assert.match(form.slice(start, end), /return/)
  assert.doesNotMatch(form.slice(start, end), /onSaved|setMessage\(/)
})

test('头像和背景上传只更新图片基线，不覆盖别的资料草稿', () => {
  assert.match(form, /const savedImageUrlsRef = useRef\(\{[\s\S]*avatarUrl: initialProfile\.avatarUrl[\s\S]*backgroundUrl: initialProfile\.backgroundUrl/)
  assert.match(form, /setForm\(\(current\) => \(\{ \.\.\.current, avatarUrl: data\.url \}\)\)\s+savedImageUrlsRef\.current\.avatarUrl = data\.url/)
  assert.match(form, /if \(form\.avatarUrl !== savedImageUrlsRef\.current\.avatarUrl\) payload\.avatarUrl = form\.avatarUrl/)
  assert.match(form, /if \(form\.backgroundUrl !== savedImageUrlsRef\.current\.backgroundUrl\) payload\.backgroundUrl = form\.backgroundUrl/)
})

test('保存防重，按确认为准更新基线，抽屉不会悄悄关闭', () => {
  assert.match(form, /event\.preventDefault\(\)\s+if \(savingRef\.current \|\| busy \|\| crop \|\| !hasChanges\) return/)
  assert.match(form, /savingRef\.current = true[\s\S]*method: 'PATCH'[\s\S]*setSavedForm/)
  assert.doesNotMatch(drawer, /onSaved=\{closeEditor\}/)
  assert.match(drawer, /beforeunload/)
  assert.match(drawer, /if \(!confirmLeave\(\)\) \{ event\.preventDefault\(\); event\.stopPropagation\(\) \}/)
  assert.match(form, /onUploadingChange=\{setBackgroundUploading\}/)
  assert.match(backgroundEditor, /onUploadingChange\?\.\(true\)/)
  assert.match(backgroundEditor, /onUploadingChange\?\.\(false\)/)
})
