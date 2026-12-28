// Achievements and clothes, worked out by replaying someone's walks in order.
// Nothing is stored, so undoing a mistyped walk also takes back what it earned.
// Distances count what your legs did (treadmill km), not the wind-adjusted km.
import { ITEMS } from "./wardrobe.js";
import { RAIN_CODES, SNOW_CODES } from "./weather.js";
import { continentOf } from "./world.js";

// Per group: key, icon, title, what to do, what is measured, target.
// Besides the counters below, a measure can be in:XX (km in a country), at:Name (km on a
// continent), on:key and done:key (km on, and completing, a ready-made route) or set:name (postcards of a set).
const GROUPS = {
  Distance: [
    ["first", "👟", "First steps", "Log your first walk", "walks", 1],
    ["km10", "🔥", "Warmed up", "Walk 10 km in total", "km", 10],
    ["km42", "🏅", "Marathon", "Walk 42.2 km in total", "km", 42.2],
    ["km100", "💯", "Hundred", "Walk 100 km in total", "km", 100],
    ["km250", "🥾", "Seven-league boots", "Walk 250 km in total", "km", 250],
    ["km500", "🧭", "Long hauler", "Walk 500 km in total", "km", 500],
    ["km1000", "🚀", "Thousand", "Walk 1,000 km in total", "km", 1000],
    ["km2500", "🛰️", "Out of sight", "Walk 2,500 km in total", "km", 2500],
    ["km5000", "🌕", "Moonstruck", "Walk 5,000 km in total", "km", 5000],
    ["km10000", "🪐", "Out of this world", "Walk 10,000 km in total", "km", 10000],
    ["one5", "⚡", "Five in one go", "Walk 5 km in one walk", "longest", 5],
    ["one10", "💪", "Ten in one go", "Walk 10 km in one walk", "longest", 10],
    ["one15", "🦵", "Legs of steel", "Walk 15 km in one walk", "longest", 15],
    ["one21", "🎽", "Half marathon", "Walk 21.1 km in one walk", "longest", 21.1],
    ["one42", "🦸", "The full marathon", "Walk 42.2 km in one walk", "longest", 42.2],
    ["day15", "🍝", "Big day", "Walk 15 km in one day", "day_km", 15],
    ["day25", "🛌", "Early to bed", "Walk 25 km in one day", "day_km", 25],
    ["month50", "📈", "Fifty in a month", "Walk 50 km in one calendar month", "month_km", 50],
    ["month100", "🗓️", "Hundred in a month", "Walk 100 km in one calendar month", "month_km", 100],
  ],
  Habits: [
    ["streak3", "🌱", "Three in a row", "Walk 3 days in a row", "streak", 3],
    ["streak7", "🎯", "Full week", "Walk 7 days in a row", "streak", 7],
    ["streak14", "🌿", "Fortnight", "Walk 14 days in a row", "streak", 14],
    ["streak30", "👑", "Full month", "Walk 30 days in a row", "streak", 30],
    ["streak60", "🌳", "Deep roots", "Walk 60 days in a row", "streak", 60],
    ["streak100", "💎", "Hundred days", "Walk 100 days in a row", "streak", 100],
    ["walks10", "✋", "Getting the hang of it", "Log 10 walks", "walks", 10],
    ["walks50", "🎳", "Regular", "Log 50 walks", "walks", 50],
    ["walks150", "🏋️", "Part of the furniture", "Log 150 walks", "walks", 150],
    ["walks365", "🎡", "A year's worth", "Log 365 walks", "walks", 365],
    ["hours10", "⏱️", "Ten hours", "Walk for 10 hours in total", "hours", 10],
    ["hours50", "⏳", "Fifty hours", "Walk for 50 hours in total", "hours", 50],
    ["hours200", "🕰️", "Two hundred hours", "Walk for 200 hours in total", "hours", 200],
    ["twice", "✌️", "Seconds, please", "Walk twice on one day", "day_walks", 2],
    ["weekend", "🛋️", "No lazy weekend", "Walk on a Saturday and the Sunday after it", "weekends", 1],
    ["weekend5", "🏕️", "Weekend warrior", "Walk on both days of 5 weekends", "weekends", 5],
    ["back", "🪃", "Welcome back", "Walk again after a week or more without", "returns", 1],
    ["brisk", "💨", "Brisk", "Average 6 km/h over 2 km or more", "brisk", 1],
    ["stroll", "🐌", "Taking it easy", "Walk for 30 minutes at less than 3 km/h", "stroll", 1],
  ],
  Routes: [
    ["arrive1", "📍", "Arrived", "Complete a route", "arrivals", 1],
    ["arrive5", "🌍", "Seasoned traveller", "Complete 5 routes", "arrivals", 5],
    ["arrive15", "🧳", "Well travelled", "Complete 15 routes", "arrivals", 15],
    ["arrive30", "🛂", "Out of passport pages", "Complete 30 routes", "arrivals", 30],
    ["far100", "🦅", "Far from home", "Complete a route of 100 km or more", "far", 1],
    ["far500", "🐎", "Epic", "Complete a route of 500 km or more", "farther", 1],
    ["sights3", "📸", "Tourist", "Complete 3 city walks past the sights", "sights", 3],
    ["sights10", "🗺️", "Tour guide", "Complete 10 city walks past the sights", "sights", 10],
    ["sights25", "🎩", "Seen it all", "Complete 25 city walks past the sights", "sights", 25],
    ["own", "✏️", "My own way", "Complete a route you planned yourself", "own", 1],
    ["rome", "🏛️", "Veni, vidi, vici", "Complete Ancient Rome", "done:rome", 1],
    ["marathon", "🏃", "Bringer of news", "Complete Marathon to Athens", "done:marathon", 1],
    ["elfsteden", "⛸️", "It giet oan", "Complete the Eleven cities of Friesland", "done:eleven-cities", 1],
    ["hadrian", "🛡️", "On guard", "Complete Hadrian's Wall", "done:hadrian", 1],
    ["camino", "🐚", "Pilgrim", "Complete The road to Santiago", "done:camino", 1],
    ["canyon", "🏜️", "On the edge", "Complete Along the Grand Canyon", "done:grand-canyon", 1],
    ["inca", "🦙", "The lost city", "Complete Cusco to Machu Picchu", "done:inca", 1],
    ["everest", "🏔️", "Thin air", "Complete To Everest Base Camp", "done:everest", 1],
    ["petra", "🏺", "Carved in stone", "Complete Desert road to Petra", "done:petra", 1],
    ["sahara", "🌵", "Sand in your shoes", "Complete Marrakech to the Sahara", "done:sahara", 1],
    ["samurai", "🗻", "Way of the samurai", "Complete The Tōkaidō road", "done:tokaido", 1],
    ["ocean", "🌊", "Sea legs", "Complete Great Ocean Road", "done:great-ocean-road", 1],
    ["redcentre", "🪨", "Red centre", "Complete Into the red centre", "done:outback", 1],
    ["safari", "🦁", "The big five", "Complete The great safari", "done:safari", 1],
    ["nile", "🛶", "Walk like an Egyptian", "Complete Up the Nile", "done:nile", 1],
    ["northcape", "🧊", "Top of Europe", "Complete To the North Cape", "done:norway", 1],
    ["kicks", "🛣️", "Get your kicks", "Complete Route 66", "done:route-66", 1],
    ["silk", "🧵", "Silk trader", "Complete The Silk Road", "done:silk-road", 1],
    ["pan100", "🌨️", "Leaving the Arctic", "Walk 100 km of Alaska to Chile", "on:alaska-chile", 100],
    ["pan1000", "🐻", "Bear country", "Walk 1,000 km of Alaska to Chile", "on:alaska-chile", 1000],
    ["pan5000", "🌽", "Heading south", "Walk 5,000 km of Alaska to Chile", "on:alaska-chile", 5000],
    ["pan", "🌎", "End of the world", "Complete Alaska to Chile", "done:alaska-chile", 1],
  ],
  World: [
    ["land3", "🧷", "Border crosser", "Walk in 3 countries", "countries", 3],
    ["land5", "🎒", "Backpacker", "Walk in 5 countries", "countries", 5],
    ["land10", "🧑‍✈️", "Frequent walker", "Walk in 10 countries", "countries", 10],
    ["land20", "🌐", "Citizen of the world", "Walk in 20 countries", "countries", 20],
    ["land30", "🕊️", "United nations", "Walk in 30 countries", "countries", 30],
    ["part2", "✈️", "Overseas", "Walk on 2 continents", "continents", 2],
    ["part4", "🧭", "Globetrotter", "Walk on 4 continents", "continents", 4],
    ["part6", "🏆", "All six", "Walk on 6 continents", "continents", 6],
    ["europe", "🏰", "Old world", "Walk 50 km in Europe", "at:Europe", 50],
    ["asia", "🏯", "Eastern promise", "Walk 25 km in Asia", "at:Asia", 25],
    ["africa", "🦒", "Out in Africa", "Walk 25 km in Africa", "at:Africa", 25],
    ["namerica", "🗽", "New world", "Walk 25 km in North America", "at:North America", 25],
    ["samerica", "🦜", "Latin steps", "Walk 25 km in South America", "at:South America", 25],
    ["oceania", "🐨", "Down under", "Walk 25 km in Oceania", "at:Oceania", 25],
    ["home", "🧇", "There's no place like home", "Walk 100 km in one country", "one_country", 100],
  ],
  Postcards: [
    ["cards5", "📮", "Pen pal", "Collect 5 postcards", "postcards", 5],
    ["cards25", "💌", "Full letterbox", "Collect 25 postcards", "postcards", 25],
    ["cards50", "📬", "Popular", "Collect 50 postcards", "postcards", 50],
    ["cards100", "📚", "Bulging album", "Collect 100 postcards", "postcards", 100],
    ["cards200", "🏤", "Your own post office", "Collect 200 postcards", "postcards", 200],
    ["cards350", "🦚", "Legendary album", "Collect 350 postcards", "postcards", 350],
    ["dayCards", "🎁", "Post is here!", "Collect 5 postcards in one walk", "walk_cards", 5],
    ["wonder1", "✨", "Wonderful", "Get a postcard from one of the seven new wonders of the world", "set:wonders", 1],
    ["wonder7", "🌟", "Seven wonders", "Get a postcard from all seven new wonders of the world", "set:wonders", 7],
    ["towers", "🗼", "Head in the clouds", "Get postcards from 5 towers", "set:towers", 5],
    ["castles", "🏰", "King of the castle", "Get postcards from 5 castles or palaces", "set:castles", 5],
    ["bridges", "🌉", "Bridge builder", "Get postcards from 4 famous bridges", "set:bridges", 4],
    ["temples", "🛕", "Temple run", "Get postcards from 6 temples or shrines", "set:temples", 6],
    ["nature", "🏞️", "Force of nature", "Get postcards from 6 mountains, falls or canyons", "set:nature", 6],
    ["beaches", "🏖️", "Beach bum", "Get postcards from 4 beaches", "set:beaches", 4],
  ],
  Weather: [
    ["headwind", "🌬️", "Into the wind", "Walk against a 20 km/h headwind", "headwind", 1],
    ["headwind40", "🌪️", "Hold on to your hat", "Walk against a 40 km/h headwind", "gale", 1],
    ["tailwind", "⛵", "Blown along", "Walk with a 20 km/h tailwind", "tailwind", 1],
    ["rain", "🧦", "Wet socks", "Walk while it rains on your route", "rain", 1],
    ["rain10", "🦆", "Lovely weather for ducks", "Walk 10 times while it rains on your route", "rain", 10],
    ["snow", "⛄", "Snow boots", "Walk while it snows on your route", "snow", 1],
    ["thunder", "🌩️", "Thunderstruck", "Walk through a thunderstorm on your route", "thunder", 1],
    ["fog", "🌫️", "Which way?", "Walk while there is fog on your route", "fog", 1],
    ["frost", "🦌", "Red nose", "Walk while it freezes on your route", "frost", 1],
    ["frost15", "🥶", "Frozen eyelashes", "Walk at 15 degrees below zero or colder", "bitter", 1],
    ["heat", "🥵", "Bring water", "Walk at 30 degrees or warmer", "heat", 1],
    ["heat38", "🌶️", "Spicy", "Walk at 38 degrees or warmer", "scorching", 1],
    ["blue", "😎", "Not a cloud", "Walk 10 times under a clear sky", "clear", 10],
  ],
  "Time and date": [
    ["early", "🐓", "Early bird", "Finish a walk before 7:00", "early", 1],
    ["early10", "🌅", "Dawn patrol", "Finish 10 walks before 7:00", "early", 10],
    ["late", "🦉", "Night walker", "Finish a walk after 22:00", "late", 1],
    ["late10", "🦇", "Creature of the night", "Finish 10 walks after 22:00", "late", 10],
    ["lunch", "🥪", "Lunch break", "Finish 5 walks between 12:00 and 14:00", "lunch", 5],
    ["newyear", "🎆", "Good intentions", "Walk on 1 January", "d:01-01", 1],
    ["valentine", "💘", "Love is in the air", "Walk on 14 February", "d:02-14", 1],
    ["pi", "🥧", "Going in circles", "Walk on 14 March", "d:03-14", 1],
    ["midsummer", "🌻", "Longest day", "Walk on 21 June", "d:06-21", 1],
    ["halloween", "🎃", "Trick or treadmill", "Walk on 31 October", "d:10-31", 1],
    ["christmas", "🎄", "Room for dessert", "Walk on 25 or 26 December", "christmas", 1],
    ["oldyear", "🥂", "Last of the year", "Walk on 31 December", "d:12-31", 1],
    ["leap", "🐸", "Leap day", "Walk on 29 February", "d:02-29", 1],
    ["seasons", "🍂", "All seasons", "Walk in 12 different calendar months", "months", 12],
  ],
  "Outfits and home": [
    ["wear5", "🧢", "Dressed up", "Unlock 5 things to wear", "items", 5],
    ["wear20", "👗", "Fashionable", "Unlock 20 things to wear", "items", 20],
    ["wear40", "🪩", "Walking wardrobe", "Unlock 40 things to wear", "items", 40],
    ["friends5", "🐾", "Travelling zoo", "Unlock 5 companions", "companions", 5],
    ["week", "🏆", "Champion of the week", "Walk the most of everyone in your home in a week", "weeks", 1],
    ["week5", "🥊", "Unbeatable", "Win 5 weeks in your home", "weeks", 5],
    ["race", "🥇", "First!", "Win a race in your home", "races", 1],
    ["race5", "🏎️", "Hard to catch", "Win 5 races in your home", "races", 5],
  ],
};
export const ALL = Object.entries(GROUPS).flatMap(([group, list]) => list.map(a => [...a, group]));

