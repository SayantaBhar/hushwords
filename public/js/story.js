import { $, el, openDialog } from './ui.js'
import { deviceStorage } from './storage.js'
import { act, character, SPYMASTERS } from './characters.js'

// The short story at the top of "How to play", told by both spymasters,
// or by the two players of a game for two.

const INTRODUCED_KEY = 'hushwords.introduced'

const YOUR_CARD = 0

// cards: a word, and who is behind it. In a game for two that is what the fox's
// key says, and then what turns up if it was on the penguin's key instead.
// guesser: who guesses, and is happy about it.
// In the scenes, fox and penguin are how they act. flipped: cards that were turned
// over, the last of them just now. missed: cards that were wrong for one player.
// key: whether we see who is behind each card.
const STORIES = {
  teams: {
    guesser: 'fox',
    cards: [
      ['WAVE', 'red'], ['CASTLE', 'blue'], ['SHELL', 'red'],
      ['ROBOT', 'neutral'], ['MANGO', 'blue'], ['CANDLE', 'red'],
      ['VIOLIN', 'blue'], ['THUNDER', 'death'], ['PILLOW', 'neutral'],
    ],
    scenes: [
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
    ],
  },
  pair: {
    guesser: 'penguin',
    cards: [
      ['WAVE', 'gold'], ['CASTLE', 'neutral', 'gold'], ['SHELL', 'gold'],
      ['ROBOT', 'neutral'], ['MANGO', 'neutral', 'gold'], ['CANDLE', 'gold'],
      ['VIOLIN', 'death'], ['THUNDER', 'death'], ['PILLOW', 'neutral'],
    ],
    scenes: [
      {
        title: 'You win or lose together',
        text: 'The fox and the penguin are on the same side. Together they have to find 14 gold words in 9 turns.',
        fox: { mood: 'happy', pose: 'wave' }, penguin: { mood: 'happy', pose: 'wave' }, flipped: [], entrance: 'dealt',
      },
      {
        title: 'You each have your own key',
        text: 'This is what the fox sees: the gold words that the penguin has to find. The penguin has a different key, and sees only that one.',
        fox: {}, penguin: { mood: 'asleep' }, flipped: [], key: true, entrance: 'swept',
      },
      {
        title: 'Take turns giving a clue',
        text: 'The fox starts. “Ocean 2” means that two of its gold words have something to do with the ocean.',
        fox: { pose: 'think' }, penguin: {}, flipped: [], key: true, glowing: [0, 2], says: 'OCEAN 2',
      },
      {
        title: 'Now you guess',
        text: 'You are the penguin. Tap WAVE to choose it. Then tap it again to turn it over.',
        done: 'Gold! You may go on for as long as you are right, or end the turn when you are unsure.',
        fox: {}, penguin: {}, flipped: [], says: 'OCEAN 2', yours: true,
      },
      {
        title: 'A wrong word ends the turn',
        text: 'ROBOT is not gold for the fox, so it gets a ✕. It may still be gold on your own key. Now you give a clue, and the fox guesses.',
        fox: { mood: 'sad' }, penguin: { mood: 'sad' }, flipped: [0, 2], missed: [3],
      },
      {
        title: 'Beware of the assassins',
        text: 'Each key has two. Turn over one of your partner’s and you both lose at once, so keep your clues far away from the two you see.',
        fox: { mood: 'gasp' }, penguin: { mood: 'dizzy' }, flipped: [0, 2, 7], missed: [3],
      },
      {
        title: 'Find all the gold to win',
        text: 'Find all 14 gold words before your 9 turns run out. You are ready to play!',
        fox: { mood: 'happy', pose: 'dance' }, penguin: { mood: 'happy', pose: 'dance' }, flipped: [0, 2, 5, 4, 1], missed: [3],
      },
    ],
  },
}

let story = STORIES.teams
let current = 0
let picked = false    // your card, in the scene where you guess
let found = false

const fox = character(SPYMASTERS.red)
const penguin = character(SPYMASTERS.blue)

function drawCard([word, onKey, otherwise = onKey], index, scene, previous) {
  const flipped = scene.flipped.includes(index) || (!!scene.yours && found && index === YOUR_CARD)
  const type = flipped ? otherwise : onKey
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
  if (scene.missed?.includes(index)) card.append(el('span', { className: 'miss', data: { team: 'blue' } }, '✕'))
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
  const { cards, scenes, guesser } = story
  const scene = scenes[current]
  const mood = name => scene.yours && found && name === guesser ? { mood: 'happy' } : scene[name]
  act(fox, mood('fox'))
  act(penguin, mood('penguin'))

  const board = $('#story-board')
  board.className = scene.entrance || ''
  board.replaceChildren(...cards.map((card, index) => drawCard(card, index, scene, previous)))
  $('#story-stage').classList.toggle('dark', cards[scene.flipped.at(-1)]?.[1] === 'death')
  $('#story-bubble').hidden = !scene.says
  $('#story-bubble').textContent = scene.says || ''

  $('#story-title').textContent = scene.title
  $('#story-text').textContent = scene.yours && found ? scene.done : scene.text
  $('#story-place').textContent = `${current + 1} of ${scenes.length}`
  $('#story-back').disabled = current === 0
  $('#story-next').textContent = current === scenes.length - 1 ? 'Watch again' : 'Next'
}

function goTo(index) {
  const previous = index > current ? story.scenes[current] : null
  current = index
  picked = found = false
  drawScene(previous)
}

// kind is teams or pair. The rules below the story go with it.
function tell(kind) {
  story = STORIES[kind]
  document.querySelectorAll('#help-kind button').forEach(button => button.setAttribute('aria-pressed', button.value === kind))
  document.querySelectorAll('#rules [data-kind]').forEach(rules => { rules.hidden = rules.dataset.kind !== kind })
  goTo(0)
}

// getKind tells which game is being played, to explain that one first.
export function setUpStory(getKind) {
  $('#story-fox').append(fox)
  $('#story-penguin').append(penguin)
  $('#story-back').addEventListener('click', () => goTo(current - 1))
  $('#story-next').addEventListener('click', () => goTo((current + 1) % story.scenes.length))
  // Tell it from the start each time, and don't let it play on unseen.
  document.querySelectorAll('[data-opens="help"]').forEach(button => button.addEventListener('click', () => tell(getKind())))
  $('#help-kind').addEventListener('click', e => { if (e.target.value) tell(e.target.value) })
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
  tell('teams')
  $('#help-done').textContent = 'Skip'
  openDialog($('#help'))
}
