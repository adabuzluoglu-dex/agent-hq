// Where the sun is, for the 3D headquarters' daylight: from the PC's own
// clock and date, at a place guessed from its time zone (the time zone's
// main city). Nothing is asked for and nothing leaves the PC; the guess only
// has to make the sun rise and set at about the right local time, with the
// season's day length.
//
// No imports: the checks run it in Node.

// The main city of common time zones: [latitude, longitude] in degrees.
const ZONES = {
  'Europe/Istanbul': [41.0, 28.98], 'Europe/London': [51.51, -0.13], 'Europe/Dublin': [53.35, -6.26], 'Europe/Lisbon': [38.72, -9.14],
  'Europe/Madrid': [40.42, -3.7], 'Europe/Paris': [48.86, 2.35], 'Europe/Brussels': [50.85, 4.35], 'Europe/Amsterdam': [52.37, 4.9],
  'Europe/Berlin': [52.52, 13.4], 'Europe/Zurich': [47.37, 8.54], 'Europe/Rome': [41.9, 12.5], 'Europe/Vienna': [48.21, 16.37],
  'Europe/Prague': [50.08, 14.44], 'Europe/Warsaw': [52.23, 21.01], 'Europe/Budapest': [47.5, 19.04], 'Europe/Stockholm': [59.33, 18.07],
  'Europe/Oslo': [59.91, 10.75], 'Europe/Copenhagen': [55.68, 12.57], 'Europe/Helsinki': [60.17, 24.94], 'Europe/Athens': [37.98, 23.73],
  'Europe/Bucharest': [44.43, 26.1], 'Europe/Sofia': [42.7, 23.32], 'Europe/Belgrade': [44.79, 20.45], 'Europe/Kiev': [50.45, 30.52],
  'Europe/Kyiv': [50.45, 30.52], 'Europe/Moscow': [55.76, 37.62], 'Europe/Minsk': [53.9, 27.56], 'Europe/Riga': [56.95, 24.11],
  'Asia/Nicosia': [35.17, 33.36], 'Europe/Nicosia': [35.17, 33.36], 'Asia/Baku': [40.41, 49.87], 'Asia/Tbilisi': [41.72, 44.79],
  'Asia/Yerevan': [40.18, 44.51], 'Asia/Dubai': [25.2, 55.27], 'Asia/Riyadh': [24.71, 46.68], 'Asia/Tehran': [35.69, 51.39],
  'Asia/Baghdad': [33.31, 44.36], 'Asia/Beirut': [33.89, 35.5], 'Asia/Jerusalem': [31.77, 35.21], 'Asia/Tel_Aviv': [32.09, 34.78],
  'Asia/Amman': [31.95, 35.93], 'Asia/Damascus': [33.51, 36.28], 'Asia/Qatar': [25.29, 51.53], 'Asia/Kuwait': [29.38, 47.99],
  'Asia/Karachi': [24.86, 67.0], 'Asia/Tashkent': [41.3, 69.24], 'Asia/Almaty': [43.24, 76.89], 'Asia/Kolkata': [22.57, 88.36],
  'Asia/Calcutta': [22.57, 88.36], 'Asia/Kathmandu': [27.72, 85.32], 'Asia/Dhaka': [23.81, 90.41], 'Asia/Bangkok': [13.76, 100.5],
  'Asia/Jakarta': [-6.2, 106.85], 'Asia/Singapore': [1.35, 103.82], 'Asia/Kuala_Lumpur': [3.14, 101.69], 'Asia/Manila': [14.6, 120.98],
  'Asia/Ho_Chi_Minh': [10.82, 106.63], 'Asia/Hong_Kong': [22.32, 114.17], 'Asia/Shanghai': [31.23, 121.47], 'Asia/Taipei': [25.03, 121.57],
  'Asia/Seoul': [37.57, 126.98], 'Asia/Tokyo': [35.68, 139.69], 'Africa/Cairo': [30.04, 31.24], 'Africa/Casablanca': [33.57, -7.59],
  'Africa/Algiers': [36.75, 3.06], 'Africa/Tunis': [36.81, 10.18], 'Africa/Lagos': [6.52, 3.38], 'Africa/Nairobi': [-1.29, 36.82],
  'Africa/Johannesburg': [-26.2, 28.05], 'Africa/Addis_Ababa': [9.03, 38.74], 'America/New_York': [40.71, -74.01], 'America/Toronto': [43.65, -79.38],
  'America/Chicago': [41.88, -87.63], 'America/Denver': [39.74, -104.99], 'America/Phoenix': [33.45, -112.07], 'America/Los_Angeles': [34.05, -118.24],
  'America/Vancouver': [49.28, -123.12], 'America/Anchorage': [61.22, -149.9], 'America/Halifax': [44.65, -63.58], 'America/Mexico_City': [19.43, -99.13],
  'America/Bogota': [4.71, -74.07], 'America/Lima': [-12.05, -77.04], 'America/Caracas': [10.48, -66.9], 'America/Santiago': [-33.45, -70.67],
  'America/Sao_Paulo': [-23.55, -46.63], 'America/Argentina/Buenos_Aires': [-34.6, -58.38], 'America/Buenos_Aires': [-34.6, -58.38], 'America/Montevideo': [-34.9, -56.16],
  'Pacific/Honolulu': [21.31, -157.86], 'Australia/Sydney': [-33.87, 151.21], 'Australia/Melbourne': [-37.81, 144.96], 'Australia/Brisbane': [-27.47, 153.03],
  'Australia/Perth': [-31.95, 115.86], 'Australia/Adelaide': [-34.93, 138.6], 'Pacific/Auckland': [-36.85, 174.76],
};
// the southern half of the Americas (their zones don't say so)
const SOUTH_AMERICA = /Argentina|Sao_Paulo|Santiago|Lima|Montevideo|Asuncion|La_Paz|Cuiaba|Recife|Belem|Fortaleza|Bahia|Manaus|Punta_Arenas/;

