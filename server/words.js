const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..')
const CUSTOM_PACK = 'Custom'

const MAX_CUSTOM_WORDS = 5000
const MAX_WORD_LENGTH = 40

// Some letters, such as the Bengali য়, can be typed in two ways that look the same.
const normalize = word => word.trim().normalize('NFC').toUpperCase()

// The words in a text, without punctuation. DON'T is one word, ICE-CREAM is two.
const splitWords = text => normalize(text).replace(/['’\p{Cf}]/gu, '').split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean)

// Whether a word is in a text, however either of them is spaced or punctuated.
function containsWord(text, word) {
  const parts = splitWords(text)
  const wanted = splitWords(word).join('')
  if (!wanted) return normalize(text) === normalize(word)
  return parts.some((_, start) => parts.some((_, end) => parts.slice(start, end + 1).join('') === wanted))
}

function cleanWords(words) {
  return [...new Set(words.map(word => normalize(word)).filter(Boolean))]
}

function parseCustomWords(text) {
  return cleanWords(text.split(/[\r\n,;]/))
    .filter(word => word.length <= MAX_WORD_LENGTH)
    .slice(0, MAX_CUSTOM_WORDS)
}

// Returns a Map of pack name -> words. Throws if a configured pack can't be
// read, so a typo in the settings is caught at startup.
function loadCardPacks(packs) {
  return new Map(packs.map(({ name, filename }) =>
    [name, cleanWords(fs.readFileSync(path.resolve(ROOT, filename), 'utf8').split('\n'))]))
}

module.exports = { loadCardPacks, parseCustomWords, normalize, containsWord, CUSTOM_PACK }
