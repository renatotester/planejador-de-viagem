// Serviços públicos e gratuitos: Photon (endereços e locais) e OSRM (rotas).
import { criarPerfil, pontoMaisProximo } from './geo.js';

const PHOTON = 'https://photon.komoot.io';
const OSRM = 'https://router.project-osrm.org/route/v1/driving';

export class ErroDeServico extends Error {}

async function pedir(url, falha, sinal) {
  const limite = AbortSignal.timeout(25000);
  let r;
  try {
    r = await fetch(url, { signal: sinal ? AbortSignal.any([sinal, limite]) : limite });
  } catch (e) {
    if (sinal?.aborted) throw e;
    throw new ErroDeServico(falha);
  }
  // O OSRM responde 400 com um código quando não existe caminho.
  const corpo = await r.json().catch(() => null);
  if (!corpo || (!r.ok && !corpo.code)) throw new ErroDeServico(falha);
  return corpo;
}

export async function buscarEnderecos(texto, sinal) {
  const q = new URLSearchParams({ q: texto, limit: '12', bbox: '-74,-34,-34,6' });
  const j = await pedir(`${PHOTON}/api/?${q}`, 'A busca de endereços não respondeu. Tente de novo.', sinal);
  const vistos = new Set();
  return j.features
    .filter((f) => f.properties.countrycode === 'BR')
    // Um estado não serve de origem: o ponto dele cai no meio do mapa.
    .filter((f) => !['state', 'country'].includes(f.properties.osm_value) && f.properties.osm_key !== 'boundary')
    .map((f) => {
      const p = f.properties;
      const nome = p.name || [p.street, p.housenumber].filter(Boolean).join(', ');
      const resto = [p.name && p.street, p.city !== nome && p.city, p.state].filter(Boolean);
      const [lon, lat] = f.geometry.coordinates;
      return { nome, detalhe: [...new Set(resto)].join(', '), lat, lon };
    })
    .filter((l) => {
      const chave = `${l.nome}|${l.detalhe}`;
      if (!l.nome || vistos.has(chave)) return false;
      vistos.add(chave);
      return true;
    })
    .slice(0, 6);
}

export async function buscarRota(origem, destino) {
  const pontos = [origem, destino].map((p) => `${p.lon},${p.lat}`).join(';');
  const j = await pedir(
    `${OSRM}/${pontos}?overview=full&geometries=geojson&annotations=duration,distance`,
    'O serviço de rotas não respondeu. Espere um minuto e tente de novo.',
  );
  const rota = j.routes?.[0];
  if (j.code !== 'Ok' || !rota) {
    throw new ErroDeServico('Não existe caminho de carro entre esses dois lugares.');
  }
  const { distance, duration } = rota.legs[0].annotation;
  return criarPerfil(rota.geometry.coordinates.map(([lon, lat]) => [lat, lon]), distance, duration);
}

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
