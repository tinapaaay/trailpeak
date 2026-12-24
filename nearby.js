// Pick-ups near you (TP-038). The visitor's location never leaves this page: it's used once to work
// out straight-line distances here, then dropped. It's never sent, saved, logged or put in a link.
//
// Meeting points and areas are approximate, hand-entered positions (latitude, longitude), good to
// about a kilometer. A pick-up that isn't on the list gets no distance: we never guess one.
const NEAR_PLACES = {
  "Cubao": [14.6197, 121.0511], "Greenfield": [14.5786, 121.0510], "MOA": [14.5352, 120.9830], "Mall of Asia": [14.5352, 120.9830],
  "Alabang": [14.4230, 121.0460], "Ortigas": [14.5869, 121.0614], "Megamall": [14.5849, 121.0565], "Centris": [14.6437, 121.0377],
  "Balintawak": [14.6574, 121.0040], "Monumento": [14.6542, 120.9839], "Trinoma": [14.6534, 121.0334], "SM North": [14.6566, 121.0297],
  "SM Fairview": [14.7340, 121.0570], "Batangas Port": [13.7560, 121.0430],
};
const NEAR_AREAS = {
  "Antipolo": [14.5865, 121.1753], "Bacoor": [14.4590, 120.9390], "Batangas City": [13.7565, 121.0583], "Calamba": [14.2117, 121.1653],
  "Caloocan": [14.6488, 120.9830], "Dasmariñas": [14.3294, 120.9367], "Las Piñas": [14.4497, 120.9826], "Makati": [14.5547, 121.0244],
  "Malabon": [14.6625, 120.9567], "Malolos": [14.8433, 120.8114], "Mandaluyong": [14.5794, 121.0359], "Manila": [14.5995, 120.9842],
  "Marikina": [14.6331, 121.0987], "Muntinlupa": [14.4081, 121.0415], "Navotas": [14.6667, 120.9417], "Parañaque": [14.4793, 121.0198],
  "Pasay": [14.5378, 121.0014], "Pasig": [14.5764, 121.0851], "Pateros": [14.5446, 121.0685], "Quezon City": [14.6460, 121.0497],
  "San Jose del Monte": [14.8139, 121.0453], "San Juan": [14.6019, 121.0355], "Santa Rosa": [14.3122, 121.1114], "Taguig": [14.5509, 121.0503],
  "Valenzuela": [14.7000, 120.9830],
};
// Straight-line distance over the Earth's surface (the haversine formula), in kilometers.
function kmBetween([lat1, lon1], [lat2, lon2]) {
  const rad = d => d * Math.PI / 180;
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(a)));
}
// Where a pick-up is: a known meeting point named in it, else null. Marikina is both an area and a
// usual pick-up; other area names are too wide to stand for one meeting point.
const placeAt = (name, matches) => {
  const known = { ...NEAR_PLACES, "Marikina": NEAR_AREAS.Marikina };
  const hit = Object.keys(known).sort((a, b) => b.length - a.length).find(k => matches(name, k));
  return hit ? known[hit] : null;
};
// Nearest first; places we can't locate are listed apart, by name.
function nearestPickups(from, names, matches) {
  const near = [], unknown = [];
  for (const name of names) { const at = placeAt(name, matches); if (at) near.push({ name, km: kmBetween(from, at) }); else unknown.push(name); }
  return { near: near.sort((a, b) => a.km - b.km), unknown };
}
const kmText = km => km < 1 ? "less than 1 km" : `about ${Math.round(km)} km`;
