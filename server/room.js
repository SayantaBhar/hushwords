const crypto = require('crypto')
const { Game, BOARD_SIZE, shuffle, otherTeam } = require('./game.js')
const { PairGame } = require('./pair-game.js')
const { parseCustomWords, CUSTOM_PACK } = require('./words.js')

const TEAMS = ['red', 'blue']
const END_TURN = 'end'    // a guess proposal is a tile index or END_TURN
const MIN_TIMER = 30
const MAX_TIMER = 300
const MAX_SEATS = 100
const CONFIRM_DELAY = 400  // in milliseconds, so that a double click can't confirm a pick by accident
const SAVE_FORMAT = 1      // increase it when older saved rooms can no longer be restored

const PRIVATE = { private: true }
const GAMES = { teams: Game, pair: PairGame }
const NO_CARDS = { winner: null, remaining: { red: 0, blue: 0 }, clueWords: [], board: [], log: [] }    // in the lobby

const ROOM_OPTIONS = {
  kind: ['teams', 'pair'],
  difficulty: ['normal', 'hard'],
  mode: ['casual', 'timed'],
  consensus: ['single', 'consensus'],
}

// A room, its players and its current game.
//
// Every action takes the player making it and returns
//   true      something changed, so everyone needs an update
//   PRIVATE   something changed that only this player may know about
//   false     the action was ignored
//   a string  the action was refused, with a message for the player
//
// In a game for two players, each has one of the two teams to themselves, and
// everyone else watches. There are no spymasters.
class Room {
  constructor(name, password, settings, cardPacks, { now = Date.now, random = Math.random, kind = settings.kind } = {}) {
    this.name = name
    this.password = password
    this.settings = settings
    this.cardPacks = cardPacks
    this.now = now
    this.random = random

    this.players = []         // everyone with a seat, see leave()
    this.nextPlayerId = 1
    this.hostId = null       // whoever created the room, until they leave or pass it on
    this.teamsLocked = false // only the host can move people
    this.hostOnly = false    // only the host can change settings and start games
    this.removed = []        // the browserIds of players the host removed
    this.kind = kind
    this.difficulty = settings.difficulty
    this.mode = settings.mode
    this.consensus = settings.consensus
    this.timerSeconds = 60
    this.turnEndsAt = null
    this.timeHeld = null     // what was left of the turn when the clock had to wait
    this.score = { red: 0, blue: 0 }
    this.pairScore = { won: 0, lost: 0 }
    this.palette = { red: settings.redPalette[0], blue: settings.bluePalette[0] }

    this.enabledPacks = settings.defaultCardPacks.filter(pack => cardPacks.has(pack))
    this.customWords = []
    this.usedWords = new Set()
    this.nextGameId = 1
    this.inLobby = true      // choosing teams and roles, before each game
    this.dealGame()
    this.usedWords.clear()   // nobody will see these cards, start() deals again
    this.packsChanged()
  }

  // Players
  ////////////////////////////////////////////////////////////////////////////

  // browserId is a secret that the browser remembers. Check seatOf() first: a
  // browser has one seat, so people can't get a second vote by opening the
  // invite link again, or guess after they have seen the key. It only stops
  // casual cheating: another browser has another id.
  // Returns null if the room is full.
  addPlayer(nickname, browserId = null) {
    if (this.players.length >= MAX_SEATS) {
      const expendable = this.players.find(player => player.away && !player.seenKey)
      if (!expendable) return null
      this.players = this.players.filter(player => player !== expendable)
    }
    const player = {
      id: this.nextPlayerId++,
      token: crypto.randomBytes(16).toString('hex'),  // secret, lets a player resume after a disconnect
      browserId,
      nickname: this.uniqueNickname(nickname),
      team: this.teamForNewcomer(),
      role: 'guesser',
      seenKey: false,
      seenSide: null,       // whose key, in a game for two players
      retiredFrom: null,
      proposal: null,
      lastGuessAt: 0,
      skipped: false,       // the team continues without them, until they pick something
      lastActiveAt: this.now(),
      afkWarned: false,
      connected: true,
      disconnectedAt: null,
      away: false,
      quit: false,
    }
    this.players.push(player)
    this.host ?? this.findHost()
    if (this.isPair) this.showKey(player)
    return player
  }

  teamForNewcomer() {
    if (this.teamsLocked) return 'observers'
    if (this.isPair) return TEAMS.find(team => !this.partner(team)) || 'observers'
    return this.teamSize('red') > this.teamSize('blue') ? 'blue' : 'red'
  }

