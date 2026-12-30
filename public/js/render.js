import { $, el, setData } from './ui.js'
import { act, character, SPYMASTERS } from './characters.js'
import { bump, revealCard, revealRest, shakeCard } from './effects.js'
import { actingTeam, describePairTurn, guessingTeam, isPair, pairColor, pairMood, partner, partnerName } from './pair.js'
import { renderHost, renderLobby, renderPlayers } from './players.js'
import { bestClue, turningPoint, turnsOf } from './recap.js'
import { capitalize, clueText, plural, shorten } from './text.js'
import { renderTip } from './tips.js'

const TEAMS = ['red', 'blue']
const MAX_MARKS = 3
const TYPE_NAMES = { neutral: 'bystander', death: 'assassin', gold: 'gold' }

export const teamName = (state, team) => capitalize(state.teams[team].name)

export const isMyTurnToClue = ({ you, room, game }) =>
  !room.inLobby && !game.over && !game.clue && (game.kind === 'pair' || you.role === 'spymaster') && you.team === game.turn
export const isMyTurnToGuess = state =>
  state.game.canGuess && state.you.role === 'guesser' && state.you.team === guessingTeam(state)

// What the cards are called that a clue from this team should be about.
const ownType = (state, team) => isPair(state) ? 'gold' : team

// See guessers() and voters() in server/room.js.
const guessers = ({ players, game }) =>
  players.filter(player => player.team === game.turn && player.role === 'guesser' && player.connected)
const votersOf = state => {
  const taking = guessers(state).filter(player => !player.skipped)
  return taking.length > 0 ? taking : guessers(state)
}
const undecidedOf = state => votersOf(state).filter(voter => voter.proposal === null)
const nameOrCount = players => players.length > 1 ? `${players.length} others` : players[0].nickname

// Set up once
////////////////////////////////////////////////////////////////////////////

export function buildBoard(onClick) {
  const tiles = Array.from({ length: 25 }, (_, index) => {
    const tile = el('button', { className: 'tile patterned', type: 'button' },
      el('span', { className: 'word', dir: 'auto' }),
      el('span', { className: 'visually-hidden' }),
      el('span', { className: 'links', 'aria-hidden': 'true' }),
      el('span', { className: 'marks', 'aria-hidden': 'true' }),
      el('span', { className: 'assassin', 'aria-hidden': 'true' }),
      el('span', { className: 'confirm', 'aria-hidden': 'true' }, 'Tap again'),
      el('span', { className: 'cover', 'aria-hidden': 'true' }),
      el('span', { className: 'misses', 'aria-hidden': 'true' }))
    tile.addEventListener('animationend', e => {
      if (e.target === tile && e.animationName === 'turn') tile.classList.remove('turned')
    })
    tile.addEventListener('click', () => onClick(index))
    return tile
  })
  $('#board').append(...tiles)

  $('#board').addEventListener('keydown', e => {
    const index = tiles.indexOf(document.activeElement)
    const column = index % 5
    const target = {
      ArrowLeft: column > 0 && index - 1,
      ArrowRight: column < 4 && index + 1,
      ArrowUp: index - 5,
      ArrowDown: index + 5,
    }[e.key]
    if (index >= 0 && Number.isInteger(target) && tiles[target]) {
      e.preventDefault()
      tiles[target].focus()
    }
  })
}

// Every update
////////////////////////////////////////////////////////////////////////////

export function render(state, previous) {
  renderColors(state)
  renderPage(state)
  renderLobby(state)
  if (!state.room.inLobby) {
    renderTurn(state, previous)
    renderBoard(state, previous)
    renderActions(state, previous)
    renderRecap(state, previous)
  }
  renderTip(state)
  renderTeams(state)
  renderLog(state)
  renderSettings(state)
  renderHost(state)
}

function renderColors({ teams }) {
  TEAMS.forEach(team => {
    document.documentElement.style.setProperty(`--${team}-deep`, teams[team].deep)
    document.documentElement.style.setProperty(`--${team}-light`, teams[team].light)
  })
}

