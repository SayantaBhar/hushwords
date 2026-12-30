// The three characters of the game, drawn for Hushwords: a spymaster for each
// team, and the assassin. They are plain shapes, so that the stylesheet can move
// them, and give the spymasters the color of their team.

const INK = '#2b2630'

export const SPYMASTERS = { red: 'fox', blue: 'penguin' }

const TORSO = '<path d="M18 101C19 82 32 74 50 74S81 82 82 101Z"/>'

const CHARACTERS = {
  fox: {
    team: 'red',
    body: `${TORSO}
      <path class="dark" d="M62 84 74 86 72 101H60Z"/><path class="dark" d="M27 77C38 86 62 86 73 77 77 83 76 88 72 90 60 96 40 96 28 90 24 88 23 83 27 77Z"/>
      <path class="print" d="M32 85c4 5 7-1 11 3s7-1 11 2 8-2 12-3" fill="none"/>`,
    head: `<path d="M20 42 10 10 44 24Z"/><path d="M80 42 90 10 56 24Z"/>
      <path class="dark" d="M23 33 17 18 33 26ZM77 33 83 18 67 26Z" stroke="none"/>
      <path d="M50 80C32 77 16 60 18 42 20 24 36 20 50 20S80 24 82 42C84 60 68 77 50 80Z"/>
      <path class="pale" d="M50 78C34 75 20 62 19 48 31 45 41 54 50 64 59 54 69 45 81 48 80 62 66 75 50 78Z" stroke="none"/>
      <path d="M44 63h12c0 5-3 8-6 8s-6-3-6-8Z" fill="${INK}"/>
      <g transform="rotate(-6 50 24)"><path class="dark" d="M31 27C30 6 40 2 50 7 60 2 70 6 69 27Z"/><path class="pale" d="M31 27h38l-.5-8h-37Z" stroke-width="2.5"/>
        <path class="dark" d="M16 29C30 22 70 22 84 29 72 37 28 37 16 29Z"/></g>`,
    eyes: [[35, 48], [65, 48]],
    paw: '<ellipse cx="82" cy="90" rx="9" ry="10"/>',
  },
  penguin: {
    team: 'blue',
    body: `<path d="M22 84C10 86 6 94 8 101H26Z"/><path class="resting" d="M78 84C90 86 94 94 92 101H74Z"/>${TORSO}
      <path d="M30 101C31 86 40 80 50 80S69 86 70 101Z" fill="#fff" stroke="none"/>`,
    head: `<path d="M46 15C44 6 50 3 54 5M51 15C52 9 56 8 60 10" fill="none"/>
      <path d="M50 14C72 14 83 30 82 49 81 68 67 80 50 80S19 68 18 49C17 30 28 14 50 14Z"/>
      <path d="M50 38C44 26 27 28 26 46 25 62 36 74 50 74S75 62 74 46C73 28 56 26 50 38Z" fill="#fff" stroke="none"/>
      <circle class="pale" cx="33" cy="58" r="4" stroke="none"/><circle class="pale" cx="67" cy="58" r="4" stroke="none"/>
      <path d="M39 57C44 51 56 51 61 57 58 63 54 67 50 67S42 63 39 57Z" fill="#f2b33b"/><path d="M41 58C47 60 53 60 59 58" fill="none" stroke-width="2"/>`,
    front: `<path class="dark" d="M50 87 31 77C28 83 28 92 31 98ZM50 87 69 77C72 83 72 92 69 98Z"/><circle class="dark" cx="50" cy="87" r="5"/>
      <path class="print" d="M36 84v.1M36 91v.1M42 87.5v.1M64 84v.1M64 91v.1M58 87.5v.1" fill="none" stroke-width="4"/>`,
    eyes: [[38, 47], [62, 47]],
    paw: '<path d="M76 101C72 88 76 76 84 75 92 77 94 90 89 101 85 105 79 105 76 101Z"/>',
  },
  panther: {
    outline: '#6b6580',
    body: '<path d="M12 101C14 84 30 76 50 76S86 84 88 101Z"/>',
    head: `<path d="M20 46 14 20 44 28Z"/><path d="M80 46 86 20 56 28Z"/>
      <path d="M50 22C70 22 83 34 82 51 81 69 66 81 50 81S19 69 18 51C17 34 30 22 50 22Z"/><path d="M44 63h12l-6 6Z" fill="#6b6580" stroke="none"/>
      <path class="dark" d="M29 30C28 6 40 2 50 8 60 2 72 6 71 30Z"/><path d="M29 29h42l-.5-8h-41Z" fill="#b32728" stroke-width="2"/>
      <path class="dark" d="M2 33C24 23 76 23 98 33 80 43 20 43 2 33Z"/>`,
    front: '<path class="dark" d="M12 101 16 66 50 92 84 66 88 101Z"/><path d="M50 92v9"/>',
    eyes: [[34, 52], [66, 52]],
  },
}

