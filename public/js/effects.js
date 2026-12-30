import { $, el } from './ui.js'

// Animations that say something about the game. They are only decoration, so
// they never hold anything up, and the page is right without them.

const calm = matchMedia('(prefers-reduced-motion: reduce)')
export const motionReduced = () => calm.matches

const FLIP_TIME = 700         // how long the flip animation in the stylesheet takes
const UNCOVERED_AFTER = 385   // when a card that is turning shows its other side
const WAVE_STEP = 45

// How long it takes until everyone has seen what a guess did, in milliseconds.
export const REVEAL_TIME = { agents: 1300, turns: 1300, assassin: 2600 }

const range = count => Array.from({ length: count }, (_, i) => i)
const between = (low, high) => low + Math.random() * (high - low)

function turn(card, delay = 0) {
  card.style.setProperty('--delay', `${delay}ms`)
  card.classList.add('turned')
}

// Turns over a card that was just guessed. outcome is hit, miss, rival or assassin.
export function revealCard(card, { outcome, team }) {
  if (motionReduced()) return
  turn(card)
  if (outcome === 'hit') burst(card, team, UNCOVERED_AFTER)
  if (outcome === 'miss' || outcome === 'rival') shake(card, FLIP_TIME)
  if (outcome === 'assassin') darken(card)
}

// Shows everyone the key at the end of a game, one card after the other.
export function revealRest(cards, reason) {
  if (motionReduced()) return
  cards.forEach((card, i) => turn(card, REVEAL_TIME[reason] - 400 + i * WAVE_STEP))
}

// Ribbons for the red team, dots for the blue one, like their patterns. Gold sparkles.
function burst(element, team, delay) {
  const { left, top, width, height } = element.getBoundingClientRect()
  for (const i of range(16)) {
    const particle = el('span', { className: 'particle', data: { team } })
    if (i % 3 === 0) particle.classList.add('light')
    const angle = i / 16 * 2 * Math.PI
    const distance = between(.6, 1.1)
    const x = Math.cos(angle) * width * distance
    const y = Math.sin(angle) * height * distance
    fly(particle, left + width / 2, top + height / 2, [
      { transform: 'translate(-50%, -50%) scale(.3)', opacity: 1 },
      { transform: `translate(${x}px, ${y}px) rotate(${between(-200, 200)}deg)`, opacity: 1, offset: .6 },
      { transform: `translate(${x * 1.1}px, ${y + 24}px) rotate(${between(-300, 300)}deg) scale(.6)`, opacity: 0 },
    ], { duration: between(600, 900), delay, easing: 'cubic-bezier(.1, .7, .3, 1)' })
  }
}

export function celebrate(team) {
  if (motionReduced()) return
  for (const i of range(70)) {
    const particle = el('span', { className: 'particle', data: { team } })
    if (i % 3 === 0) particle.classList.add('light')
    fly(particle, Math.random() * innerWidth, -20, [
      { transform: 'none', opacity: 1 },
      { opacity: 1, offset: .8 },
      { transform: `translate(${between(-90, 90)}px, ${innerHeight + 40}px) rotate(${between(-900, 900)}deg)`, opacity: 0 },
    ], { duration: between(1800, 3400), delay: between(0, 900), easing: 'cubic-bezier(.3, .3, .7, .9)' })
  }
}

function fly(particle, x, y, keyframes, timing) {
  particle.style.left = `${x}px`
  particle.style.top = `${y}px`
  $('#effects').append(particle)
  const animation = particle.animate(keyframes, { fill: 'both', ...timing })
  animation.onfinish = animation.oncancel = () => particle.remove()
}

// For a guess that was wrong for one player, but stays in the game for the other.
export function shakeCard(card) {
  if (!motionReduced()) shake(card, 0)
}

function shake(element, delay) {
  element.animate(
    [0, -5, 5, -4, 3, 0].map(x => ({ transform: `translateX(${x}px)` })), { duration: 350, delay })
}

// Everything goes dark around the assassin's card.
function darken(card) {
  const { left, top, width, height } = card.getBoundingClientRect()
  const darkness = el('span', { className: 'darkness' })
  darkness.style.setProperty('--x', `${left + width / 2}px`)
  darkness.style.setProperty('--y', `${top + height / 2}px`)
  darkness.style.setProperty('--size', `${width * .75}px`)
  $('#effects').append(darkness)
  const animation = darkness.animate(
    [{ opacity: 0 }, { opacity: 1, offset: .25 }, { opacity: 1, offset: .75 }, { opacity: 0 }],
    { duration: REVEAL_TIME.assassin, delay: 200, fill: 'both' })
  animation.onfinish = animation.oncancel = () => darkness.remove()
  shake($('#board'), 1300)
}

// For a number that has just changed.
export function bump(element) {
  if (motionReduced()) return
  element.animate([{ transform: 'none' }, { transform: 'scale(1.45)', offset: .4 }, { transform: 'none' }],
    { duration: 400, delay: UNCOVERED_AFTER, easing: 'ease-out' })
}

export function clearEffects() {
  $('#effects').replaceChildren()
}

export const soundDelay = () => motionReduced() ? 0 : UNCOVERED_AFTER / 1000