function renderPage(state) {
  const yourMove = isMyTurnToClue(state) || (isMyTurnToGuess(state) && !!state.game.clue)
  document.title = yourMove ? '(*) Your turn – Hushwords' : 'Hushwords'
  setData(document.body, 'team', TEAMS.includes(state.you.team) && state.you.team)
  document.body.classList.toggle('your-move', yourMove)
  $('#room-name').textContent = state.room.name
}

export function describeTurn(state) {
  const { game, you, room } = state
  if (room.inLobby) return { status: 'Before the game', headline: isPair(state) ? 'Just the two of you' : 'Choose your side', detail: '' }
  if (isPair(state)) return describePairTurn(state)
  const active = teamName(state, game.turn)
  if (game.over) {
    const loser = teamName(state, game.winner === 'red' ? 'blue' : 'red')
    return {
      status: 'Game over',
      headline: `${teamName(state, game.winner)} wins!`,
      detail: game.endReason === 'assassin' ? `${loser} found the assassin.` : 'They found all of their agents.',
    }
  }
  if (!game.clue) {
    if (isMyTurnToClue(state)) {
      return { status: `You're ${active}'s spymaster`, headline: 'Give your team a clue', detail: 'Tap the cards it is about first.' }
    }
    const spymaster = state.players.find(p => p.team === game.turn && p.role === 'spymaster')
    return {
      status: `${active}'s turn`,
      headline: spymaster ? 'Waiting for a clue' : 'Needs a spymaster',
      detail: spymaster ? `${spymaster.nickname} is thinking.`
        : you.team === game.turn ? 'Someone on your team has to see the key.' : `Someone on ${active} has to take the role.`,
    }
  }
  if (guessers(state).length === 0) {
    return {
      status: `${active} has nobody to guess`,
      headline: clueText(game.clue),
      detail: you.team === game.turn && you.role === 'spymaster'
        ? 'Ask someone to join your team, or end the turn.' : `Someone has to join ${active}.`,
    }
  }
  const guesses = game.guessesAllowed
    ? `Guess ${Math.min(game.guessesUsed + 1, game.guessesAllowed)} of ${game.guessesAllowed}`
    : `${plural(game.guessesUsed, 'guess', 'guesses')} so far`
  const together = state.room.consensus === 'consensus' && votersOf(state).length > 1
  return {
    status: isMyTurnToGuess(state) ? 'Your team is guessing' : `${active} is guessing`,
    headline: clueText(game.clue),
    detail: describeVote(state) || (together ? `${guesses}. Everyone has to pick the same card` : guesses),
  }
}

// Where the team stands when everyone has to pick the same card.
function describeVote(state) {
  const { room, game } = state
  const voters = votersOf(state)
  const mine = findYou(state).proposal
  if (state.you.canConfirm && mine === 'end') return 'Press End turn again to confirm'
  if (state.you.canConfirm) return `Tap ${shorten(game.board[mine].word)} again to flip it`
  if (room.consensus === 'single') return null
  if (isMyTurnToGuess(state) && findYou(state).skipped) return 'Your team continues without you, until you pick a card'
  const votes = voters.filter(voter => voter.proposal !== null)
  if (votes.length === 0) return null

  const name = proposal => proposal === 'end' ? 'ending the turn' : shorten(game.board[proposal].word)
  const picks = new Set(votes.map(voter => voter.proposal))
  if (picks.size > 1) return `${isMyTurnToGuess(state) ? 'Your' : 'Their'} picks differ`
  const [pick] = picks
  const undecided = undecidedOf(state)
  if (undecided.length === 0) return `${voters.length === 1 ? voters[0].nickname : 'Everyone'} picked ${name(pick)}, and has to confirm`
  return `${votes.length} of ${voters.length} for ${name(pick)}, waiting for ${nameOrCount(undecided)}`
}

