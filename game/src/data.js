// INKBOUND SURVEY — static game data: terrain, unit classes, missions.
// The premise: a royal survey crew is re-inking a coastline that keeps
// being erased. The Redactors — living blots, erasers and one very
// determined editor-in-chief — want the map blank. Every battle is a
// sheet of the unfinished atlas; win it and the coastline stays drawn.

export const COLS = 12;
export const ROWS = 8;

// Terrain keyed by the character used in mission maps.
// cost: movement points to enter (Infinity = impassable)
// def:  damage subtracted from hits taken while standing here
// avo:  hit-chance penalty for attackers shooting into this tile
export const TERRAIN = {
  '.': { name: 'Surveyed plain', cost: 1, def: 0, avo: 0, blurb: 'Open parchment. No cover.' },
  'r': { name: 'Old coast road', cost: 1, def: 0, avo: 0, blurb: 'Inked road. Easy going.' },
  'F': { name: 'Pine copse', cost: 2, def: 2, avo: 15, blurb: '+2 DEF, attackers -15% hit. Slow to enter.' },
  'H': { name: 'Contour hill', cost: 2, def: 1, avo: 5, blurb: '+1 DEF. Ranged units here gain +1 DMG, +10% hit.' },
  '~': { name: 'Uninked river', cost: Infinity, def: 0, avo: 0, blurb: 'Blank water. Nobody crosses except at a bridg..' },
  '=': { name: 'Plank bridge', cost: 1, def: 0, avo: 0, blurb: 'A narrow crossing. Hold it or lose the sheet.' },
  '*': { name: 'Trig point', cost: 1, def: 3, avo: 10, blurb: 'Survey beacon: +3 DEF, heals 3 HP at round start.' },
  '#': { name: 'Granite outcrop', cost: Infinity, def: 0, avo: 0, blurb: 'Solid rock. Blocks movement.' },
  's': { name: 'Tidal sand', cost: 2, def: 0, avo: -10, blurb: 'Exposed flats: attackers +10% hit against you.' },
};

// Unit classes. range is [min, max] Manhattan distance for the basic
// action. ability names the Q-key special (see main.js for effects).
export const CLASSES = {
  captain: { title: 'Survey Captain', glyph: 'sword', hp: 30, atk: 10, def: 4, mov: 5, range: [1, 1], hit: 92,
             ability: 'Rallying Ink', abilityCd: 3, color: '#e8b64c',
             blurb: 'Melee leader. Rallying Ink: allies within 2 tiles +3 ATK for a round.' },
  pike:    { title: 'Pikewoman', glyph: 'pike', hp: 27, atk: 9, def: 3, mov: 5, range: [1, 1], hit: 90,
             ability: 'Brace', abilityCd: 2, color: '#7fd1c0',
             blurb: 'Mele.. Brace: +4 DEF and counters hit harder until next round.' },
  archer:  { title: 'Crossbow Cartographer', glyph: 'bow', hp: 21, atk: 9, def: 1, mov: 5, range: [2, 3], hit: 88,
             ability: 'Pinning Bolt', abilityCd: 3, color: '#9fd66e',
             blurb: 'Range 2-3. Pinning Bolt: damage and the target cannot move next round.' },
  mage:    { title: 'Pyre-Ink Alchemist', glyph: 'flame', hp: 19, atk: 11, def: 0, mov: 4, range: [1, 2], hit: 86,
             ability: 'Inkfire Bloom', abilityCd: 3, color: '#f08a4b',
             blurb: 'Range 1-2. Inkfire Bloom: splash damage on a tile and its neighbours.' },
  healer:  { title: 'Field Chirurgeon', glyph: 'cross', hp: 20, atk: 5, def: 1, mov: 5, range: [1, 2], hit: 90,
             ability: 'Mend', abilityCd: 0, color: '#f2e6c9',
             blurb: 'Mend restores 11 HP at range 1-2. Her scalpel still stings.' },
  // --- the Redactors ---
  eraser:  { title: 'Eraser', glyph: 'claw', hp: 22, atk: 8, def: 2, mov: 5, range: [1, 1], hit: 88, color: '#e05d7a',
             blurb: 'Melee blot. Rubs coastlines out one tile at a tim..' },
  brute:   { title: 'Blot Brute', glyph: 'fist', hp: 36, atk: 12, def: 3, mov: 4, range: [1, 1], hit: 82, color: '#b83a5e',
             blurb: 'Slow, huge, hits like a dropped inkwell.' },
  spitter: { title: 'Ink Spitter', glyph: 'drop', hp: 18, atk: 8, def: 0, mov: 4, range: [2, 3], hit: 85, color: '#c65df0',
             blurb: 'Lobs corrosive ink from range 2-3.' },
  wraith:  { title: 'Margin Wraith', glyph: 'eye', hp: 17, atk: 10, def: 0, mov: 6, range: [1, 1], hit: 94, color: '#8a7ff0',
             blurb: 'Fast margin-doodler. Fragile, precise, everywhere at onc..' },
  boss:    { title: 'The Editor-in-Chief', glyph: 'quill', hp: 52, atk: 13, def: 4, mov: 4, range: [1, 2], hit: 90, color: '#ff4d4d',
             blurb: 'Final redaction. His Reject stamp splashes to neighbours.' },
};

