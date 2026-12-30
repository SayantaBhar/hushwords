// Browsers can block storage, and other tabs or people can fill it with
// anything. Neither should stop anyone from playing.
function wrap(getStorage) {
  const fallback = new Map()    // what couldn't be stored, until the page is closed
  return {
    get(key) {
      if (fallback.has(key)) return fallback.get(key)
      try {
        return JSON.parse(getStorage().getItem(key))
      } catch (e) {
        return null
      }
    },
    set(key, value) {
      try {
        getStorage().setItem(key, JSON.stringify(value))
        fallback.delete(key)
      } catch (e) {
        fallback.set(key, value)
      }
    },
    // Whether anything we store will still be there next time.
    works() {
      try {
        const storage = getStorage()
        storage.setItem('hushwords.test', '1')
        storage.removeItem('hushwords.test')
        return true
      } catch (e) {
        return false
      }
    },
    remove(key) {
      fallback.delete(key)
      try {
        getStorage().removeItem(key)
      } catch (e) {
        // Nothing was stored.
      }
    },
  }
}

export const deviceStorage = wrap(() => window.localStorage)
export const tabStorage = wrap(() => window.sessionStorage)
