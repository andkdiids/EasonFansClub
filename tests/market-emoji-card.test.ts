import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const source = (name: string) => readFileSync(new URL('../app/market/' + name, import.meta.url), 'utf8')

test('market emoji cards use real count and preserve sticker detail navigation', () => {
  const page = source('page.tsx')
  const card = source('MarketEmojiPackCard.tsx')
  assert.match(page, /item\.kind==='STICKER'\?<MarketEmojiPackCard .*?\{\.\.\.item\}/s)
  assert.match(page, /grid-cols-2.*md:grid-cols-4.*lg:grid-cols-5.*xl:grid-cols-6/s)
  assert.match(card, /'\/market\/stickers\/' \+ id/)
  assert.match(card, /'添加次数：' \+ addedByCount/)
  assert.match(card, /\{addedByCount\}/)
  assert.doesNotMatch(card, /免费添加|次添加/)
  assert.match(card, /added \? '查看表情包' : '查看并添加'/)
  assert.match(card, /styles\.titleOverlay.*?<h2 className=\{styles\.title\}/s)
  assert.match(source('MarketEmojiPackCard.module.css'), /-webkit-line-clamp:2/)
  assert.match(page, /frame=\{item\.frame\}.*?有效兑换\{item\.saleCount\}次.*?试戴与兑换/s)
})
