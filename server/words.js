const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..')
const CUSTOM_PACK = 'Custom'

const MAX_CUSTOM_WORDS = 5000
const MAX_WORD_LENGTH = 40

// Some letters, such as the Bengali য়, can be typed in two ways that look the same.
const normalize = word => word.trim().normalize('NFC').toUpperCase()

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

module.exports = { loadCardPacks, parseCustomWords, normalize, CUSTOM_PACK }
