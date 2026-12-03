# Music front end

Static pages for `gbonez.org/music/`. This repo only **displays** listening data. Collecting it from Spotify, the database, and the API all live in a separate backend repo.

## Files

| Path | Purpose |
| --- | --- |
| `music/index.html` | Splash: last 30 days, top 10 songs, top 10 artists, charts |
| `music/tracks/`, `artists/`, `albums/`, `genres/` | Rankings with period tabs and search (tracks has full filters and sorting) |
| `music/recent/` | Every play, newest first, grouped by day |
| `assets/music.css`, `assets/music.js` | Shared styles and script |
| `callback-music/index.html` | Placeholder page for the Spotify OAuth redirect (`https://www.gbonez.org/callback-music`). Used by the backend's authorization step; it only needs to exist. |

## Connecting to the API

Set the base URL at the top of `assets/music.js`:

```js
const PRODUCTION_API = 'https://your-backend.up.railway.app/music';
```

On `localhost` the pages use `http://127.0.0.1:8000/music` instead, or any URL passed as `?api=<url>`. Preview locally with `python3 -m http.server` from the repo root.

The API must be read-only JSON over HTTPS and send CORS headers allowing `https://www.gbonez.org` and `https://gbonez.org`. If the API is unreachable or unset, pages show a "Signal lost" message.

## API contract

All times are UTC ISO strings ending in `Z`. `{base}` is the URL above. If a request is invalid, return HTTP 400.

### Shared parameters

- `period`: `7d`, `30d`, `90d`, `365d`, or `all`. When present it replaces `start`/`end`.
- `start`, `end`: `YYYY-MM-DD`, inclusive, UTC.
- `page` (>=1) and `per_page` (1-100).

### Item objects

**Ranked item** (used by `/summary` and `/top/*`):

```json
{ "rank": 1, "name": "Blinding Lights", "subtitle": "The Weeknd", "image_url": "https://i.scdn.co/...",
  "url": "https://open.spotify.com/track/...", "plays": 20, "tracks": 1,
  "last_played": "2026-12-02T14:44:20Z", "top_track": "Blinding Lights", "share": 1.0 }
```

`share` is `plays` divided by the #1 item's plays (0 to 1), and is ranked over the whole period even when searching. `subtitle` is the artist for tracks and albums, else `null`. `url` is set for tracks only. `top_track` is the item's most-played track.

**Song** (used by `/history` and `/plays`):

```json
{ "id": "spotify track id", "name": "...", "artist": "A, B", "album": "...",
  "album_image_url": "https://i.scdn.co/...", "spotify_url": "https://open.spotify.com/track/...",
  "duration_ms": 200000,
  "genres_by_source": { "spotify": [], "musicbrainz": [], "lastfm": [], "discogs": [], "deezer": [] } }
```

### Endpoints

| Endpoint | Parameters | Response |
| --- | --- | --- |
| `GET {base}/summary` | `period` (default `30d`) | `{ period, total_plays, unique_tracks, unique_artists, listening_minutes, top_tracks[10], top_artists[10], top_genres[12], plays_by_day: [{date, plays}], plays_by_hour: [24 integers], first_play, latest_play }` |
| `GET {base}/top/{kind}` | `kind` = `tracks`, `artists`, `albums`, `genres`; `period`, `q` (name search), `page`, `per_page` | `{ kind, period, items[], total, total_plays, page, per_page }` |
| `GET {base}/history` | `song`, `artist`, `album`, `genre`, `source`, `period` or `start`/`end`, `min_plays`, `max_plays`, `sort` = `recent`, `plays`, `song`, `artist`, `duration`; `page`, `per_page` | `{ songs: [Song + { plays, last_played }], total_songs, total_plays, unique_artists, listening_minutes, page, per_page }` (play counts are for the selected period) |
| `GET {base}/plays` | `song`, `artist`, `album`, `genre`, `source`, `period` or `start`/`end`, `page`, `per_page` | `{ plays: [Song + { played_at }], total, page, per_page }`, newest first |
| `GET {base}/genres` | none | `{ genres: ["rock", "pop", ...] }` for the genre autocomplete |

Notes for the backend:

- `plays_by_day` should include zero-play days within the period so the chart has no gaps.
- Collaborations should credit every artist on a track in `/top/artists`.
- Genre rankings count a genre once per song, even if several sources agree.
- Text filters are case-insensitive "contains" matches. `source` is one of `spotify`, `musicbrainz`, `lastfm`, `discogs`, `deezer`.
- Cover art and Spotify links are only rendered if they are HTTPS URLs on Spotify hosts (`i.scdn.co`, `mosaic.scdn.co`, `*.spotifycdn.com`, `open.spotify.com`). Everything else is dropped.
- Play history is public through these endpoints. Don't expose any tokens or auth data.
