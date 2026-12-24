import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PUBLIC_COS_HOST,buildPublicMediaUrl,isConcertDiscussionScopedGifUrl } from '../lib/media-url'
import { normalizeRichTextImageSrc } from '../lib/rich-text'
import { parseContentImageUrls,appendContentImages,splitContentImages } from '../lib/content-images'
test('scoped concert GIF cannot enter generic post image list, rich image source or marker renderer; ordinary image stays',()=>{
  const key='content/fixture-user/concert-discussion/eventA/show-showA/'+randomUUID()+'/motion-original.gif'
  const legacy='https://'+PUBLIC_COS_HOST+'/content/fixture-user/'+randomUUID()+'/source.webp'
  for(const scoped of ['https://'+PUBLIC_COS_HOST+'/'+key,buildPublicMediaUrl(key),'/cos/'+key,'https://'+PUBLIC_COS_HOST+'/'+key+'?foo=1']){
    assert.equal(isConcertDiscussionScopedGifUrl(scoped),true,scoped)
    assert.equal(normalizeRichTextImageSrc(scoped),null)
    assert.deepEqual(parseContentImageUrls([scoped,legacy]),[legacy])
    assert.equal(appendContentImages('hello',[scoped]),'hello')
    assert.deepEqual(splitContentImages('hello\n[[content-image:'+scoped+']]').images,[])
  }
  assert.equal(normalizeRichTextImageSrc(legacy),legacy)
})
