// What is different on the page in a game for two players.
import { clueText, plural, shorten } from './text.js'

export const isPair = state => state.game.kind === 'pair'
export const otherTeam = team => team === 'red' ? 'blue' : 'red'

export const partner = (state, team) => state.players.find(player => player.team === team)
export const partnerName = (state, team) => partner(state, team)?.nickname || 'Your partner'

// Whose move it is.
export const actingTeam = ({ game }) => game.clue ? otherTeam(game.turn) : game.turn

// They win or lose together, so the end has a color of its own.
export const pairColor = state => !state.game.over ? actingTeam(state) : state.game.won ? 'gold' : 'lost'

// Who may tap cards, once there is a clue.
export const guessingTeam = ({ game }) => game.kind === 'pair' ? otherTeam(game.turn) : game.turn

// How both of them feel at the end.
export const pairMood = ({ won, endReason }) =>
  won ? { mood: 'happy', pose: 'dance' } : { mood: endReason === 'assassin' ? 'dizzy' : 'sad', pose: null }

export function describePairTurn(state) {
  const { game, you } = state
  const watching = you.team === 'observers'
  if (game.over) return describeEnd(game, watching)

  const missing = ['red', 'blue'].filter(team => !partner(state, team))
  if (missing.length > 0) {
    return {
      status: 'A game for two',
      headline: watching ? 'Waiting for players' : 'Waiting for your partner',
      detail: watching ? 'You can take the empty place below.' : 'Tap Invite to send them the link.',
    }
  }

  const giver = partnerName(state, game.turn)
  const guesser = partnerName(state, otherTeam(game.turn))
  if (!game.clue) {
    const alone = game.remaining[otherTeam(game.turn)] === 0
    if (you.team !== game.turn) {
      return { status: `${giver}'s turn`, headline: 'Waiting for a clue', detail: `${giver} is thinking.` }
    }
    return {
      status: 'Your turn',
      headline: 'Give a clue',
      detail: alone ? `All of ${guesser}'s words are found, so the clues are up to you.` : 'Tap the gold words it is about first.',
    }
  }
  const { proposal } = state.players.find(player => player.id === you.id)
  const confirm = you.canConfirm
    && (proposal === 'end' ? 'Press End turn again to confirm' : `Tap ${shorten(game.board[proposal].word)} again to flip it`)
  const found = game.guessesUsed === 0 ? '' : `${plural(game.guessesUsed, 'word', 'words')} found. `
  return you.team === otherTeam(game.turn)
    ? { status: `${giver}'s clue for you`, headline: clueText(game.clue), detail: confirm || `${found}${found ? 'Go on, or end the turn.' : 'Which words does it mean?'}` }
    : { status: `${guesser} is guessing`, headline: clueText(game.clue), detail: found || 'No hints!' }
}

function describeEnd({ won, endReason, turnsLeft, goldLeft }, watching) {
  const they = watching ? 'They' : 'You'
  if (won) {
    return {
      status: 'Game over',
      headline: `${they} did it!`,
      detail: turnsLeft === 1 ? 'Every gold word, on the very last turn.' : `Every gold word, with ${plural(turnsLeft - 1, 'turn', 'turns')} to spare.`,
    }
  }
  return {
    status: 'Game over',
    headline: endReason === 'assassin' ? 'The assassin!' : 'Out of turns',
    detail: `${plural(goldLeft, 'gold word was', 'gold words were')} still hidden.`,
  }
}
