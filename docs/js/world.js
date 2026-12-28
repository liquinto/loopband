// Countries: their names, flags, continents and postcard colours.

const CONTINENTS = {
  Europe: "AD AL AT BA BE BG BY CH CY CZ DE DK EE ES FI FR GB GR HR HU IE IS IT LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS RU SE SI SK SM UA VA",
  Asia: "AE AF AM AZ BD BH BN BT CN GE HK ID IL IN IQ IR JO JP KG KH KP KR KW KZ LA LB LK MM MN MO MV MY NP OM PH PK PS QA SA SG SY TH TJ TL TM TR TW UZ VN YE",
  Africa: "AO BF BI BJ BW CD CF CG CI CM CV DJ DZ EG EH ER ET GA GH GM GN GQ GW KE KM LR LS LY MA MG ML MR MU MW MZ NA NE NG RW SC SD SL SN SO SS ST SZ TD TG TN TZ UG ZA ZM ZW",
  "North America": "AG BB BS BZ CA CR CU DM DO GD GL GT HN HT JM KN LC MX NI PA PR SV TT US VC",
  "South America": "AR BO BR CL CO EC FK GF GY PE PY SR UY VE",
  Oceania: "AU FJ FM KI MH NC NR NZ PF PG PW SB TO TV VU WS",
};
export const continents = Object.keys(CONTINENTS);
const of = new Map(Object.entries(CONTINENTS).flatMap(([name, codes]) => codes.split(" ").map(c => [c, name])));
export const continentOf = code => of.get(code) ?? null;

const names = new Intl.DisplayNames(["en"], { type: "region" });
const SHORT = { HK: "Hong Kong", PS: "Palestine", TR: "Türkiye", US: "the United States", GB: "the United Kingdom", NL: "the Netherlands" };
/** The name of a country: in a sentence, or on its own. */
export const countryName = (code, alone = false) => { const name = SHORT[code] ?? names.of(code); return alone ? name.replace(/^the /, "") : name; };
export const flag = code => String.fromCodePoint(...[...code].map(c => 0x1f1a5 + c.charCodeAt(0)));

/** In which country a route is at a distance. countries is [[code, from which km], …]. */
export const countryAt = (countries, km) => countries?.findLast(([, from]) => from <= km + 1e-6)?.[0] ?? null;
/** {code: km} for a part of a route. */
export function spread(countries, from, to) {
  const found = {};
  (countries ?? []).forEach(([code, start], i) => {
    const km = Math.min(to, countries[i + 1]?.[1] ?? Infinity) - Math.max(from, start);
    if (km > 0) found[code] = (found[code] ?? 0) + km;
  });
  return found;
}

// Two bright colours and an ink for every postcard, from the flag or the landscape.
const COLOURS = { NL: ["#ff7a1a", "#ffd166"], BE: ["#f2b705", "#e4572e"], FR: ["#3a86ff", "#ff5d73"], ES: ["#ff4b3e", "#ffc53a"], IT: ["#12a150", "#ff6b4a"], GB: ["#d7263d", "#4361ee"], DE: ["#ff9f1c", "#e71d36"], PT: ["#1b9aaa", "#ffc43d"],
  CZ: ["#7b2cbf", "#ff9e00"], TR: ["#e63946", "#2ec4b6"], GR: ["#0096c7", "#caf0f8"], NO: ["#3d5a98", "#7ae7c7"], IS: ["#5e60ce", "#64dfdf"], US: ["#ff5964", "#35a7ff"], CA: ["#e5383b", "#2a9d8f"], MX: ["#ff006e", "#ffbe0b"], GT: ["#00b4d8", "#ffd60a"],
  CU: ["#ff4d8d", "#00c2d1"], BR: ["#00a651", "#ffdf00"], AR: ["#4cc9f0", "#ffb703"], CL: ["#7209b7", "#f72585"], PE: ["#d62828", "#fcbf49"], CO: ["#ffd000", "#e63975"], EC: ["#3a86ff", "#ffbe0b"], BO: ["#2a9d3f", "#ff477e"], JP: ["#ff4d6d", "#ffc2d1"],
  CN: ["#d00000", "#ffba08"], HK: ["#ff0a78", "#7a28ff"], KR: ["#4361ee", "#f72585"], VN: ["#e63926", "#ffd60a"], TH: ["#8338ec", "#ffbe0b"], SG: ["#00b28f", "#ff7096"], IN: ["#ff8c1a", "#e83e8c"], NP: ["#d7263d", "#3f37c9"], JO: ["#e76f51", "#f4c38a"],
  IL: ["#2a7de1", "#f4d58d"], PS: ["#2a9d5c", "#f4d58d"], EG: ["#e09f3e", "#1d7a8c"], MA: ["#e4572e", "#17bebb"], KE: ["#c1121f", "#80b918"], TZ: ["#2b9348", "#ffca3a"], ZA: ["#00a878", "#ffb627"], AU: ["#f3722c", "#f9c74f"], NZ: ["#1a936f", "#88d498"],
  KZ: ["#00a6c8", "#ffd60a"], KG: ["#e5383b", "#ffca3a"], UZ: ["#1e96fc", "#52d273"] };
const OTHER = [["#ff5d8f", "#ffc53a"], ["#3a86ff", "#7ae7c7"], ["#8338ec", "#ff9e00"], ["#00a878", "#ffd166"], ["#e4572e", "#17bebb"]];
export const colours = code => COLOURS[code] ?? OTHER[code ? (code.charCodeAt(0) + code.charCodeAt(1)) % OTHER.length : 1];
