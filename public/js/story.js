import { $, el, openDialog } from './ui.js'
import { deviceStorage } from './storage.js'
import { act, character, SPYMASTERS } from './characters.js'

// The short story at the top of "How to play", told by both spymasters.

const INTRODUCED_KEY = 'hushwords.introduced'

const YOUR_CARD = 0

const CARDS = [
  ['WAVE', 'red'], ['CASTLE', 'blue'], ['SHELL', 'red'],
  ['ROBOT', 'neutral'], ['MANGO', 'blue'], ['CANDLE', 'red'],
  ['VIOLIN', 'blue'], ['THUNDER', 'death'], ['PILLOW', 'neutral'],
]

// fox and penguin: how they act. flipped: cards that were turned over, the last of
// them just now. key: whether we see who is behind each card.
const SCENES = [
  {
    title: 'Two teams, one board',
    text: 'The fox leads one team and the penguin the other. Each team has secret agents, hidden behind some of these words.',
    fox: { mood: 'happy', pose: 'wave' }, penguin: { mood: 'happy', pose: 'wave' }, flipped: [], entrance: 'dealt',
  },
  {
    title: 'The spymasters see everything',
    text: 'The fox and the penguin are the spymasters, one player on each team. Only they can see who is behind each card.',
    fox: {}, penguin: {}, flipped: [], key: true, entrance: 'swept',
  },
  {
    title: 'A clue is one word and a number',
    text: '“Ocean 2” means that two of our cards have something to do with the ocean. That is all the spymaster may say!',
    fox: { pose: 'think' }, penguin: {}, flipped: [], key: true, glowing: [0, 2], says: 'OCEAN 2',
  },
  {
    title: 'Now you guess',
    text: 'Tap WAVE to suggest it to your team. Then tap it again to turn it over.',
    done: 'One of our agents! As long as you are right, you may go on, up to one more guess than the number.',
    fox: {}, penguin: {}, flipped: [], says: 'OCEAN 2', yours: true,
  },
  {
    title: 'Wrong card, end of turn',
    text: 'ROBOT is a bystander, and belongs to neither team. Your turn ends, as it does with an agent of the other team.',
    fox: { mood: 'sad' }, penguin: { mood: 'happy' }, flipped: [0, 2, 3],
  },
  {
    title: 'Beware of the assassin',
    text: 'One card hides the panther. Turn it over and your team loses at once, so a good clue stays far away from it.',
    fox: { mood: 'dizzy' }, penguin: { mood: 'gasp' }, flipped: [0, 2, 3, 7],
  },
  {
    title: 'Find them all to win',
    text: 'The first team to find all of its agents wins. You are ready to play!',
    fox: { mood: 'happy', pose: 'dance' }, penguin: { mood: 'sad' }, flipped: [3, 0, 2, 5],
  },
]

let current = 0
let picked = false    // your card, in the scene where you guess
let found = false

const fox = character(SPYMASTERS.red)
const penguin = character(SPYMASTERS.blue)

function drawCard([word, type], index, scene, previous) {
  const flipped = scene.flipped.includes(index) || (!!scene.yours && found && index === YOUR_CARD)
  const yours = !!scene.yours && index === YOUR_CARD && !found
  const card = el(yours ? 'button' : 'span', { className: 'mini-card patterned' },
    el('span', { className: 'mini-word' }, word))
  if (yours) card.type = 'button'
  else card.setAttribute('aria-hidden', true)
  if (flipped || scene.key) card.dataset.type = type
  card.classList.toggle('flipped', flipped)
  card.classList.toggle('glowing', !!scene.glowing?.includes(index))
  card.classList.toggle('picked', yours && picked)
  if (flipped && type === 'death') card.append(character('panther'))
  if (yours && picked) card.append(el('span', { className: 'mini-hint' }, 'Tap again'))
  const isNew = scene.yours ? found : !previous?.flipped.includes(index) && index === scene.flipped.at(-1)
  if (flipped && isNew) card.classList.add('fresh')
  card.style.setProperty('--i', index)
  if (yours) {
    card.addEventListener('click', () => {
      if (picked) found = true
      picked = true
      drawScene()
      if (!found) $('#story-board button').focus()
      else $('#story-next').focus()
    })
  }
  return card
}

function drawScene(previous = null) {
  const scene = SCENES[current]
  act(fox, scene.yours && found ? { mood: 'happy' } : scene.fox)
  act(penguin, scene.penguin)

  const board = $('#story-board')
  board.className = scene.entrance || ''
  board.replaceChildren(...CARDS.map((card, index) => drawCard(card, index, scene, previous)))
  $('#story-stage').classList.toggle('dark', CARDS[scene.flipped.at(-1)]?.[1] === 'death')
  $('#story-bubble').hidden = !scene.says
  $('#story-bubble').textContent = scene.says || ''

  $('#story-title').textContent = scene.title
  $('#story-text').textContent = scene.yours && found ? scene.done : scene.text
  $('#story-place').textContent = `${current + 1} of ${SCENES.length}`
  $('#story-back').disabled = current === 0
  $('#story-next').textContent = current === SCENES.length - 1 ? 'Watch again' : 'Next'
}

function goTo(index) {
  const previous = index > current ? SCENES[current] : null
  current = index
  picked = found = false
  drawScene(previous)
}

export function setUpStory() {
  $('#story-fox').append(fox)
  $('#story-penguin').append(penguin)
  $('#story-back').addEventListener('click', () => goTo(current - 1))
  $('#story-next').addEventListener('click', () => goTo((current + 1) % SCENES.length))
  // Tell it from the start each time, and don't let it play on unseen.
  document.querySelectorAll('[data-opens="help"]').forEach(button => button.addEventListener('click', () => goTo(0)))
  $('#help').addEventListener('close', () => {
    $('#help-done').textContent = 'Done'
    $('#story-board').replaceChildren()
  })
  document.querySelectorAll('#rules [data-type="death"]').forEach(card => card.append(character('panther')))
}

// Once per device, for people who have never been here.
export function introduce() {
  if (deviceStorage.get(INTRODUCED_KEY) || !deviceStorage.works()) return
  deviceStorage.set(INTRODUCED_KEY, true)
  goTo(0)
  $('#help-done').textContent = 'Skip'
  openDialog($('#help'))
}