  uniqueNickname(nickname, owner = null) {
    const taken = name => this.present.some(player => player !== owner && player.nickname === name)
    let name = nickname
    for (let i = 1; taken(name); i++) name = `${nickname}(${i})`
    return name
  }

  // Players who are in the room, or were a moment ago.
  get present() {
    return this.players.filter(player => !player.away)
  }

  disconnect(player) {
    player.connected = false
    player.disconnectedAt ??= this.now()
    player.proposal = null
  }

  // The player is no longer shown, but keeps their seat in case they return.
  // quit is for those who left on purpose, rather than losing their connection.
  leave(player, { quit = false } = {}) {
    this.disconnect(player)
    player.away = true
    player.quit = quit
    if (player.id === this.hostId) this.findHost()
    this.updateTimer()
  }

  seatOf(browserId) {
    return this.players.find(player => browserId && player.browserId === browserId)
  }

  // lastActiveAt is when they last did something, which may be before they left.
  comeBack(player, nickname = player.nickname, lastActiveAt = this.now()) {
    const spymaster = this.spymaster(player.team)
    if (player.role === 'spymaster' && spymaster && spymaster !== player) {
      if (this.inLobby) player.role = 'guesser'
      else this.retire(player)
    }
    const partner = this.isPair && this.isPlaying(player) && this.partner(player.team)
    if (partner && partner !== player) this.retire(player)
    player.nickname = this.uniqueNickname(nickname, player)
    player.connected = true
    player.disconnectedAt = null
    player.away = false
    player.quit = false
    player.skipped = false
    player.lastActiveAt = lastActiveAt
    player.afkWarned = false
    this.host ?? this.findHost()
    if (this.isPair) this.showKey(player)
    this.updateTimer()
  }

  // For a spymaster or partner who was replaced. They've seen the key, so they can only
  // watch until the next game.
  retire(player) {
    player.retiredFrom = player.team
    player.team = 'observers'
    player.role = 'guesser'
  }

  teamSize(team) {
    return this.present.filter(player => player.team === team).length
  }

  spymaster(team) {
    return this.present.find(player => player.team === team && player.role === 'spymaster')
  }

  // Those who lost their connection don't hold up the rest of the team.
  guessers(team) {
    return this.players.filter(player => player.team === team && player.role === 'guesser' && player.connected)
  }

  // The players whose votes count.
  voters(team) {
    const guessers = this.guessers(team)
    const taking = guessers.filter(player => !player.skipped)
    return taking.length > 0 ? taking : guessers
  }

  isPlaying(player) {
    return TEAMS.includes(player.team)
  }

  // Two players
  ////////////////////////////////////////////////////////////////////////////

  get isPair() {
    return this.kind === 'pair'
  }

  partner(team) {
    return this.present.find(player => player.team === team)
  }

  // Partners see their key all the time.
  showKey(player) {
    if (this.inLobby || !this.isPlaying(player)) return
    player.seenKey = true
    player.seenSide = player.team
  }

  takePlace(player, team) {
    const current = this.partner(team)
    if (current?.connected) return 'Someone is already playing there.'
    if (!this.inLobby && !this.game.over && player.seenSide && player.seenSide !== team) {
      return "You've seen the other key, so you can't change places until the next game."
    }
    if (current) this.retire(current)
    player.team = team
    player.retiredFrom = null
    player.proposal = null
    this.showKey(player)
    this.updateTimer()
    return true
  }

  // Leaves one player on each side, if there are enough. The others watch, and
  // get their team back when the room returns to playing in teams.
  seatPartners() {
    const connectedFirst = [...this.present].sort((a, b) => b.connected - a.connected)
    TEAMS.forEach(team => {
      connectedFirst.filter(player => player.team === team).slice(1).forEach(player => this.retire(player))
    })
    TEAMS.filter(team => !this.partner(team)).forEach(team => {
      const player = connectedFirst.find(player => player.retiredFrom && player.connected)
      if (player) Object.assign(player, { team, retiredFrom: null })
    })
  }

  // For the kind of game that is played next.
  prepareSeats() {
    this.players.forEach(player => {
      player.role = 'guesser'
      if (!this.isPair) {
        player.team = player.retiredFrom || player.team
        player.retiredFrom = null
      }
      player.seenKey = false
      player.seenSide = null
    })
    if (this.isPair) this.seatPartners()
  }

