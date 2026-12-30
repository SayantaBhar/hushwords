// What was special about a game, from its log. Everything here is known to
// everyone once the game is over.

const isAgent = type => type === 'red' || type === 'blue'

// Groups the log into turns, oldest first.
export function turnsOf(log) {
  const turns = []
  log.forEach(entry => {
    // One of two players can have several turns in a row.
    const last = turns.at(-1)
    if (last?.team !== entry.team || last.end || last.missed || (entry.event === 'clue' && last.clue)) turns.push({ team: entry.team, clue: null, flips: [], missed: false, end: null })
    const turn = turns.at(-1)
    if (entry.event === 'clue') turn.clue = entry
    if (entry.event === 'flip') {
      turn.flips.push(entry)
      turn.missed = entry.type !== entry.team && entry.type !== 'gold'
    }
    if (entry.event === 'endTurn') turn.end = entry.reason
  })
  return turns
}

// The clue that found the most agents. The earlier one wins a draw, because
// there was less left to choose from later.
export function bestClue(turns) {
  let best = null
  for (const { team, clue, flips } of turns) {
    const found = flips.filter(({ type }) => type === team || type === 'gold').length
    if (clue && found >= 2 && found > (best?.found ?? 0)) best = { team, clue: clue.clue, by: clue.playerName, found }
  }
  return best
}

// The last guess that helped the other team, if there was one.
export function turningPoint(turns) {
  const flips = turns.flatMap(({ team, flips }) => flips.map(flip => ({ ...flip, team })))
  return flips.findLast(({ team, type }) => type === 'death' || (isAgent(type) && type !== team)) ?? null
}
