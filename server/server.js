const fs = require('fs/promises')
const http = require('http')
const path = require('path')
const express = require('express')
const { Server } = require('socket.io')
const { Room, ROOM_OPTIONS, PRIVATE } = require('./room.js')
const { loadCardPacks } = require('./words.js')
const { BOARD_SIZE } = require('./game.js')
const { createKeeper } = require('./keeper.js')
const { createAdmin } = require('./admin.js')

const PUBLIC_DIR = path.join(__dirname, '..', 'public')
const MAX_NICKNAME_LENGTH = 16
const MAX_ROOM_LENGTH = 20
const MAX_PASSWORD_LENGTH = 40
const MAX_MESSAGE_BYTES = 512 * 1024    // room for a long custom word list
const MAX_BROWSER_ID_LENGTH = 64
const MAX_ROOMS = 500
const AFK_WARNING_SECONDS = 300
const MAX_CUSTOM_WORDS_LENGTH = 100_000 // in characters, as on the page

// Wrong passwords for a room, from anyone. This doesn't depend on addresses,
// which are unknown behind some proxies.
const PASSWORD_BURST = 20
const PASSWORDS_PER_SECOND = 0.5

// Each client may send a burst of messages, refilled steadily.
const MESSAGE_BURST = 40
const MESSAGES_PER_SECOND = 15
const CHARACTERS_PER_MESSAGE = 5000    // a long word list counts as many, since everyone gets all of it

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "connect-src 'self' ws: wss:",
  "img-src 'self' data:",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'self'",
].join('; ')

// Limits how often something may be done: a burst at first, refilled steadily.
function createAllowance(burst, perSecond) {
  let left = burst
  let updatedAt = Date.now()
  const update = () => {
    const now = Date.now()
    left = Math.min(burst, left + (now - updatedAt) / 1000 * perSecond)
    updatedAt = now
  }
  return {
    has(cost = 1) { update(); return left >= cost },
    take(cost = 1) { update(); left -= cost },
  }
}

// Names without characters that can't be seen, except for those that join
// letters and emoji. Returns an empty string if nothing can be seen at all.
function cleanName(text, maxLength) {
  const name = cleanText(text, Infinity).replace(/(?![\u200c\u200d])[\p{Cc}\p{Cf}\u115f\u1160\u3164\uffa0]/gu, '')
  return /[^\p{Z}\p{M}\p{C}]/u.test(name) ? cleanText(name, maxLength) : ''
}

// Never cuts an emoji in half.
function cleanText(text, maxLength) {
  return typeof text === 'string' ? text.normalize('NFC').trim().slice(0, maxLength).replace(/[\ud800-\udbff]$/, '').trim().toWellFormed() : ''
}

// Room names ignore case, and how letters such as the Bengali য় were typed.
const roomKey = name => name.normalize('NFC').toLowerCase()

