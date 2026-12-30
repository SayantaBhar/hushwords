const { test } = require('node:test')
const assert = require('node:assert/strict')
const { PairGame, TURNS } = require('../server/pair-game.js')
const { Room, PRIVATE } = require('../server/room.js')
const { cardPacks, settings, words } = require('./helpers.js')

const other = team => team === 'red' ? 'blue' : 'red'
const newGame = () => new PairGame(1, words.slice(0, 25))
// A card that is still in play, by what it is on the clue giver's and the guesser's key.
const find = (game, type, guesserType) => game.board.findIndex(tile => !tile.flipped && tile.missedBy.length === 0 &&
  tile.key[game.turn] === type && (!guesserType || tile.key[other(game.turn)] === guesserType))

// The rules
////////////////////////////////////////////////////////////////////////////

test('each key has 8 gold words and 2 assassins, with 14 gold words in total', () => {
  for (let i = 0; i < 50; i++) {
    const game = newGame()
    for (const team of ['red', 'blue']) {
      const count = type => game.board.filter(tile => tile.key[team] === type).length
      assert.deepEqual([count('gold'), count('death'), count('neutral')], [8, 2, 15])
    }
    assert.equal(game.board.length, 25)
    assert.equal(game.goldLeft, 14)
    assert.equal(game.turnsLeft, TURNS)
  }
})

test("the clue giver's key decides, and a gold word keeps the turn", () => {
  const game = newGame()
  const giver = game.turn
  game.flipTile(find(game, 'gold', 'neutral'), 'A')
  assert.deepEqual([game.turn, game.goldLeft, game.turnsLeft], [giver, 13, 9])
  assert.deepEqual([game.remaining(giver), game.remaining(other(giver))], [7, 8])
  game.flipTile(find(game, 'gold', 'gold'), 'A')
  assert.deepEqual([game.remaining(giver), game.remaining(other(giver))], [6, 7], 'a shared word counts for both')
  game.flipTile(find(game, 'gold', 'death'), 'A')
  assert.equal(game.over, false, "the guesser's own assassin does not matter")
})

test('a miss ends the turn, but the other player can still find that word', () => {
  const game = newGame()
  const giver = game.turn
  const index = find(game, 'neutral', 'gold')
  game.declareClue('HINT', '1')
  game.flipTile(index, 'A')
  assert.deepEqual([game.turn, game.turnsLeft, game.clue], [other(giver), 8, null])
  assert.deepEqual([game.board[index].flipped, game.board[index].missedBy], [false, [other(giver)]])

  game.flipTile(index, 'B')
  assert.deepEqual([game.board[index].flipped, game.board[index].type, game.goldLeft], [true, 'gold', 13])
})

test('nobody can miss the same word twice, and it is out of the game once both have', () => {
  const game = newGame()
  const index = find(game, 'neutral', 'neutral')
  game.flipTile(index, 'A')
  game.switchTurn()
  const before = JSON.stringify(game)
  game.flipTile(index, 'A')
  assert.equal(JSON.stringify(game), before)
  game.switchTurn()
  game.flipTile(index, 'B')
  assert.deepEqual([game.board[index].flipped, game.board[index].type], [true, 'neutral'])
})

test('the assassin ends the game for both', () => {
  const game = newGame()
  game.flipTile(find(game, 'death'), 'A')
  assert.deepEqual([game.over, game.won, game.endReason], [true, false, 'assassin'])
})

test('a gold word that turned out to be an assassin was not found', () => {
  const game = newGame()
  const guesser = other(game.turn)
  game.flipTile(find(game, 'death', 'gold'), 'A')
  assert.deepEqual([game.endReason, game.goldLeft, game.remaining(guesser)], ['assassin', 14, 8])
})

test('every turn is in the recap, also when one player gives all the clues', async () => {
  const { turnsOf } = await import('../public/js/recap.js')
  const game = newGame()
  const giver = game.turn
  game.board.filter(tile => tile.key[other(giver)] === 'gold').forEach(tile => { tile.flipped = true })
  game.declareClue('HINT', '1')
  game.flipTile(find(game, 'neutral'), 'A')
  assert.equal(game.turn, giver)
  game.endTurn('time')
  game.declareClue('HINT', '1')
  game.endTurn('player')
  assert.deepEqual(turnsOf(game.log).map(({ clue, flips, end }) => [!!clue, flips.length, end]),
    [[true, 1, null], [false, 0, 'time'], [true, 0, 'player']])
})