// shapes is drawn for each eye, mirrored for the right one.
const pair = (eyes, shapes) =>
  eyes.map(([x, y], i) => `<g transform="translate(${x} ${y}) scale(${i ? -1 : 1} 1)">${shapes}</g>`).join('')

function drawEyes({ eyes, team }) {
  if (!team) {
    return `<g class="eyes open" stroke="none">${pair(eyes, `<path d="M-11-5C-3-9 8-3 11 5 2 8-9 5-11-5Z" fill="#d8f04a"/><ellipse rx="2" ry="5.5" fill="${INK}"/>`)}</g>
      <g class="eyes shut" stroke="#d8f04a">${pair(eyes, '<path d="M-9 0C-4 4 4 4 9 0" fill="none"/>')}</g>`
  }
  const shines = eyes.map(([x, y]) => `<circle cx="${x + 1.6}" cy="${y - 1.7}" r="1.5" fill="#fff"/>`).join('')
  return `<g class="eyes open" stroke="none">${pair(eyes, `<circle r="4.6" fill="${INK}"/>`)}${shines}</g>
    <g class="eyes happy">${pair(eyes, '<path d="M-6 2.5C-4-4.5 4-4.5 6 2.5" fill="none"/>')}</g>
    <g class="eyes shut">${pair(eyes, '<path d="M-6-1C-3 3 3 3 6-1" fill="none"/>')}</g>
    <g class="eyes dizzy">${pair(eyes, '<path d="M-4.5-4.5 4.5 4.5M4.5-4.5-4.5 4.5" fill="none"/>')}</g>
    <g class="brows">${pair(eyes, '<path d="M-6-6.5 5-10" fill="none"/>')}</g>`
}

function draw(name) {
  const { outline = INK, body, head, front = '', paw = '' } = CHARACTERS[name]
  return `<svg viewBox="0 0 100 100" aria-hidden="true" stroke="${outline}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round">
    <g class="whole">${body}<g class="head">${head}<g class="gaze">${drawEyes(CHARACTERS[name])}</g></g>${front}<g class="arm"><g class="paw">${paw}</g></g></g></svg>`
}

// mood: calm, happy, sad, asleep, gasp or dizzy. pose: think, wave or dance.
// The assassin is only ever calm or asleep.
export function character(name, { mood = 'calm', pose = null } = {}) {
  const template = document.createElement('template')
  template.innerHTML = draw(name)
  const element = document.createElement('span')
  element.className = 'character'
  element.dataset.name = name
  if (CHARACTERS[name].team) element.dataset.team = CHARACTERS[name].team
  element.append(template.content)
  act(element, { mood, pose })
  return element
}

export function act(element, { mood = 'calm', pose = null }) {
  // Setting it again would restart the animations.
  if (element.dataset.mood !== mood) element.dataset.mood = mood
  if ((element.dataset.pose ?? null) === pose) return
  if (pose) element.dataset.pose = pose
  else delete element.dataset.pose
}