  joinTeam(player, team) {
    if (![...TEAMS, 'observers'].includes(team) || team === player.team) return false
    if (this.teamsLocked && player !== this.host) return 'The host has locked the teams.'
    return this.moveToTeam(player, team)
  }

  moveToTeam(player, team) {
    if (this.isPair && team !== 'observers') return this.takePlace(player, team)
    if (team === 'observers' || this.game.over || this.inLobby) {
      player.role = 'guesser'
    } else if (player.seenKey) {
      // Anyone who has seen the key can't go back to guessing in this game.
      if (this.spymaster(team)) return "You've seen the key, so you can't guess until the next game."
      player.role = 'spymaster'
    }
    player.team = team
    player.retiredFrom = null
    player.proposal = null
    player.skipped = false
    this.updateTimer()
    return true
  }

  // Before the game, people can still change their mind about their role.
  chooseRole(player, team, role) {
    if (!this.inLobby || this.isPair || !TEAMS.includes(team) || !['spymaster', 'guesser'].includes(role)) return false
    if (team === player.team && role === player.role) return false
    const current = this.spymaster(team)
    if (role === 'spymaster' && current?.connected && current !== player) return `${current.nickname} is already the spymaster.`
    if (team !== player.team) {
      const moved = this.joinTeam(player, team)
      if (moved !== true) return moved
    }
    if (role === 'spymaster' && current) current.role = 'guesser'
    player.role = role
    return true
  }

  becomeSpymaster(player) {
    if (this.isPair) return false
    if (this.inLobby) return this.isPlaying(player) ? this.chooseRole(player, player.team, 'spymaster') : 'Join a team first.'
    if (this.game.over) return 'Start a new game first.'
    if (!this.isPlaying(player)) return 'Join a team first.'
    if (player.role === 'spymaster') return false
    const current = this.spymaster(player.team)
    if (current?.connected) return 'Your team already has a spymaster.'
    if (current) this.retire(current)
    player.role = 'spymaster'
    player.seenKey = true
    player.proposal = null
    this.updateTimer()
    return true
  }

  // Spymasters stay where they are, since they've seen the key.
  randomizeTeams(player) {
    if (this.isPair) return false
    if (this.teamsLocked && player !== this.host) return 'The host has locked the teams.'
    const refusal = this.refuseChange(player)
    if (refusal) return refusal
    const sizes = { red: 0, blue: 0 }
    TEAMS.forEach(team => { if (this.spymaster(team)) sizes[team]++ })
    const guessers = this.present.filter(p => this.isPlaying(p) && p.role === 'guesser')
    shuffle(guessers, this.random).forEach(guesser => {
      const team = sizes.red === sizes.blue
        ? (this.random() < 0.5 ? 'red' : 'blue')
        : (sizes.red < sizes.blue ? 'red' : 'blue')
      guesser.team = team
      guesser.proposal = null
      sizes[team]++
    })
    return true
  }

  // The host
  ////////////////////////////////////////////////////////////////////////////

  get host() {
    return this.present.find(player => player.id === this.hostId)
  }

  findHost() {
    const next = this.present.find(player => player.connected) || this.present[0]
    this.hostId = next?.id ?? null
  }

  // Returns why the player can't change the room, if they can't.
  refuseChange(player) {
    if (player === this.host) return null
    if (this.hostOnly) return 'Only the host can do that.'
    return this.isPlaying(player) ? null : 'Join a team first.'
  }

  // For what the host does to other players.
  asHost(player, targetId, action) {
    if (player !== this.host) return 'Only the host can do that.'
    const target = this.present.find(({ id }) => id === targetId)
    return target ? action(target) : false
  }

  setLock(player, lock, value) {
    if (player !== this.host) return 'Only the host can do that.'
    if (!['teamsLocked', 'hostOnly'].includes(lock) || typeof value !== 'boolean' || this[lock] === value) return false
    this[lock] = value
    return true
  }

  makeHost(player, targetId) {
    return this.asHost(player, targetId, target => {
      if (target === player) return false
      this.hostId = target.id
      return true
    })
  }

  movePlayer(player, targetId, team) {
    return this.asHost(player, targetId, target => {
      if (![...TEAMS, 'observers'].includes(team) || team === target.team) return false
      const result = this.moveToTeam(target, team)
      if (typeof result !== 'string') return result
      if (this.isPair && this.partner(team)?.connected) return result
      return `${target.nickname} has seen the ${this.isPair ? 'other key' : 'key'}, so they can't ${this.isPair ? 'change places' : 'guess'} until the next game.`
    })
  }