test('the game is lost when the turns run out', () => {
  const game = newGame()
  for (let i = 0; i < TURNS - 1; i++) game.endTurn('player')
  assert.deepEqual([game.over, game.turnsLeft], [false, 1])
  game.endTurn('player')
  assert.deepEqual([game.over, game.won, game.endReason], [true, false, 'turns'])
})

test('it is won by finding every gold word, and nobody gives clues for nothing', () => {
  const game = newGame()
  const giver = game.turn
  while (game.turn === giver) game.flipTile(find(game, 'gold'), 'A')
  assert.equal(game.log.at(-1).reason, 'done')
  assert.equal(game.goldLeft, 6)
  game.endTurn('player')
  assert.equal(game.turn, other(giver), 'the other one has no words left')
  while (!game.over) game.flipTile(find(game, 'gold'), 'B')
  assert.deepEqual([game.won, game.goldLeft, game.turnsLeft], [true, 0, 7])
})

test('a win on the very last turn counts', () => {
  const game = newGame()
  game.turnsLeft = 1
  game.board.forEach(tile => { tile.flipped = true })
  game.board.find(tile => tile.key[game.turn] === 'gold').flipped = false
  game.flipTile(find(game, 'gold'), 'A')
  assert.deepEqual([game.won, game.turnsLeft], [true, 1])
})

// In a room
////////////////////////////////////////////////////////////////////////////

function setUpPair(overrides = {}) {
  const clock = { time: 1_000_000 }
  const room = new Room('Test', '', { ...settings, ...overrides }, cardPacks, { now: () => clock.time, kind: 'pair' })
  const ann = room.addPlayer('Ann', 'ann')
  const bob = room.addPlayer('Bob', 'bob')
  room.start(ann, room.game.id)
  const giver = () => [ann, bob].find(player => player.team === room.game.turn)
  const guesser = () => [ann, bob].find(player => player.team !== room.game.turn)
  const click = (player, index) => room.clickTile(player, index, room.game.id, room.game.turnNumber)
  // Guesses have to be confirmed.
  const flip = (player, index) => {
    const result = click(player, index)
    if (result !== true) return result
    clock.time += 500
    return click(player, index)
  }
  return { room, clock, ann, bob, giver, guesser, click, flip }
}

test('nobody is sent the key of their partner, or of anyone if they only watch', () => {
  const { room, ann, bob, giver, guesser, click, flip } = setUpPair()
  const watcher = room.addPlayer('Cleo')
  assert.equal(watcher.team, 'observers')
  assert.equal(click(giver(), find(room.game, 'gold', 'neutral')), PRIVATE)
  for (const stage of ['choosing', 'clue given', 'after a miss']) {
    if (stage === 'clue given') room.declareClue(giver(), 'HINT', '1')
    if (stage === 'after a miss') flip(guesser(), find(room.game, 'neutral', 'gold'))
    for (const player of [ann, bob]) {
      const { board } = room.viewFor(player).game
      assert.deepEqual(board.map(tile => tile.type), room.game.board.map(tile => tile.key[player.team]), stage)
      assert.ok(board.every(tile => !('key' in tile)))
    }
    assert.ok(room.viewFor(watcher).game.board.every(tile => tile.type === null))
    const [first] = room.game.log
    const knowsLinks = player => room.viewFor(player).game.board.some(tile => tile.clues.length > 0)
    if (first) {
      assert.deepEqual([ann, bob, watcher].map(knowsLinks), [ann, bob, watcher].map(player => player.team === first.team))
      assert.equal(room.viewFor(watcher).game.log[0].words, undefined)
    } else {
      assert.deepEqual(room.viewFor(guesser()).game.clueWords, [])
    }
  }
})

