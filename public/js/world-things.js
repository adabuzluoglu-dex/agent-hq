// What the things of the 3D headquarters are for. Everything one can point at
// has a name, a sign and a few things to do with it; most of them are Agent
// HQ's own places and jobs, standing where they make sense: the shelves are
// the team library, the gold is the Money engine, the easel gives Pixel a
// design to make. Plain data (no three.js, no page): the 3D view asks which
// thing something is (keyOf), the interface shows what can be done (world-card.js),
// the checks read all of it.
//
// What can be done, in the order it's offered:
//   ask:own | ask:<agent>  give its agent (or that one) a task of the thing's kind
//   team                   give the whole team a task
//   open:<place>           a place of Agent HQ (PLACES below)
//   agent:<tab>            its agent's page, on that tab
//   look                   over its agent's shoulder, at the desk
//   switch:light|fire      on and off
//   go:<tag>               send someone here (a spot of world.js with that tag)
//   gather:<tag>[:n]       everyone who's free comes here (n of them at most)
//   do:<what>              something of its own: rest, wardrobe, answer, clear, coffee, water, spin, paint, wave

export const THINGS = {
  // an office: its agent's own things
  desk: { icon: '🖥️', acts: ['ask:own', 'look', 'agent:tasks'] },
  bed: { icon: '🛏️', acts: ['do:rest', 'agent:journal'] },
  credenza: { icon: '🗄️', acts: ['agent:files'] },
  notes: { icon: '📓', acts: ['agent:journal', 'agent:skills'] },
  coat: { icon: '🧥', acts: ['do:wardrobe'] },
  // …and the tools of its craft: each asks for the kind of work its agent is best at
  telescope: { icon: '🔭', acts: ['ask:own', 'open:research'] },
  market: { icon: '📈', acts: ['ask:own', 'open:engine'] },
  lectern: { icon: '✍️', acts: ['ask:own', 'open:results'] },
  rack: { icon: '💻', acts: ['ask:own', 'open:terminal'] },
  moodboard: { icon: '📣', acts: ['ask:own', 'open:studio'] },
  whiteboard: { icon: '🧭', acts: ['ask:own', 'open:missions'] },
  easel: { icon: '🎨', acts: ['ask:own', 'open:chat'] },
  goldbox: { icon: '💰', acts: ['ask:own', 'open:earnings'] },
  globe: { icon: '🌍', acts: ['ask:own', 'do:spin', 'open:web'] },
  post: { icon: '📮', acts: ['ask:own', 'open:accounts'] },
  // the library
  shelves: { icon: '📚', acts: ['open:library', 'ask:nova', 'open:bunker', 'go:browse'] },
  readingdesk: { icon: '📖', acts: ['open:research', 'go:read'] },
  oldglobe: { icon: '🌐', acts: ['do:spin', 'open:web'] },
  catalogue: { icon: '✨', acts: ['open:bunker', 'open:library'] },
  loungechair: { icon: '💺', acts: ['open:results'] },
  // the lobby
  fireplace: { icon: '🔥', acts: ['switch:fire', 'gather:couch', 'go:fire'] },
  sofa: { icon: '🛋️', acts: ['gather:couch', 'go:couch'] },
  chess: { icon: '♟️', acts: ['gather:couch:2'] },
  armchair: { icon: '💺', acts: ['go:armchair', 'open:results'] },
  board: { icon: '📋', acts: ['do:answer', 'open:questlog', 'team'] },
  longtable: { icon: '🍽️', acts: ['gather:feast', 'team'] },
  sculpture: { icon: '🗿', acts: ['open:trophies', 'open:records'] },
  painting: { icon: '🖼️', acts: ['do:paint'] },
  // the café
  coffee: { icon: '☕', acts: ['do:coffee', 'go:ale'] },
  kitchen: { icon: '🫖', acts: ['go:cook'] },
  fridge: { icon: '🥤', acts: ['gather:eat'] },
  cafetable: { icon: '🥐', acts: ['gather:eat', 'go:eat'] },
  // the meeting room
  meeting: { icon: '🤝', acts: ['team', 'gather:war', 'open:missions'] },
  plan: { icon: '📊', acts: ['open:live', 'open:missions', 'go:present'] },
  flipchart: { icon: '📝', acts: ['ask:sage', 'open:missions'] },
  // the server room
  server: { icon: '🛰️', acts: ['open:server', 'open:usage'] },
  core: { icon: '🔮', acts: ['open:localai', 'open:upgrade', 'go:console'] },
  // the treasury
  gold: { icon: '🪙', acts: ['open:engine', 'open:earnings', 'go:admire'] },
  safe: { icon: '🔐', acts: ['open:earnings'] },
  ledger: { icon: '🧾', acts: ['ask:ledger', 'open:usage', 'go:count'] },
  oldsofa: { icon: '🛋️', acts: ['open:auto'] },
  // the maker lab
  printer: { icon: '🖨️', acts: ['ask:byte', 'open:connections'] },
  arm: { icon: '🦾', acts: ['open:auto', 'do:wave', 'go:anvil'] },
  bench: { icon: '🔧', acts: ['open:training', 'go:tinker'] },
  laser: { icon: '✂️', acts: ['open:studio'] },
  tools: { icon: '🧰', acts: ['open:connections', 'open:settings'] },
  materials: { icon: '🔩', acts: ['open:upgrade'] },
  // the corridors
  water: { icon: '💧', acts: ['go:water', 'open:chat'] },
  parcels: { icon: '📦', acts: ['open:results'] },
  recycling: { icon: '♻️', acts: ['do:clear'] },
  cubes: { icon: '📚', acts: ['open:library'] },
  // everywhere
  plant: { icon: '🪴', acts: ['do:water'] },
  lamp: { icon: '💡', acts: ['switch:light'] },
};