  // They lose their seat, and can't come back with the same browser.
  removePlayer(player, targetId) {
    return this.asHost(player, targetId, target => {
      if (target === player) return false
      this.disconnect(target)
      this.players = this.players.filter(other => other !== target)
      if (target.browserId) this.removed = [...this.removed, target.browserId].slice(-MAX_SEATS)
      this.updateTimer()
      return true
    })
  }

  // Room settings
  ////////////////////////////////////////////////////////////////////////////

  // The players take their places for it at once, so not during a game.
  setKind(player, kind) {
    const refusal = this.refuseChange(player)
    if (refusal) return refusal
    if (!ROOM_OPTIONS.kind.includes(kind) || kind === this.kind) return false
    if (!this.inLobby) return 'You can change this before the next game starts.'
    this.kind = kind
    this.prepareSeats()
    return true
  }

  // In hard mode the assassin is hidden from spymasters, so the difficulty
  // can't change once one of them has seen the key.
  get difficultyLocked() {
    return !this.game.over && !this.inLobby && this.players.some(player => player.seenKey)
  }

  setDifficulty(player, difficulty) {
    const refusal = this.refuseChange(player)
    if (refusal) return refusal
    if (!ROOM_OPTIONS.difficulty.includes(difficulty)) return false
    if (this.difficultyLocked) return 'The difficulty is fixed once a spymaster has seen the key.'
    this.difficulty = difficulty
    return true
  }

  setMode(player, mode) {
    const refusal = this.refuseChange(player)
    if (refusal) return refusal
    if (!ROOM_OPTIONS.mode.includes(mode) || mode === this.mode) return false
    this.mode = mode
    this.resetTimer()
    return true
  }

  setTimer(player, seconds) {
    const refusal = this.refuseChange(player)
    if (refusal) return refusal
    if (!Number.isInteger(seconds) || seconds < MIN_TIMER || seconds > MAX_TIMER) return false
    if (seconds === this.timerSeconds) return false
    this.timerSeconds = seconds
    this.resetTimer()
    return true
  }

  setConsensus(player, consensus) {
    const refusal = this.refuseChange(player)
    if (refusal) return refusal
    if (!ROOM_OPTIONS.consensus.includes(consensus) || consensus === this.consensus) return false
    this.consensus = consensus
    this.clearProposals()
    return true
  }

  setColor(player, team, name) {
    const refusal = this.refuseChange(player)
    if (refusal) return refusal
    if (!TEAMS.includes(team)) return false
    const palette = this.settings[team + 'Palette'].find(p => p.name === name)
    if (!palette) return false
    if (this.palette[otherTeam(team)].name === name) return 'The other team is already using that color.'
    this.palette[team] = palette
    return true
  }

  resetScore(player) {
    const refusal = this.refuseChange(player)
    if (refusal) return refusal
    this.score = { red: 0, blue: 0 }
    this.pairScore = { won: 0, lost: 0 }
    return true
  }

  // Words
  ////////////////////////////////////////////////////////////////////////////

  get availablePacks() {
    return [...this.cardPacks.keys(), ...(this.settings.allowCustomCardPack ? [CUSTOM_PACK] : [])]
  }

  // Without enabled, it changes to the opposite.
  togglePack(player, pack, enabled = !this.enabledPacks.includes(pack)) {
    const refusal = this.refuseChange(player)
    if (refusal) return refusal
    if (!this.availablePacks.includes(pack) || typeof enabled !== 'boolean') return false
    const others = this.enabledPacks.filter(name => name !== pack)
    this.enabledPacks = enabled ? [...others, pack] : others
    this.packsChanged()
    return true
  }

  setCustomWords(player, text) {
    const refusal = this.refuseChange(player)
    if (refusal) return refusal
    if (!this.settings.allowCustomCardPack || typeof text !== 'string') return false
    this.customWords = parseCustomWords(text)
    this.packsChanged()
    return true
  }

  // Building the pool is slow with many packs, and every update needs its size.
  get wordPool() {
    this.cachedPool ??= [...new Set(this.enabledPacks.flatMap(
      pack => pack === CUSTOM_PACK ? this.customWords : this.cardPacks.get(pack)))]
    return this.cachedPool
  }

