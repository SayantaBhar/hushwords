const { test } = require('node:test')
const assert = require('node:assert/strict')
const settings = require('../settings.js')
const { loadCardPacks, parseCustomWords } = require('../server/words.js')

test('every configured card pack has enough clean words for a board', () => {
  const packs = loadCardPacks(settings.cardPacks)
  assert.equal(packs.size, settings.cardPacks.length)
  for (const [name, words] of packs) {
    assert.ok(words.length >= 25, name)
    assert.equal(new Set(words).size, words.length, name)
    assert.ok(words.every(word => word && word === word.trim()), name)
  }
})

test('our own word lists are large, tidy and fit on a card', () => {
  const packs = loadCardPacks(settings.cardPacks)
  for (const [name, script] of [['English', /^[A-Z-]+$/], ['Bengali', /^[\u0980-\u09ff ]+$/]]) {
    const words = packs.get(name)
    assert.ok(words.length >= 700, name)
    assert.deepEqual(words.filter(word => !script.test(word) || word.length > 12), [], name)
    assert.deepEqual(words.filter(word => words.includes(word + 'S') || words.includes(word + 'ES')), [], 'singular and plural')
  }
})

test('letters that can be typed in two ways count as the same', () => {
  assert.equal(parseCustomWords('\u09ae\u09df\u09c2\u09b0, \u09ae\u09af\u09bc\u09c2\u09b0').length, 1)
})

test('a pack that does not exist is reported', () => {
  assert.throws(() => loadCardPacks([{ name: 'Klingon', filename: './server/klingon-words.txt' }]), /klingon/)
})

test('custom words are split, trimmed, upper-cased and deduplicated', () => {
  assert.deepEqual(parseCustomWords(' cat, dog;\r\nice cream\n\nCAT,,'), ['CAT', 'DOG', 'ICE CREAM'])
  assert.deepEqual(parseCustomWords('x'.repeat(41)), [])
})
