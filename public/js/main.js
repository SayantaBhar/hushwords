import { $, announce, closeDialogs, setUpDialogs, showConnectionLost, showMessage, toast } from './ui.js'
import { deviceStorage, tabStorage } from './storage.js'
import { hideNewClue, showNewClue } from './new-clue.js'
import { notify, setUpNotifications } from './notifications.js'
import { setUpInvite, showInvite } from './invite.js'
import { keepAwake } from './keep-awake.js'
import { play, setUpSounds } from './sounds.js'
import { SPYMASTERS } from './characters.js'
import { celebrate, clearEffects, REVEAL_TIME, motionReduced, soundDelay } from './effects.js'
import { forgetPlayers, setUpHost } from './players.js'
import { introduce, setUpStory } from './story.js'
import { setUpTips } from './tips.js'
import {
  buildBoard, describeTurn, forgetTextWidths, isMyTurnToClue, outcomeOf, render, renderTimer, teamName,
} from './render.js'
import { actingTeam, isPair, pairMood, partnerName } from './pair.js'
import { clueText, roomKey } from './text.js'

const NICKNAME_KEY = 'hushwords.nickname'
const BROWSER_KEY = 'hushwords.browser'
const SESSION_KEY = 'hushwords.session'
const REPLY_TIMEOUT = 10000
const ACTIVE_INTERVAL = 60000
const CHECK_TIMEOUT = 2000
const CHECK_INTERVAL = 1000
const UPDATE_TIME = 60000
const SCREEN_ON_TIME = 10 * 60000    // since anything last happened
const LAST_SECONDS = 10

// The game may be hosted in a subdirectory.
const socket = io({ path: new URL('socket.io', document.baseURI).pathname })

let state = null          // the latest gameState from the server, or null in the lobby
let turnDeadline = null   // when the turn timer runs out, in performance.now() time
let lastMoveAt = 0        // when anything last changed in the game
let secondsLeft = null    // on the turn timer, at the last look
let unsavedWords = null   // custom words that haven't reached the server yet

// Sends a message, showing any error. Resolves to the server's reply, or to
// { ok: false, noReply: true } if there was none, which doesn't mean that the
// message didn't arrive.
async function send(event, data = {}) {
  let reply = { ok: false, noReply: true }
  try {
    if (socket.connected) reply = await socket.timeout(REPLY_TIMEOUT).emitWithAck(event, data)
  } catch (e) {
    // Timed out.
  }
  if (reply.noReply && socket.connected) toast('The server is slow to answer.')
  if (reply.msg && !reply.field) toast(reply.msg)
  return reply
}

// Sessions
////////////////////////////////////////////////////////////////////////////
// The session is kept per tab, so a reload or a lost connection puts you back
// where you were.

let session = tabStorage.get(SESSION_KEY)     // { token, nickname, room, password }
let requested = null                          // what we last asked to join
let replaced = false                          // another tab took over the session
let away = false                              // nobody has used this page for a long time
let idleLimit = Infinity                      // how long that is, in milliseconds
let lastUsedAt = Date.now()                   // not performance.now(), which may stop while a computer sleeps

function saveSession(next) {
  session = next
  if (next) tabStorage.set(SESSION_KEY, next)
  else tabStorage.remove(SESSION_KEY)
}

// Identifies this browser, not the person. See addPlayer in server/room.js.
function browserId() {
  let id = deviceStorage.get(BROWSER_KEY)
  if (typeof id !== 'string') {
    id = Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(36)).join('')
    deviceStorage.set(BROWSER_KEY, id)
  }
  return id
}

function readFragment() {
  const params = new URLSearchParams(window.location.hash.slice(1))
  return { room: params.get('room') || '', password: params.get('password') || '' }
}

function inviteLink() {
  const { room, password } = session
  const fragment = `room=${encodeURIComponent(room)}${password ? `&password=${encodeURIComponent(password)}` : ''}`
  return new URL(`#${fragment}`, window.location.href).href
}

async function enterRoom(event, credentials) {
  requested = credentials
  const reply = await send(event, { ...credentials, browserId: browserId() })
  if (!reply.noReply && requested === credentials) requested = null
  return reply
}

// Sent whenever the server gives us a seat.
socket.on('session', ({ token, room, idleLimit: limit }) => {
  idleLimit = limit
  const credentials = [requested, session].find(known => known && roomKey(known.room) === roomKey(room))
    || requested || session    // the server may have changed the name a little
  saveSession({ ...credentials, room, token })
  requested = null
  history.replaceState(null, '', inviteLink())
  if (unsavedWords !== null) saveCustomWords()
})