function renderTurn(state, previous) {
  const { game } = state
  const { status, headline, detail } = describeTurn(state)
  $('#turn').dataset.turn = isPair(state) ? pairColor(state) : game.over ? game.winner : game.turn
  $('#turn').classList.toggle('whole', game.over || isPair(state))
  $('#turn-status').textContent = status
  $('#turn-headline').textContent = headline
  $('#turn-headline').classList.toggle('long', headline.length > 14)
  $('#turn-detail').textContent = detail
  const before = previous?.game.id === game.id ? previous.game : game
  TEAMS.forEach(team => renderMascot(state, team))
  if (isPair(state)) {
    $('#remaining-red').replaceChildren(el('b', {}, game.goldLeft), el('span', {}, 'to find'))
    $('#remaining-blue').replaceChildren(el('b', {}, game.turnsLeft), el('span', {}, game.turnsLeft === 1 ? 'turn' : 'turns'))
    if (before.goldLeft !== game.goldLeft) bump($('#remaining-red b'))
    if (before.turnsLeft !== game.turnsLeft) bump($('#remaining-blue b'))
    return
  }
  TEAMS.forEach(team => {
    $(`#remaining-${team}`).replaceChildren(
      el('b', {}, game.remaining[team]), el('span', {}, 'left'),
      el('span', { className: 'visually-hidden' }, ` for ${teamName(state, team)}`))
    if (before.remaining[team] !== game.remaining[team]) bump($(`#remaining-${team} b`))
  })
}

// The spymaster of the team whose turn it is looks over the edge, or whichever
// of two players has to do something.
function renderMascot(state, team) {
  const { game, players } = state
  const pair = isPair(state)
  const place = $(`.mascot[data-team="${team}"]`)
  const spymaster = pair ? partner(state, team) : players.find(player => player.team === team && player.role === 'spymaster')
  if (!place.firstChild) place.append(character(SPYMASTERS[team]))
  const acting = pair ? actingTeam(state) : game.turn
  place.classList.toggle('away', pair ? !game.over && team !== acting : team !== (game.over ? game.winner : acting))
  const lastFlip = game.log.at(-1)?.event === 'flip' ? game.log.at(-1) : null
  act(place.firstChild, game.over ? (pair ? pairMood(game) : { mood: 'happy', pose: 'dance' })
    : !spymaster ? { mood: 'asleep' }
      : !game.clue ? { pose: 'think' }
        : { mood: lastFlip?.type === ownType(state, team) ? 'happy' : 'calm' })
}

const DEAL_TIME = 1000
let dealtTimeout = null