// A place for a time zone (and the PC's offset from UTC, in minutes as
// Date#getTimezoneOffset gives it): its main city, else a latitude for its
// part of the world and the longitude its offset implies.
export function placeOf(zone = '', offsetMinutes = 0) {
  const known = ZONES[zone];
  if (known) return { lat: known[0], lon: known[1], known: true };
  const region = String(zone).split('/')[0];
  let lat = 40;
  if (region === 'Europe') lat = 48;
  else if (region === 'Asia') lat = 30;
  else if (region === 'Africa') lat = 5;
  else if (region === 'Australia') lat = -30;
  else if (region === 'Antarctica') lat = -70;
  else if (region === 'Indian') lat = -10;
  else if (region === 'Pacific') lat = -15;
  else if (region === 'America') lat = SOUTH_AMERICA.test(zone) ? -25 : 38;
  const lon = Math.max(-180, Math.min(180, -offsetMinutes / 4));
  return { lat, lon, known: false };
}

// This PC's place (from its time zone).
export function herePlace(date = new Date()) {
  let zone = '';
  try {
    zone = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    // (an old browser: the offset alone)
  }
  return placeOf(zone, date.getTimezoneOffset());
}

const RAD = Math.PI / 180;

// The sun at a moment, seen from a place: its elevation above the horizon
// and its azimuth (clockwise from north), in degrees. (NOAA's simplified
// formulas: within a minute or so of the sun's real times, which is plenty.)
export function sunAt(date, lat, lon) {
  const start = Date.UTC(date.getUTCFullYear(), 0, 1);
  const dayOfYear = Math.floor((date.getTime() - start) / 864e5) + 1;
  const hours = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
  const leap = (date.getUTCFullYear() % 4 === 0 && date.getUTCFullYear() % 100 !== 0) || date.getUTCFullYear() % 400 === 0;
  const g = ((2 * Math.PI) / (leap ? 366 : 365)) * (dayOfYear - 1 + (hours - 12) / 24);
  const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const eqTime = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const solarMinutes = hours * 60 + eqTime + 4 * lon;
  const hourAngle = (solarMinutes / 4 - 180) * RAD;
  const phi = lat * RAD;
  const cosZenith = Math.max(-1, Math.min(1, Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * Math.cos(decl) * Math.cos(hourAngle)));
  const zenith = Math.acos(cosZenith);
  const elevation = 90 - zenith / RAD;
  // from the south, westward; then from the north, clockwise
  const fromSouth = Math.atan2(Math.sin(hourAngle), Math.cos(hourAngle) * Math.sin(phi) - Math.tan(decl) * Math.cos(phi));
  let azimuth = (fromSouth / RAD + 180) % 360;
  if (azimuth < 0) azimuth += 360;
  return { elevation, azimuth };
}

// Today's sunrise and sunset at a place, as Dates (null on a polar day or night).
export function sunTimes(date, lat, lon) {
  const day = new Date(date);
  day.setHours(0, 0, 0, 0);
  let rise = null;
  let set = null;
  let prev = sunAt(day, lat, lon).elevation;
  for (let m = 5; m <= 24 * 60; m += 5) {
    const at = new Date(day.getTime() + m * 60_000);
    const el = sunAt(at, lat, lon).elevation;
    // (-0.83°: the sun's edge, with the air's bending)
    if (prev < -0.83 && el >= -0.83 && !rise) rise = at;
    if (prev >= -0.83 && el < -0.83 && rise && !set) set = at;
    prev = el;
  }
  return { rise, set };
}

// The sun as a direction in the headquarters' world (x east, y up, z south:
// the floor plan's north wall is at z = 0).
export function sunDirection(elevation, azimuth) {
  const el = elevation * RAD;
  const az = azimuth * RAD;
  return { x: Math.sin(az) * Math.cos(el), y: Math.sin(el), z: -Math.cos(az) * Math.cos(el) };
}
