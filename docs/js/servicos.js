// Serviços públicos e gratuitos: Photon (endereços e locais), Valhalla e OSRM (rotas).
import { criarPerfil, distanciaKm, pontoMaisProximo } from './geo.js';
import { cidadesComNome, simples } from './cidades.js';
import { nomeDoPais, separarPais } from './paises.js';

const PHOTON = 'https://photon.komoot.io';
const VALHALLA = 'https://valhalla1.openstreetmap.de/route';
const OSRM = 'https://router.project-osrm.org/route/v1/driving';
const CAMBIO = 'https://open.er-api.com/v6/latest';

export class ErroDeServico extends Error {}

async function pedir(url, falha, sinal, limiteMs = 25000) {
  // AbortSignal.any e .timeout não existem em celulares mais antigos.
  const controle = new AbortController();
  const parar = () => controle.abort();
  const relogio = setTimeout(parar, limiteMs);
  sinal?.addEventListener('abort', parar);
  try {
    const r = await fetch(url, { signal: controle.signal });
    // O OSRM responde 400 com um código quando não existe caminho.
    const corpo = await r.json();
    if (!corpo || (!r.ok && !corpo.code)) throw new Error(r.status);
    return corpo;
  } catch {
    throw new ErroDeServico(falha);
  } finally {
    clearTimeout(relogio);
    sinal?.removeEventListener('abort', parar);
  }
}

/* ---------- Endereços ---------- */
const CIDADE = new Set(['city', 'town', 'municipality', 'village', 'province']);
const PARADA_DE_TRANSPORTE = new Set(['stop', 'halt', 'tram_stop', 'bus_stop', 'platform', 'motorway_junction']);
const OUTRA_ESCRITA = /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u;
// Sem origem escolhida, a busca prefere lugares do país da pessoa.
const CENTRO = { BR: [-19, -47], PT: [39.6, -8.2] };

const temOutraEscrita = (f) => OUTRA_ESCRITA.test(f.properties.name ?? '');
const idDe = ({ properties: p }) => `${p.osm_type}${p.osm_id}`;

function serve({ properties: p }) {
  if (!p.countrycode || ['state', 'country', 'county'].includes(p.type)) return false;
  // Um estado não serve de origem: o ponto dele cai no meio do mapa.
  if (['state', 'country'].includes(p.osm_value) || PARADA_DE_TRANSPORTE.has(p.osm_value)) return false;
  return p.osm_key !== 'boundary' || p.type === 'city';
}

let cidades;
function carregarCidades() {
  cidades ??= fetch('dados/cidades.json').then((r) => r.json()).then((j) => j.cidades)
    .catch(() => { cidades = undefined; return []; });
  return cidades;
}

