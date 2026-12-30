export const capitalize = text => text.charAt(0).toUpperCase() + text.slice(1)
export const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`

const countText = count => count === 'unlimited' ? '∞' : count
export const clueText = clue => [clue.word, countText(clue.count)].filter(Boolean).join(' ')