  get unusedWords() {
    this.cachedUnused ??= this.wordPool.filter(word => !this.usedWords.has(word))
    return this.cachedUnused
  }

  packsChanged() {
    this.cachedPool = null
    this.cachedUnused = null
  }

  // Playing
  ////////////////////////////////////////////////////////////////////////////

  // gameId is the game the player is looking at, so that two people starting
  // a new game at the same time don't start two.
  newGame(player, gameId) {
    const refusal = this.refuseChange(player)
    if (refusal) return refusal
    if (gameId !== this.game.id || this.inLobby) return false
    if (this.tooFewWords) return this.tooFewWords
    this.inLobby = true
    this.prepareSeats()
    this.clearProposals()
    this.resetTimer()
    return true
  }

  // Deals the cards, once everyone has a team and a role.
  start(player, gameId) {
    const refusal = this.refuseChange(player)
    if (refusal) return refusal
    if (gameId !== this.game.id || !this.inLobby) return false
    if (this.tooFewWords) return this.tooFewWords
    if (this.isPair && !this.isStaffed) return 'Wait for your partner to join.'
    this.inLobby = false
    this.dealGame()
    return true
  }

  get tooFewWords() {
    const { length } = this.wordPool
    return length < BOARD_SIZE && `A board needs ${BOARD_SIZE} different words, but the selected packs only have ${length}.`
  }

  dealGame() {
    const pool = this.wordPool
    let unused = this.unusedWords
    if (unused.length < BOARD_SIZE) {
      this.usedWords.clear()
      unused = pool
    }
    const words = shuffle(unused, this.random).slice(0, BOARD_SIZE)
    words.forEach(word => this.usedWords.add(word))
    this.cachedUnused = null

    this.game = new GAMES[this.kind](this.nextGameId++, words, {
      enforceGuessLimit: this.settings.enforceGuessLimit,
      random: this.random,
    })
    this.players.forEach(player => {
      if (player.away) player.role = 'guesser'
      player.seenKey = player.role === 'spymaster'
      player.skipped = false
      if (this.isPair && !player.away) this.showKey(player)
    })
    this.clearProposals()
    this.resetTimer()
  }

  // gameId and turnNumber are what the player was looking at. A click that was
  // on its way while the turn changed must not flip a card.
  isCurrentTurn(gameId, turnNumber) {
    return !this.inLobby && gameId === this.game.id && turnNumber === this.game.turnNumber && !this.game.over
  }

  clickTile(player, index, gameId, turnNumber) {
    const game = this.game
    if (!this.isCurrentTurn(gameId, turnNumber)) return false
    if (!Number.isInteger(index) || !game.board[index] || game.board[index].flipped) return false

    if (this.isPair && player.team !== game.turn) {
      if (!this.isPlaying(player) || game.board[index].missedBy.includes(player.team)) return false
      if (!this.canGuess) return 'Wait for the clue.'
      return this.decide(player, index, () => game.flipTile(index, player.nickname))
    }
    if (this.givesClues(player)) {
      if (player.team !== game.turn || game.clue) return false
      game.toggleClueWord(index)
      return PRIVATE    // don't even hint that they are choosing words
    }
    if (player.seenKey) return false    // a former spymaster, now observing
    if (player.team !== game.turn) {
      return this.settings.enableTrolling && this.propose(player, index)
    }
    if (!this.canGuess) return 'Wait for the clue.'
    return this.decide(player, index, () => game.flipTile(index, player.nickname))
  }

  givesClues(player) {
    return this.isPair ? this.isPlaying(player) : player.role === 'spymaster'
  }

  declareClue(player, word, count) {
    if (this.inLobby || !this.givesClues(player) || player.team !== this.game.turn) return false
    if (typeof word !== 'string' || typeof count !== 'string') return false
    return this.game.declareClue(word, count, player.nickname) || true
  }

  endTurn(player, gameId, turnNumber) {
    const game = this.game
    if (!this.isCurrentTurn(gameId, turnNumber)) return false
    if (this.isPair) {
      if (player.team !== game.guesser) return false
      if (!this.canGuess) return 'Wait for the clue.'
      return this.decide(player, END_TURN, () => game.endTurn('player'))
    }
    if (player.team !== game.turn) return false
    if (player.role === 'spymaster') {
      if (this.guessers(game.turn).length > 0) return false
      game.endTurn('player')
      this.afterMove()
      return true
    }
    if (!this.canGuess) return 'Wait for the clue.'
    return this.decide(player, END_TURN, () => game.endTurn('player'))
  }

