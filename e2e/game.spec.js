const { test, expect } = require('@playwright/test')
const net = require('node:net')
const { default: AxeBuilder } = require('@axe-core/playwright')
const { loadSettings } = require('../server/config.js')
const { createServer } = require('../server/server.js')
const { createFakeStore } = require('../test/helpers.js')

// Or the pages of every test so far would stay open, and slow down the rest.
test.afterEach(({ browser }) => Promise.all(browser.contexts().map(context => context.close())))

const team = page => page.evaluate(() => document.body.dataset.team)
const join = async (page, nickname, button) => {
  await page.getByLabel('Nickname').fill(nickname)
  await page.getByRole('button', { name: button }).click()
  await expect(page.locator('#teams')).toBeVisible()
}
const start = async page => {
  await page.getByRole('button', { name: 'Start game' }).click()
  await expect(page.locator('#board')).toBeVisible()
}
// For players who decide alone: suggest it, and confirm.
const flip = async (page, index) => {
  const tile = page.locator('.tile').nth(index)
  await tile.click()
  await expect(tile).toHaveClass(/confirmable/)
  await page.waitForTimeout(450)
  await tile.click()
  await expect(tile).toHaveClass(/flipped/)
}

// Starts a room with a spymaster on each team and a guesser on the team that
// goes first. Any page error fails the test.
async function setUpGame({ browser }, { nicknames = ['Ann', 'Bob', 'Cleo'], contextOptions = {}, url = '/' } = {}) {
  const errors = []
  const open = async url => {
    const page = await (await browser.newContext(contextOptions)).newPage()
    page.on('pageerror', e => errors.push(e.message))
    await page.addInitScript(() => {
      localStorage.setItem('hushwords.introduced', 'true')
      window.webSockets = []
      window.WebSocket = class extends WebSocket {
        constructor(...args) { super(...args); window.webSockets.push(this) }
      }
    })
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    await page.goto(url)
    return page
  }
  const first = await open(url)
  await first.getByLabel('Room name').fill(`Room ${Math.random().toString(36).slice(2, 10)}`)
  await first.getByLabel(/Password/).fill('a&b=c d')
  await join(first, nicknames[0], 'Create room')
  const second = await open(first.url())
  await join(second, nicknames[1], 'Join room')
  for (const page of [first, second]) {
    await page.getByRole('button', { name: 'Become spymaster' }).click()
    await expect(page.getByRole('button', { name: 'Guess instead' })).toBeVisible()
  }
  await start(first)
  for (const page of [first, second]) await expect(page.locator('#board')).toHaveClass(/key/)

  const active = await first.locator('#turn').getAttribute('data-turn')
  const addGuesser = async nickname => {
    const page = await open(first.url())
    await join(page, nickname, 'Join room')
    if (await team(page) !== active) await page.locator(`.team[data-team="${active}"] .join`).click()
    await expect(page.locator('body')).toHaveAttribute('data-team', active)
    return page
  }
  const guesser = await addGuesser(nicknames[2])

  const [spymaster, otherSpymaster] = await team(first) === active ? [first, second] : [second, first]
  const find = async type => (await spymaster.locator('.tile').evaluateAll(
    (tiles, wanted) => tiles.flatMap((tile, i) =>
      tile.dataset.type === wanted && !tile.classList.contains('flipped') ? [i] : []), type))
  return { spymaster, otherSpymaster, guesser, addGuesser, active, find, errors }
}

// Use clues that aren't in the word lists, or they may be on the board.
async function giveClue(page, word = 'zzyzx', count = '2') {
  await page.getByLabel('Clue', { exact: true }).fill(word)
  await page.getByLabel('Number').selectOption(count)
  await page.getByRole('button', { name: 'Give clue' }).click()
}

