import { $, el, openDialog } from './ui.js'
import { actingTeam, isPair, partner } from './pair.js'
import { capitalize } from './text.js'

const TEAMS = ['red', 'blue']

// Items stay in the page, so that updates don't interrupt a click.
const items = new Map()    // player id -> their item in a list

function createItem(id) {
  const parts = {
    name: el('span', { className: 'name' }),
    note: el('span', { className: 'player-note' }),
    manage: el('button', { className: 'manage', type: 'button', data: { player: id } }, '⋯'),
  }
  const item = el('li', {}, el('span', { className: 'player-text' }, parts.name, parts.note), parts.manage)
  return { item, ...parts }
}

function describePlayer(state, player) {
  const { game, room } = state
  if (!player.connected) return 'reconnecting…'
  if (player.role === 'spymaster') return 'spymaster'
  if (room.inLobby) return ''
  if (player.proposal === 'end') return 'end turn?'
  if (player.proposal !== null) return `${game.board[player.proposal].word}?`
  if (player.skipped && !game.over) return 'sitting out'
  if (isPair(state) && !game.over && player.team === actingTeam(state)) return game.clue ? 'guessing' : 'thinking'
  return ''
}

function updateItem(state, player) {
  const { you, room } = state
  if (!items.has(player.id)) items.set(player.id, createItem(player.id))
  const { item, name, note, manage } = items.get(player.id)
  const isHost = player.id === room.hostId
  item.classList.toggle('offline', !player.connected)
  name.replaceChildren(...[
    player.nickname, player.id === you.id && ' (you)',
    isHost && el('span', { className: 'crown', title: 'Host' }, el('span', { 'aria-hidden': 'true' }, ' ♛'), el('span', { className: 'visually-hidden' }, ', host')),
  ].filter(Boolean))
  note.textContent = describePlayer(state, player)
  manage.hidden = !you.isHost || player.id === you.id
  manage.setAttribute('aria-label', `Manage ${player.nickname}`)
  return item
}

export function renderPlayers(list, state, players) {
  const wanted = players.map(player => updateItem(state, player))
  if (wanted.length !== list.children.length || wanted.some((item, i) => list.children[i] !== item)) list.replaceChildren(...wanted)
}

export function forgetPlayers() {
  items.clear()
}

// Before the game
////////////////////////////////////////////////////////////////////////////

export function renderLobby(state) {
  const { you, room, players, packs, teams } = state
  document.body.classList.toggle('in-lobby', room.inLobby)
  if (!room.inLobby) return
  const pair = isPair(state)
  const missing = TEAMS.filter(team => !players.some(player => player.team === team && player.role === 'spymaster'))
  const names = missing.map(team => teams[team].name).join(' and ')
  const host = players.find(player => player.id === room.hostId)
  $('#lobby-status').textContent = missing.length > 0
    ? `${capitalize(names)} still ${missing.length > 1 ? 'need' : 'needs'} a spymaster. Someone can also take the role after the start.`
    : 'Both teams have a spymaster. Ready when you are!'
  $('#start').disabled = !you.canChangeRoom
  $('#pregame-title').textContent = pair ? 'Just the two of you' : 'Choose your side'
  $('#lobby-kind').textContent = pair ? 'Two players together' : 'Two teams'
  document.querySelectorAll('#pregame .teams-only').forEach(row => { row.hidden = pair })
  if (pair) {
    const waiting = TEAMS.some(team => !partner(state, team))
    $('#lobby-status').textContent = !waiting ? 'You win or lose together. Ready when you are!'
      : you.team === 'observers' ? 'Waiting for players. You can take an empty place.'
        : 'Waiting for your partner. Tap Invite to send them the link.'
    $('#start').disabled = !you.canChangeRoom || waiting
  }
  $('#start-note').textContent = you.canChangeRoom ? ''
    : room.hostOnly && host ? `${host.nickname} will start the game.` : 'Join a team to start the game.'
  const minutes = room.timerSeconds / 60
  $('#lobby-words').textContent = `${packs.enabled.join(', ') || 'None'} (${packs.total} words)`
  $('#lobby-timer').textContent = room.mode !== 'timed' ? 'Off'
    : room.timerSeconds < 60 ? `${room.timerSeconds} seconds` : `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`
  $('#lobby-guessing').textContent = room.consensus === 'consensus' ? 'The whole team agrees' : 'Any one teammate'
  $('#lobby-difficulty').textContent = capitalize(room.difficulty)
}

// What the host can do
////////////////////////////////////////////////////////////////////////////

let managed = null    // the id of the player in the dialog

export function renderHost(state) {
  const { you, room, players, teams } = state
  const host = players.find(player => player.id === room.hostId)
  $('#host-settings').hidden = !you.isHost
  $('#teams-locked').checked = room.teamsLocked
  $('#host-only').checked = room.hostOnly
  $('#settings-refused').hidden = you.canChangeRoom
  $('#settings-refused').textContent = room.hostOnly
    ? `Only the host${host ? `, ${host.nickname},` : ''} can change the settings.` : "You're watching. Join a team to change the settings."

  const player = players.find(({ id }) => id === managed)
  if (!$('#player-dialog').open) return
  if (!player || !you.isHost) return $('#player-dialog').close()
  $('#player-name').textContent = player.nickname
  $('#player-moves').querySelectorAll('button').forEach(button => {
    const { team } = button.dataset
    button.textContent = team === 'observers' ? 'Let them watch' : `Move to ${teams[team].name}`
    button.hidden = team === player.team
  })
}

// ask resolves to whether the player is sure.
export function setUpHost({ getState, send, changeSetting, ask }) {
  document.addEventListener('click', e => {
    const button = e.target.closest?.('.manage')
    if (!button) return
    managed = Number(button.dataset.player)
    openDialog($('#player-dialog'))
    renderHost(getState())
  })
  $('#player-moves').addEventListener('click', e => {
    const { team } = e.target.dataset
    if (!team) return
    send('movePlayer', { id: managed, team })
    $('#player-dialog').close()
  })
  $('#make-host').addEventListener('click', () => {
    send('makeHost', { id: managed })
    $('#player-dialog').close()
  })
  $('#remove-player').addEventListener('click', async () => {
    const id = managed
    const name = $('#player-name').textContent
    $('#player-dialog').close()
    if (await ask(`Remove ${name} from the room? They can't come back.`)) send('removePlayer', { id })
  })
  $('#teams-locked').addEventListener('change', e => changeSetting('setLock', { lock: 'teamsLocked', value: e.target.checked }))
  $('#host-only').addEventListener('change', e => changeSetting('setLock', { lock: 'hostOnly', value: e.target.checked }))
}