  get canGuess() {
    return !this.inLobby && !this.game.over && (!!this.game.clue || !this.settings.requireClue)
  }

  // Makes a move. Moves can't be undone, so a player who decides alone has to
  // propose it first, and then confirm it by proposing it again. If the room is
  // set to that, the whole team has to agree instead.
  //
  // The team can also come to agree because the last player to disagree left.
  // That doesn't make the move by itself, someone has to confirm it.
  decide(player, proposal, move) {
    player.skipped = false
    if (this.canConfirm(player, proposal)) {
      if (this.now() - player.lastGuessAt < CONFIRM_DELAY) return false
    } else {
      const result = this.propose(player, proposal, { hurry: this.decidesAlone(player) })
      if (result !== true || this.decidesAlone(player) || !this.isUnanimous(proposal)) return result
    }
    move()
    this.afterMove()
    return true
  }

  get guessingTeam() {
    return this.isPair ? this.game.guesser : this.game.turn
  }

  decidesAlone(player) {
    return this.isPair || this.consensus === 'single' || this.voters(player.team).length === 1
  }

  // Whether proposing the same thing again makes the move, rather than taking
  // the proposal back.
  canConfirm(player, proposal = player.proposal) {
    return this.canGuess && player.team === this.guessingTeam && player.role === 'guesser'
      && proposal !== null && player.proposal === proposal
      && (this.decidesAlone(player) || this.isUnanimous(proposal))
  }

  // Proposing the same thing again takes the proposal back.
  propose(player, proposal, { hurry = false } = {}) {
    if (player.proposal === proposal) {
      player.proposal = null
      return true
    }
    const now = this.now()
    if (!hurry && now - player.lastGuessAt < this.settings.minGuessDelay) return 'Wait a second before changing your pick.'
    player.proposal = proposal
    player.lastGuessAt = now
    return true
  }

  isUnanimous(proposal) {
    const voters = this.voters(this.guessingTeam)
    return voters.length > 0 && voters.every(player => player.proposal === proposal)
  }

  // The teammates without a pick, if everyone else has agreed on one.
  get undecided() {
    if (this.isPair || this.consensus === 'single' || !this.canGuess) return []
    const voters = this.voters(this.guessingTeam)
    const picks = new Set(voters.map(player => player.proposal).filter(proposal => proposal !== null))
    return picks.size === 1 ? voters.filter(player => player.proposal === null) : []
  }

  // How long until this player may continue without them, or null.
  skipIn(player) {
    const voters = this.voters(this.guessingTeam)
    if (player.proposal === null || !voters.includes(player) || this.undecided.length === 0) return null
    const agreedAt = Math.max(...voters.map(({ lastGuessAt }) => lastGuessAt))
    return Math.max(0, agreedAt + this.settings.skipDelay * 1000 - this.now())
  }

  // For when a teammate has gone quiet. Someone still has to confirm the pick.
  skipUndecided(player, gameId, turnNumber) {
    if (!this.isCurrentTurn(gameId, turnNumber) || this.skipIn(player) !== 0) return false
    this.undecided.forEach(teammate => { teammate.skipped = true })
    return true
  }

  clearProposals() {
    this.players.forEach(player => {
      player.proposal = null
      player.lastGuessAt = 0
    })
  }

  afterMove() {
    this.clearProposals()
    if (this.game.over) {
      if (this.isPair) this.pairScore[this.game.won ? 'won' : 'lost']++
      else this.score[this.game.winner]++
      this.turnEndsAt = null
    } else if (this.game.turnNumber !== this.timedTurn) {
      this.resetTimer()
    }
  }

  // Timer
  ////////////////////////////////////////////////////////////////////////////

  // Whether someone can give the clue, and in a game for two, someone can guess.
  get isStaffed() {
    return this.isPair ? TEAMS.every(team => this.partner(team)) : !!this.spymaster(this.game.turn)
  }

  // The clock waits until the team whose turn it is has a spymaster or a clue.
  // Two players always need each other.
  get clockWaits() {
    return !this.isStaffed && (this.isPair || !this.game.clue)
  }

  resetTimer() {
    this.timedTurn = this.game.turnNumber
    this.timeHeld = null
    const running = this.mode === 'timed' && !this.inLobby && !this.game.over && !this.clockWaits
    this.turnEndsAt = running ? this.now() + this.timerSeconds * 1000 : null
  }