// Postcards that belong together, by their Wikipedia article.
export const SETS = {
  wonders: ["Colosseum", "Taj Mahal", "Petra", "Machu Picchu", "Chichen Itza", "Christ the Redeemer (statue)", "Badaling"],
  towers: ["Eiffel Tower", "Tokyo Skytree", "Tokyo Tower", "Fernsehturm Berlin", "Galata Tower", "N Seoul Tower", "Cairo Tower", "The Strat", "Belém Tower", "Sky Tower (Auckland)", "Petřín Lookout Tower", "Empire State Building", "Big Ben", "Washington Monument", "Maiden's Tower", "Powder Tower, Prague"],
  castles: ["Castel Sant'Angelo", "Carlisle Castle", "Buckingham Palace", "Tower of London", "Prague Castle", "Topkapı Palace", "Dolmabahçe Palace", "São Jorge Castle", "Tokyo Imperial Palace", "Kyoto Imperial Palace", "Nijō Castle", "Forbidden City", "Gyeongbokgung", "Changdeokgung", "Cairo Citadel", "El Badi Palace", "Bahia Palace", "Castle of Good Hope", "Chapultepec Castle", "Nagoya Castle", "Hamamatsu Castle", "Imperial City of Huế", "Red Fort", "Hawa Mahal", "Amber Fort", "Kerak Castle"],
  bridges: ["Golden Gate Bridge", "Brooklyn Bridge", "Erasmusbrug", "Magere Brug", "Tower Bridge", "Charles Bridge", "Galata Bridge", "Rialto Bridge", "Bridge of Sighs", "Ponte dell'Accademia", "Sydney Harbour Bridge", "Puente de la Mujer", "Dragon Bridge (Da Nang)", "Sanjō Ōhashi", "Nihonbashi"],
  temples: ["Pantheon, Rome", "Sensō-ji", "Meiji Shrine", "Fushimi Inari-taisha", "Tōfuku-ji", "Kiyomizu-dera", "Nanzen-ji", "Ginkaku-ji", "Kinkaku-ji", "Temple of Heaven", "Yonghe Temple", "Wong Tai Sin Temple (Hong Kong)", "Man Mo Temple (Hong Kong)", "Wat Saket", "Wat Phra Kaew", "Wat Pho", "Wat Arun", "Wat Traimit", "Jongmyo", "Templo Mayor", "Tengboche Monastery", "Dendera Temple complex", "Karnak", "Temple of Edfu", "Temple of Kom Ombo", "Abu Simbel", "Kōtoku-in"],
  nature: ["Loch Lomond", "Ben Nevis", "Buachaille Etive Mòr", "Sugarloaf Mountain", "Monument Valley", "Grand Canyon", "Mather Point", "Yellowstone National Park", "Villarrica (volcano)", "Fitz Roy", "Perito Moreno Glacier", "Salar de Uyuni", "Lake Titicaca", "Meteor Crater", "Johnston Canyon", "Peyto Lake", "Columbia Icefield", "Athabasca Falls", "Grey Glacier", "Cordillera Paine", "Cuernos del Paine", "Mount Fuji", "Todgha Gorge", "Mount Kilimanjaro", "Kings Canyon (Northern Territory)", "Kata Tjuta", "Uluru", "Tongariro National Park", "Milford Sound", "Geysir", "Gullfoss", "Seljalandsfoss", "Skógafoss", "Jökulsárlón", "Victoria Peak"],
  beaches: ["Santa Monica Pier", "Copacabana Palace", "Ipanema", "Coogee, New South Wales", "Bronte Beach", "Bondi Beach", "Muizenberg", "Boulders Beach", "Bells Beach, Victoria", "Tulum", "Nha Trang", "Torquay, Victoria"],
};
const inSets = new Map();
for (const [name, titles] of Object.entries(SETS)) for (const t of titles) inSets.set(t, [...inSets.get(t) ?? [], `set:${name}`]);

