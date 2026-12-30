const { Game, BOARD_SIZE, shuffle, otherTeam } = require('./game.js')

const TURNS = 9

// How many cards there are of each kind: what the red player's key says about
// them, and what the blue player's says. That is 8 gold words and 2 assassins on
// each key, and 14 different gold words to find. The rest means nothing to either.
const CARDS = [
  { red: 'gold', blue: 'gold', count: 2 },
  { red: 'gold', blue: 'neutral', count: 5 },
  { red: 'neutral', blue: 'gold', count: 5 },
  { red: 'gold', blue: 'death', count: 1 },
  { red: 'death', blue: 'gold', count: 1 },
  { red: 'death', blue: 'death', count: 1 },
]

// The rules of a game for two players who win or lose together. Each has a key
// of their own, and gives clues for the gold words on it. The other one guesses.
//
// Here "turn" is who gives the clue, so the key of that player decides what a
// card turns out to be. A card's own type is only known once it is flipped.
class PairGame extends Game {
  constructor(id, words, options) {
    super(id, words, options)
    this.kind = 'pair'
    this.turnsLeft = TURNS
  }

  deal(words, random) {
    const keys = CARDS.flatMap(({ red, blue, count }) => Array.from({ length: count }, () => ({ red, blue })))
    while (keys.length < BOARD_SIZE) keys.push({ red: 'neutral', blue: 'neutral' })
    const shuffled = shuffle(keys, random)
    this.board = words.map((word, i) => ({
      word, key: shuffled[i], type: null, flipped: false, missedBy: [], clues: [],
    }))
  }

  get guesser() {
    return otherTeam(this.turn)
  }

  // The gold words on one player's key that are still to be found.
  remaining(team) {
    return this.board.filter(tile => tile.key[team] === 'gold' && (!tile.flipped || tile.type === 'death')).length
  }

  // A word that turned out to be an assassin was never found, even if it is
  // gold on the other key.
  get goldLeft() {
    return this.board.filter(tile => Object.values(tile.key).includes('gold') && (!tile.flipped || tile.type === 'death')).length
  }

  get won() {
    return this.endReason === 'agents'
  }

  get guessesAllowed() {
    return null
  }

  flipTile(index, playerName) {
    const tile = this.board[index]
    if (this.over || tile.flipped || tile.missedBy.includes(this.guesser)) return
    const type = tile.key[this.turn]
    this.guessesUsed++
    this.log.push({ event: 'flip', team: this.turn, word: tile.word, type, playerName })

    if (type === 'neutral') {
      // It may still be a gold word on the guesser's own key.
      tile.missedBy.push(this.guesser)
      if (tile.missedBy.length === 2) Object.assign(tile, { flipped: true, type })
      return this.switchTurn()
    }
    Object.assign(tile, { flipped: true, type })
    if (type === 'death') this.finish(null, 'assassin')
    else if (this.goldLeft === 0) this.finish(null, 'agents')
    else if (this.remaining(this.turn) === 0) this.endTurn('done')
  }

  // Someone whose words have all been found has no more clues to give.
  switchTurn() {
    this.turnsLeft--
    if (this.turnsLeft === 0) return this.finish(null, 'turns')
    super.switchTurn()
    if (this.remaining(this.turn) === 0) this.turn = otherTeam(this.turn)
  }
}

module.exports = { PairGame, TURNS }