socket.on('connect', async () => {
  if (stopIfAway()) return
  failedAttempts = 0
  showConnectionLost(false)
  const invited = readFragment().room
  if (!session || (!state && invited && roomKey(invited) !== roomKey(session.room))) {
    saveSession(null)
    if (!state) showLobby()
    return
  }

  const connection = socket.id
  let reply
  do {
    reply = await send('resume', { token: session.token, idleFor: Date.now() - lastUsedAt })
  } while (reply.noReply && socket.id === connection)
  if (reply.ok || reply.noReply) return

  // Our seat is gone, but the room may still be there.
  const { nickname, room, password } = session
  reply = await enterRoom('joinRoom', { nickname, room, password })
  if (!reply.ok && !reply.noReply) {
    const wasPlaying = state !== null
    saveSession(null)
    const closed = wasPlaying ? 'That room has closed. You can create it again.' : ''
    showLobby(reply.field === 'room' ? closed : reply.msg)
  }
})

let failedAttempts = 0
function connectionLost() {
  if (stopIfAway()) return
  failedAttempts++
  $('#connection-hint').hidden = failedAttempts < 4
  showConnectionLost(true)
}
socket.on('disconnect', () => {
  checkUntil = 0
  if (!replaced && !away) connectionLost()
})
socket.on('connect_error', () => {
  connectionLost()
  if (!state && !session) showLobby()
})

// A new server is about to take over. The host cuts the connection to the old
// one, but Render only tells browsers so after 10 seconds. Find out sooner.
let checkUntil = 0
socket.on('updating', () => {
  const checking = checkUntil > performance.now()
  checkUntil = performance.now() + UPDATE_TIME
  if (!checking) checkConnection()
})

async function checkConnection() {
  while (checkUntil > performance.now()) {
    const connection = socket.id
    try {
      await socket.timeout(CHECK_TIMEOUT).emitWithAck('check')
    } catch (e) {
      if (socket.id === connection) socket.disconnect().connect()
      return
    }
    await new Promise(resolve => setTimeout(resolve, CHECK_INTERVAL))
  }
}

// Skips the wait until the next automatic attempt.
function reconnectNow() {
  if (!replaced && !stopIfAway() && !socket.connected) socket.disconnect().connect()
}

// A page that was left open would otherwise keep coming back whenever the
// computer wakes up for a moment, which also keeps the server from sleeping.
function stopIfAway() {
  if (!away && state && Date.now() - lastUsedAt > idleLimit) waitForReturn()
  return away
}

async function waitForReturn() {
  away = true
  updateKeepAwake()
  socket.disconnect()
  showConnectionLost(false)
  closeDialogs()
  while (!await showMessage('You were away for a while.', { ok: 'Back to the game' }));
  away = false
  lastUsedAt = Date.now()
  socket.connect()
}
$('#reconnect').addEventListener('click', reconnectNow)
// Phones drop the connection while the screen is off.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) reconnectNow()
})

socket.on('replaced', async () => {
  replaced = true
  socket.disconnect()
  closeDialogs()
  while (!await showMessage('You continued this game in another tab.', { ok: 'Use this tab instead' }));
  window.location.reload()
})

// Lobby
////////////////////////////////////////////////////////////////////////////

function showLobby(error = '') {
  const wasPlaying = state !== null
  state = null
  turnDeadline = null
  unsavedWords = null
  updateKeepAwake()
  document.title = 'Hushwords'
  document.body.dataset.view = 'lobby'
  delete document.body.dataset.team
  document.body.classList.remove('your-move')
  hideNews()
  forgetPlayers()
  if (wasPlaying) closeDialogs()
  showJoinError({ msg: error })
  const firstEmpty = [$('#nickname'), $('#room')].find(input => !input.value)
  if (firstEmpty) firstEmpty.focus()
  introduce()
}

function showJoinError({ msg = '', field = null }) {
  $('#join-error').textContent = msg
  for (const input of $('#join-form').querySelectorAll('input')) {
    input.setAttribute('aria-invalid', input.name === field)
  }
  if (field) $('#join-form')[field].focus()
}

function fillInFromLink() {
  const { room, password } = readFragment()
  $('#room').value = room
  $('#password').value = password
}

