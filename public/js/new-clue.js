import { $, hideNotice, showNotice } from './ui.js'
import { character } from './characters.js'
import { motionReduced } from './effects.js'

const DURATION = 2200

let animations = []
let missed = null    // a clue that arrived while the page was hidden

// Shows a clue in the middle of the screen, and then moves it to its place above
// the board. Also used for the winner. cast is who brings the news, as a list of
// arguments for character(). It covers the page, so that the tap that skips it can't flip a card.
export function showNewClue(clue) {
  hideNewClue()
  if (document.hidden) {
    missed = clue
    return
  }
  const { team, title, text, cast = [] } = clue
  const card = $('#new-clue-card')
  card.dataset.team = team
  $('#new-clue-title').textContent = title
  $('#new-clue-text').textContent = text
  $('#new-clue-text').classList.toggle('long', text.length > 14)
  const actors = cast.map(([name, options]) => character(name, options))
  $('#new-clue-cast').replaceChildren(...actors)
  $('#new-clue-scene').dataset.team = team
  showNotice($('#new-clue'))
  const main = card.animate(keyframes(card), { duration: DURATION })
  main.onfinish = hideNewClue
  animations = [main, ...actors.map((actor, i) => actor.animate(entrance(team), { duration: DURATION, delay: i * 90, fill: 'backwards' }))]
}

export function hideNewClue() {
  missed = null
  animations.forEach(animation => animation.cancel())
  animations = []
  hideNotice($('#new-clue'))
}

const FADE = [{ opacity: 0 }, { opacity: 1, offset: .1 }, { opacity: 1, offset: .9 }, { opacity: 0 }]

// Characters lean in from the side of their team, and duck away again.
function entrance(team) {
  if (motionReduced()) return FADE
  const side = team === 'red' ? -1 : 1
  return [
    { transform: `translate(${side * 120}%, 40%) rotate(${side * 25}deg)`, opacity: 0, easing: 'cubic-bezier(.2, 1.3, .4, 1)' },
    { transform: 'none', opacity: 1, offset: .2 },
    { transform: 'none', opacity: 1, offset: .78, easing: 'ease-in' },
    { transform: 'translateY(60%)', opacity: 0, offset: .9 },
    { transform: 'translateY(60%)', opacity: 0 },
  ]
}

function keyframes(card) {
  if (motionReduced()) return FADE
  const from = card.getBoundingClientRect()
  const to = $('#turn-headline').getBoundingClientRect()
  const x = to.left + to.width / 2 - from.left - from.width / 2
  const y = to.top + to.height / 2 - from.top - from.height / 2
  return [
    { transform: 'scale(.6)', opacity: 0, easing: 'cubic-bezier(.2, 1.4, .4, 1)' },
    { transform: 'none', opacity: 1, offset: .13 },
    { transform: 'none', opacity: 1, offset: .8, easing: 'ease-in' },
    { transform: `translate(${x}px, ${y}px) scale(${to.height / from.height})`, opacity: .3 },
  ]
}

$('#new-clue').addEventListener('click', hideNewClue)
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && missed) showNewClue(missed)
})