// store is optional, see store.js. Without it, a restart ends every game.
function createServer(settings, { log = console.log, store = null, maxRooms = MAX_ROOMS } = {}) {
  const cardPacks = loadCardPacks([...settings.cardPacks, ...settings.additionalCardPacks])
  const defaultWords = new Set(settings.defaultCardPacks.flatMap(name => cardPacks.get(name) || []))
  if (defaultWords.size < BOARD_SIZE) {
    throw new Error(`defaultCardPacks must name card packs with at least ${BOARD_SIZE} words in total`)
  }
  for (const [option, values] of Object.entries(ROOM_OPTIONS)) {
    if (!values.includes(settings[option])) {
      throw new Error(`The ${option} setting must be one of: ${values.join(', ')}`)
    }
  }

  const rooms = new Map()     // roomKey(name) -> Room
  const sessions = new Map()  // player token -> { room, player, socket }, for everyone with a seat
                              // socket is null for players who haven't returned since a restart

  const passwordAttempts = new WeakMap()    // room -> allowance, once there was a wrong one

  const connectedPlayers = () => [...sessions.values()].filter(({ player }) => player.connected).length
  const logStats = message => log(`[R:${rooms.size} P:${connectedPlayers()}] ${message}`)

  // Web server
  ////////////////////////////////////////////////////////////////////////////

  const app = express()
  app.disable('x-powered-by')

  app.use((req, res, next) => {
    if (settings.requireHttps && req.header('x-forwarded-proto') !== 'https') {
      return res.redirect(`https://${req.header('host')}${req.url}`)
    }
    res.set({
      'Content-Security-Policy': CONTENT_SECURITY_POLICY,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
    })
    next()
  })
  // Chat apps only show the preview picture of a link if its address is complete.
  app.get('/', async (req, res, next) => {
    const host = req.header('host') || ''
    if (!/^[\w.-]+(:\d+)?$/.test(host)) return next()
    const protocol = req.header('x-forwarded-proto') === 'https' ? 'https' : 'http'
    try {
      const page = await fs.readFile(path.join(PUBLIC_DIR, 'index.html'), 'utf8')
      res.set('Cache-Control', 'public, max-age=0')
      res.type('html').send(page.replace('content="preview.jpg"', `content="${protocol}://${host}/preview.jpg"`))
    } catch (e) {
      next(e)
    }
  })
  app.use(express.static(PUBLIC_DIR))

  // redeploy.sh compares this response literally.
  app.get('/status', (req, res) => {
    res.send({ players: connectedPlayers(), rooms: rooms.size })
  })

  const admin = createAdmin(settings.adminPassword, {
    async getStatus() {
      if (!hosting && !await becomeHost()) return null
      return {
        rooms: [...rooms.values()].map(room => room.describeForAdmin()),
        saving: !keeper ? 'off' : savingFailed || !loaded ? 'failing' : 'ok',
        uptime: Math.round(process.uptime()),
      }
    },
    closeRoom(name) {
      const room = rooms.get(roomKey(name))
      if (!room) return false
      endRoom(room, 'This room was closed by the person who runs the site.')
      return true
    },
  })
  if (admin) app.use('/admin', admin)

  const httpServer = http.createServer(app)
  const io = new Server(httpServer, { maxHttpBufferSize: MAX_MESSAGE_BYTES })

  // Rooms and sessions
  ////////////////////////////////////////////////////////////////////////////

  function sendState({ room, player, socket }) {
    unsaved.add(room)
    if (player.connected) socket.emit('gameState', room.viewFor(player))
  }

  function updateRoom({ room }) {
    room.players.forEach(player => sendState(sessions.get(player.token)))
  }

  function logPlayer({ room, player }, action) {
    logStats(`${JSON.stringify(player.nickname)} ${action} ${JSON.stringify(room.name)} (${room.present.length})`)
  }

  // Seats a player at this socket and sends them everything they need. If they
  // were still playing in another tab, this one takes over.
  function takeSeat(socket, session) {
    const previousSocket = session.socket
    if (previousSocket && previousSocket !== socket && previousSocket.data.session === session) {
      previousSocket.data.session = null
      previousSocket.emit('replaced')
    }
    session.socket = socket
    socket.data.session = session
    // An event rather than part of the reply, so that it isn't lost if the
    // client has stopped waiting for the reply.
    socket.emit('session', { token: session.player.token, room: session.room.name, idleLimit: settings.timeout * 1000 })
    socket.emit('customWords', { words: session.room.customWords })
    updateRoom(session)
    return { ok: true }
  }

  function newSession(socket, room, player) {
    const session = { room, player, socket }
    sessions.set(player.token, session)
    return session
  }

  function leaveRoom(session, action) {
    const { room, player, socket } = session
    room.leave(player, { quit: true })
    if (socket.data.session === session) socket.data.session = null
    logPlayer(session, action)
    // Those who merely lost their connection may still return, see sweep().
    if (room.players.every(player => player.quit)) closeRoom(room)
    else updateRoom(session)
  }

  function closeRoom(room) {
    rooms.delete(roomKey(room.name))
    room.players.forEach(player => sessions.delete(player.token))
    unsaved.add(room)
    logStats(`CLOSED ${JSON.stringify(room.name)}`)
  }

  // For rooms that people may still be in.
  function endRoom(room, msg) {
    room.players.map(player => sessions.get(player.token)).forEach(session => {
      if (session?.socket?.data.session !== session) return
      session.socket.data.session = null
      session.socket.emit('roomClosed', { msg })
    })
    closeRoom(room)
  }

  // When the server is full, only rooms that nobody else ever came to make way,
  // the oldest first. Games go on, even if everyone's phone is locked.
  function makeRoom() {
    const alone = [...rooms.values()].filter(room => room.players.length <= 1)
    const room = alone.find(isDeserted) || alone[0]
    if (room) endRoom(room, 'This room was closed because the server is full, and nobody else had joined it.')
    return !!room
  }

  const isDeserted = room => room.players.every(player => !player.connected)

  // Saving games
  ////////////////////////////////////////////////////////////////////////////
  // With a store, this server only hosts games once a player connects to it.
  // Until then, another server may still be hosting them. See keeper.js.

  const keeper = store && createKeeper(store)
  const unsaved = new Set()       // rooms that changed or closed since they were last saved
  let hosting = !keeper
  let closing = false
  let replaced = false            // a newer server took over
  let handover = null             // the promise of a startHosting or stopHosting that is going on
  let checking = false
  let savingFailed = false
  let loaded = true               // false while there may still be saved games to load
  keeper?.announce().catch(() => {})   // the store reports its own problems

  // Resolves to whether this server is the host. Stray connections to a server
  // that was replaced must not take the games away from the new one.
  async function becomeHost() {
    await handover
    if (!hosting && !closing) await startHosting()
    return hosting
  }

  function startHosting() {
    handover ??= (async () => {
      try {
        const saved = await keeper.takeOver({ onlyIfFree: replaced })
        if (!saved) return
        saved.forEach(restoreRoom)
        loaded = true
        logStats('RESTORED SAVED ROOMS')
      } catch (e) {
        if (replaced) return
        loaded = false    // keepSaving() tries again
        console.error('Starting without the saved games:', e.message)
      }
      hosting = true
      replaced = false
    })().finally(() => { handover = null })
    return handover
  }

  function restoreRoom(saved) {
    try {
      const room = Room.restore(saved, settings, cardPacks)
      if (!room || rooms.has(roomKey(room.name))) return
      room.players.forEach(player => room.viewFor(player))    // fails if anything is missing
      rooms.set(roomKey(room.name), room)
      room.players.forEach(player => sessions.set(player.token, { room, player, socket: null }))
    } catch (e) {
      console.error('Skipping a saved room that cannot be restored:', e)
    }
  }

  async function saveRooms() {
    for (const room of [...unsaved]) {
      const key = roomKey(room.name)
      unsaved.delete(room)
      try {
        if (rooms.has(key)) await keeper.saveRoom(key, rooms.get(key))
        else await keeper.deleteRoom(key)
      } catch (e) {
        unsaved.add(room)
        throw e
      }
    }
  }

  // Everyone is disconnected, and reconnects to the server that is next.
  function stopHosting() {
    hosting = false
    handover ??= (async () => {
      io.sockets.sockets.forEach(socket => {
        socket.data.session = null
        socket.conn.close()
      })
      try {
        await saveRooms()
        await keeper.release()
      } catch (e) {
        console.error('Could not save all games:', e.message)
      }
      httpServer.closeIdleConnections()   // so that browsers don't use them to reconnect
      unsaved.clear()
      rooms.clear()
      sessions.clear()
    })().finally(() => { handover = null })
    return handover
  }

  async function keepSaving() {
    if (!hosting || checking) return
    checking = true
    try {
      const status = await keeper.check()
      if (!hosting) return
      if (status === 'replaced') {
        replaced = true
        return await stopHosting()
      }
      if (!loaded) {
        (await keeper.loadRooms()).forEach(restoreRoom)
        loaded = true
        logStats('RESTORED SAVED ROOMS')
      }
      if (status === 'reset') rooms.forEach(room => unsaved.add(room))
      await saveRooms()
      savingFailed = false
      // Players may not notice that they lost their connection, see main.js.
      if (await keeper.hasSuccessor()) io.emit('updating')
    } catch (e) {
      // The store reports its own problems. Try again next time.
      savingFailed = true
    } finally {
      checking = false
    }
  }

  // Messages from clients
  ////////////////////////////////////////////////////////////////////////////

  io.on('connection', socket => {
    if (!hosting) becomeHost().then(isHost => { if (!isHost) socket.conn.close() })

    const allowance = createAllowance(MESSAGE_BURST, MESSAGES_PER_SECOND)

    // handler(data) returns the reply for the client. Clients can send
    // anything, so a handler that throws must not take the server down.
    function on(event, handler) {
      socket.on(event, async (...args) => {
        const reply = typeof args.at(-1) === 'function' ? args.pop() : () => {}
        const data = args[0] && typeof args[0] === 'object' ? args[0] : {}
        const cost = 1 + (typeof data.text === 'string' ? Math.floor(data.text.length / CHARACTERS_PER_MESSAGE) : 0)
        if (!allowance.has(cost)) return reply({ ok: false, msg: 'Too many requests, slow down a little.' })
        allowance.take(cost)
        if (!hosting && (!await becomeHost() || !socket.connected)) return
        try {
          reply(handler(data))
        } catch (e) {
          console.error(`Error handling "${event}":`, e)
          reply({ ok: false, msg: 'Something went wrong on the server.' })
        }
      })
    }

    // For messages that only make sense inside a room.
    // handler(room, player, data) returns what the Room method returned.
    // sendUpdate(session) tells everyone who should know about the change.
    function onAction(event, handler, sendUpdate = updateRoom) {
      on(event, data => {
        const session = socket.data.session
        if (!session) return { ok: false, msg: 'You are not in a room.' }
        const { room, player } = session
        player.lastActiveAt = Date.now()
        player.afkWarned = false
        const result = handler(room, player, data)
        if (typeof result === 'string') return { ok: false, msg: result }
        if (result === PRIVATE) sendState(session)
        else if (result) sendUpdate(session)
        return { ok: !!result }
      })
    }

    function readCredentials(data) {
      return {
        nickname: cleanName(data.nickname, MAX_NICKNAME_LENGTH),
        roomName: cleanName(data.room, MAX_ROOM_LENGTH),
        password: cleanText(data.password, MAX_PASSWORD_LENGTH),
        browserId: cleanText(data.browserId, MAX_BROWSER_ID_LENGTH) || null,
      }
    }

    on('createRoom', data => {
      const { nickname, roomName, password, browserId } = readCredentials(data)
      if (!nickname) return { ok: false, field: 'nickname', msg: 'Enter a nickname.' }
      if (!roomName) return { ok: false, field: 'room', msg: 'Enter a room name.' }
      const existing = rooms.get(roomKey(roomName))
      if (existing) {
        // Pressing the button twice.
        if (socket.data.session?.room === existing) return { ok: true }
        return { ok: false, field: 'room', msg: 'That room already exists. Join it, or pick another name.' }
      }
      if (rooms.size >= maxRooms && !makeRoom()) return { ok: false, msg: 'The server is full. Try again later.' }
      if (socket.data.session) leaveRoom(socket.data.session, 'LEFT')
      const kind = ROOM_OPTIONS.kind.includes(data.kind) ? data.kind : settings.kind
      const room = new Room(roomName, password, settings, cardPacks, { kind })
      rooms.set(roomKey(roomName), room)
      const session = newSession(socket, room, room.addPlayer(nickname, browserId))
      logPlayer(session, 'CREATED')
      return takeSeat(socket, session)
    })

    on('joinRoom', data => {
      const { nickname, roomName, password, browserId } = readCredentials(data)
      if (!nickname) return { ok: false, field: 'nickname', msg: 'Enter a nickname.' }
      if (!roomName) return { ok: false, field: 'room', msg: 'Enter a room name.' }
      const room = rooms.get(roomKey(roomName))
      if (!room) {
        return { ok: false, field: 'room', msg: 'There is no room with that name. Check the spelling, or create it.' }
      }
      // Not even the right one, or guessing would go on. Those who were here before don't have to wait.
      const attempts = passwordAttempts.get(room) || createAllowance(PASSWORD_BURST, PASSWORDS_PER_SECOND)
      if (room.password && !room.seatOf(browserId) && !attempts.has()) {
        return { ok: false, field: 'password', msg: 'Too many wrong passwords for this room. Try again in a few seconds.' }
      }
      if (room.password.normalize('NFC') !== password) {
        attempts.take()
        passwordAttempts.set(room, attempts)
        return { ok: false, field: 'password', msg: 'Wrong password.' }
      }
      if (browserId && room.removed.includes(browserId)) return { ok: false, msg: 'The host removed you from this room.' }
      if (socket.data.session?.room === room) return { ok: true }    // pressing the button twice

      const seat = room.seatOf(browserId)
      if (seat) room.comeBack(seat, nickname)
      const player = seat || room.addPlayer(nickname, browserId)
      if (!player) return { ok: false, msg: 'This room is full.' }
      if (socket.data.session) leaveRoom(socket.data.session, 'LEFT')
      const session = sessions.get(player.token) || newSession(socket, room, player)
      logPlayer(session, seat ? 'CAME BACK TO' : 'JOINED')
      return takeSeat(socket, session)
    })

    // Pick up where a player left off after a reload or a lost connection,
    // however long that took, as long as the room exists. Browsers also do this
    // by themselves, so it doesn't count as being active. idleFor is how long ago
    // the player last did something, in milliseconds.
    on('resume', data => {
      const session = sessions.get(data.token)
      if (!session?.room.players.includes(session.player)) return { ok: false }
      const current = socket.data.session
      if (current) return { ok: current === session }
      const { player } = session
      const lastUsedAt = data.idleFor >= 0 ? Date.now() - data.idleFor : 0
      session.room.comeBack(player, player.nickname, Math.max(player.lastActiveAt, lastUsedAt))
      logPlayer(session, 'CAME BACK TO')
      return takeSeat(socket, session)
    })

    on('check', () => ({ ok: true }))

    on('leaveRoom', () => {
      if (socket.data.session) leaveRoom(socket.data.session, 'LEFT')
      return { ok: true }
    })

    // The player keeps their place for a while, see sweep().
    socket.on('disconnect', () => {
      const session = socket.data.session
      if (!session) return
      session.room.disconnect(session.player)
      logPlayer(session, 'DISCONNECTED FROM')
      updateRoom(session)
    })

    onAction('active', () => true, () => {})
    onAction('joinTeam', (room, player, { team }) => room.joinTeam(player, team))
    onAction('chooseRole', (room, player, { team, role }) => room.chooseRole(player, team, role))
    onAction('setLock', (room, player, { lock, value }) => room.setLock(player, lock, value))
    onAction('makeHost', (room, player, { id }) => room.makeHost(player, id))
    onAction('movePlayer', (room, player, { id, team }) => room.movePlayer(player, id, team))
    onAction('removePlayer', (room, player, { id }) => {
      const session = [...sessions.values()].find(other => other.room === room && other.player.id === id)
      const result = room.removePlayer(player, id)
      if (result !== true) return result
      sessions.delete(session.player.token)
      if (session.socket?.data.session === session) {
        session.socket.data.session = null
        session.socket.emit('removed')
      }
      logPlayer(session, 'WAS REMOVED FROM')
      return true
    })
    onAction('becomeSpymaster', (room, player) => room.becomeSpymaster(player))
    onAction('randomizeTeams', (room, player) => room.randomizeTeams(player))
    onAction('resetScoreboard', (room, player) => room.resetScore(player))
    onAction('switchKind', (room, player, { kind }) => room.setKind(player, kind))
    onAction('switchDifficulty', (room, player, { difficulty }) => room.setDifficulty(player, difficulty))
    onAction('switchMode', (room, player, { mode }) => room.setMode(player, mode))
    onAction('switchConsensus', (room, player, { consensus }) => room.setConsensus(player, consensus))
    onAction('setTimer', (room, player, { seconds }) => room.setTimer(player, seconds))
    onAction('colorChange', (room, player, { team, name }) => room.setColor(player, team, name))
    onAction('changeCards', (room, player, { pack, enabled }) => room.togglePack(player, pack, enabled))
    onAction('customWords', (room, player, { text }) => text?.length > MAX_CUSTOM_WORDS_LENGTH
      ? 'That is too much text for a word list.' : room.setCustomWords(player, text), session => {
      const { room } = session
      room.players.filter(player => player.connected).forEach(player => {
        sessions.get(player.token).socket.emit('customWords', { words: room.customWords, savedBy: session.player.id })
      })
      updateRoom(session)
    })
    onAction('newGame', (room, player, { gameId }) => room.newGame(player, gameId))
    onAction('start', (room, player, { gameId }) => room.start(player, gameId))
    onAction('declareClue', (room, player, { word, count }) => room.declareClue(player, word, count))
    onAction('endTurn', (room, player, { gameId, turnNumber }) => room.endTurn(player, gameId, turnNumber))
    onAction('skipUndecided', (room, player, { gameId, turnNumber }) => room.skipUndecided(player, gameId, turnNumber))
    onAction('clickTile', (room, player, { index, gameId, turnNumber }) => room.clickTile(player, index, gameId, turnNumber))
  })

  // Housekeeping
  ////////////////////////////////////////////////////////////////////////////

  function sweep() {
    const now = Date.now()
    rooms.forEach(room => {
      try {
        if (room.tick()) updateRoom({ room })
      } catch (e) {
        console.error(`Closing ${JSON.stringify(room.name)}, which is damaged:`, e)
        return endRoom(room, 'Something went wrong in this room, so it was closed. You can create it again.')
      }
      const lastSeen = Math.max(...room.players.map(player => player.disconnectedAt))
      if (isDeserted(room) && now - lastSeen > settings.emptyRoomGrace * 1000) closeRoom(room)
    })
    sessions.forEach(session => {
      const { room, player, socket } = session
      if (!room.players.includes(player)) sessions.delete(player.token)   // the seat was given up
      if (player.away) return
      if (!player.connected) {
        if (now - player.disconnectedAt > settings.reconnectGrace * 1000) {
          room.leave(player)
          logPlayer(session, 'TIMED OUT FROM')
          updateRoom(session)
        }
        return
      }
      const secondsLeft = settings.timeout - (now - player.lastActiveAt) / 1000
      if (secondsLeft < 0) {
        socket.emit('afkKicked')
        leaveRoom(session, 'AFK KICKED FROM')
      } else if (secondsLeft < Math.min(AFK_WARNING_SECONDS, settings.timeout / 2) && !player.afkWarned) {
        player.afkWarned = true
        socket.emit('afkWarning')
      }
    })
  }
  const sweepInterval = setInterval(() => {
    if (hosting) sweep()
    if (keeper) keepSaving()
  }, 1000)

  function announce(msg) {
    io.emit('serverMessage', { msg })
  }

  async function close() {
    closing = true
    clearInterval(sweepInterval)
    if (keeper) {
      await handover
      if (hosting) await stopHosting()
      keeper.close()
    }
    return new Promise(resolve => {
      io.close(resolve)
      // Otherwise an idle connection could keep the server from ever closing.
      httpServer.closeAllConnections()
    })
  }

  return { httpServer, announce, close }
}

module.exports = { createServer }