// Three sheets of the atlas. Player units deploy on the west edge,
// Redactors hold the east. `wave` units arrive at the start of the
// named round (announced a round ahead).
export const MISSIONS = [
  {
    name: 'Sheet I — The Pine Ford',
    objective: 'Defeat every Redactor on the sheet.',
    intro: 'The ford is where the coastline was last seen. Re-ink it.',
    map: [
      '..F....F....',
      '.F..H...F...',
      '....~~..H...',
      '.r..~~=..F..',
      '.r..~~......',
      '..F.~~.H....',
      '....~~..F...',
      '..H....*....',
    ],
    players: [
      ['captain', 'Mara Vell', 1, 3], ['pike', 'Odile', 1, 4],
      ['archer', 'Fenwick', 0, 2], ['mage', 'Sable', 0, 5], ['healer', 'Tomasin', 0, 3],
    ],
    enemies: [
      ['eraser', 'Eraser', 8, 3], ['eraser', 'Eraser', 9, 5],
      ['spitter', 'Ink Spitter', 10, 2], ['wraith', 'Margin Wraith', 8, 6],
      ['brute', 'Blot Brute', 10, 4],
    ],
    wave: null,
  },
  {
    name: 'Sheet II — Bridge of Second Thoughts',
    objective: 'Hold the bridge. Survive the reinforcements, then clear the sheet.',
    intro: 'Two bridges, one river, and the tide of erasure rising behind you.',
    map: [
      '.F..~~...F..',
      '....~~.H....',
      '..H.==..F...',
      '.r..~~......',
      '.r..~~..#...',
      '..F.==..H...',
      '....~~......',
      '.*..~~.F....',
    ],
    players: [
      ['captain', 'Mara Vell', 1, 3], ['pike', 'Odile', 2, 4],
      ['archer', 'Fenwick', 1, 2], ['mage', 'Sable', 0, 5], ['healer', 'Tomasin', 0, 3],
    ],
    enemies: [
      ['eraser', 'Eraser', 7, 2], ['eraser', 'Eraser', 7, 5],
      ['spitter', 'Ink Spitter', 9, 3], ['wraith', 'Margin Wraith', 8, 6],
      ['brute', 'Blot Brute', 9, 4], ['spitter', 'Ink Spitter', 10, 1],
    ],
    wave: { round: 3, units: [['wraith', 'Margin Wraith', 11, 0], ['eraser', 'Eraser', 11, 7], ['eraser', 'Eraser', 10, 7]] },
  },
  {
    name: 'Sheet III — The Editor’s Desk',
    objective: 'Defeat the Editor-in-Chief and his staff. Finish the atlas.',
    intro: 'His desk is the size of a county, and your names are on the reject pile.',
    map: [
      '..F..#...F..',
      '.H.....H....',
      '....FF......',
      '.r..*.......',
      '.r......##..',
      '..F..H......',
      '....ss..F...',
      '..H.....*...',
    ],
    players: [
      ['captain', 'Mara Vell', 1, 3], ['pike', 'Odile', 1, 4],
      ['archer', 'Fenwick', 0, 2], ['mage', 'Sable', 0, 5], ['healer', 'Tomasin', 0, 3],
    ],
    enemies: [
      ['boss', 'The Editor-in-Chief', 9, 3], ['brute', 'Blot Brute', 8, 4],
      ['spitter', 'Ink Spitter', 10, 2], ['spitter', 'Ink Spitter', 10, 5],
      ['wraith', 'Margin Wraith', 8, 1], ['eraser', 'Eraser', 7, 6],
      ['eraser', 'Eraser', 7, 3],
    ],
    wave: { round: 4, units: [['wraith', 'Margin Wraith', 11, 7], ['brute', 'Blot Brute', 11, 0]] },
  },
];