function renderBoard(state, previous) {
  const { game } = state
  const isNewGame = previous?.game.id !== game.id
  const board = $('#board')
  if (isNewGame) {
    // Restart the dealing animation.
    board.classList.remove('dealing')
    void board.offsetWidth
    board.classList.add('dealing')
    // Or cards would be dealt again after any other animation.
    clearTimeout(dealtTimeout)
    dealtTimeout = setTimeout(() => board.classList.remove('dealing'), DEAL_TIME)
  }
  const justEnded = !isNewGame && game.over && !previous.game.over
  const choosing = isMyTurnToClue(state)
  const guessing = isPair(state) && isMyTurnToGuess(state)
  board.classList.toggle('key', state.you.role === 'spymaster' || game.over)
  board.classList.toggle('over', game.over)
  board.classList.toggle('guessing', guessing)

  game.board.forEach((tile, index) => {
    const button = board.children[index]
    const [word, description, links, marks, assassin, , cover, misses] = button.children
    const missedBy = tile.missedBy ?? []
    const missed = guessing && missedBy.includes(state.you.team)
    const suggesting = state.players.filter(player => player.proposal === index)
    const linked = game.clueWords.includes(index)
    const justFlipped = !isNewGame && tile.flipped && !previous.game.board[index].flipped
    const confirmable = state.you.canConfirm && findYou(state).proposal === index

    setData(button, 'type', tile.type)
    button.classList.toggle('flipped', tile.flipped)
    button.classList.toggle('linked', linked)
    button.classList.toggle('confirmable', confirmable)
    button.classList.toggle('missed', missed && !tile.flipped)
    if (!tile.flipped && !game.over) button.classList.remove('turned')
    button.setAttribute('aria-disabled', tile.flipped || game.over || missed)
    if (choosing) button.setAttribute('aria-pressed', linked)
    else button.removeAttribute('aria-pressed')

    if (word.textContent !== tile.word) word.textContent = cover.textContent = tile.word
    button.style.setProperty('--width', textWidth(tile.word))
    button.style.setProperty('--i', index)
    const isLong = tile.word.length > LONG
    button.classList.toggle('long', isLong)
    button.classList.toggle('wide', !isLong && textWidth(tile.word) > WIDE)
    button.classList.toggle('lines', !isLong && /\s/.test(tile.word))
    const isAssassin = tile.flipped && tile.type === 'death'
    if (!!assassin.firstChild !== isAssassin) assassin.replaceChildren(...isAssassin ? [character('panther')] : [])
    if (justFlipped || justEnded) {
      // While guessing, two players don't see their own key in full.
      const wasGuessing = isPair(state) && isMyTurnToGuess(previous)
      setData(cover, 'type', !wasGuessing && previous.game.board[index].type)
    }
    links.textContent = tile.clues.map(clue => clue.word).join(', ')
    renderMarks(marks, state, suggesting)
    const crosses = tile.flipped ? [] : missedBy
    if (misses.children.length !== crosses.length) {
      misses.replaceChildren(...crosses.map(team => el('span', { className: 'miss', data: { team } }, '✕')))
    }
    button.title = tile.clues.map(clueText).join('\n')
    description.textContent = [
      tile.type && (TYPE_NAMES[tile.type] || `${state.teams[tile.type].name} agent`)
        + (isPair(state) && !tile.flipped && !game.over ? ' on your key' : ''),
      tile.flipped && 'revealed',
      !tile.flipped && missedBy.length > 0 && `missed by ${missedBy.map(team => partnerName(state, team)).join(' and ')}`,
      tile.clues.length > 0 && `clues: ${tile.clues.map(clueText).join(', ')}`,
      suggesting.length > 0 && `suggested by ${suggesting.map(player => player.nickname).join(', ')}`,
      confirmable && 'press again to flip it',
    ].filter(Boolean).map(part => `, ${part}`).join('')

    if (!isNewGame && !tile.flipped && missedBy.length > (previous.game.board[index].missedBy?.length ?? 0)) shakeCard(button)
    if (justFlipped) revealCard(button, { team: tile.type, outcome: outcomeOf(tile.type, previous.game.turn) })
  })
  if (justEnded) revealRest([...board.querySelectorAll('.tile:not(.flipped)')], game.endReason)
}

export const outcomeOf = (type, team) =>
  ({ [team]: 'hit', gold: 'hit', neutral: 'miss', death: 'assassin' })[type] || 'rival'

// Only redraws them if they changed, or they would keep popping up.
function renderMarks(container, state, players) {
  const key = players.map(player => `${player.id} ${player.team} ${player.nickname}`).join()
  if ((container.dataset.key || '') === key) return
  container.dataset.key = key
  container.replaceChildren(...suggestionMarks(state, players))
}

// Teammates show up by initial. Everyone else is just being unhelpful.
function suggestionMarks(state, players) {
  const teammates = players.filter(player => player.team === guessingTeam(state))
  const others = players.filter(player => player.team !== guessingTeam(state))
  const marks = [
    ...teammates.map(({ nickname, team }) =>
      el('span', { className: 'mark', data: { team }, title: nickname }, [...nickname][0].toUpperCase())),
    ...others.map(({ nickname }) => el('span', { className: 'mark other', title: nickname }, '😈')),
  ]
  if (marks.length <= MAX_MARKS) return marks
  const hidden = marks.splice(MAX_MARKS - 1)
  return [...marks, el('span', { className: 'mark more' }, `+${hidden.length}`)]
}

