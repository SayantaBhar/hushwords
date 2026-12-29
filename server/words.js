const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..')
const WORDS_JSON = './server/words.json'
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
  const jsonFiles = {}
  const readJson = filename => {
    if (!jsonFiles[filename]) {
      jsonFiles[filename] = JSON.parse(fs.readFileSync(path.resolve(ROOT, filename), 'utf8'))
    }
    return jsonFiles[filename]
  }

  return new Map(packs.map(({ name, jsonName, filename }) => {
    const words = jsonName
      ? readJson(filename || WORDS_JSON)[jsonName]
      : fs.readFileSync(path.resolve(ROOT, filename), 'utf8').split('\n')
    if (!words) throw new Error(`Card pack "${name}": no "${jsonName}" in ${filename || WORDS_JSON}`)
    return [name, cleanWords(words)]
  }))
}

module.exports = { loadCardPacks, parseCustomWords, normalize, CUSTOM_PACK }
