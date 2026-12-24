# Clara Frames for Stream Deck

`com.koodh.clara-frames.sdPlugin` is the plugin as people install it. The server zips it for
`GET /api/streamdeck/download`, so the built files (`bin/`, `imgs/`) are in the repository.

- `src/studio.js`: the connection with Clara Frames Studio on the same computer (`ws://127.0.0.1:47800`).
- `src/flows.js`: the flows on frames.koodh.com, with a key that people make on the Stream Deck page.
- `src/keys.js`: what every key shows and does. `src/plugin.js` connects this with Stream Deck.
- `com.koodh.clara-frames.sdPlugin/ui`: the settings of a key inside the Stream Deck app.

After a change: raise `Version` in `manifest.json` (the Stream Deck page then offers the update), then
`npm install && npm run build && npm test && npm run validate`.