$('#join-form').addEventListener('submit', async e => {
  e.preventDefault()
  const credentials = {
    nickname: $('#nickname').value.trim(),
    room: $('#room').value.trim(),
    password: $('#password').value.trim(),
  }
  deviceStorage.set(NICKNAME_KEY, credentials.nickname)
  if (!socket.connected) return showJoinError({ msg: "Can't reach the server. Check your connection and try again." })
  const { value: event = 'joinRoom', dataset } = e.submitter ?? {}
  const reply = await enterRoom(event, { ...credentials, kind: dataset?.kind })
  if (state) return
  showJoinError({ msg: reply.msg || (reply.noReply ? 'The server is slow to answer. Try again.' : ''), field: reply.field })
})

const savedNickname = deviceStorage.get(NICKNAME_KEY)
$('#nickname').value = typeof savedNickname === 'string' ? savedNickname : ''
fillInFromLink()

// Someone opened an invite link in this tab.
window.addEventListener('hashchange', async () => {
  const { room, password } = readFragment()
  if (!state) return fillInFromLink()
  if (!room || roomKey(room) === roomKey(state.room.name)) return
  if (await showMessage(`Leave ${state.room.name} and join ${room}?`, { ok: 'Join', cancel: 'Stay here' })) {
    const { ok, msg } = await enterRoom('joinRoom', { nickname: session.nickname, room, password })
    if (!ok) toast(msg || "Can't reach the server. Open the invite link again in a moment.")
  }
  if (session) history.replaceState(null, '', inviteLink())
})

// Updates from the server
////////////////////////////////////////////////////////////////////////////

socket.on('gameState', next => {
  if (!session) return    // sent before the server knew that we left
  const previous = state?.room.name === next.room.name ? state : null
  state = next
  turnDeadline = next.timeLeft === null ? null : performance.now() + next.timeLeft
  if (JSON.stringify(next.game) !== JSON.stringify(previous?.game)) lastMoveAt = Date.now()
  updateKeepAwake()

  const entering = document.body.dataset.view !== 'game'
  document.body.dataset.view = 'game'
  if (isMyTurnToClue(next) && !(previous && isMyTurnToClue(previous))) $('#clue-form').reset()
  const focused = document.activeElement
  render(next, previous)
  keepFocus(focused)
  clearTimeout(skipTimeout)
  if (next.you.skipIn > 0) {
    skipTimeout = setTimeout(() => {
      next.you.skipIn = 0
      if (state !== next) return
      render(next, next)
      announce(`You can ${$('#skip').textContent.replace('Continue', 'continue')}.`)
    }, next.you.skipIn)
  }
  renderTimer(turnDeadline, next.room.timerSeconds)
  if (entering || next.room.inLobby !== previous?.room.inLobby) {
    // Not while someone is in the middle of something else, like the settings.
    if (!document.querySelector('dialog[open]')) $(next.room.inLobby ? '#pregame-title' : '#turn-headline').focus({ preventScroll: true })
    window.scrollTo(0, 0)
  }
  if (previous) announceChanges(next, previous)
  else hideNews()
})

let endingTimeout = null
let skipTimeout = null    // until we may continue without a teammate

// When what someone just used goes away, as the clue form does, so would their
// place on the page.
function keepFocus(element) {
  if (!element.closest('#play') || document.querySelector('dialog[open]')) return
  if (!element.disabled && element.getClientRects().length > 0) return
  $(state.room.inLobby ? '#pregame-title' : '#turn-headline').focus({ preventScroll: true })
}

function hideNews() {
  clearTimeout(endingTimeout)
  hideNewClue()
  clearEffects()
}

// Once everyone has seen the last card.
function showEnding(state, { status, headline }) {
  const { game } = state
  const cast = isPair(state) ? Object.values(SPYMASTERS).map(name => [name, pairMood(game)])
    : [[SPYMASTERS[game.winner], { mood: 'happy', pose: 'dance' }]]
  const won = game.winner || (game.won && 'gold')
  endingTimeout = setTimeout(() => {
    if (won) play('win')
    showNewClue({ team: isPair(state) ? actingTeam(state) : game.winner, title: status, text: headline, cast })
    if (won && !document.hidden) celebrate(won)
  }, motionReduced() ? 0 : REVEAL_TIME[game.endReason])
}

