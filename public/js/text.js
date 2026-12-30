export const capitalize = text => text.charAt(0).toUpperCase() + text.slice(1)
// Names that look the same are the same room, as on the server.
export const roomKey = name => name.normalize('NFC').toLowerCase()
// For where a very long word would push everything else away.
export const shorten = word => word.length > 20 ? `${word.slice(0, 18).trim()}…` : word
export const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`

const countText = count => count === 'unlimited' ? '∞' : count
export const clueText = clue => [clue.word, countText(clue.count)].filter(Boolean).join(' ')