// The width of the longest unbreakable part of a word, relative to its font
// size. The stylesheet uses it to fit every word on its card.
// Measured at a typical size, because system fonts are spaced differently when large.
const MEASURING_SIZE = 20
const LONG = 16     // in letters, only for custom words: these are split over several lines
const WIDE = 4.6    // words that would get tiny on a phone, unless they are condensed
const canvas = document.createElement('canvas').getContext('2d')
let widths = new Map()
function textWidth(text) {
  if (!widths.has(text)) {
    canvas.font = `600 ${MEASURING_SIZE}px ${getComputedStyle(document.body).fontFamily}`
    widths.set(text, Math.max(...text.split(/\s+/).map(part => canvas.measureText(part).width)) / MEASURING_SIZE)
  }
  return widths.get(text)
}
export function forgetTextWidths() {
  widths = new Map()
}

function renderActions(state, previous) {
  const { game, you } = state
  const choosing = isMyTurnToClue(state)
  $('#clue-form').hidden = !choosing
  if (choosing) {
    const mine = game.clueWords.filter(i => game.board[i].type === ownType(state, you.team))
    const risky = game.clueWords.filter(i => game.board[i].type !== ownType(state, you.team))
    const words = indexes => indexes.map(i => game.board[i].word).join(', ')
    $('#clue-links').textContent = [
      mine.length > 0 && `For ${words(mine)}.`,
      risky.length > 0 && `Careful, it might also suggest ${words(risky)}.`,
    ].filter(Boolean).join(' ') || (isPair(state) ? 'Only you can see your selection.' : 'Tap the cards your clue is about. Only you can see your selection.')

    // Not if they chose a number while the server was still answering their last tap.
    if (String(previous?.game.clueWords) !== String(game.clueWords) && !$('#clue-count').dataset.chosen) {
      $('#clue-count').value = mine.length === 0 ? '' : String(mine.length)
    }
  }

  const stuck = you.role === 'spymaster' && you.team === game.turn && game.canGuess && guessers(state).length === 0
  $('#end-turn').disabled = !isMyTurnToGuess(state) && !stuck
  $('#end-turn').hidden = game.over || you.team === 'observers'
    || (isPair(state) ? you.team === game.turn : you.role === 'spymaster' && !stuck)
  $('#end-turn-text').textContent = you.canConfirm && findYou(state).proposal === 'end' ? 'Tap again to end turn' : 'End turn'
  renderMarks($('#end-turn .marks'), state, state.players.filter(player => player.proposal === 'end'))
  $('#skip').hidden = you.skipIn !== 0
  if (you.skipIn === 0) $('#skip').textContent = `Continue without ${nameOrCount(undecidedOf(state))}`
  $('#new-game').disabled = !you.canChangeRoom
  $('#new-game').classList.toggle('primary', game.over)
}

function renderRecap(state, previous) {
  const { game } = state
  $('#recap').hidden = !game.over
  if (!game.over || (previous?.game.over && previous.game.id === game.id)) return
  if (isPair(state)) return renderPairRecap(state)
  const loser = game.winner === 'red' ? 'blue' : 'red'
  const turns = turnsOf(game.log)
  const best = bestClue(turns)
  const turning = turningPoint(turns)
  $('#recap').dataset.team = game.winner
  $('#recap-title').textContent = describeTurn(state).headline
  $('#recap-clue').textContent = best
    ? `Best clue: ${clueText(best.clue)} by ${best.by}, which found ${best.found} agents for ${state.teams[best.team].name}.` : ''
  $('#recap-turn').textContent = !turning ? 'Nobody ever helped the other team.'
    : turning.type === 'death' ? `Turning point: ${teamName(state, turning.team)} walked into the assassin at ${turning.word}.`
      : `Turning point: ${teamName(state, turning.team)} turned over ${turning.word}, an agent of the other team.`
  $('#recap-length').textContent = plural(turns.length, 'turn', 'turns')
  $('#recap-winners').replaceChildren(character(SPYMASTERS[game.winner], { mood: 'happy', pose: 'dance' }))
  $('#recap-losers').replaceChildren(character(SPYMASTERS[loser], { mood: game.endReason === 'assassin' ? 'dizzy' : 'sad' }))
}