test('a game from the first clue to the assassin', async ({ browser }) => {
  const { spymaster, otherSpymaster, guesser, active, find, errors } = await setUpGame({ browser })
  const [one, two] = await find(active)
  const [death] = await find('death')

  await expect(guesser.locator('.tile[data-type]')).toHaveCount(0)
  await spymaster.locator('.tile').nth(one).click()
  await spymaster.locator('.tile').nth(two).click()
  await expect(spymaster.getByLabel('Number')).toHaveValue('2')

  await spymaster.getByLabel('Clue', { exact: true }).fill(await spymaster.locator('.word').nth(death).textContent())
  await spymaster.getByRole('button', { name: 'Give clue' }).click()
  await expect(spymaster.locator('#toast')).toContainText('is on the board')

  await spymaster.getByLabel('Clue', { exact: true }).fill('zzyzx')
  await spymaster.keyboard.press('Enter')
  await expect(guesser.locator('#turn-headline')).toHaveText('ZZYZX 2')
  await expect(guesser.locator('#turn-detail')).toHaveText('Guess 1 of 3')
  await expect(guesser).toHaveTitle(/Your turn/)
  await expect(spymaster.locator('.links').nth(one)).toHaveText('ZZYZX')
  await expect(otherSpymaster.locator('.links').nth(one)).toBeEmpty()

  await flip(guesser, one)
  await expect(guesser.locator('.tile').nth(one)).toHaveAttribute('data-type', active)
  await expect(guesser.locator('#board .character')).toHaveCount(0)
  await expect(guesser.locator('#turn-detail')).toHaveText('Guess 2 of 3')

  await flip(guesser, death)
  await expect(guesser.locator('#turn-headline')).toContainText('wins!')
  await expect(guesser.locator('.tile').nth(death).locator('.character')).toHaveAttribute('data-name', 'panther')
  await expect(guesser.locator('#recap-turn')).toContainText('walked into the assassin')
  await expect(guesser.locator('.tile[data-type]')).toHaveCount(25)

  await expect(guesser.locator('#new-clue-text')).toContainText('wins!')
  await guesser.getByRole('button', { name: 'New game' }).click()
  await expect(spymaster.getByRole('button', { name: 'Become spymaster' })).toBeVisible()
  await start(spymaster)
  await expect(guesser.locator('.tile[data-type]')).toHaveCount(0)
  await expect(spymaster.locator('.tile[data-type]')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('nicknames, clues and custom words are never run as HTML', async ({ browser }) => {
  const nasty = '<img src=x>'
  const { spymaster, guesser, errors } = await setUpGame({ browser }, { nicknames: [nasty, nasty, nasty] })
  await giveClue(spymaster, nasty)
  await expect(guesser.locator('#turn-headline')).toHaveText(`${nasty.toUpperCase()} 2`)

  await guesser.getByRole('button', { name: 'Settings' }).click()
  await guesser.getByLabel('English', { exact: true }).uncheck()
  await guesser.getByLabel('Custom').check()
  await guesser.getByLabel(/Your own words/).fill(Array.from({ length: 25 }, (_, i) => `<img src=${i}>`).join('\n'))
  await guesser.getByRole('button', { name: 'Done' }).click()
  await guesser.getByRole('button', { name: 'New game' }).click()
  await guesser.locator('#message-ok').click()
  await start(guesser)
  await expect(guesser.locator('.word').first()).toHaveText(/^<IMG SRC=\d+>$/)
  await expect(guesser.locator('img')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('the whole team has to agree, and can see who it is waiting for', async ({ browser }) => {
  const contextOptions = { viewport: { width: 360, height: 740 } }
  const { spymaster, guesser, addGuesser, active, find } = await setUpGame({ browser }, { contextOptions })
  const second = await addGuesser('Dora')
  const detail = guesser.locator('#turn-detail')
  const [one, two] = await find(active)
  const word = await guesser.locator('.word').nth(one).textContent()

  await guesser.locator('.tile').nth(one).click()
  await expect(guesser.locator('#toast')).toHaveText('Wait for the clue.')
  await giveClue(spymaster)
  // Or Playwright would scroll to look for a way around it.
  for (const page of [guesser, second]) await expect(page.locator('#new-clue')).toBeHidden()
  await expect(detail).toContainText('Everyone has to pick the same card')
  await guesser.evaluate(() => window.scrollTo(0, 0))    // or Playwright would, to get the whole card into view
  const boardTop = async () => (await guesser.locator('#board').boundingBox()).y
  const top = await boardTop()

  await guesser.locator('.tile').nth(one).click()
  await expect(detail).toContainText(`1 of 2 for ${word}, waiting for Dora`)
  await second.locator('.tile').nth(two).click()
  await expect(detail).toContainText('Your picks differ')
  expect(await boardTop()).toBe(top)
  await expect(guesser.locator('.tile.flipped')).toHaveCount(0)

  // Dora's phone locks. Nothing flips until Cleo confirms.
  await second.close()
  await expect(detail).toContainText(`Tap ${word} again to flip it`)
  expect(await boardTop()).toBe(top)
  await expect(guesser.locator('.tile.flipped')).toHaveCount(0)
  await expect(guesser.locator('.tile').nth(one)).toHaveClass(/confirmable/)
  await guesser.waitForTimeout(450)
  await guesser.locator('.tile').nth(one).click()
  await expect(guesser.locator('.tile').nth(one)).toHaveClass(/flipped/)
})

test('losing the connection for a moment keeps your place', async ({ browser }) => {
  const { spymaster, guesser } = await setUpGame({ browser })
  const boardTop = async () => (await spymaster.locator('#board').boundingBox()).y
  const top = await boardTop()
  await spymaster.context().setOffline(true)    // this leaves open web sockets alone
  await spymaster.evaluate(() => window.webSockets.forEach(webSocket => webSocket.close()))
  await expect(guesser.locator('#teams')).toContainText('reconnecting…')
  await expect(spymaster.locator('#connection')).toBeVisible()
  expect(await boardTop(), 'cards must not move under a finger').toBe(top)
  await spymaster.context().setOffline(false)
  await expect(spymaster.locator('#connection')).toBeHidden({ timeout: 15_000 })
  await expect(guesser.locator('#teams')).not.toContainText('reconnecting…')
  await expect(spymaster.locator('#board')).toHaveClass(/key/)
})

// Render keeps the connection to the browser open for a while after it has cut
// the one to the old server.
test('an update of the site is noticed even if the connection only goes silent', async ({ page }) => {
  const store = createFakeStore()
  const start = async () => {
    const server = createServer(loadSettings({}), { log() {}, store })
    await new Promise(resolve => server.httpServer.listen(0, resolve))
    return server
  }
  const old = await start()
  let target = old
  let silent = false
  const idle = new Set()    // connections that are not used by a WebSocket
  const host = net.createServer(client => {
    const server = net.connect(target.httpServer.address().port, 'localhost')
    const isSilent = target === old ? () => silent : () => false
    idle.add(client)
    client.on('data', data => {
      if (/^upgrade: websocket/im.test(data)) idle.delete(client)
      if (!isSilent()) server.write(data)
    })
    server.on('data', data => { if (!isSilent()) client.write(data) })
    for (const socket of [client, server]) socket.on('error', () => {})
    client.on('close', () => { idle.delete(client); server.destroy() })
    server.on('close', () => { if (!isSilent()) client.destroy() })
  })
  await new Promise(resolve => host.listen(0, resolve))

  await page.addInitScript(() => localStorage.setItem('hushwords.introduced', 'true'))
  await page.goto(`http://localhost:${host.address().port}/`)
  await page.getByLabel('Room name').fill('Den')
  await join(page, 'Ann', 'Create room')
  const next = await start()
  await page.waitForTimeout(2500)
  await expect(page.locator('#connection')).toBeHidden()
  target = next
  silent = true
  idle.forEach(client => client.destroy())
  const players = async () => (await (await fetch(`http://localhost:${next.httpServer.address().port}/status`)).json()).players
  await expect.poll(players, { timeout: 5000 }).toBe(1)
  await expect(page.locator('#connection')).toBeHidden()
  await expect(page.locator('#teams')).toContainText('Ann (you)')
  await page.close()
  host.close()
  await Promise.all([old.close(), next.close()])
})

test('a page nobody has used for a long time stops reconnecting until asked', async ({ browser }) => {
  const { spymaster, guesser, errors } = await setUpGame({ browser })
  await spymaster.evaluate(() => {
    const now = Date.now
    Date.now = () => now() + 2 * 60 * 60 * 1000
    window.webSockets.forEach(webSocket => webSocket.close())
  })
  await expect(spymaster.locator('#message-text')).toHaveText('You were away for a while.')
  await expect(spymaster.locator('#connection')).toBeHidden()
  await spymaster.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await spymaster.keyboard.press('Escape')
  await spymaster.waitForTimeout(2000)
  await expect(guesser.locator('#teams')).toContainText('reconnecting…')
  await expect(spymaster.locator('#message')).toBeVisible()

  await spymaster.getByRole('button', { name: 'Back to the game' }).click()
  await expect(guesser.locator('#teams')).not.toContainText('reconnecting…')
  await expect(spymaster.locator('#message')).toBeHidden()
  await expect(spymaster.locator('#board')).toHaveClass(/key/)
  expect(errors).toEqual([])
})

test('leaving does not make a spymaster forget the key', async ({ browser }) => {
  const { spymaster } = await setUpGame({ browser })
  await spymaster.getByRole('button', { name: 'Leave' }).click()
  await spymaster.getByRole('button', { name: 'Join room' }).click()
  await expect(spymaster.locator('#board')).toHaveClass(/key/)
})

test('a replaced tab stays out of the game until asked', async ({ browser }) => {
  const { guesser } = await setUpGame({ browser })
  const session = await guesser.evaluate(() => sessionStorage.getItem('hushwords.session'))
  const tab = await guesser.context().newPage()
  await tab.addInitScript(value => sessionStorage.getItem('hushwords.session') ?? sessionStorage.setItem('hushwords.session', value), session)
  await tab.goto(guesser.url())
  await expect(tab.locator('#board')).toBeVisible()
  await expect(guesser.locator('#message-text')).toContainText('another tab')

  await guesser.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await guesser.keyboard.press('Escape')
  await guesser.waitForTimeout(500)
  await expect(guesser.locator('#message-text')).toContainText('another tab')
  await expect(tab.locator('#message')).toBeHidden()

  await guesser.getByRole('button', { name: 'Use this tab instead' }).click()
  await expect(guesser.locator('#board')).toBeVisible()
  await expect(tab.locator('#message-text')).toContainText('another tab')
})

test('moving the mouse counts as being here, but is not reported all the time', async ({ page }) => {
  const reports = []
  const record = data => { if (data?.includes('["active"')) reports.push(data) }
  page.on('request', request => record(request.postData()))
  page.on('websocket', webSocket => webSocket.on('framesent', ({ payload }) => record(String(payload))))
  await page.goto('/')
  await page.getByLabel('Room name').fill(`Room ${Math.random().toString(36).slice(2, 10)}`)
  await join(page, 'Ann', 'Create room')

  const move = async () => { for (let i = 0; i < 5; i++) await page.mouse.move(100 + i * 20, 200) }
  await move()
  await expect.poll(() => reports.length).toBe(1)
  await move()
  await page.waitForTimeout(300)
  expect(reports.length).toBe(1)

  await page.evaluate(() => {
    const now = performance.now.bind(performance)
    performance.now = () => now() + 61_000
  })
  await move()
  await expect.poll(() => reports.length).toBe(2)
})

test('a new clue is shown to everyone, and skipping it does not flip a card', async ({ browser }) => {
  const { spymaster, otherSpymaster, guesser, errors } = await setUpGame({ browser })
  const setHidden = (page, hidden) => page.evaluate(value => {
    Object.defineProperty(document, 'hidden', { configurable: true, value })
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)
  await setHidden(otherSpymaster, true)

  await giveClue(spymaster, 'quibble')
  for (const page of [spymaster, guesser]) {
    await expect(page.locator('#new-clue-text')).toHaveText('QUIBBLE 2')
    await expect(page.locator('#new-clue')).toBeVisible()
  }
  const { x, y, width, height } = await guesser.locator('.tile').nth(12).boundingBox()
  await guesser.mouse.click(x + width / 2, y + height / 2)
  await expect(guesser.locator('#new-clue')).toBeHidden({ timeout: 500 })
  await expect(spymaster.locator('#new-clue')).toBeHidden()
  await expect(guesser.locator('.tile.flipped')).toHaveCount(0)

  // Whoever was in another tab sees it when they come back.
  await expect(otherSpymaster.locator('#turn-headline')).toHaveText('QUIBBLE 2')
  await expect(otherSpymaster.locator('#new-clue')).toBeHidden()
  await setHidden(otherSpymaster, false)
  await expect(otherSpymaster.locator('#new-clue')).toBeVisible()
  await expect(otherSpymaster.locator('#new-clue')).toBeHidden()

  // It isn't new after a reload.
  await guesser.reload()
  await expect(guesser.locator('#turn-headline')).toHaveText('QUIBBLE 2')
  await expect(guesser.locator('#new-clue')).toBeHidden()
  expect(errors).toEqual([])
})

test('everyone but the spymaster is notified of a clue, whichever team it is for', async ({ browser }) => {
  const { spymaster, otherSpymaster, guesser } = await setUpGame({ browser })
  const everyone = [spymaster, otherSpymaster, guesser]
  for (const page of everyone) {
    await page.evaluate(() => {
      window.notifications = []
      window.Notification = class {
        static permission = 'granted'
        static requestPermission = async () => 'granted'
        constructor(title, { body }) { window.notifications.push(body) }
      }
    })
    await page.getByRole('button', { name: 'Settings' }).click()
    await page.getByLabel(/Notify me/).check()
    await page.getByRole('button', { name: 'Done' }).click()
    await page.evaluate(() => { window.notifications = [] })
  }
  const notifications = page => page.evaluate(() => window.notifications.splice(0).map(text => text.replace(/for \w+:/, 'for a team:')))

  await giveClue(spymaster, 'former')
  await expect(guesser.locator('#turn-headline')).toHaveText('FORMER 2')
  await expect(otherSpymaster.locator('#turn-headline')).toHaveText('FORMER 2')
  expect(await notifications(guesser)).toEqual(['New clue for a team: FORMER 2'])
  expect(await notifications(otherSpymaster)).toEqual(['New clue for a team: FORMER 2'])
  expect(await notifications(spymaster)).toEqual([])

  // The guesser misses the change of turns.
  await guesser.context().setOffline(true)
  await guesser.evaluate(() => window.webSockets.forEach(webSocket => webSocket.close()))
  await spymaster.getByRole('button', { name: 'End turn' }).click()
  await giveClue(otherSpymaster, 'latter')
  await expect(spymaster.locator('#turn-headline')).toHaveText('LATTER 2')
  await guesser.context().setOffline(false)
  await expect(guesser.locator('#turn-headline')).toHaveText('LATTER 2', { timeout: 15_000 })
  expect(await notifications(guesser)).toEqual(['New clue for a team: LATTER 2'])
  expect(await notifications(spymaster)).toEqual(['New clue for a team: LATTER 2'])
  expect(await notifications(otherSpymaster)).toEqual(["It's your turn to give a clue."])
})

test('clues, cards and the last seconds make a sound, unless muted', async ({ browser }) => {
  test.slow()
  const { spymaster, guesser, active, find, errors } = await setUpGame({ browser })
  await guesser.evaluate(() => {
    window.notes = []
    window.OscillatorNode = class extends OscillatorNode {
      constructor(audio, options) { super(audio, options); window.notes.push(options.frequency) }
    }
  })
  const notes = () => guesser.evaluate(() => window.notes.splice(0))
  const [mine, another] = await find(active)
  const [neutral] = await find('neutral')

  await giveClue(spymaster, 'quibble', 'unlimited')
  await expect(guesser.locator('#turn-headline')).toHaveText('QUIBBLE ∞')
  expect(await notes()).toHaveLength(3)
  await expect(guesser.locator('#new-clue')).toBeHidden()
  await flip(guesser, mine)
  const [low, high] = await notes()
  expect(high).toBeGreaterThan(low)

  const sound = guesser.getByRole('button', { name: 'Sounds' })
  await expect(sound).toHaveAttribute('aria-pressed', 'true')
  await sound.click()
  await expect(sound).toHaveAttribute('aria-pressed', 'false')
  await flip(guesser, another)
  expect(await notes()).toEqual([])
  await sound.click()
  expect(await notes()).toHaveLength(2)

  await flip(guesser, neutral)
  const [first, second] = await notes()
  expect(second).toBeLessThan(first)

  await guesser.getByRole('button', { name: 'Settings' }).click()
  await guesser.getByLabel('Turn timer').selectOption('30')
  await expect(guesser.locator('#timer')).toBeVisible()
  await guesser.waitForTimeout(3000)
  expect(await notes()).toEqual([])
  await expect(guesser.locator('#timer')).toHaveClass(/urgent/, { timeout: 20_000 })
  await expect.poll(async () => guesser.evaluate(() => window.notes.length)).toBeGreaterThanOrEqual(3)
  expect(errors).toEqual([])
})

test('the screen stays on during a game', async ({ page }) => {
  await page.clock.install()
  await page.addInitScript(() => {
    window.locks = 0
    Object.defineProperty(navigator, 'wakeLock', { value: {
      request: async () => {
        window.locks++
        const lock = new EventTarget()
        lock.release = async () => { window.locks--; lock.dispatchEvent(new Event('release')) }
        return lock
      },
    } })
  })
  const locks = () => page.evaluate(() => window.locks)
  await page.goto('/')
  await page.getByLabel('Room name').fill(`Room ${Math.random().toString(36).slice(2, 10)}`)
  expect(await locks()).toBe(0)
  await join(page, 'Ann', 'Create room')
  await expect.poll(locks).toBe(1)
  await page.clock.runFor(5 * 60_000)
  expect(await locks()).toBe(1)
  await page.clock.runFor(6 * 60_000)
  expect(await locks()).toBe(0)
  await page.mouse.move(50, 50)
  await page.clock.runFor(11_000)
  expect(await locks()).toBe(1)
  await page.getByRole('button', { name: 'Leave' }).click()
  await expect.poll(locks).toBe(0)
})

test('friends can be invited with a QR code, a link or the share menu', async ({ browser }) => {
  const { guesser, errors } = await setUpGame({ browser })
  await guesser.evaluate(() => {
    navigator.share = async data => { window.shared = data }
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.copied = text } } })
  })
  await guesser.getByRole('button', { name: 'Invite' }).click()
  await expect(guesser.getByRole('img', { name: /QR code/ })).toBeVisible()
  await expect(guesser.getByLabel('Invite link', { exact: true })).toHaveValue(guesser.url())
  await guesser.getByRole('button', { name: 'Share' }).click()
  expect(await guesser.evaluate(() => window.shared.url)).toBe(guesser.url())
  await guesser.getByRole('button', { name: 'Copy link' }).click()
  await expect(guesser.locator('#toast')).toHaveText('Invite link copied.')
  expect(await guesser.evaluate(() => window.copied)).toBe(guesser.url())
  await guesser.getByRole('button', { name: 'Done' }).click()
  await expect(guesser.locator('#invite-dialog')).toBeHidden()
  expect(errors).toEqual([])
})

test('messages wait for each other instead of answering each other', async ({ page }) => {
  await page.goto('/')
  const answers = page.evaluate(async () => {
    const { showMessage } = await import('/js/ui.js')
    return Promise.all([showMessage('First', { cancel: 'No' }), showMessage('Second', { cancel: 'No' }), showMessage('Third')])
  })
  await expect(page.locator('#message-text')).toHaveText('First')
  await page.getByRole('button', { name: 'No' }).click()
  await expect(page.locator('#message-text')).toHaveText('Second')
  await page.getByRole('button', { name: 'OK' }).click()
  await expect(page.locator('#message-text')).toHaveText('Third')
  await page.keyboard.press('Escape')
  await expect(page.locator('#message')).toBeHidden()
  expect(await answers).toEqual([false, true, false])
})

test('blocked or damaged browser storage does not stop anyone from playing', async ({ browser }) => {
  for (const damage of [
    () => { for (const name of ['localStorage', 'sessionStorage']) Object.defineProperty(window, name, { get() { throw new Error('blocked') } }) },
    () => { for (const storage of [localStorage, sessionStorage]) for (const key of ['nickname', 'session', 'browser']) storage.setItem(`hushwords.${key}`, '{oops') },
  ]) {
    const page = await (await browser.newContext()).newPage()
    await page.addInitScript(damage)
    await page.goto('/')
    await page.getByLabel('Room name').fill(`Room ${Math.random().toString(36).slice(2, 10)}`)
    await join(page, 'Ann', 'Create room')
  }
})

test('changing your mind between joining and creating still gives a working invite link', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Nickname').fill('Ann')
  const room = `Room ${Math.random().toString(36).slice(2, 10)}`
  await page.getByLabel('Room name').fill(room)
  await page.getByLabel(/Password/).fill('secret')
  // Both clicks happen before the first reply.
  await page.evaluate(() => document.querySelectorAll('#join-form button').forEach(button => button.click()))
  await expect(page.locator('#teams')).toBeVisible()
  await page.waitForTimeout(300)
  const invite = new URLSearchParams(new URL(page.url()).hash.slice(1))
  expect([invite.get('room'), invite.get('password')]).toEqual([room, 'secret'])
  await page.reload()
  await expect(page.locator('#teams')).toBeVisible()
})

test('a bad invite link says so and leaves you where you are', async ({ browser }) => {
  const { guesser } = await setUpGame({ browser })
  const url = guesser.url()
  await guesser.evaluate(() => { window.location.hash = '#room=nowhere' })
  await guesser.getByRole('button', { name: 'Join', exact: true }).click()
  await expect(guesser.locator('#toast')).toContainText('no room with that name')
  await expect(guesser.locator('#board')).toBeVisible()
  await expect(guesser).toHaveURL(url)
})

test('an invite link works in a tab that is already playing', async ({ browser }) => {
  const [one, two] = [await setUpGame({ browser }), await setUpGame({ browser })]
  const room = await two.guesser.locator('#room-name').textContent()
  await one.guesser.evaluate(url => { window.location.href = url }, two.guesser.url())
  await one.guesser.getByRole('button', { name: 'Join', exact: true }).click()
  await expect(one.guesser.locator('#room-name')).toHaveText(room)
})

test('reloading the page keeps your place', async ({ browser }) => {
  const { spymaster, guesser } = await setUpGame({ browser })
  await spymaster.reload()
  await expect(spymaster.locator('#board')).toHaveClass(/key/)
  await expect(guesser.locator('#teams li')).toHaveCount(3)
})

test('leaving goes back to the lobby, and the invite link still works', async ({ browser }) => {
  const { guesser } = await setUpGame({ browser })
  await guesser.getByRole('button', { name: 'Leave' }).click()
  await expect(guesser.getByLabel('Nickname')).toHaveValue('Cleo')
  await guesser.getByRole('button', { name: 'Join room' }).click()
  await expect(guesser.locator('#board')).toBeVisible()
})

test('errors in the lobby point at the field to fix', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Join room' }).click()
  await expect(page.getByLabel('Nickname')).toBeFocused()
  await expect(page.getByRole('alert')).toHaveText('Enter a nickname.')
  await page.getByLabel('Nickname').fill('Ann')
  await page.getByLabel('Room name').fill('no such room')
  await page.getByRole('button', { name: 'Join room' }).click()
  await expect(page.getByRole('alert')).toContainText('no room with that name')
  await expect(page.getByLabel('Room name')).toBeFocused()
})

test('the timer and other settings are shared with the room', async ({ browser }) => {
  const { spymaster, guesser } = await setUpGame({ browser })
  await guesser.getByRole('button', { name: 'Settings' }).click()
  await guesser.getByLabel('Turn timer').selectOption('90')
  await guesser.getByLabel('The whole team must pick').check()
  await expect(spymaster.locator('#timer-text')).toHaveText(/^1:[23]\d$/)
  await spymaster.getByRole('button', { name: 'Settings' }).click()
  await expect(spymaster.getByLabel('Turn timer')).toHaveValue('90')
  await expect(spymaster.getByLabel('The whole team must pick')).toBeChecked()
})

test('the board can be played with the keyboard', async ({ browser }) => {
  const { spymaster, guesser } = await setUpGame({ browser })
  await giveClue(spymaster)
  await expect(guesser.locator('#turn-headline')).toHaveText('ZZYZX 2')
  await guesser.locator('.tile').first().focus()
  await guesser.keyboard.press('ArrowRight')
  await guesser.keyboard.press('ArrowDown')
  await expect(guesser.locator('.tile').nth(6)).toBeFocused()
  await guesser.keyboard.press('Enter')
  await expect(guesser.locator('.tile').nth(6)).toHaveClass(/confirmable/)
  await guesser.waitForTimeout(450)
  await guesser.keyboard.press('Enter')
  await expect(guesser.locator('.tile').nth(6)).toHaveClass(/flipped/)
})

// Wrong for this player, but still in the game for the other.
const miss = async (page, index) => {
  await page.locator('.tile').nth(index).click()
  await expect(page.locator('.tile').nth(index)).toHaveClass(/confirmable/)
  await page.waitForTimeout(450)
  await page.locator('.tile').nth(index).click()
  await expect(page.locator('.tile').nth(index).locator('.miss')).toHaveCount(1)
}
const endTurn = async page => {
  await page.getByRole('button', { name: 'End turn' }).click()
  await expect(page.getByRole('button', { name: 'Tap again to end turn' })).toBeVisible()
  await page.waitForTimeout(450)
  await page.getByRole('button', { name: 'Tap again to end turn' }).click()
}

// Starts a room for two. A card's place on both keys is needed to know what it
// will turn out to be, so find(giverType, guesserType) reads both pages.
async function setUpPair({ browser }, contextOptions = {}) {
  const errors = []
  const open = async url => {
    const page = await (await browser.newContext(contextOptions)).newPage()
    page.on('pageerror', e => errors.push(e.message))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    await page.addInitScript(() => localStorage.setItem('hushwords.introduced', 'true'))
    await page.goto(url)
    return page
  }
  const ann = await open('/')
  await ann.getByLabel('Room name').fill(`Two ${Math.random().toString(36).slice(2, 7)}`)
  await join(ann, 'Ann', 'Create two-player room')
  await expect(ann.locator('#lobby-status')).toContainText('Waiting for your partner')
  await expect(ann.getByRole('button', { name: 'Start game' })).toBeDisabled()
  const bob = await open(ann.url())
  await join(bob, 'Bob', 'Join room')
  await expect(ann.locator('#lobby-status')).toContainText('You win or lose together')
  await expect(ann.getByRole('button', { name: 'Become spymaster' })).toBeHidden()
  await start(ann)
  await expect(ann.locator('#turn-headline')).toHaveText(/clue/)
  const players = async () => await ann.locator('#clue-form').isVisible() ? [ann, bob] : [bob, ann]
  const types = page => page.locator('.tile').evaluateAll(tiles => tiles.map(tile => tile.classList.contains('flipped') ? null : tile.dataset.type))
  const find = async (giver, guesser, giverType, guesserType) => {
    const [first, second] = [await types(giver), await types(guesser)]
    return first.findIndex((type, i) => type === giverType && (!guesserType || second[i] === guesserType))
  }
  return { ann, bob, open, players, find, errors }
}

test('two players win or lose together', async ({ browser }) => {
  const { ann, open, players, find, errors } = await setUpPair({ browser })
  const [giver, guesser] = await players()
  const watcher = await open(ann.url())
  await join(watcher, 'Cleo', 'Join room')
  await expect(watcher.locator('.tile[data-type]')).toHaveCount(0)
  await expect(watcher.getByRole('button', { name: 'Play here' })).toHaveCount(0)

  const gold = await find(giver, guesser, 'gold', 'neutral')
  const wrong = await find(giver, guesser, 'neutral', 'gold')
  const death = await find(giver, guesser, 'gold', 'death')
  await giver.locator('.tile').nth(gold).click()
  await expect(giver.getByLabel('Number')).toHaveValue('1')
  await giveClue(giver, 'zzyzx', '2')
  await expect(guesser.locator('#new-clue-title')).toHaveText(/^Clue from (Ann|Bob)$/)
  await expect(guesser.locator('#new-clue')).toBeHidden()
  await expect(guesser.locator('.links').nth(gold)).toBeEmpty()

  await guesser.locator('.tile').nth(gold).click()
  await expect(guesser.locator('#turn-detail')).toContainText('again to flip it')
  await expect(giver.locator('.tile').nth(gold).locator('.mark')).toHaveCount(1)
  await guesser.waitForTimeout(450)
  await guesser.locator('.tile').nth(gold).click()
  await expect(guesser.locator('#remaining-red')).toHaveText('13to find')
  await expect(guesser.locator('.tile').nth(gold)).toHaveClass(/flipped/)
  await expect(guesser.locator('#turn-detail')).toHaveText('1 word found. Go on, or end the turn.')
  await flip(guesser, death)
  await expect(guesser.locator('#remaining-red')).toHaveText('12to find')
  await miss(guesser, wrong)
  for (const page of [giver, guesser, watcher]) {
    await expect(page.locator('#remaining-blue')).toHaveText('8turns')
    await expect(page.locator('.tile').nth(wrong).locator('.miss')).toHaveCount(1)
  }

  // The other way around now, for the same word.
  await giveClue(guesser, 'xyzzy', '1')
  await expect(giver.locator('#new-clue')).toBeHidden()
  await flip(giver, wrong)
  await expect(giver.locator('#remaining-red')).toHaveText('11to find')
  await endTurn(giver)
  await giveClue(giver, 'plugh', '1')
  await expect(guesser.locator('#new-clue')).toBeHidden()
  await flip(guesser, await find(giver, guesser, 'death'))
  for (const page of [giver, guesser, watcher]) {
    await expect(page.locator('#turn-headline')).toHaveText('The assassin!')
    await expect(page.locator('#pair-score')).toHaveText('Together: 0 wins, 1 loss')
    await expect(page.locator('#turn')).toHaveAttribute('data-turn', 'lost')
    await expect(page.locator('.tile[data-type]')).toHaveCount(25)
    await expect(page.locator('#recap-turn')).toContainText('walked into the assassin')
    await expect(page.locator('#recap .character')).toHaveCount(2)
  }
  await expect(watcher.locator('#log-list li')).toHaveCount(3)

  await expect(giver.locator('#new-clue-text')).toHaveText('The assassin!')
  await expect(giver.locator('#new-clue-card')).toHaveAttribute('data-team', 'lost')
  await giver.locator('#new-clue').click()
  await giver.getByRole('button', { name: 'New game' }).click()
  await start(guesser)
  await expect(guesser.locator('#remaining-red')).toHaveText('14to find')
  await expect(guesser.locator('.tile .miss')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('a room can change between teams and two players', async ({ browser }) => {
  const { ann, bob, players, errors } = await setUpPair({ browser })
  await ann.getByRole('button', { name: 'New game' }).click()
  await ann.locator('#message-ok').click()
  await expect(ann.locator('#pregame')).toBeVisible()
  await expect(ann.locator('#lobby-kind')).toHaveText('Two players together')
  await ann.getByRole('button', { name: 'Settings' }).click()
  await expect(ann.getByLabel(/The whole team must pick/)).toBeHidden()
  await ann.getByLabel(/Two teams/).check()
  await expect(bob.getByRole('button', { name: 'Become spymaster' })).toBeVisible()
  await expect(ann.getByLabel(/The whole team must pick/)).toBeVisible()
  await expect(bob.locator('#lobby-kind')).toHaveText('Two teams')
  await ann.getByLabel(/Two players/).check()
  await expect(bob.getByRole('button', { name: 'Become spymaster' })).toBeHidden()
  await ann.getByRole('button', { name: 'Done' }).click()
  await start(bob)
  await expect(ann.locator('#remaining-red')).toHaveText('14to find')

  const [giver] = await players()
  await giveClue(giver)
  await expect(bob.locator('#turn-headline')).toHaveText('ZZYZX 2')
  await expect(ann.locator('#new-clue')).toBeHidden()
  await ann.getByRole('button', { name: 'Settings' }).click()
  await expect(ann.getByLabel('Turn timer')).toBeVisible()
  await expect(ann.getByLabel(/Two teams/)).toBeHidden()
  expect(errors).toEqual([])
})

for (const [device, viewport] of Object.entries({ phone: { width: 360, height: 740 }, laptop: { width: 1280, height: 720 } })) {
  test(`a game for two is accessible and fits on a ${device}`, async ({ browser }) => {
    test.slow()
    const check = async page => {
      const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
      expect(violations.map(({ id, nodes }) => [id, nodes.map(node => [node.html, node.failureSummary])])).toEqual([])
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width)
    }
    const { players, find } = await setUpPair({ browser }, { viewport, reducedMotion: 'reduce' })
    const [giver, guesser] = await players()
    await expect(giver.getByRole('button', { name: 'Give clue' })).toBeInViewport({ ratio: 1 })
    const [gold, wrong] = [await find(giver, guesser, 'gold'), await find(giver, guesser, 'neutral')]
    await giver.locator('.tile').nth(gold).click()
    await check(giver)
    await giver.getByRole('button', { name: /^(How to play|Help)$/ }).click()
    await expect(giver.locator('#story-title')).toHaveText('You win or lose together')
    await giver.getByText('All the rules').click()
    await check(giver)
    await giver.keyboard.press('Escape')
    await giveClue(giver)
    await guesser.locator('#new-clue').click()
    await expect(guesser.getByRole('button', { name: 'End turn' })).toBeInViewport({ ratio: 1 })
    await flip(guesser, gold)
    await check(guesser)
    await miss(guesser, wrong)
    await check(guesser)
    await giveClue(guesser)
    await giver.locator('#new-clue').click()
    await endTurn(giver)
    await giveClue(giver)
    await guesser.locator('#new-clue').click()
    await expect(guesser.locator('.tile.missed')).toHaveCount(1)
    await check(guesser)
    await flip(guesser, await find(giver, guesser, 'death'))
    await expect(guesser.locator('#turn-headline')).toHaveText('The assassin!')
    await guesser.locator('#new-clue').click()
    await check(guesser)
    await guesser.getByRole('button', { name: 'New game' }).click()
    await expect(guesser.getByRole('button', { name: 'Start game' })).toBeInViewport({ ratio: 1 })
    await check(guesser)
  })
}

for (const [device, viewport] of Object.entries({ phone: { width: 360, height: 740 }, laptop: { width: 1280, height: 720 } })) {
  test(`every screen is accessible and fits on a ${device}`, async ({ browser }) => {
    test.slow()
    const contextOptions = { viewport, reducedMotion: 'reduce' }
    const check = async page => {
      const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
      expect(violations.map(({ id, nodes }) => [id, nodes.map(node => [node.html, node.failureSummary])])).toEqual([])
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width)
    }
    const lobby = await (await browser.newContext({ ...contextOptions, storageState: undefined })).newPage()
    await lobby.goto('/')
    await expect(lobby.locator('#help')).toBeVisible()
    await lobby.getByText('All the rules').click()
    await check(lobby)
    await lobby.getByRole('button', { name: 'Skip' }).click()
    await expect(lobby.getByLabel('Nickname')).toBeVisible()
    await check(lobby)

    const { spymaster, guesser, active, find } = await setUpGame({ browser }, { contextOptions })
    await check(spymaster)
    await check(guesser)
    await expect(guesser.getByRole('button', { name: 'End turn' })).toBeInViewport({ ratio: 1 })
    await expect(spymaster.getByRole('button', { name: 'Give clue' })).toBeInViewport({ ratio: 1 })
    const [own] = await find(active)
    await spymaster.locator('.tile').nth(own).click()
    await spymaster.getByLabel('Clue', { exact: true }).fill('zzyzx')
    await spymaster.getByRole('button', { name: 'Give clue' }).click()
    await flip(guesser, own)
    await expect(guesser.locator('.tile.flipped')).toHaveCount(1)
    await check(spymaster)

    // No word may spill over the edge of its card.
    expect(await guesser.locator('.tile').evaluateAll(tiles => tiles.filter(tile => {
      const range = document.createRange()
      range.selectNodeContents(tile.querySelector('.word'))
      const [word, card] = [range.getBoundingClientRect(), tile.getBoundingClientRect()]
      return word.left < card.left || word.right > card.right || range.getClientRects().length > word.height / 8
    }).length)).toBe(0)

    for (const [button, dialog] of [['Settings', '#settings'], [/^(How to play|Help)$/, '#help'], ['Invite', '#invite-dialog']]) {
      await guesser.getByRole('button', { name: button }).click()
      await expect(guesser.locator(dialog)).toBeVisible()
      await check(guesser)
      await guesser.keyboard.press('Escape')
    }

    await flip(guesser, (await find('death'))[0])
    await expect(guesser.locator('#turn-headline')).toContainText('wins!')
    await expect(guesser.locator('#new-clue')).toBeVisible()
    await expect(guesser.locator('#new-clue')).toBeHidden()
    await check(guesser)
    await guesser.getByRole('button', { name: 'New game' }).click()
    await expect(guesser.getByRole('button', { name: 'Start game' })).toBeInViewport({ ratio: 1 })
    await check(guesser)
  })
}

for (const [device, viewport] of Object.entries({ phone: { width: 360, height: 740 }, laptop: { width: 1280, height: 720 } })) {
  test(`the admin can see and close a room on a ${device}`, async ({ browser }) => {
    const { guesser, errors } = await setUpGame({ browser }, { nicknames: ['Ann', 'Bob', '<b>Cleo</b>'] })
    const context = await browser.newContext({ viewport, httpCredentials: { username: 'admin', password: 'only for the tests' } })
    const admin = await context.newPage()
    admin.on('pageerror', e => errors.push(e.message))
    await admin.goto('/admin')
    const name = await guesser.locator('#room-name').textContent()
    const room = admin.locator('.room', { hasText: name })
    await expect(room).toContainText('3 of 3 connected')
    await expect(room).toContainText('<b>Cleo</b>')
    const { violations } = await new AxeBuilder({ page: admin }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
    expect(violations.map(({ id, nodes }) => [id, nodes.map(node => node.html)])).toEqual([])
    expect(await admin.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width)

    admin.once('dialog', dialog => dialog.dismiss())
    await room.getByRole('button').click()
    await expect(room).toBeVisible()
    admin.once('dialog', dialog => dialog.accept())
    await room.getByRole('button').click()
    await expect(room).toHaveCount(0)
    await expect(guesser.locator('#message-text')).toContainText('This room was closed')
    await guesser.getByRole('button', { name: 'OK' }).click()
    await expect(guesser.getByRole('button', { name: 'Create room' })).toBeVisible()
    expect(errors).toEqual([])
  })
}

test('newcomers are shown how to play once, and can try it out', async ({ browser }) => {
  const page = await (await browser.newContext({ storageState: undefined })).newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.goto('/')
  const help = page.locator('#help')
  await expect(help).toBeVisible()
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Next' }).click()
  await expect(page.locator('#story-title')).toHaveText('Now you guess')
  const card = page.getByRole('button', { name: 'WAVE' })
  await card.click()
  await expect(card).toContainText('Tap again')
  await card.press('Enter')
  await expect(page.locator('#story-fox .character')).toHaveAttribute('data-mood', 'happy')
  await expect(page.locator('#story-text')).toContainText('One of our agents')
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Next' }).click()
  await expect(page.locator('#story-place')).toHaveText('7 of 7')

  await page.getByText('All the rules').click()
  await expect(page.locator('#rules')).toContainText('belongs to neither team')
  await expect(page.locator('#rules')).not.toContainText('14 gold words', { useInnerText: true })

  await page.getByRole('button', { name: 'Two players' }).click()
  await expect(page.locator('#story-place')).toHaveText('1 of 7')
  await expect(page.locator('#rules')).toContainText('14 gold words', { useInnerText: true })
  await expect(page.locator('#rules')).not.toContainText('spymaster', { useInnerText: true })
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Next' }).click()
  await page.getByRole('button', { name: 'WAVE' }).click()
  await page.getByRole('button', { name: 'WAVE' }).click()
  await expect(page.locator('#story-text')).toContainText('Gold!')
  await page.getByRole('button', { name: 'Next' }).click()
  await expect(page.locator('#story-board .miss')).toHaveCount(1)

  await page.getByRole('button', { name: 'Skip' }).click()
  await page.reload()
  await expect(page.getByLabel('Nickname')).toBeFocused()
  await expect(help).toBeHidden()
  await page.getByRole('button', { name: 'How to play' }).click()
  await expect(page.locator('#story-place')).toHaveText('1 of 7')
  expect(errors).toEqual([])
})

test('teams and roles are chosen before the game', async ({ browser }) => {
  const open = async (url, name, button) => {
    const page = await (await browser.newContext()).newPage()
    await page.goto(url)
    if (button === 'Create room') await page.getByLabel('Room name').fill(`Room ${Math.random().toString(36).slice(2, 10)}`)
    await join(page, name, button)
    return page
  }
  const ann = await open('/', 'Ann', 'Create room')
  const bob = await open(ann.url(), 'Bob', 'Join room')
  await expect(ann.locator('#board')).toBeHidden()
  await expect(ann.locator('#lobby-status')).toContainText('Red and blue still need a spymaster')
  await ann.getByRole('button', { name: 'Become spymaster' }).click()
  await expect(bob.locator('#lobby-status')).toContainText('Blue still needs a spymaster')
  await ann.getByRole('button', { name: 'Guess instead' }).click()
  await expect(bob.locator('#lobby-status')).toContainText('Red and blue')

  await bob.getByRole('button', { name: 'Start game' }).click()
  await expect(ann.locator('#board')).toBeVisible()
  await expect(ann.locator('#turn-headline')).toHaveText('Needs a spymaster')
})

test('the host can lock teams, move people, pass it on and remove someone', async ({ browser }) => {
  const { spymaster, otherSpymaster, guesser, active, errors } = await setUpGame({ browser })
  const host = await spymaster.locator('#teams').getByText('Ann (you)').count() ? spymaster : otherSpymaster
  await expect(guesser.locator('.manage:visible')).toHaveCount(0)
  await host.getByRole('button', { name: 'Settings' }).click()
  await host.getByLabel(/Lock the teams/).check()
  await host.getByLabel(/Only you can change/).check()
  await host.getByRole('button', { name: 'Done' }).click()
  await expect(guesser.locator('.join:visible')).toHaveCount(0)
  await expect(guesser.getByRole('button', { name: 'New game' })).toBeDisabled()
  await guesser.getByRole('button', { name: 'Settings' }).click()
  await expect(guesser.locator('#settings-refused')).toHaveText('Only the host, Ann, can change the settings.')
  await expect(guesser.getByLabel('Turn timer')).toBeDisabled()
  await guesser.getByRole('button', { name: 'Done' }).click()

  const manage = async (name, action) => {
    await host.getByRole('button', { name: `Manage ${name}` }).click()
    await host.getByRole('button', { name: action }).click()
  }
  await manage('Cleo', 'Let them watch')
  await expect(guesser.locator('#observers')).toContainText('Cleo (you)')
  await manage('Cleo', `Move to ${active}`)
  await expect(guesser.locator('body')).toHaveAttribute('data-team', active)
  await manage('Cleo', 'Remove from the room')
  await host.getByRole('button', { name: 'Remove', exact: true }).click()
  await expect(guesser.locator('#message-text')).toHaveText('The host removed you from the room.')
  await guesser.getByRole('button', { name: 'OK' }).click()
  await guesser.getByRole('button', { name: 'Join room' }).click()
  await expect(guesser.locator('#join-error')).toContainText('removed you')
  await manage('Bob', 'Make them the host')
  await expect(host.locator('.manage:visible')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('effects leave nothing behind, and there are none for people who prefer less motion', async ({ browser }) => {
  test.slow()
  for (const reducedMotion of ['no-preference', 'reduce']) {
    const { spymaster, guesser, active, find } = await setUpGame({ browser }, { contextOptions: { reducedMotion } })
    await guesser.evaluate(() => {
      window.particles = 0
      new MutationObserver(changes => changes.forEach(({ addedNodes }) => { window.particles += addedNodes.length }))
        .observe(document.querySelector('#effects'), { childList: true })
    })
    await giveClue(spymaster)
    await expect(guesser.locator('#new-clue')).toBeHidden()
    await flip(guesser, (await find(active))[0])
    await flip(guesser, (await find('death'))[0])
    await expect(guesser.locator('#new-clue')).toBeVisible()
    await expect(guesser.locator('#new-clue')).toBeHidden()
    await expect(guesser.locator('#effects > *')).toHaveCount(0, { timeout: 10_000 })
    await expect(guesser.locator('.tile.turned')).toHaveCount(0)
    const particles = await guesser.evaluate(() => window.particles)
    if (reducedMotion === 'reduce') expect(particles).toBe(0)
    else expect(particles).toBeGreaterThan(50)
  }
})

test('tips can be turned off for good', async ({ browser }) => {
  const { guesser } = await setUpGame({ browser })
  await expect(guesser.locator('#tip')).toContainText('Your spymaster is thinking')
  await guesser.getByRole('button', { name: 'Hide tips' }).click()
  await expect(guesser.locator('#tip')).toBeHidden()
  await guesser.reload()
  await expect(guesser.locator('#board')).toBeVisible()
  await expect(guesser.locator('#tip')).toBeHidden()
  await guesser.getByRole('button', { name: 'Settings' }).click()
  await guesser.getByLabel('Show tips for my role').check()
  await guesser.getByRole('button', { name: 'Done' }).click()
  await expect(guesser.locator('#tip')).toBeVisible()
})

test('the recap is about the last game, also after changing rooms', async ({ browser }) => {
  test.slow()
  const one = await setUpGame({ browser })
  await giveClue(one.spymaster)
  await flip(one.guesser, (await one.find('death'))[0])
  await expect(one.guesser.locator('#recap-turn')).toContainText('walked into the assassin')

  const two = await setUpGame({ browser })
  await one.guesser.getByRole('button', { name: 'Leave' }).click()
  await one.guesser.getByLabel('Room name').fill(await two.guesser.locator('#room-name').textContent())
  await one.guesser.getByLabel(/Password/).fill('a&b=c d')
  await join(one.guesser, 'Dan', 'Join room')
  const [death] = await two.find('death')
  const word = await two.guesser.locator('.word').nth(death).textContent()
  await one.guesser.getByRole('button', { name: 'Just watch' }).click()
  await giveClue(two.spymaster)
  await flip(two.guesser, death)
  await expect(one.guesser.locator('#recap-turn')).toContainText(`the assassin at ${word}.`)
})

test('a number the spymaster chose is kept, even if the server is slow', async ({ browser }) => {
  const { spymaster, active, find } = await setUpGame({ browser })
  const [one, two] = await find(active)
  const number = spymaster.getByLabel('Number')
  // Hold back what the server says, as on a slow connection.
  await spymaster.evaluate(() => {
    const [socket] = window.webSockets.slice(-1)
    const { onmessage } = socket
    socket.onmessage = e => setTimeout(() => onmessage.call(socket, e), 1000)
  })
  await spymaster.locator('.tile').nth(one).click()
  await number.selectOption('3')
  await expect(spymaster.locator('.tile').nth(one)).toHaveClass(/linked/)
  await expect(number).toHaveValue('3')
  await spymaster.locator('.tile').nth(two).click()
  await expect(number).toHaveValue('2')
})

for (const [width, height] of [[320, 568], [375, 667], [667, 331], [844, 390], [1366, 650]]) {
  test(`everything important can be seen at ${width}x${height}`, async ({ browser }) => {
    test.slow()
    const contextOptions = { viewport: { width, height }, reducedMotion: 'reduce' }
    const page = await (await browser.newContext({ ...contextOptions, storageState: undefined })).newPage()
    await page.goto('/')
    for (const kind of ['Two teams', 'Two players']) {
      await page.getByRole('button', { name: kind }).click()
      for (let i = 0; i < 7; i++) {
        await expect(page.locator('#story-text')).toBeInViewport({ ratio: 1 })
        await expect(page.locator('#story-next')).toBeInViewport({ ratio: 1 })
        const [text, controls] = [await page.locator('#story-text').boundingBox(), await page.locator('#story-controls').boundingBox()]
        expect(text.y + text.height).toBeLessThanOrEqual(controls.y + 1)
        await page.locator('#story-next').click()
      }
    }
    await page.getByRole('button', { name: 'Skip' }).click()
    await page.evaluate(() => window.scrollTo(0, 0))
    await expect(page.locator('#lobby h1')).toBeInViewport({ ratio: 1 })
    expect(await page.evaluate(() => {
      const [card, red, blue] = ['.lobby-card', '.half[data-team="red"]', '.half[data-team="blue"]']
        .map(name => document.querySelector(`#lobby ${name}`).getBoundingClientRect())
      return card.top >= 0 && card.bottom <= red.bottom && red.left === 0 && red.right === blue.left && blue.right === window.innerWidth
    })).toBe(true)

    const { spymaster, guesser, active, find } = await setUpGame({ browser }, { contextOptions })
    const [own] = await find(active)
    await spymaster.locator('.tile').nth(own).click()
    if (width > height) {
      await spymaster.evaluate(() => window.scrollTo(0, 0))
      await expect(spymaster.locator('#board')).toBeInViewport({ ratio: 1 })
      await expect(spymaster.getByRole('button', { name: 'Give clue' })).toBeInViewport({ ratio: 1 })
    }
    await giveClue(spymaster)
    await expect(guesser.locator('#turn-headline')).toHaveText('ZZYZX 2')
    await guesser.locator('#new-clue').click()
    await guesser.locator('.tile').nth(own).click()
    const tile = spymaster.locator('.tile').nth(own)
    await expect(tile.locator('.mark')).toHaveCount(1)
    const [label, word] = [await tile.locator('.links').boundingBox(), await tile.locator('.word').boundingBox()]
    if (width > height) {
      for (const page of [spymaster, guesser]) {
        await page.evaluate(() => window.scrollTo(0, 0))
        await expect(page.locator('#board')).toBeInViewport({ ratio: 1 })
        await expect(page.locator('#turn')).toBeInViewport({ ratio: 1 })
      }
      await expect(guesser.getByRole('button', { name: 'End turn' })).toBeInViewport({ ratio: 1 })
    }
    // Capitals leave some of the line above them empty.
    expect(word.y + word.height * .15).toBeGreaterThanOrEqual(label.y + label.height)
  })
}

test('someone removed while they were offline is told so', async ({ browser }) => {
  const { spymaster, otherSpymaster, guesser } = await setUpGame({ browser })
  const host = await spymaster.locator('#teams').getByText('Ann (you)').count() ? spymaster : otherSpymaster
  await guesser.context().setOffline(true)
  await guesser.evaluate(() => window.webSockets.forEach(webSocket => webSocket.close()))
  await expect(host.locator('#teams')).toContainText('reconnecting…')
  await host.getByRole('button', { name: 'Manage Cleo' }).click()
  await host.getByRole('button', { name: 'Remove from the room' }).click()
  await host.getByRole('button', { name: 'Remove', exact: true }).click()
  await expect(host.locator('#teams li')).toHaveCount(2)
  await guesser.context().setOffline(false)
  await expect(guesser.locator('#join-error')).toHaveText('The host removed you from this room.', { timeout: 15_000 })
})

test('a Bengali room name works however it was typed, and can be shared', async ({ browser }) => {
  const open = async url => {
    const page = await (await browser.newContext()).newPage()
    await page.goto(url)
    return page
  }
  const id = Math.random().toString(36).slice(2, 8)
  const ann = await open('/')
  await ann.getByLabel('Room name').fill(`\u09b8\u09ae\u09df ${id}`)
  await ann.getByLabel(/Password/).fill('secret')
  await join(ann, 'Ann', 'Create room')
  expect(ann.url()).toContain('password=secret')
  await ann.reload()
  await expect(ann.locator('#teams')).toContainText('Ann (you)')

  const bob = await open('/')
  await bob.getByLabel('Room name').fill(`\u09b8\u09ae\u09af\u09bc ${id}`)
  await bob.getByLabel(/Password/).fill('secret')
  await join(bob, 'Bob', 'Join room')
  await bob.getByRole('button', { name: 'Settings' }).click()
  await bob.getByLabel('Bengali').check()
  await ann.getByRole('button', { name: 'Settings' }).click()
  await expect(ann.getByLabel('Bengali')).toBeChecked()
})

test('a team can continue without a teammate who has gone quiet', async ({ browser }) => {
  const server = createServer({ ...loadSettings({}), skipDelay: 1 }, { log() {} })
  await new Promise(resolve => server.httpServer.listen(0, resolve))
  try {
    const { spymaster, guesser, addGuesser, active, find } = await setUpGame({ browser }, { url: `http://localhost:${server.httpServer.address().port}/` })
    const second = await addGuesser('Dora')
    await giveClue(spymaster)
    for (const page of [guesser, second]) await expect(page.locator('#new-clue')).toBeHidden()
    const [own] = await find(active)
    await guesser.locator('.tile').nth(own).click()
    await expect(guesser.locator('#turn-detail')).toContainText('waiting for Dora')
    await guesser.getByRole('button', { name: 'Continue without Dora' }).click()
    await expect(second.locator('#skip')).toBeHidden()
    await expect(second.locator('#turn-detail')).toContainText('continues without you')
    await expect(guesser.locator('#teams')).toContainText('sitting out')
    await expect(guesser.locator('.tile').nth(own)).toBeFocused()
    await expect(guesser.locator('.tile.flipped')).toHaveCount(0)
    await guesser.keyboard.press('Enter')
    await expect(guesser.locator('.tile').nth(own)).toHaveClass(/flipped/)
  } finally {
    await server.close()
  }
})

test('the keyboard and screen readers can follow the game', async ({ browser }) => {
  const { spymaster, guesser, addGuesser, active, find } = await setUpGame({ browser })
  const second = await addGuesser('Dora')
  await spymaster.getByRole('button', { name: 'Hide tips' }).press('Enter')
  await expect(spymaster.locator('#turn-headline')).toBeFocused()
  await spymaster.getByLabel('Number').selectOption('2')
  await spymaster.getByLabel('Clue', { exact: true }).fill('zzyzx')
  await spymaster.getByRole('button', { name: 'Give clue' }).press('Enter')
  await expect(spymaster.locator('#turn-headline')).toHaveText('ZZYZX 2')
  await expect(spymaster.locator('#turn-headline')).toBeFocused()

  for (const page of [guesser, second]) await expect(page.locator('#new-clue')).toBeHidden()
  await guesser.locator('.tile').nth((await find(active))[0]).press('Enter')
  await expect(second.locator('#announcer')).toContainText('1 of 2 for')
  await second.locator('.tile').nth((await find(active))[1]).press('Enter')
  await expect(guesser.locator('#announcer')).toHaveText('Your picks differ')
  await guesser.waitForTimeout(1000)
  await guesser.getByRole('button', { name: 'End turn' }).press('Enter')
  await second.waitForTimeout(1000)
  await second.getByRole('button', { name: 'End turn' }).press('Enter')
  await expect(second.locator('#turn-headline')).toHaveText('Waiting for a clue')
  await expect(second.locator('#turn-headline')).toBeFocused()
})

test('the key can be told apart in high contrast', async ({ browser }) => {
  const { spymaster, find, active } = await setUpGame({ browser }, { contextOptions: { forcedColors: 'active' } })
  const color = async type => spymaster.locator('.tile').nth((await find(type))[0]).evaluate(tile => getComputedStyle(tile).backgroundColor)
  const colors = [await color('red'), await color('blue'), await color('neutral'), await color('death')]
  expect(new Set(colors).size, active).toBe(4)
})

test('very long words and very large text still fit', async ({ browser }) => {
  const contextOptions = { viewport: { width: 320, height: 568 }, reducedMotion: 'reduce' }
  const page = await (await browser.newContext(contextOptions)).newPage()
  await page.goto('/')
  await page.getByLabel('Room name').fill(`Long ${Math.random().toString(36).slice(2, 8)}`)
  await join(page, 'WWWWWWWWWWWWWWWW', 'Create room')
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByLabel('Custom').check()
  await page.getByLabel('English').uncheck()
  const words = Array.from({ length: 25 }, (_, i) => i % 2 ? `${'M'.repeat(37)}${i + 10}` : `THE QUICK BROWN FOX JUMPS OVER IT ${i}`)
  await page.locator('#custom-words').fill(words.join('\n'))
  await page.locator('#custom-words').blur()
  await expect(page.locator('#custom-words-saved')).toHaveText('25 words saved.')
  await page.getByRole('button', { name: 'Done' }).click()
  await start(page)
  for (const viewport of [{ width: 320, height: 568 }, { width: 844, height: 390 }, { width: 1280, height: 720 }]) {
    await page.setViewportSize(viewport)
    expect(await page.locator('.tile').evaluateAll(tiles => tiles.filter(tile => {
      const [word, card] = [tile.querySelector('.word').getBoundingClientRect(), tile.getBoundingClientRect()]
      return word.top < card.top || word.bottom > card.bottom || word.left < card.left || word.right > card.right
        || parseFloat(getComputedStyle(tile.querySelector('.word')).fontSize) < 9
    }).length), `${viewport.width}`).toBe(0)
  }
  await page.setViewportSize({ width: 320, height: 568 })
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
})

test('two players who win see gold, whoever found the last word', async ({ browser }) => {
  test.slow()
  const { ann, bob, players, find, errors } = await setUpPair({ browser }, { reducedMotion: 'reduce' })
  const wins = page => page.locator('#turn-headline').evaluate(headline => headline.textContent === 'You did it!')
  while (!await wins(ann)) {
    const [giver, guesser] = await players()
    await giveClue(giver)
    await guesser.locator('#new-clue').click()
    // Until the guesser has found all of them, and the turn ends by itself.
    for (let gold; (gold = await find(giver, guesser, 'gold')) >= 0 && !await wins(guesser);) await flip(guesser, gold)
    await expect(guesser.locator('#turn-headline')).toHaveText(/clue|You did it!/i)
  }
  for (const page of [ann, bob]) {
    await expect(page.locator('#turn')).toHaveAttribute('data-turn', 'gold')
    await expect(page.locator('#new-clue-card')).toHaveAttribute('data-team', 'gold')
    await page.evaluate(() => document.querySelector('#new-clue').click())
    const { violations } = await new AxeBuilder({ page }).include('#turn').analyze()
    expect(violations.map(({ id }) => id)).toEqual([])
  }
  expect(errors).toEqual([])
})