/** Procura no mundo todo. Aceita "Londres", "Paris, França" e nomes em outros alfabetos. */
export async function buscarEnderecos(texto, sinal, { perto = null, pais = null } = {}) {
  const falha = 'A busca de endereços não respondeu. Tente de novo.';
  const { lugar, filtro } = separarPais(texto);
  const centro = perto ?? CENTRO[pais];
  const extra = filtro ? { countrycode: filtro }
    : centro ? { lat: centro[0], lon: centro[1], zoom: '5', location_bias_scale: '0.5' } : {};
  const buscar = async (q, opcoes) => {
    const busca = new URLSearchParams({ q, limit: '20', ...opcoes });
    return (await pedir(`${PHOTON}/api/?${busca}`, falha, sinal)).features;
  };

  let [achados, grandes] = await Promise.all([buscar(lugar, extra), carregarCidades()]);
  grandes = cidadesComNome(lugar, grandes, filtro);

  // 東京 e القاهرة: pede os mesmos lugares com o nome em letras latinas.
  if (achados.some(temOutraEscrita)) {
    const latinos = await buscar(lugar, { ...extra, lang: 'en' }).catch(() => []);
    const porId = new Map(latinos.map((f) => [idDe(f), f]));
    achados = achados.map((f) => (temOutraEscrita(f) ? porId.get(idDe(f)) ?? f : f));
  }

  // Cidade com o nome digitado vem antes de loja, rua ou bairro.
  const q = simples(lugar);
  const principal = ({ properties: p }) => p.osm_key === 'place' && CIDADE.has(p.osm_value)
    && p.type === 'city' && simples(p.name ?? '').startsWith(q);
  achados = achados.filter((f) => serve(f) && (!filtro || f.properties.countrycode === filtro));
  achados = [...achados.filter(principal), ...achados.filter((f) => !principal(f))];

  const lugares = achados.map((f) => {
    const p = f.properties;
    const nome = p.name || [p.street, p.housenumber].filter(Boolean).join(', ');
    const resto = [p.name && p.street, p.city !== nome && p.city, p.state, nomeDoPais(p.countrycode)].filter(Boolean);
    const [lon, lat] = f.geometry.coordinates;
    return { nome, detalhe: [...new Set(resto)].join(', '), lat, lon, pais: p.countrycode };
  });
  // Cidade grande vem primeiro. Se a busca também a achou, vale o resultado dela, que traz o estado.
  const primeiros = grandes.slice(0, 3).map((c) => {
    const igual = achados.findIndex((f, i) => principal(f) && distanciaKm([lugares[i].lat, lugares[i].lon], [c.lat, c.lon]) < 20);
    if (igual >= 0 && simples(lugares[igual].nome) === q) return lugares[igual];
    const detalhe = [simples(c.original) !== q && c.original, nomeDoPais(c.pais)].filter(Boolean).join(', ');
    return { nome: c.nome, detalhe, lat: c.lat, lon: c.lon, pais: c.pais };
  });
  const vistos = new Set();
  return [...primeiros, ...lugares].filter((l) => {
    const chave = `${l.nome}|${l.detalhe}`;
    if (!l.nome || vistos.has(chave)) return false;
    vistos.add(chave);
    return true;
  }).slice(0, 6);
}

/* ---------- Rotas ---------- */
const SEM_CAMINHO = 'Não existe caminho de carro entre esses dois lugares.';
const inverter = (pontos) => pontos.map(([lon, lat]) => [lat, lon]);

/** Países atravessados e quantos km com pedágio em cada um, na ordem da viagem. */
export function lerTrechos(perna, km) {
  const cruzamentos = perna.steps.flatMap((p) => p.intersections).filter((i) => i.geometry_index !== undefined);
  const trechos = [];
  cruzamentos.forEach((c, i) => {
    const pais = perna.admins?.[c.admin_index]?.iso_3166_1;
    const de = km[c.geometry_index];
    const ate = km[cruzamentos[i + 1]?.geometry_index ?? km.length - 1];
    if (!pais || !(ate >= de)) return;
    let t = trechos.at(-1);
    if (t?.pais !== pais) {
      t = { pais, de, ate, kmPedagio: 0 };
      trechos.push(t);
    }
    t.ate = ate;
    if (c.classes?.includes('toll')) t.kmPedagio += ate - de;
  });
  return trechos;
}

// O Valhalla diz por quais países a rota passa e onde há pedágio.
async function rotaValhalla(origem, destino) {
  const json = JSON.stringify({
    locations: [origem, destino].map(({ lat, lon }) => ({ lat, lon })),
    costing: 'auto',
    format: 'osrm',
    shape_format: 'geojson',
    units: 'kilometers',
    filters: { attributes: ['shape_attributes.time', 'shape_attributes.length'], action: 'include' },
  });
  const j = await pedir(`${VALHALLA}?${new URLSearchParams({ json })}`, 'sem rota', null, 20000);
  const rota = j.routes?.[0];
  const perna = rota?.legs[0];
  const { distance, duration } = perna?.annotation ?? {};
  const pontos = rota?.geometry.coordinates;
  if (!distance?.length || distance.length !== pontos.length - 1) throw new ErroDeServico('sem rota');
  const perfil = criarPerfil(inverter(pontos), distance, duration);
  const trechos = lerTrechos(perna, perfil.km);
  return {
    perfil,
    trechos,
    paises: [...new Set(trechos.map((t) => t.pais))],
    balsa: perna.steps.some((p) => p.mode === 'ferry'),
  };
}