function renderPairRecap(state) {
  const { game } = state
  const { headline, detail } = describeTurn(state)
  const turns = turnsOf(game.log)
  const best = bestClue(turns)
  const last = game.log.findLast(entry => entry.event === 'flip')
  $('#recap').dataset.team = 'gold'
  $('#recap-title').textContent = headline
  $('#recap-clue').textContent = best ? `Best clue: ${clueText(best.clue)} by ${best.by}, which found ${best.found} words.` : ''
  $('#recap-turn').textContent = game.endReason === 'assassin' ? `${last.playerName} walked into the assassin at ${last.word}. ${detail}` : detail
  $('#recap-length').textContent = plural(turns.length, 'turn', 'turns')
  $('#recap-winners').replaceChildren(character(SPYMASTERS.red, pairMood(game)))
  $('#recap-losers').replaceChildren(character(SPYMASTERS.blue, pairMood(game)))
}

function renderTeams(state) {
  const { you, players, room, game } = state
  const focused = document.activeElement
  const pair = isPair(state)

  TEAMS.forEach(team => {
    const container = $(`#teams .team[data-team="${team}"]`)
    const members = players.filter(player => player.team === team)
    const spymaster = members.find(player => player.role === 'spymaster')
    container.querySelector('.team-name').textContent = teamName(state, team)
    container.querySelector('.wins').textContent = !pair ? plural(room.score[team], 'win', 'wins')
      : room.inLobby ? '' : `${game.remaining[team]} gold left`
    renderPlayers(container.querySelector('ul'), state,
      [spymaster, ...members.filter(player => player !== spymaster)].filter(Boolean))

    // The buttons stay in the page, so that updates don't interrupt a click.
    const join = container.querySelector('.join')
    join.textContent = pair ? 'Play here' : `Join ${state.teams[team].name}`
    join.hidden = you.team === team || (room.teamsLocked && !you.isHost)
      || (pair && (you.team !== 'observers' || !!partner(state, team)?.connected))
    const becomeSpymaster = container.querySelector('.become-spymaster')
    becomeSpymaster.textContent = spymaster ? 'Take over as spymaster' : 'Become spymaster'
    becomeSpymaster.hidden = pair || you.team !== team || you.role === 'spymaster' || game.over || !!spymaster?.connected
    container.querySelector('.become-guesser').hidden = !room.inLobby || you.team !== team || you.role !== 'spymaster'
  })
  // Don't leave keyboard users stranded when their button goes away.
  if (focused?.hidden && $('#teams').contains(focused)) {
    $(room.inLobby ? '#pregame-title' : '#turn-headline').focus({ preventScroll: true })
  }

  const observers = players.filter(player => player.team === 'observers')
  $('#observers').hidden = observers.length === 0
  renderPlayers($('#observers ul'), state, observers)
  const locked = room.teamsLocked && !you.isHost
  $('#observe').disabled = you.team === 'observers' || locked
  $('#randomize').disabled = !you.canChangeRoom || locked
  $('#randomize').hidden = pair
  $('#pair-score').hidden = !pair
  $('#pair-score').textContent = `Together: ${plural(room.pairScore.won, 'win', 'wins')}, ${plural(room.pairScore.lost, 'loss', 'losses')}`
}

const findYou = ({ players, you }) => players.find(player => player.id === you.id)