  // Call after anything that can change who is spymaster. The clock goes on
  // where it stopped, or leaving and coming back would give a team more time.
  updateTimer() {
    if (this.clockWaits) {
      if (this.turnEndsAt !== null) this.timeHeld = this.turnEndsAt - this.now()
      this.turnEndsAt = null
    } else if (this.timeHeld !== null) {
      this.turnEndsAt = this.now() + this.timeHeld
      this.timeHeld = null
    } else if (this.turnEndsAt === null) {
      this.resetTimer()
    }
  }

  // Returns true if time ran out.
  tick() {
    if (this.turnEndsAt === null || this.now() < this.turnEndsAt) return false
    this.game.endTurn('time')
    this.afterMove()
    return true
  }

  // What each player is allowed to know
  ////////////////////////////////////////////////////////////////////////////

  // Everything sent to a client goes through here. Never send the room or game
  // directly: that would give the key to anyone who opens their browser's
  // developer tools.
  viewFor(player) {
    const game = this.game
    if (this.inLobby) return this.describeFor(player, NO_CARDS)
    if (this.isPair) return this.describeFor(player, this.describePairGame(player))
    const isSpymaster = player.role === 'spymaster'
    const seesKey = isSpymaster || game.over
    const seesLinks = team => game.over || (isSpymaster && player.team === team)
    const hideAssassin = this.difficulty === 'hard' && !game.over
    const typeOf = tile => {
      if (tile.flipped) return tile.type
      if (!seesKey) return null
      return tile.type === 'death' && hideAssassin ? 'neutral' : tile.type
    }

    return this.describeFor(player, {
      winner: game.winner,
      remaining: { red: game.remaining('red'), blue: game.remaining('blue') },
      clueWords: isSpymaster && player.team === game.turn ? game.clueWords : [],
      board: game.board.map(tile => ({
        word: tile.word,
        flipped: tile.flipped,
        type: typeOf(tile),
        clues: tile.clues.filter(clue => seesLinks(clue.team)),
      })),
      log: game.log.map(({ tiles, ...entry }) => tiles && seesLinks(entry.team)
        ? { ...entry, words: tiles.map(i => ({ word: game.board[i].word, type: typeOf(game.board[i]) })) }
        : entry),
    })
  }

  // Partners only ever see their own key, or they would know what to guess.
  describePairGame(player) {
    const game = this.game
    const seesKeyOf = team => game.over || player.team === team
    const typeOf = tile => {
      if (tile.flipped) return tile.type
      if (!game.over) return this.isPlaying(player) ? tile.key[player.team] : null
      return ['gold', 'death'].find(type => Object.values(tile.key).includes(type)) || 'neutral'
    }
    return {
      won: game.won,
      turnsLeft: game.turnsLeft,
      goldLeft: game.goldLeft,
      remaining: { red: game.remaining('red'), blue: game.remaining('blue') },
      clueWords: player.team === game.turn ? game.clueWords : [],
      board: game.board.map(tile => ({
        word: tile.word,
        flipped: tile.flipped,
        missedBy: tile.missedBy,
        type: typeOf(tile),
        clues: tile.clues.filter(clue => seesKeyOf(clue.team)),
      })),
      log: game.log.map(({ tiles, ...entry }) => tiles && seesKeyOf(entry.team)
        ? { ...entry, words: tiles.map(i => ({ word: game.board[i].word, type: game.board[i].key[entry.team] })) }
        : entry),
    }
  }

  // Adds what every kind of game has in common.
  describeFor(player, details) {
    const game = this.game
    return {
      you: { id: player.id, nickname: player.nickname, team: player.team, role: player.role,
        isHost: player === this.host, canChangeRoom: !this.refuseChange(player), canConfirm: this.canConfirm(player),
        skipIn: this.skipIn(player) },
      room: {
        name: this.name,
        inLobby: this.inLobby,
        hostId: this.hostId,
        teamsLocked: this.teamsLocked,
        hostOnly: this.hostOnly,
        kind: this.kind,
        difficulty: this.difficulty,
        difficultyLocked: this.difficultyLocked,
        mode: this.mode,
        consensus: this.consensus,
        timerSeconds: this.timerSeconds,
        score: this.score,
        pairScore: this.pairScore,
      },
      teams: {
        red: this.describeTeam('red'),
        blue: this.describeTeam('blue'),
      },
      players: this.present.map(({ id, nickname, team, role, proposal, connected, skipped }) =>
        ({ id, nickname, team, role, proposal, connected, skipped })),
      packs: this.describePacks(),
      timeLeft: this.turnEndsAt === null ? null : Math.max(0, this.turnEndsAt - this.now()),
      game: {
        id: game.id,
        kind: this.kind,
        turn: game.turn,
        turnNumber: game.turnNumber,
        over: !this.inLobby && game.over,
        canGuess: this.canGuess,
        endReason: game.endReason,
        clue: this.inLobby ? null : game.clue,
        guessesUsed: game.guessesUsed,
        guessesAllowed: game.guessesAllowed,
        ...details,
      },
    }
  }

