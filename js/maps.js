// Tudo o que fala com o Google Maps fica aqui.
// Cuidados com custo:
//  - o mapa só carrega uma vez por abertura do app;
//  - busca de restaurantes por perto só quando a pessoa aperta o botão;
//  - a nota do Google (faixa mais cara) só é pedida ao abrir um restaurante.

let libsPromise = null;
let authFailed = false;
const authListeners = [];

window.gm_authFailure = () => {
  authFailed = true;
  authListeners.forEach(fn => fn());
};
export const onAuthFailure = fn => authListeners.push(fn);
export const hasAuthFailed = () => authFailed;

// Carregador oficial do Google ("dynamic library import").
function installLoader(key) {
  /* eslint-disable */
  (g=>{var h,a,k,p="The Google Maps JavaScript API",c="google",l="importLibrary",q="__ib__",m=document,b=window;b=b[c]||(b[c]={});var d=b.maps||(b.maps={}),r=new Set,e=new URLSearchParams,u=()=>h||(h=new Promise(async(f,n)=>{await (a=m.createElement("script"));e.set("libraries",[...r]+"");for(k in g)e.set(k.replace(/[A-Z]/g,t=>"_"+t[0].toLowerCase()),g[k]);e.set("callback",c+".maps."+q);a.src=`https://maps.${c}apis.com/maps/api/js?`+e;d[q]=f;a.onerror=()=>h=n(Error(p+" could not load."));a.nonce=m.querySelector("script[nonce]")?.nonce||"";m.head.append(a)}));d[l]?console.warn(p+" only loads once. Ignoring:",g):d[l]=(f,...n)=>r.add(f)&&u().then(()=>d[l](f,...n))})({ key, v: "weekly", language: "pt-BR", region: "BR" });
  /* eslint-enable */
}

export function load(key) {
  if (libsPromise) return libsPromise;
  installLoader(key);
  libsPromise = Promise.all([
    google.maps.importLibrary('maps'),
    google.maps.importLibrary('marker'),
    google.maps.importLibrary('places'),
  ]).then(([maps, marker, places]) => ({ maps, marker, places }));
  libsPromise.catch(() => { libsPromise = null; });
  return libsPromise;
}

const FOOD_TYPES = ['restaurant', 'cafe', 'bar', 'bakery', 'meal_takeaway'];

export function newSessionToken() {
  return new google.maps.places.AutocompleteSessionToken();
}

// Sugestões enquanto digita o nome do restaurante.
export async function suggest(input, sessionToken, near) {
  const { places } = await libsPromise;
  const request = { input, sessionToken, includedPrimaryTypes: FOOD_TYPES, language: 'pt-BR' };
  if (near) request.locationBias = { center: near, radius: 20000 };
  const { suggestions } = await places.AutocompleteSuggestion.fetchAutocompleteSuggestions(request);
  return suggestions
    .filter(s => s.placePrediction)
    .map(s => ({
      placeId: s.placePrediction.placeId,
      main: s.placePrediction.mainText?.toString() ?? s.placePrediction.text.toString(),
      secondary: s.placePrediction.secondaryText?.toString() ?? '',
    }));
}

// Dados básicos do lugar (nome, endereço, posição). Faixa barata.
export async function placeBasics(placeId) {
  const { places } = await libsPromise;
  const place = new places.Place({ id: placeId });
  await place.fetchFields({ fields: ['displayName', 'formattedAddress', 'location'] });
  return {
    placeId,
    name: place.displayName ?? 'Sem nome',
    address: place.formattedAddress ?? '',
    lat: place.location?.lat() ?? null,
    lng: place.location?.lng() ?? null,
  };
}

// Nota do Google, buscada na hora. Nunca guardar no app.
export async function placeRating(placeId) {
  const { places } = await libsPromise;
  const place = new places.Place({ id: placeId });
  await place.fetchFields({ fields: ['rating', 'userRatingCount', 'googleMapsURI'] });
  return { rating: place.rating ?? null, count: place.userRatingCount ?? 0, url: place.googleMapsURI ?? null };
}

// Restaurantes perto do centro do mapa. Só quando a pessoa pede.
export async function nearby(center, radius) {
  const { places } = await libsPromise;
  const { places: found } = await places.Place.searchNearby({
    fields: ['id', 'displayName', 'location'],
    locationRestriction: { center, radius },
    includedPrimaryTypes: ['restaurant'],
    maxResultCount: 20,
    language: 'pt-BR',
  });
  return found.map(p => ({
    placeId: p.id,
    name: p.displayName ?? 'Sem nome',
    lat: p.location.lat(),
    lng: p.location.lng(),
  }));
}

// Distância em metros entre dois pontos (para saber o tamanho da área visível).
export function distance(a, b) {
  const R = 6371000, rad = x => x * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