test('one gives the clue, the other guesses, and nobody else can do either', () => {
  const { room, clock, giver, guesser, click, flip } = setUpPair()
  const watcher = room.addPlayer('Cleo')
  const [first, second] = [giver(), guesser()]
  const gold = find(room.game, 'gold')
  assert.match(click(second, gold), /Wait for the clue/)
  assert.equal(room.declareClue(second, 'HINT', '1'), false)
  assert.equal(room.declareClue(watcher, 'HINT', '1'), false)
  assert.equal(room.declareClue(first, 'HINT', '1'), true)
  assert.equal(click(first, gold), false)
  assert.equal(click(watcher, gold), false)
  assert.equal(click(second, gold), true)
  assert.equal(room.game.board[gold].flipped, false, 'not until they confirm')
  assert.deepEqual([first, second].map(player => room.viewFor(player).you.canConfirm), [false, true])
  assert.equal(click(second, gold), false, 'a double click does not count')
  clock.time += 500
  assert.equal(click(second, gold), true)
  assert.equal(room.game.board[gold].flipped, true)
  assert.equal(room.endTurn(first, room.game.id, room.game.turnNumber), false)
  assert.equal(room.endTurn(second, room.game.id, room.game.turnNumber), true)
  assert.equal(giver(), first)
  clock.time += 500
  assert.equal(room.endTurn(second, room.game.id, room.game.turnNumber), true)
  assert.equal(giver(), second)
})

test('wins and losses together are counted', () => {
  const { room, giver, guesser, flip } = setUpPair()
  room.declareClue(giver(), 'HINT', '1')
  flip(guesser(), find(room.game, 'death'))
  assert.deepEqual(room.pairScore, { won: 0, lost: 1 })
  assert.equal(room.newGame(giver(), room.game.id), true)
  assert.equal(room.start(giver(), room.game.id), true)
  room.game.board.forEach(tile => { tile.flipped = true })
  room.game.board.find(tile => tile.key[room.game.turn] === 'gold').flipped = false
  room.declareClue(giver(), 'HINT', '1')
  flip(guesser(), find(room.game, 'gold'))
  assert.deepEqual(room.pairScore, { won: 1, lost: 1 })
  assert.deepEqual(room.score, { red: 0, blue: 0 })
})

test('an empty place can be taken, but nobody can see both keys', () => {
  const { room, ann, bob } = setUpPair()
  const watcher = room.addPlayer('Cleo', 'cleo')
  const [annsPlace, bobsPlace] = [ann.team, bob.team]
  assert.match(room.joinTeam(watcher, bobsPlace), /already playing/)
  room.joinTeam(bob, 'observers')
  assert.match(room.joinTeam(ann, bobsPlace), /other key/)
  assert.equal(room.joinTeam(watcher, bobsPlace), true)
  room.joinTeam(ann, 'observers')
  assert.match(room.joinTeam(bob, annsPlace), /other key/)

  // Whoever loses their connection can be replaced, and then watches.
  assert.equal(room.joinTeam(ann, annsPlace), true)
  room.disconnect(watcher)
  assert.equal(room.joinTeam(bob, bobsPlace), true)
  room.comeBack(watcher)
  assert.equal(watcher.team, 'observers')
  room.leave(bob)
  const dan = room.addPlayer('Dan')
  assert.equal(dan.team, bobsPlace)
  room.comeBack(bob)
  assert.equal(bob.team, 'observers')
})

test('the kind of game can only change in the lobby', () => {
  const room = new Room('Test', '', settings, cardPacks)
  const players = ['A', 'B', 'C', 'D'].map(name => room.addPlayer(name))
  const teams = players.map(player => player.team)
  room.becomeSpymaster(players[0])
  assert.equal(room.setKind(players[0], 'chess'), false)
  assert.equal(room.setKind(players[0], 'pair'), true)
  assert.equal(room.viewFor(players[0]).game.kind, 'pair')
  assert.deepEqual(players.map(player => player.role), Array(4).fill('guesser'))
  assert.deepEqual(players.map(player => player.team), [teams[0], teams[1], 'observers', 'observers'])
  assert.equal(room.becomeSpymaster(players[0]), false)
  assert.equal(room.chooseRole(players[0], players[0].team, 'spymaster'), false)
  assert.equal(room.start(players[0], room.game.id), true)

  const giver = players.find(player => player.team === room.game.turn)
  room.declareClue(giver, 'HINT', '1')
  assert.match(room.setKind(giver, 'teams'), /before the next game/)
  assert.equal(room.viewFor(giver).game.kind, 'pair')
  room.newGame(giver, room.game.id)
  assert.equal(room.setKind(giver, 'teams'), true)
  assert.equal(room.viewFor(giver).game.kind, 'teams')
  assert.deepEqual(players.map(player => [player.team, player.seenKey]), teams.map(team => [team, false]))
})

