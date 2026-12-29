let wanted = false
let asking = false
let lock = null

// Keeps the screen on, in browsers that can. They stop doing so by themselves
// when the page is hidden.
export function keepAwake(value) {
  wanted = value
  update()
}

async function update() {
  if (!wanted) {
    lock?.release()
    lock = null
  }
  if (!wanted || lock || asking || document.hidden || !navigator.wakeLock) return
  asking = true
  try {
    const granted = await navigator.wakeLock.request('screen')
    granted.addEventListener('release', () => { if (lock === granted) lock = null })
    if (!granted.released) lock = granted
  } catch (e) {
    // Refused, for example because the battery is low.
  }
  asking = false
  if (!wanted) update()
}

document.addEventListener('visibilitychange', update)