  // For the admin page. Leaves out the password and everything about the cards,
  // because the admin may be playing too.
  describeForAdmin() {
    const secondsSince = time => Math.max(0, Math.round((this.now() - time) / 1000))
    const teamName = team => TEAMS.includes(team) ? this.describeTeam(team).name : 'watching'
    return {
      name: this.name,
      hasPassword: this.password !== '',
      inLobby: this.inLobby,
      turn: this.game.over ? null : teamName(this.game.turn),
      lastActive: secondsSince(Math.max(...this.players.map(player => player.lastActiveAt))),
      players: this.present.map(({ nickname, team, role, connected, lastActiveAt }) =>
        ({ nickname, team: teamName(team), role, connected, lastActive: secondsSince(lastActiveAt) })),
    }
  }

  // Saving
  ////////////////////////////////////////////////////////////////////////////

  // For JSON.stringify. Contains every secret, so it must never reach a client.
  toJSON() {
    const { name, password, players, nextPlayerId, kind, difficulty, mode, consensus, timerSeconds, timedTurn, timeHeld, score,
      pairScore, enabledPacks, customWords, usedWords, nextGameId, game, palette, inLobby, hostId, teamsLocked, hostOnly,
      removed } = this
    return {
      format: SAVE_FORMAT,
      name, password, players, nextPlayerId, kind, difficulty, mode, consensus, timerSeconds, timedTurn, timeHeld, score,
      pairScore, enabledPacks, customWords, nextGameId, game, inLobby, hostId, teamsLocked, hostOnly, removed,
      usedWords: [...usedWords],
      colors: { red: palette.red.name, blue: palette.blue.name },
      timeLeft: this.turnEndsAt === null ? null : this.turnEndsAt - this.now(),
    }
  }

  // Everyone starts out disconnected, and has the usual time to come back.
  // Returns null if the room was saved by a version that is too different.
  static restore({ format, usedWords, colors, timeLeft, game, ...saved }, settings, cardPacks, options) {
    if (format !== SAVE_FORMAT) return null
    const room = new Room(saved.name, saved.password, settings, cardPacks, options)
    const defaultPacks = room.enabledPacks
    // Rooms saved before there was a lobby were always in a game.
    Object.assign(room, { inLobby: false }, saved)
    room.game = GAMES[game.kind || 'teams'].restore({ kind: 'teams', ...game })
    room.game.enforceGuessLimit = settings.enforceGuessLimit
    room.usedWords = new Set(usedWords)
    const packs = saved.enabledPacks.filter(pack => room.availablePacks.includes(pack))
    room.enabledPacks = packs.length > 0 ? packs : defaultPacks    // the packs may have been replaced
    TEAMS.forEach(team => {
      room.palette[team] = settings[team + 'Palette'].find(({ name }) => name === colors[team]) || room.palette[team]
    })
    room.packsChanged()
    room.turnEndsAt = timeLeft === null ? null : room.now() + timeLeft
    room.players.forEach(player => {
      player.disconnectedAt = null
      room.disconnect(player)
    })
    room.host ?? room.findHost()
    return room
  }

  describeTeam(team) {
    const { name, deep, light } = this.palette[team]
    return {
      name: this.settings[team + 'TeamName'] || name,
      color: name,
      deep,
      light,
      palette: this.settings[team + 'Palette'],
    }
  }

  describePacks() {
    return {
      available: this.availablePacks,
      enabled: this.enabledPacks,
      total: this.wordPool.length,
      unused: this.unusedWords.length,
    }
  }
}

module.exports = { Room, ROOM_OPTIONS, PRIVATE }