const dayNumber = date => Math.round(Date.parse(`${date}T00:00Z`) / 864e5);
const REAL = 0.1;  // km you must walk in a country before it counts

/** walks: oldest first, with at, belt_km, minutes, weather, headwind, arrived, route_total, ready_key, kind,
 *  spread (km per country) and card_titles (postcards collected on that walk). at is the walker's local time.
 *  wins: when you won a week or a race, as {weeks: [time], races: [time]}.
 *  Gives {achievements, items}: everything there is, with when it was earned. */
export function replay(walks, wins = {}) {
  const s = {}, days = new Map(), months = new Map(), lands = new Map(), parts = new Set(), calendar = new Set(), clothes = {}, earned = {};
  const add = (measure, n = 1) => { s[measure] = (s[measure] ?? 0) + n; }, most = (measure, n) => { s[measure] = Math.max(s[measure] ?? 0, n); };
  const check = (list, got, at) => { for (const [key, measure, target] of list) if (!(key in got) && (s[measure] ?? 0) >= target - 1e-9) got[key] = at; };
  const things = ITEMS.filter(i => i.measure).map(i => [i.key, i.measure, i.target]), feats = ALL.map(a => [a[0], a[4], a[5]]);
  let lastDay = null, run = 0;
  for (const w of walks) {
    const date = w.at.slice(0, 10), day = dayNumber(date), hour = Number(w.at.slice(11, 13)), moved = Math.max(0, (w.to_km ?? 0) - (w.from_km ?? 0));
    add("walks");
    add("km", w.belt_km);
    add("hours", (w.minutes ?? 0) / 60);
    most("longest", w.belt_km);
    if (w.minutes > 0) {
      const speed = w.belt_km / w.minutes * 60;
      if (speed >= 6 && w.belt_km >= 2) add("brisk");
      if (speed < 3 && w.minutes >= 30) add("stroll");
    }

    if (day !== lastDay) {
      if (lastDay !== null && day - lastDay > 7) add("returns");
      run = lastDay !== null && day - lastDay === 1 ? run + 1 : 1;
      if (run > 1 && new Date(day * 864e5).getUTCDay() === 0) add("weekends");
      lastDay = day;
    }
    most("streak", run);
    const today = days.get(date) ?? { km: 0, walks: 0 };
    days.set(date, today);
    most("day_km", today.km += w.belt_km);
    most("day_walks", today.walks += 1);
    months.set(date.slice(0, 7), (months.get(date.slice(0, 7)) ?? 0) + w.belt_km);
    most("month_km", months.get(date.slice(0, 7)));
    calendar.add(date.slice(5, 7));
    s.months = calendar.size;
    add(`d:${date.slice(5)}`);
    if (["12-25", "12-26"].includes(date.slice(5))) add("christmas");
    if (hour >= 4 && hour < 7) add("early");
    if (hour >= 22 || hour < 4) add("late");
    if (hour >= 12 && hour < 14) add("lunch");

    const titles = w.card_titles ?? [];
    add("postcards", titles.length);
    most("walk_cards", titles.length);
    for (const t of titles) for (const set of inSets.get(t) ?? []) add(set);
    if (w.ready_key) add(`on:${w.ready_key}`, moved);
    for (const [code, km] of Object.entries(w.spread ?? {})) {
      add(`in:${code}`, km);
      const part = continentOf(code);
      if (part) add(`at:${part}`, km);
      lands.set(code, (lands.get(code) ?? 0) + km);
      most("one_country", lands.get(code));
      if (lands.get(code) >= REAL && part) parts.add(part);
    }
    s.countries = [...lands.values()].filter(km => km >= REAL).length;
    s.continents = parts.size;
    if (w.arrived) {
      add("arrivals");
      if (w.route_total >= 100) add("far");
      if (w.route_total >= 500) add("farther");
      if (w.kind === "sights") add("sights");
      add(w.ready_key ? `done:${w.ready_key}` : "own");
    }

    if (w.weather) {
      const { code, temp } = w.weather, wind = w.headwind ?? 0;
      if (wind >= 20) add("headwind");
      if (wind >= 40) add("gale");
      if (wind <= -20) add("tailwind");
      if (RAIN_CODES.has(code)) add("rain");
      if (SNOW_CODES.has(code)) add("snow");
      if (code >= 95) add("thunder");
      if (code === 45 || code === 48) add("fog");
      if (code === 0) add("clear");
      if (temp < 0) add("frost");
      if (temp <= -15) add("bitter");
      if (temp >= 30) add("heat");
      if (temp >= 38) add("scorching");
    }
    check(things, clothes, w.at);
    s.items = Object.keys(clothes).length;
    s.companions = Object.keys(clothes).filter(k => k.startsWith("friend:")).length;
    check(feats, earned, w.at);
  }
  for (const measure of ["weeks", "races"]) {
    const won = [...wins[measure] ?? []].sort();
    s[measure] = won.length;
    for (const [key, what, target] of feats) if (what === measure && won.length >= target) earned[key] = won[target - 1];
  }
  const value = (measure, target) => Math.round(Math.min(s[measure] ?? 0, target) * 10) / 10;
  return {
    achievements: ALL.map(([key, icon, title, how, measure, target, group]) => ({ key, icon, title, how, group, earned_at: earned[key] ?? null, value: value(measure, target), target })),
    items: ITEMS.map(i => ({ ...i, earned_at: clothes[i.key] ?? null, unlocked: !i.measure || i.key in clothes, value: i.measure ? value(i.measure, i.target) : 0 })),
  };
}

/** [current streak, longest streak] in days. Today may still be unwalked. */
export function streaks(dates, today) {
  const days = [...new Set(dates.map(dayNumber))].sort((a, b) => a - b);
  let best = 0, run = 0;
  days.forEach((d, i) => {
    run = i && d - days[i - 1] === 1 ? run + 1 : 1;
    best = Math.max(best, run);
  });
  return [days.length && dayNumber(today) - days.at(-1) <= 1 ? run : 0, best];
}
