import { $ } from './ui.js'
import { deviceStorage } from './storage.js'
import { character, SPYMASTERS } from './characters.js'

const HIDDEN_KEY = 'hushwords.tips-hidden'

const hidden = () => deviceStorage.get(HIDDEN_KEY) === true

// One thing worth knowing right now, for this player.
export function tipFor({ you, room, game }) {
  if (room.inLobby || game.over) return null
  const mine = you.team === game.turn
  if (you.team === 'observers') return 'You can tap cards while you watch. Your “help” is marked with a 😈.'
  if (you.role === 'spymaster') {
    if (!mine) return 'Use the time to look for two or three of your words that go together.'
    if (!game.clue) return 'A safe clue for two beats a risky one for four. Check it against the assassin before you send it.'
    return 'Keep a straight face! Your team may only learn from your clue, not from your reactions.'
  }
  if (!mine) return game.clue ? 'Listen in: what the other team says may give away where their agents are.' : 'Which of your earlier clues still have cards left to find?'
  if (!game.clue) return 'Your spymaster is thinking. Remember: the number says how many cards the clue is for.'
  if (game.clue.count === '0') return 'Zero means that none of your cards have to do with this word. Stay away from those that do.'
  if (game.clue.count === 'unlimited') return 'No limit this time. Go back to earlier clues as well, and stop when you are unsure.'
  if (game.guessesUsed >= Number(game.clue.count)) return 'You have one guess to spare. Use it for an earlier clue, or end the turn to be safe.'
  return 'Start with the card you are most sure about. You can end the turn at any time.'
}

export function renderTip(state) {
  const tip = hidden() ? null : tipFor(state)
  $('#tip').hidden = !tip
  if (!tip) return
  $('#tip-text').textContent = tip
  const name = SPYMASTERS[state.you.team]
  const place = $('#tip-character')
  place.hidden = !name
  if (name && place.firstChild?.dataset.name !== name) place.replaceChildren(character(name))
}

export function setUpTips(update) {
  const show = value => {
    deviceStorage.set(HIDDEN_KEY, !value)
    $('#tips').checked = value
    update()
  }
  $('#tips').checked = !hidden()
  $('#tips').addEventListener('change', e => show(e.target.checked))
  $('#hide-tips').addEventListener('click', () => show(false))
}
