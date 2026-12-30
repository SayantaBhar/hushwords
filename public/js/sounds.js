import { $ } from './ui.js'
import { deviceStorage } from './storage.js'

const MUTED_KEY = 'hushwords.muted'
const VIBRATION_KEY = 'hushwords.vibration'
const VOLUME = .12

// [frequency in Hz, start and length in seconds]
const SOUNDS = {
  clue: { notes: [[659, 0, .18], [880, .12, .18], [1319, .24, .4]], vibration: [80, 60, 80] },
  hit: { notes: [[523, 0, .12], [784, .08, .22]], vibration: 40 },
  miss: { notes: [[392, 0, .14], [294, .1, .26]], vibration: 40 },
  assassin: { notes: [[98, 0, .9], [104, .02, .9], [73, .7, 1.2]], vibration: [60, 200, 300] },
  win: { notes: [[523, 0, .16], [659, .13, .16], [784, .26, .16], [1047, .39, .5]] },
  tick: { notes: [[1047, 0, .06]] },
}

const muted = () => deviceStorage.get(MUTED_KEY) === true
const canVibrate = () => !!navigator.vibrate && matchMedia('(pointer: coarse)').matches
const vibrates = () => deviceStorage.get(VIBRATION_KEY) !== false

let audio = null

// Browsers only allow sound once someone has used the page, and phones stop it
// again while the page is in the background.
function wake() {
  try {
    audio ??= new AudioContext()
    if (audio.state !== 'running') audio.resume().catch(() => {})
  } catch (e) {
    // This browser has no sound.
  }
}

// delay is in seconds, for a sound that belongs to something that is about to happen.
export function play(name, delay = 0) {
  const { notes, vibration } = SOUNDS[name]
  if (vibration && canVibrate() && vibrates() && navigator.userActivation?.hasBeenActive) navigator.vibrate(vibration)
  // Sounds for a paused context would all be heard at once later.
  if (muted() || audio?.state !== 'running') return
  for (const [frequency, start, length] of notes) {
    const from = audio.currentTime + delay + start
    const oscillator = new OscillatorNode(audio, { type: 'triangle', frequency })
    const volume = new GainNode(audio, { gain: 0 })
    volume.gain.setValueAtTime(0, from)
    volume.gain.linearRampToValueAtTime(VOLUME, from + .01)
    volume.gain.exponentialRampToValueAtTime(.0001, from + length)
    oscillator.connect(volume).connect(audio.destination)
    oscillator.start(from)
    oscillator.stop(from + length)
  }
}

export function setUpSounds() {
  for (const event of ['pointerup', 'keydown']) document.addEventListener(event, wake, { capture: true, passive: true })
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && audio) wake()
  })

  const button = $('#sound')
  const showMuted = () => {
    button.setAttribute('aria-pressed', !muted())
    button.title = muted() ? 'Sounds are off' : 'Sounds are on'
  }
  showMuted()
  button.addEventListener('click', () => {
    deviceStorage.set(MUTED_KEY, !muted())
    showMuted()
    play('hit')
  })

  $('#vibration-setting').hidden = !canVibrate()
  $('#vibration').checked = vibrates()
  $('#vibration').addEventListener('change', e => deviceStorage.set(VIBRATION_KEY, e.target.checked))
}