// Newest first.
function renderLog(state) {
  const { game, room } = state
  const turns = turnsOf(game.log)

  const chip = ({ word, type }) => el('span', { className: 'chip patterned', data: { type } }, word)
  const cards = (label, list) => list.length > 0 && el('p', { className: 'log-cards' }, `${label} `, ...list.map(chip))
  // When the whole team decides, it doesn't matter who tapped last.
  const guess = flip => room.consensus === 'single' && !isPair(state)
    ? el('span', { className: 'log-guess' }, `${flip.playerName} `, chip(flip)) : chip(flip)
  const endings = { player: 'Ended their turn.', limit: 'Out of guesses.', time: 'Ran out of time.', done: 'Found all of these words.' }

  $('#log-list').replaceChildren(...turns.reverse().map(({ team, clue, flips, end }) =>
    el('li', { data: { team } },
      el('p', { className: 'log-clue' },
        el('b', {}, clue ? clueText(clue.clue) : 'No clue'),
        ` ${isPair(state) ? clue?.playerName ?? '' : `${teamName(state, team)}${clue ? `, ${clue.playerName}` : ''}`}`),
      cards('Meant', clue?.words?.filter(({ type }) => type === ownType(state, team)) ?? []),
      cards('Risked', clue?.words?.filter(({ type }) => type !== ownType(state, team)) ?? []),
      flips.length > 0 && el('p', { className: 'log-cards' }, clue?.words?.length > 0 && 'Guessed ', ...flips.map(guess)),
      end && el('p', { className: 'log-end' }, endings[end]))))
  $('#log').hidden = turns.length === 0
}

function renderSettings(state) {
  const { room, packs, you, teams } = state
  $('#room-settings').disabled = !you.canChangeRoom

  $(`#kind [value="${room.kind}"]`).checked = true
  $('#kind').hidden = !room.inLobby
  $('#consensus').hidden = $('#difficulty').hidden = room.kind === 'pair'

  $('#timer-length').value = room.mode === 'timed' ? String(room.timerSeconds) : 'off'
  $(`#consensus [value="${room.consensus}"]`).checked = true
  $(`#difficulty [value="${room.difficulty}"]`).checked = true
  $('#difficulty').disabled = room.difficultyLocked
  $('#difficulty-locked').hidden = !room.difficultyLocked

  if ($('#pack-list').children.length === 0) {
    $('#pack-list').append(...packs.available.map(name =>
      el('label', {}, el('input', { type: 'checkbox', value: name }), ` ${name}`)))
  }
  $('#pack-list').querySelectorAll('input').forEach(input => {
    input.checked = packs.enabled.includes(input.value)
  })
  $('#custom-words-field').hidden = !packs.enabled.includes('Custom')
  $('#word-pool').textContent = `${packs.total} words, ${packs.unused} not played yet.`

  TEAMS.forEach(team => {
    const swatches = $(`.swatches[data-team="${team}"]`)
    const { palette, color } = teams[team]
    if (swatches.children.length === 0) {
      swatches.append(...palette.map(({ name, deep, light }) => {
        const swatch = el('button', { type: 'button', className: 'swatch', value: name, title: capitalize(name) })
        swatch.setAttribute('aria-label', `${capitalize(name)} for team ${team === 'red' ? 1 : 2}`)
        swatch.style.setProperty('--deep', deep)
        swatch.style.setProperty('--light', light)
        return swatch
      }))
    }
    const taken = teams[team === 'red' ? 'blue' : 'red'].color
    swatches.querySelectorAll('button').forEach(swatch => {
      swatch.setAttribute('aria-pressed', swatch.value === color)
      swatch.disabled = swatch.value === taken
    })
  })
}

// The countdown runs in the browser. deadline is in performance.now() time.
export function renderTimer(deadline, totalSeconds) {
  $('#timer').hidden = deadline === null
  if (deadline === null) return
  const secondsLeft = Math.max(0, (deadline - performance.now()) / 1000)
  const rounded = Math.ceil(secondsLeft)
  $('#timer-text').textContent = `${Math.floor(rounded / 60)}:${String(rounded % 60).padStart(2, '0')}`
  $('#timer-bar').style.setProperty('--left', Math.min(1, secondsLeft / totalSeconds))
  $('#timer').classList.toggle('urgent', secondsLeft <= 10)
}