function announceChanges(next, previous) {
  const { status, headline, detail } = describeTurn(next)
  const before = describeTurn(previous)
  const flipped = next.game.id === previous.game.id
    ? next.game.log.slice(previous.game.log.length).filter(entry => entry.event === 'flip') : []
  const results = flipped.map(({ word, type }) =>
    `${word}: ${{ neutral: 'bystander', death: 'assassin', gold: 'gold' }[type] || `${next.teams[type].name} agent`}.`)
  if (headline !== before.headline || status !== before.status) results.push(`${status}: ${headline}. ${detail}`)
  else if (detail !== before.detail) results.push(detail)    // such as who is still to vote
  if (results.length > 0) announce(results.join(' '))

  const { game } = next
  // We may have missed a change of turns, if we lost the connection in between.
  const sameTurn = previous.game.id === game.id && previous.game.turnNumber === game.turnNumber
  const isNewClue = game.clue && !game.over && !(sameTurn && previous.game.clue)
  const newClueTitle = isPair(next) ? `Clue from ${partnerName(next, game.turn)}` : `New clue for ${teamName(next, game.turn)}`
  if (isNewClue) {
    const cast = [[SPYMASTERS[game.turn], { mood: 'happy' }]]
    showNewClue({ team: game.turn, title: newClueTitle, text: clueText(game.clue), cast })
    play('clue')
  } else if (game.id !== previous.game.id || next.room.inLobby) {
    hideNews()
  } else if (game.over && !previous.game.over) {
    hideNewClue()
    showEnding(next, { status, headline })
  } else if (!game.clue) {
    hideNewClue()
  }
  if (flipped.length > 0) {
    const { type, team } = flipped.at(-1)
    play({ hit: 'hit', assassin: 'assassin' }[outcomeOf(type, team)] || 'miss', soundDelay())
  }

  if (isMyTurnToClue(next) && !isMyTurnToClue(previous)) {
    notify("It's your turn to give a clue.")
  } else if (isNewClue && !(sameTurn && isMyTurnToClue(previous))) {
    notify(`${newClueTitle}: ${clueText(game.clue)}`)
  } else if (game.over && !previous.game.over) {
    notify(`${headline} ${detail}`)
  }
}

setInterval(() => {
  if (!state || turnDeadline === null) {
    secondsLeft = null
    return
  }
  renderTimer(turnDeadline, state.room.timerSeconds)
  const before = secondsLeft
  secondsLeft = Math.ceil((turnDeadline - performance.now()) / 1000)
  if (secondsLeft !== before && secondsLeft > 0 && secondsLeft <= LAST_SECONDS && !document.hidden) play('tick')
  if (secondsLeft !== before && secondsLeft === LAST_SECONDS) announce(`${LAST_SECONDS} seconds left.`)
}, 250)

// Not forever, or a phone that was put down would run out of battery.
function updateKeepAwake() {
  keepAwake(!!state && !away && Date.now() - Math.max(lastUsedAt, lastMoveAt) < SCREEN_ON_TIME)
}
setInterval(updateKeepAwake, 10000)

socket.on('serverMessage', ({ msg }) => showMessage(msg))

socket.on('afkWarning', async () => {
  const answer = await showMessage('Are you still here? You will be removed from the room soon.', { ok: "I'm here" })
  if (answer !== null) send('active')
})

// Following along counts as being here, even if teammates do all the tapping.
let lastActive = -Infinity
for (const event of ['pointermove', 'pointerdown', 'keydown', 'wheel']) {
  document.addEventListener(event, () => {
    if (!away) lastUsedAt = Date.now()
    if (!state || !socket.connected || performance.now() - lastActive < ACTIVE_INTERVAL) return
    lastActive = performance.now()
    socket.emit('active')
  }, { passive: true })
}

function removed(reason) {
  saveSession(null)
  showLobby()
  showMessage(reason)
}
socket.on('afkKicked', () => removed('You were removed from the room because you were away.'))
socket.on('removed', () => removed('The host removed you from the room.'))
socket.on('roomClosed', ({ msg }) => removed(msg))

// Playing
////////////////////////////////////////////////////////////////////////////

// What we are looking at, so that the server can ignore moves that were meant
// for a turn that has just ended.
const currentTurn = () => ({ gameId: state.game.id, turnNumber: state.game.turnNumber })

buildBoard(index => {
  const { game } = state
  if (game.over || game.board[index].flipped) return
  delete $('#clue-count').dataset.chosen
  send('clickTile', { index, ...currentTurn() })
})

$('#clue-count').addEventListener('change', e => { e.target.dataset.chosen = true })
$('#clue-form').addEventListener('reset', () => { delete $('#clue-count').dataset.chosen })

$('#clue-form').addEventListener('submit', async e => {
  e.preventDefault()
  const { ok } = await send('declareClue', { word: $('#clue-word').value.toUpperCase(), count: $('#clue-count').value })
  if (!ok) (($('#clue-word').value.trim() && !$('#clue-count').value) ? $('#clue-count') : $('#clue-word')).focus()
})