// O OSRM aceita viagens mais longas e serve de reserva, mas não informa pedágios.
async function rotaOsrm(origem, destino) {
  const pontos = [origem, destino].map((p) => `${p.lon},${p.lat}`).join(';');
  const j = await pedir(
    `${OSRM}/${pontos}?overview=full&geometries=geojson&annotations=duration,distance&steps=true`,
    'O serviço de rotas não respondeu. Espere um minuto e tente de novo.',
    null,
    40000,
  );
  const rota = j.routes?.[0];
  if (j.code !== 'Ok' || !rota) {
    throw new ErroDeServico(SEM_CAMINHO);
  }
  const { distance, duration } = rota.legs[0].annotation;
  return {
    perfil: criarPerfil(inverter(rota.geometry.coordinates), distance, duration),
    trechos: null,
    paises: [...new Set([origem.pais, destino.pais])],
    balsa: Boolean(rota.legs[0].steps?.some((p) => p.mode === 'ferry')),
  };
}

// Os serviços levam o ponto até a estrada mais próxima, mesmo do outro lado do oceano:
// Lisboa a Nova York virava uma viagem de 42 km dentro de Portugal.
const LONGE_DA_ESTRADA_KM = 50;
function chegaLa({ perfil }, origem, destino) {
  return distanciaKm(perfil.pontos[0], [origem.lat, origem.lon]) < LONGE_DA_ESTRADA_KM
    && distanciaKm(perfil.pontos.at(-1), [destino.lat, destino.lon]) < LONGE_DA_ESTRADA_KM;
}

export async function buscarRota(origem, destino) {
  const rota = await rotaValhalla(origem, destino).catch(() => null);
  if (rota && chegaLa(rota, origem, destino)) return rota;
  const reserva = await rotaOsrm(origem, destino);
  if (!chegaLa(reserva, origem, destino)) throw new ErroDeServico(SEM_CAMINHO);
  return reserva;
}

/** Quanto vale cada moeda em relação à moeda da viagem. Sem resposta, devolve null. */
export async function buscarCambio(moeda) {
  const j = await pedir(`${CAMBIO}/${moeda}`, 'sem câmbio', null, 10000).catch(() => null);
  return j?.rates ?? null;
}

/* ---------- Locais perto da rota ---------- */
const CATEGORIAS = {
  posto: ['fuel'],
  comida: ['restaurant', 'fast_food'],
  cafe: ['cafe', 'fast_food', 'restaurant'],
};
const ROTULOS = { fuel: 'Posto', restaurant: 'Restaurante', fast_food: 'Lanchonete', cafe: 'Café' };

const esperar = (ms) => new Promise((ok) => { setTimeout(ok, ms); });

// O serviço é gratuito e recusa muitos pedidos juntos: um por vez, com uma nova tentativa.
let fila = Promise.resolve();
function pedirNaFila(url, falha) {
  const pedido = fila.then(async () => {
    try {
      return await pedir(url, falha);
    } catch {
      await esperar(1500);
      return pedir(url, falha);
    }
  });
  fila = pedido.catch(() => {});
  return pedido;
}

/** Até 3 locais perto de um ponto da rota, do mais perto da estrada ao mais longe. */
export async function buscarLocais(perfil, [lat, lon], categoria) {
  for (const raio of [6, 20]) {
    const q = new URLSearchParams({ lat, lon, radius: raio, limit: '30' });
    CATEGORIAS[categoria].forEach((c) => q.append('osm_tag', `amenity:${c}`));
    const j = await pedirNaFila(`${PHOTON}/reverse?${q}`, 'A busca de locais não respondeu.');
    const nomes = new Set();
    const locais = j.features
      .filter((f) => f.properties.name)
      .map((f) => {
        const [lo, la] = f.geometry.coordinates;
        const { distancia, km } = pontoMaisProximo(perfil, [la, lo]);
        return {
          nome: f.properties.name,
          tipo: ROTULOS[f.properties.osm_value] ?? 'Local',
          cidade: f.properties.city ?? '',
          lat: la,
          lon: lo,
          desvioKm: distancia,
          km,
        };
      })
      .sort((a, b) => a.desvioKm - b.desvioKm)
      .filter((l) => !nomes.has(l.nome) && nomes.add(l.nome))
      .slice(0, 3);
    if (locais.length) return locais;
  }
  return [];
}
