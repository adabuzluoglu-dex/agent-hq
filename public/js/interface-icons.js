// Line icons inherit the active tint and the user's contrast settings.
const paths = {
  brand: 'M12 2 2 7.5 12 13l10-5.5L12 2Zm-10 10L12 18l10-6M2 16.5 12 22l10-5.5',
  team: 'M3 20v-1a6 6 0 0 1 12 0v1M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0Zm3-3a4 4 0 0 1 0 7m1 3q5 1 5 6',
  person: 'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21a8 8 0 0 1 16 0Z',
  chat: 'M20 14a5 5 0 0 1-5 5H9l-6 3 1-6a5 5 0 0 1-1-3V8a5 5 0 0 1 5-5h7a5 5 0 0 1 5 5ZM8 9h8m-8 4h5',
  web: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM2 12h20M12 2q-8 10 0 20 8-10 0-20Z',
  accounts: 'M3 5h18v14H3ZM7 15l2-2 2 2m-1-5a1 1 0 1 1-2 0 1 1 0 1 1 2 0Zm4 0h4m-4 4h3',
  localai: 'M4 3h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V5q0-2 2-2ZM12 17v4m-5 0h10',
  live: 'M2 12h5l3-9 4 18 3-9h5',
  results: 'M2 14l4-9h12l4 9v6H2Zm0 0h6l2 3h4l2-3h6',
  questlog: 'M8 5H4v16h16V5h-4M8 3h8v4H8ZM8 13l3 3 5-6',
  missions: 'M21 12a9 9 0 1 1-9-9M16 12a4 4 0 1 1-4-4m0 4 9-9m-4 0v4h4',
  research: 'M8 3h8m-6 0v6l-7 11h18L14 9V3M7 14h10',
  engine: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-6-4h-4a2 2 0 0 0 0 4h2a2 2 0 0 1 0 4H9m3 2V6',
  training: 'M2 9l10-5 10 5-10 5L2 9Zm4 3v5q6 5 12 0v-5m4-3v7',
  usage: 'M3 4v16h18M6 15l5-6 4 3 6-7',
  library: 'M4 3v18M9 3v18M14 4l6 16',
  records: 'M4 20v-8m5 8V5m6 15V9m5 11V3',
  trophies: 'M7 4h10v6a5 5 0 0 1-10 0ZM7 6H3q0 6 5 6m9-6h4q0 6-5 6m-4 3v6m-4 0h8',
  bunker: 'M12 2 4 5v6q0 7 8 11 8-4 8-11V5Zm-4 9 3 3 5-5',
  connections: 'M9 14l6-6m-3-1 3-3a4 4 0 1 1 6 6l-3 3m-6 4-3 3a4 4 0 1 1-6-6l3-3',
  upgrade: 'M14 2 4 14h7l-1 8 10-12h-7Z',
  terminal: 'M3 4h18v16H3Zm4 4 4 4-4 4m6 0h4',
  server: 'M3 4h18v6H3Zm0 10h18v6H3ZM7 7h1m-1 10h1',
  plus: 'M12 5v14M5 12h14', zoomout: 'M5 12h14',
  walk: 'M14 4.2a1.7 1.7 0 1 1-3.4 0 1.7 1.7 0 0 1 3.4 0ZM9 21l2.4-6-2.2-3.2.9-4.3 2.4-.4 2 3.2 3.2 1.2M10.1 7.5 7 9.4V13m5.4-.6 1.8 3.2L15.4 21',
  follow: 'M3 11 21 3l-8 18-2-8Z',
  recenter: 'M19 12a7 7 0 1 1-14 0 7 7 0 0 1 14 0ZM12 2v5m0 10v5M2 12h5m10 0h5',
  minimap: 'M3 5l6-2 6 2 6-2v16l-6 2-6-2-6 2Zm6-2v16m6 2V5',
  sound: 'M3 9h4l5-5v16l-5-5H3Zm13 1 5 5m0-5-5 5',
  volume: 'M3 9h4l5-5v16l-5-5H3Zm13 0q3 3 0 6m3-9q6 6 0 12',
  ipad: 'M5 2h14v20H5Zm6 17h2',
  help: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM9 9a3 3 0 1 1 4 3q-1 .4-1 2m0 3v.2',
  settings: 'M3 6h4m4 0h10M3 12h11m4 0h3M3 18h4m4 0h10M11 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm7 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm-7 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
  voice: 'M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0ZM5 11a7 7 0 0 0 14 0m-7 7v4',
  pause:'M8 5v14M16 5v14', play:'M6 4v16l13-8Z',
};
paths.zoomin = paths.plus;
paths.bubbles = paths.chat;

export function icon(k) {
  return `<svg class="glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[k]}"/></svg>`;
}
export function installIcons() {
  for (const b of document.querySelectorAll('[data-tool]')) {
    if (paths[b.dataset.tool]) (b.querySelector('.ni') || b).innerHTML = icon(b.dataset.tool);
  }
  document.querySelector('.crest').innerHTML = icon('brand');
  for (const key of ['voice','settings']) document.querySelector('#btn-' + key + ' span').innerHTML = icon(key);
}
