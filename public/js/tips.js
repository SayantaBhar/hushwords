import { $ } from './ui.js'
import { deviceStorage } from './storage.js'
import { character, SPYMASTERS } from './characters.js'
import { isPair } from './pair.js'

const HIDDEN_KEY = 'hushwords.tips-hidden'

const hidden = () => deviceStorage.get(HIDDEN_KEY) === true

// One thing worth knowing right now, for this player.
export function tipFor(state) {
  const { you, room, game } = state
  if (room.inLobby || game.over) return null
  if (isPair(state)) return pairTip(state)
  const mine = you.team === game.turn
  if (you.team === 'observers') return 'You can tap cards while you watch. Your “help” is marked with a 😈.'
  if (you.role === 'spymaster') {
    if (!mine) return 'Use the time to look for two or three of your words that go together.'
    if (!game.clue && room.difficulty === 'hard') return 'You can’t see who the assassin is, so any card that isn’t yours may be the one.'
    if (!game.clue) return 'A safe clue for two beats a risky one for four. Check it against the assassin before you send it.'
    return 'Keep a straight face! Your team may only learn from your clue, not from your reactions.'
  }
  if (!mine) return game.clue ? 'Listen in: what the other team says may give away where their agents are.'
    : game.log.some(({ event, team }) => event === 'clue' && team === you.team) ? 'Which of your earlier clues still have cards left to find?'
      : 'The other team goes first. Their spymaster is thinking of a clue.'
  if (!game.clue) return 'Your spymaster is thinking. Remember: the number says how many cards the clue is for.'
  if (game.clue.count === '0') return 'Zero means that none of your cards have to do with this word. Stay away from those that do.'
  if (game.clue.count === 'unlimited') return 'No limit this time. Go back to earlier clues as well, and stop when you are unsure.'
  if (game.guessesUsed >= Number(game.clue.count)) return 'You have one guess to spare. Use it for an earlier clue, or end the turn to be safe.'
  return 'Start with the card you are most sure about. You can end the turn at any time.'
}

function pairTip({ you, game }) {
  if (you.team === 'observers') return 'They each see only their own key, and you see neither. Which cards would you pick?'
  if (you.team === game.turn) {
    return game.clue ? 'Keep a straight face! Your partner may only learn from your clue, not from your reactions.'
      : 'Your partner has to find the gold words you see. Check your clue against both assassins before you send it.'
  }
  if (!game.clue) return 'Use the time to look for two or three of your own gold words that go together.'
  if (game.guessesUsed > 0) return 'You can go on for as long as you are right, for example with an earlier clue.'
  return "The small dots are your own key. Only your partner's key counts now, so don't let them mislead you."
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
  $('#hide-tips').addEventListener('click', () => {
    show(false)
    $('#turn-headline').focus({ preventScroll: true })    // the button is gone
  })
}
