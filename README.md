# Hushwords

A word-guessing party game for two teams or two players, played in the browser. It is based on
the board game [Codenames](https://czechgames.com/en/codenames/). One person
creates a room and shares the invite link. Everyone plays on their own phone or
computer.

- Two teams of any size, plus observers
- Or just two players, who win or lose together
- A lobby before every game, to choose teams and spymasters
- Tap a card to suggest it and again to confirm, or let the whole team agree
- A fox and a penguin as the spymasters, and a short playable "How to play"
- The host can lock the teams and settings, and move or remove players
- Optional turn timer and hard mode
- Word lists in English and Bengali, or your own words
- Reload the page or lose your connection and you keep your place, team and role

## Running it

You need [Node.js](https://nodejs.org/) 24.

```sh
npm ci
npm start        # http://localhost:2000
npm run dev      # the same, restarting when the server code changes
```

Or with Docker: `docker compose up --build`.

Rooms are kept in memory, so restarting the server ends every game, unless you
save them in Redis or Valkey by setting `REDIS_URL`. Either way, you can only run
one instance.

### On Render

1. Create a Key Value instance in the same region as the web service.
2. Add its internal URL to the web service's environment as `REDIS_URL`.

The log then says "Connected to the store, games are saved". Players are
disconnected for a few seconds during a deploy, and then continue their game.

## Settings

[`settings.js`](settings.js) lists every setting with its default. Override them
in `local_settings.js`, or with a JSON object in the `hushwords_settings`
environment variable, which wins over both:

```sh
hushwords_settings='{"consensus": "single", "timeout": 1800}' npm start
```

The `local_settings.js` in this repository starts rooms with whole-team voting.
If your group gives clues out loud, set `requireClue` to `false` so that cards
can be flipped without typing the clue.

The words are in [`server/english-words.txt`](server/english-words.txt) and
[`server/bengali-words.txt`](server/bengali-words.txt), one per line. To offer
another list, add its file to `additionalCardPacks`.

| Environment variable   | Purpose                                                   |
| ---------------------- | --------------------------------------------------------- |
| `PORT`                 | Port to listen on (default 2000)                          |
| `REDIS_URL`            | Redis or Valkey to save games in (optional)               |
| `ADMIN_PASSWORD`       | Turns on the admin page, at least 12 characters (optional) |
| `REQUIRE_HTTPS`        | `true` redirects HTTP to HTTPS, when behind a proxy       |
| `hushwords_settings`   | Settings as JSON                                          |
| `API_TOKEN`            | Heroku API token, only for the `doDailyRestart` setting   |

The admin page is at `/admin`. It lists the rooms and who is in them, and can
close a room. It never shows passwords or cards. Any user name works.

To host the game in a subdirectory, see [`nginx-example`](nginx-example).
[`redeploy.sh`](redeploy.sh) updates a Docker deployment, but only when nobody is
playing.

## How it works

| File                                       | What it does                                              |
| ------------------------------------------ | --------------------------------------------------------- |
| [`server/game.js`](server/game.js)         | The rules of one game                                     |
| [`server/pair-game.js`](server/pair-game.js) | The rules of a game for two players                      |
| [`server/room.js`](server/room.js)         | Players, permissions, room settings and the timer         |
| [`server/server.js`](server/server.js)     | HTTP, Socket.IO messages, sessions and idle players       |
| [`server/keeper.js`](server/keeper.js)     | Saves games, and hands them over to a new server          |
| [`server/store.js`](server/store.js)       | The connection to Redis or Valkey                         |
| [`server/admin.js`](server/admin.js)       | The admin page, together with [`admin/`](admin)           |
| [`public/js/main.js`](public/js/main.js)   | Talks to the server and handles input                     |
| [`public/js/render.js`](public/js/render.js) | Draws the page from the latest state                    |
| [`public/js/players.js`](public/js/players.js) | The lobby, the player lists and host tools            |
| [`public/js/characters.js`](public/js/characters.js) | Draws the spymasters and the assassin          |
| [`public/js/effects.js`](public/js/effects.js) | Turning cards over, confetti and the assassin         |
| [`public/js/story.js`](public/js/story.js) | The example game in "How to play"                         |

The browser sends small messages such as `clickTile`. After every change, the
server sends each player a complete `gameState`.

**That state is different for each player.** `Room.viewFor` leaves out anything
the player isn't allowed to know, above all the key. Send new data to clients
through it, never directly from the room or game, or players will be able to
cheat using their browser's developer tools.

A browser has one seat in a room: opening the invite link again moves you to the
new tab. That also stops people who have seen the key from guessing by leaving
and coming back. The server recognizes them by a random id stored in their
browser, so a second browser or a private window gets around it. Use those to try
out the game by yourself.

## Tests

```sh
npm test                          # rules, rooms and server
npx playwright install chromium   # once
npm run test:e2e                  # whole games in a real browser, and accessibility
```

# Credits

Hushwords is a fan project. It is not affiliated with or endorsed by Czech Games
Edition, the publisher of Codenames.

It was called Clues For Two before. Based on Codenames.plus by [Joooop](https://joemar.me), with
contributions from [Daniel Perelman](https://aweirdimagination.net/~perelman/) and
[Sayanta Bhar](https://github.com/SayantaBhar).

The characters, and everything else that is drawn, were made for Hushwords. They are in
[`public/js/characters.js`](public/js/characters.js).

[Codenames](https://czechgames.com/en/codenames/) was designed by [Vlaada Chvátil](https://en.wikipedia.org/wiki/Vlaada_Chv%C3%A1til) and published by [Czech Games Edition](https://czechgames.com/).
