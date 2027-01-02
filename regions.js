// Region shortcuts on Home (TP-037). Organizers type "Town, Province", so the province names the region.
// A place we don't recognize gets no region: the trip still shows in every other search, and we never guess.
// Official regions, north to south, with the provinces as people write them (lowercase, no punctuation).
const REGIONS = {
  "Ilocos": "ilocos norte,ilocos sur,la union,pangasinan",
  "Cordillera": "abra,apayao,benguet,ifugao,kalinga,mountain province,mt province,baguio,baguio city",
  "Cagayan Valley": "batanes,cagayan,isabela,nueva vizcaya,quirino",
  "Central Luzon": "aurora,bataan,bulacan,nueva ecija,pampanga,tarlac,zambales",
  "Metro Manila": "metro manila,ncr",
  "Calabarzon": "batangas,cavite,laguna,quezon,rizal",
  "Mimaropa": "marinduque,occidental mindoro,oriental mindoro,mindoro occidental,mindoro oriental,mindoro,palawan,romblon",
  "Bicol": "albay,camarines norte,camarines sur,catanduanes,masbate,sorsogon",
  "Western Visayas": "aklan,antique,capiz,guimaras,iloilo",
  "Negros Island": "negros occidental,negros oriental,negros,siquijor",
  "Central Visayas": "bohol,cebu",
  "Eastern Visayas": "biliran,eastern samar,leyte,northern samar,samar,western samar,southern leyte",
  "Zamboanga Peninsula": "zamboanga del norte,zamboanga del sur,zamboanga sibugay,zamboanga city,sulu",
  "Northern Mindanao": "bukidnon,camiguin,lanao del norte,misamis occidental,misamis oriental",
  "Davao": "davao de oro,compostela valley,davao del norte,davao del sur,davao occidental,davao oriental,davao city",
  "Soccsksargen": "cotabato,north cotabato,sarangani,south cotabato,sultan kudarat",
  "Caraga": "agusan del norte,agusan del sur,dinagat islands,surigao del norte,surigao del sur",
  "Bangsamoro": "basilan,lanao del sur,maguindanao,maguindanao del norte,maguindanao del sur,tawi tawi",
};
const PROVINCE_REGION = new Map(Object.entries(REGIONS).flatMap(([region, names]) => names.split(",").map(n => [n, region])));
// "Kabayan, Benguet" -> ["Cordillera"]. Only the last part counts, because towns share names with provinces
// (Rizal, Laguna). A mountain on a border can name several: "Kabayan, Benguet / Ifugao / Nueva Vizcaya".
function regionsOf(place) {
  const plain = s => s.toLowerCase().replace(/[^\p{L}]+/gu, " ").trim();
  const parts = String(place ?? "").split(",").filter(p => plain(p));
  if (/^(the )?philippines$/.test(plain(parts.at(-1) ?? ""))) parts.pop();
  const found = (parts.at(-1) ?? "").split(/\/|&|\band\b|[–—]| - /i).map(p => PROVINCE_REGION.get(plain(p)) ?? PROVINCE_REGION.get(plain(p).replace(/^province of | province$/g, "")));
  return [...new Set(found.filter(Boolean))];
}
// Every region a trip goes to: its own place and the other mountains' on a twin hike (TP-045).
const tripRegions = t => [...new Set([t.place, ...(t.peaks ?? []).map(p => p.place)].flatMap(regionsOf))];