$('#end-turn').addEventListener('click', () => send('endTurn', currentTurn()))

$('#skip').addEventListener('click', async () => {
  const { ok } = await send('skipUndecided', currentTurn())
  // They still have to confirm it.
  if (ok) ($('.tile.confirmable') ?? $('#end-turn')).focus({ preventScroll: true })
})

$('#new-game').addEventListener('click', async () => {
  const { id, over } = state.game
  if (over || await showMessage('Start a new game? This one will be lost.', { ok: 'New game', cancel: 'Keep playing' })) {
    send('newGame', { gameId: id })
  }
})

document.querySelectorAll('#teams .team').forEach(team => {
  team.querySelector('.join').addEventListener('click', () => send('joinTeam', { team: team.dataset.team }))
  team.querySelector('.become-spymaster').addEventListener('click', async e => {
    // This button appears where the Join button was, so ignore a double click.
    if (e.detail > 1) return
    if (state.room.inLobby) return send('chooseRole', { team: team.dataset.team, role: 'spymaster' })
    const question = "Become your team's spymaster? You'll see who is behind every card, and can't guess until the next game."
    if (await showMessage(question, { ok: 'Show me the key', cancel: 'Cancel' })) send('becomeSpymaster')
  })
  team.querySelector('.become-guesser').addEventListener('click', () =>
    send('chooseRole', { team: team.dataset.team, role: 'guesser' }))
})
$('#start').addEventListener('click', () => send('start', { gameId: state.game.id }))
$('#observe').addEventListener('click', () => send('joinTeam', { team: 'observers' }))
$('#randomize').addEventListener('click', async () => {
  if (await showMessage('Shuffle everyone into new teams? Spymasters stay where they are.', { ok: 'Shuffle', cancel: 'Cancel' })) {
    send('randomizeTeams')
  }
})

$('#leave').addEventListener('click', async () => {
  await send('leaveRoom')
  saveSession(null)
  showLobby()
})

$('#invite').addEventListener('click', () => showInvite({ room: session.room, link: inviteLink() }))

// Settings
////////////////////////////////////////////////////////////////////////////

// If the server refuses a change, put the control back.
async function changeSetting(event, data) {
  const reply = await send(event, data)
  if (!reply.ok && state) render(state, state)
}

$('#timer-length').addEventListener('change', async e => {
  const { value } = e.target
  if (value === 'off') return changeSetting('switchMode', { mode: 'casual' })
  await send('setTimer', { seconds: Number(value) })
  changeSetting('switchMode', { mode: 'timed' })
})
$('#kind').addEventListener('change', e => changeSetting('switchKind', { kind: e.target.value }))
$('#consensus').addEventListener('change', e => changeSetting('switchConsensus', { consensus: e.target.value }))
$('#difficulty').addEventListener('change', e => changeSetting('switchDifficulty', { difficulty: e.target.value }))
$('#pack-list').addEventListener('change', e => changeSetting('changeCards', { pack: e.target.value, enabled: e.target.checked }))
$('#colors').addEventListener('click', e => {
  const swatch = e.target.closest('.swatch')
  if (swatch) send('colorChange', { team: swatch.parentElement.dataset.team, name: swatch.value })
})
$('#reset-score').addEventListener('click', async () => {
  if (await showMessage('Reset all wins and losses?', { ok: 'Reset', cancel: 'Cancel' })) send('resetScoreboard')
})

async function saveCustomWords() {
  const text = unsavedWords
  const { noReply } = await send('customWords', { text })
  if (!noReply && unsavedWords === text) unsavedWords = null
}
$('#custom-words').addEventListener('change', e => {
  unsavedWords = e.target.value
  saveCustomWords()
})
socket.on('customWords', ({ words, savedBy }) => {
  if (savedBy === state?.you.id) unsavedWords = null
  $('#custom-words-saved').textContent = words.length === 1 ? '1 word saved.' : `${words.length} words saved.`
  if (unsavedWords === null && document.activeElement !== $('#custom-words')) $('#custom-words').value = words.join('\n')
})

setUpDialogs()
setUpNotifications()
setUpSounds()
setUpInvite()
setUpStory(() => state?.room.kind ?? 'teams')
setUpTips(() => { if (state) render(state, state) })
setUpHost({
  getState: () => state,
  send,
  changeSetting,
  ask: question => showMessage(question, { ok: 'Remove', cancel: 'Cancel' }),
})

document.fonts.ready.then(() => {
  forgetTextWidths()
  if (state) render(state, state)
})
