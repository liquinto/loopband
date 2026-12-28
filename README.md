# LoopBand

Walk from one place to another on your treadmill. LoopBand plans a real walking
route, keeps your place on the map, and lets the wind on the route slow you down or
push you along. It has a 3D map with the light, season and weather of the moment,
stories and photos of what you pass, postcards, achievements and a log.

The site is plain HTML, CSS and JavaScript in `docs/`, served by GitHub Pages.
Accounts and walks are kept in [Supabase](https://supabase.com). There is no build step.

## Using it

- **On Android, Windows or a Mac**, use Chrome or Edge. Press Start walking and pick
  your treadmill.
- **On an iPhone or iPad**, everything works in Safari except Bluetooth. To let
  LoopBand read the treadmill, add the free Safari extension
  [beacio](https://beacio.com/setup) and allow it on this site, or open the site in the
  free app [Bluefy](https://apps.apple.com/app/id1492822055). The extension doesn't
  work from an icon on the Home Screen, and Chrome on an iPhone has no Bluetooth.
- Keep the page open and the screen on while you walk. If the connection drops,
  LoopBand reconnects and catches up with the distance on the treadmill. After closing
  the page, open the route again and press Connect treadmill.
- LoopBand understands treadmills that use the fitness machine standard (FTMS), and
  CITYSPORTS treadmills that use the EQiSports app, such as the WP9. Always wear the
  safety key: it stops the belt when nothing else does.
- **Your home**: under Account is a code. People who enter it see each other's name,
  distances and shared routes. Nobody else does. At home you can see who walks the most
  this week, and race: first to walk a distance, or first to reach a place on a route that
  you walk together.
- **Your year in a picture**, under Log, has your kilometres, favourite places and a map of
  everywhere you walked, to share or save.
- **Ready-made routes** on six continents, from city walks past the sights to Alaska to Chile.
- **Collection**: postcards of the landmarks you reach, achievements, and clothes and companions
  for your walker, earned by walking on certain routes and in certain countries.
- **Social**: share a walk or a part of it, with its map and postcards. The people in your
  home and the friends you added with a friend code can see it, cheer and comment.
- **Recovery code**: you get one when you make an account, and can make a new one under
  Account. It lets you choose a new password without e-mail.

Weather: a 20 km/h headwind costs 12% progress, a 20 km/h tailwind gives 6%, rain costs
2% and snow 8%. The log always keeps the real distance too. The rules are in
`docs/js/weather.js`.

## Where things are

| File | What it does |
|---|---|
| `docs/js/app.js` | All screens |
| `docs/js/api.js` | Accounts, routes, walks, log, dashboard, walking together, social page |
| `docs/js/services.js` | Places, routes, weather, Wikipedia, map tiles, street photos |
| `docs/js/treadmill.js` | Bluetooth: reading the belt, start, stop and speed |
| `docs/js/maps.js`, `sky.js` | The flat and 3D maps, daylight, seasons and weather |
| `docs/js/year.js` | The year in a picture |
| `docs/js/weather.js`, `achievements.js`, `geo.js` | Game rules and geometry |
| `docs/js/wardrobe.js`, `world.js` | What your walker can wear; countries and their colours |
| `docs/data/` | The ready-made routes and their postcards |
| `supabase/` | The database with its access rules, and the functions for signing up and for a new password |
| `tools/make_ready_routes.mjs` | Plans the routes in `ready_routes.txt` and saves them in `docs/data/` |
| `tools/bring_along.py` | Exports walks from the older LoopBand that ran on a computer |

A new outside address also has to be added to the Content-Security-Policy in
`docs/index.html`.

## Development

    npm test    # Node 22 or newer, no packages needed

`tests/access.sql`, `tests/challenges.sql` and `tests/social.sql` check the database and its access rules, and
`tests/local.js` runs the site against a local database. For these, make an empty
PostgreSQL database and load `tests/local_auth.sql` and then the migrations in order.

To set up your own copy, make a Supabase project, run the migrations, deploy the
`signup` and `reset` functions without JWT verification, and change `docs/js/config.js` and the
address in `docs/index.html`.

**Lost the password and the recovery code?** The owner of the Supabase project can set a new one in the SQL editor:

    update auth.users set encrypted_password = extensions.crypt('new password', extensions.gen_salt('bf'))
    where email = 'someone@example.com';

A free Supabase project pauses after about a week with little use. Resume it in the
Supabase dashboard; nothing is lost.

## Sources

Places: [Nominatim](https://nominatim.org). Routes: [FOSSGIS OSRM](https://routing.openstreetmap.de/about.html).
Maps: [OpenStreetMap](https://www.openstreetmap.org/copyright) and [OpenFreeMap](https://openfreemap.org).
Weather: [Open-Meteo](https://open-meteo.com). Stories: [Wikipedia](https://en.wikipedia.org), CC BY-SA 4.0.
Photos: Wikimedia Commons and [Mapillary](https://www.mapillary.com), with their makers named in the app.
These services are free for light, personal use and receive the places you look up.
Treadmill format: [citysports-efc-ble](https://github.com/DaanVervacke/citysports-efc-ble).