test('two people from the same team become partners', () => {
  const room = new Room('Test', '', settings, cardPacks)
  const [a, b] = ['A', 'B'].map(name => room.addPlayer(name))
  room.joinTeam(b, a.team)
  room.setKind(a, 'pair')
  assert.deepEqual([a.team, b.team].sort(), ['blue', 'red'])
})

test('a game for two starts when both are there, and shows no cards before', () => {
  const room = new Room('Test', '', settings, cardPacks, { kind: 'pair' })
  const ann = room.addPlayer('Ann')
  assert.match(room.start(ann, room.game.id), /partner/)
  const bob = room.addPlayer('Bob')
  const { game } = room.viewFor(bob)
  assert.deepEqual([game.kind, game.board, game.log, bob.seenKey], ['pair', [], [], false])
  assert.equal(room.start(bob, room.game.id), true)
  assert.deepEqual([ann.seenSide, bob.seenSide], [ann.team, bob.team])
})

test('the host decides who the two players are', () => {
  const room = new Room('Test', '', settings, cardPacks, { kind: 'pair' })
  const [ann, bob, cleo] = ['Ann', 'Bob', 'Cleo'].map(name => room.addPlayer(name))
  room.setLock(ann, 'teamsLocked', true)
  assert.match(room.movePlayer(ann, cleo.id, bob.team), /already playing/)
  const place = bob.team
  assert.equal(room.movePlayer(ann, bob.id, 'observers'), true)
  assert.match(room.joinTeam(cleo, place), /locked/)
  assert.equal(room.movePlayer(ann, cleo.id, place), true)
  room.start(ann, room.game.id)
  assert.equal(room.movePlayer(ann, ann.id, 'observers'), true)
  assert.match(room.movePlayer(ann, cleo.id, room.partner('red') ? 'blue' : 'red'), /^Cleo has seen the other key/)
  room.setLock(ann, 'hostOnly', true)
  assert.match(room.setKind(cleo, 'teams'), /host/)
})

test('the clock costs a turn, but waits for both players', () => {
  const { room, clock, ann, giver, guesser } = setUpPair()
  room.setMode(ann, 'timed')
  assert.equal(room.turnEndsAt, clock.time + 60_000)
  room.leave(guesser())
  assert.equal(room.turnEndsAt, null)
  room.comeBack(guesser())
  clock.time += 60_000
  const before = giver()
  assert.equal(room.tick(), true)
  assert.deepEqual([room.game.turnsLeft, giver() === before], [8, false])
})

test('the clock also waits for a partner who leaves after the clue, and then goes on', () => {
  const { room, clock, ann, giver, guesser } = setUpPair()
  room.setMode(ann, 'timed')
  room.declareClue(giver(), 'HINT', '1')
  clock.time += 20_000
  const gone = guesser()
  room.leave(gone)
  assert.equal(room.turnEndsAt, null)
  clock.time += 600_000
  assert.equal(room.tick(), false)
  assert.equal(room.game.turnsLeft, 9)
  room.comeBack(gone)
  assert.equal(room.turnEndsAt, clock.time + 40_000)
})

test('a saved game for two continues, and older saved rooms have the kind they had', () => {
  const { room, clock, ann, bob, giver, guesser, flip } = setUpPair()
  room.declareClue(giver(), 'HINT', '2')
  flip(guesser(), find(room.game, 'gold'))
  const saved = JSON.parse(JSON.stringify(room))
  const before = [ann, bob].map(player => room.viewFor(player))
  const restored = Room.restore(saved, settings, cardPacks, { now: () => clock.time })
  restored.players.forEach(player => restored.comeBack(player))
  assert.deepEqual(restored.players.map(player => restored.viewFor(player)), before)
  assert.equal(restored.game.goldLeft, 13)

  const old = JSON.parse(JSON.stringify(new Room('Old', '', settings, cardPacks)))
  for (const key of ['kind', 'pairScore']) delete old[key]
  delete old.game.kind
  const again = Room.restore(old, settings, cardPacks)
  assert.deepEqual([again.kind, again.game.kind, again.pairScore], ['teams', 'teams', { won: 0, lost: 0 }])
})