// The places `open:` leads to, and the feature each needs (server/config.js; '' always there).
// Those with a tab are pages of the Money engine.
export const PLACES = {
  library: { needs: 'library' }, bunker: { needs: 'bunker' }, research: { needs: 'research' }, results: { needs: '' }, questlog: { needs: 'questlog' },
  missions: { needs: '' }, live: { needs: '' }, trophies: { needs: 'records' }, records: { needs: 'records' }, web: { needs: 'web' }, chat: { needs: 'chat' },
  accounts: { needs: 'accounts' }, terminal: { needs: 'terminal' }, server: { needs: '' }, usage: { needs: 'usage' }, localai: { needs: 'host' }, upgrade: { needs: 'upgrade' },
  training: { needs: 'training' }, connections: { needs: 'connections' }, settings: { needs: '' },
  engine: { needs: 'engine' }, studio: { needs: 'engine', tab: 'studio' }, earnings: { needs: 'engine', tab: 'earnings' }, auto: { needs: 'engine', tab: 'auto' },
};

export const EFFECTS = ['rest', 'wardrobe', 'answer', 'clear', 'coffee', 'water', 'spin', 'paint', 'wave'];

// The kinds of the floor plan (world.js), of the rooms' extras (world3d-plan.js)
// and of the rooms themselves (world3d-rooms.js), by the thing they are.
const KEY = {
  desk: 'desk', stool: 'desk', bed: 'bed', telescope: 'telescope', alchemy: 'market', lectern: 'lectern', workbench: 'rack', noticeboard: 'moodboard', armorstand: 'whiteboard', easel: 'easel', goldchest: 'goldbox', scrollrack: 'post',
  ladder: 'shelves', readingdesk: 'readingdesk', floatingbook: 'catalogue', loungechair: 'loungechair', loungetable: 'loungechair',
  fireplace: 'fireplace', couch: 'sofa', coffeetable: 'chess', armchair: 'armchair', sidetable: 'armchair', questboard: 'board', feasttable: 'longtable', suitofarmor: 'sculpture', painting: 'painting',
  bar: 'coffee', shelfbottles: 'coffee', cauldron: 'kitchen', taverntable: 'cafetable',
  wartable: 'meeting', strategyboard: 'plan', pylon: 'server', greatcrystal: 'core',
  goldpile: 'gold', countingdesk: 'ledger', chesterfield: 'oldsofa',
  furnace: 'printer', anvil: 'arm', forgebench: 'bench', grindstone: 'laser', toolrack: 'tools', steelshelf: 'materials',
  well: 'water', crates: 'parcels', cubes: 'cubes', fern: 'plant', brazier: 'plant', plant: 'plant', candelabra: 'lamp', ringlamp: 'lamp', pendant: 'lamp',
};
// what isn't pointed at
export const PLAIN = ['rug', 'pillar', 'quench'];

// Which thing a piece of the building is ('' for the plain ones). item: its entry in the plan.
export function keyOf(kind, item) {
  const data = item?.data || {};
  if (kind === 'chest') return data.gold ? 'safe' : 'credenza';
  if (kind === 'bookshelf') return data.tall ? 'shelves' : 'notes';
  if (kind === 'bannerstand') return data.office === undefined ? 'flipchart' : 'coat';
  if (kind === 'barrels') return item.face === 'x' ? 'fridge' : 'recycling';
  if (kind === 'globe') return data.office === undefined ? 'oldglobe' : 'globe';
  return KEY[kind] || '';
}

// Pieces that are one thing together when they stand in the same room (the desk
// and its chair, the library's shelves and their ladder).
export const TOGETHER = new Set(['desk', 'shelves', 'armchair', 'loungechair']);

// The things that ask an agent for a task of their own kind: their question and
// how the task is put are texts of the interface (w3.ask.<key>, w3.give.<key>).
export const ASKING = Object.keys(THINGS).filter((k) => THINGS[k].acts.some((a) => a.startsWith('ask:')));
