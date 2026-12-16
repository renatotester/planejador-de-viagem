// Atualiza os dados do mundo usados pelo site:
//   docs/dados/pedagios/    pedágios do OpenStreetMap, em blocos de 5 graus
//   docs/dados/cidades.json  cidades grandes, com o nome em português
//   docs/dados/paises.json  moeda e preço médio da gasolina de cada país
// Uso: npm run dados
//      npm run dados -- pedagios.json cidades.json   (usa arquivos já baixados)
// Se uma fonte falhar, os arquivos atuais são mantidos.
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { iso1A2Code } from '@rapideditor/country-coder';
import * as pacoteMoedas from 'country-to-currency';
import { APELIDOS } from './apelidos.js';
import { simples } from '../docs/js/cidades.js';
import { precoCarro } from '../docs/js/pedagios.js';

const moedas = { ...(pacoteMoedas.default?.default ?? pacoteMoedas.default) };
moedas.BG = 'EUR'; // a Bulgária adotou o euro em janeiro de 2026

const AGENTE = { 'User-Agent': 'planejador-de-viagem-script/2.0', Accept: 'application/json' };
const OVERPASS = 'https://overpass-api.de/api/interpreter';
const CONSULTA_CIDADES = '[out:json][timeout:280];(node[place~"^(city|town)$"][~"^name:pt"~"."];node[place=city][population];);out;';
const CONSULTA = '[out:json][timeout:280];(node[barrier=toll_booth];node[highway=toll_gantry];);out;';
const MOEDAS = new Set(Object.values(moedas));
const PASTA = 'docs/dados/pedagios';
const LITROS = { gallon: 3.785412, liter: 1 };

async function baixar(url, opcoes = {}) {
  for (let tentativa = 1; ; tentativa++) {
    try {
      const r = await fetch(url, { headers: AGENTE, signal: AbortSignal.timeout(300000), ...opcoes });
      if (!r.ok) throw new Error(`respondeu ${r.status}`);
      return await r.json();
    } catch (e) {
      if (tentativa === 5) throw e;
      await new Promise((ok) => { setTimeout(ok, 30000 * tentativa); });
    }
  }
}

function lerPreco(tags, moedaLocal) {
  const doCarro = tags['charge:motorcar'];
  const preco = precoCarro(doCarro ? `${doCarro}/motorcar` : tags.charge, moedaLocal);
  return preco && MOEDAS.has(preco[1]) ? preco : null;
}

async function pedagios(arquivo) {
  const dados = arquivo ? JSON.parse(await readFile(arquivo, 'utf8'))
    : await baixar(OVERPASS, { method: 'POST', body: new URLSearchParams({ data: CONSULTA }) });
  if (!(dados.elements?.length > 30000)) throw new Error('resposta incompleta');
  const blocos = {};
  let total = 0;
  let comPreco = 0;
  for (const { lat, lon, tags } of dados.elements) {
    const preco = lerPreco(tags, moedas[iso1A2Code([lon, lat])]);
    // Pórtico eletrônico sem preço costuma ser só de leitura: não conta como praça.
    if (tags.barrier !== 'toll_booth' && !preco) continue;
    const rumo = tags.direction ? Number(tags.direction) : NaN;
    const item = [
      Number(lat.toFixed(5)),
      Number(lon.toFixed(5)),
      (tags.name || (tags.charge?.includes('BRL') && tags.note) || tags.operator || '').slice(0, 60),
      preco?.[0] ?? null,
      Number.isFinite(rumo) ? rumo : null,
    ];
    if (preco) item.push(preco[1]);
    (blocos[`${Math.floor(lat / 5) * 5}_${Math.floor(lon / 5) * 5}`] ??= []).push(item);
    total += 1;
    if (preco) comPreco += 1;
  }
  await rm(PASTA, { recursive: true, force: true });
  await mkdir(PASTA, { recursive: true });
  for (const [nome, itens] of Object.entries(blocos)) await writeFile(`${PASTA}/${nome}.json`, JSON.stringify(itens));
  const atualizadoEm = (dados.osm3s?.timestamp_osm_base || new Date().toISOString()).slice(0, 10);
  await writeFile(`${PASTA}/indice.json`, JSON.stringify({
    fonte: 'OpenStreetMap (ODbL)', atualizadoEm, total, comPreco, blocos: Object.keys(blocos).sort(),
  }));
  return `${total} pedágios, ${comPreco} com preço`;
}

async function cidades(arquivo) {
  const dados = arquivo ? JSON.parse(await readFile(arquivo, 'utf8'))
    : await baixar(OVERPASS, { method: 'POST', body: new URLSearchParams({ data: CONSULTA_CIDADES }) });
  const lista = [];
  for (const { lat, lon, tags } of dados.elements ?? []) {
    const habitantes = Number((tags.population ?? '').replace(/\D/g, '')) || 0;
    const emPortugues = Object.entries(tags).filter(([k]) => /^(name|alt_name):pt/.test(k)).flatMap(([, v]) => v.split(';'));
    if (habitantes < (emPortugues.length ? 20000 : 150000)) continue;
    const pais = iso1A2Code([lon, lat]);
    // O último nome é o original, em letras latinas: é ele que aparece ao lado do nome em português.
    const original = /\p{Script=Latin}/u.test(tags.name ?? '') ? tags.name : tags['name:en'] ?? tags['int_name'];
    if (!pais || !original) continue;
    const apelidos = APELIDOS.find((a) => a.pais === pais && [tags.name, tags['name:en']].includes(a.nome))?.apelidos ?? [];
    const bonitos = apelidos.map((a) => a.replace(/(^| )(?!d[aeo] )\p{L}/gu, (l) => l.toUpperCase()));
    const nomes = new Map();
    for (const n of [...emPortugues, tags['name:en'], ...bonitos, original]) {
      if (n && !nomes.has(simples(n))) nomes.set(simples(n), n.trim());
    }
    nomes.delete(simples(original));
    lista.push([[...nomes.values(), original], Number(lat.toFixed(4)), Number(lon.toFixed(4)), pais, habitantes]);
  }
  if (lista.length < 2000) throw new Error('resposta incompleta');
  await writeFile('docs/dados/cidades.json', JSON.stringify({ fonte: 'OpenStreetMap (ODbL)', cidades: lista }));
  return `${lista.length} cidades`;
}

async function precos() {
  const { data, meta } = await baixar('https://openvan.camp/api/fuel/prices?source=parada-certa');
  const { rates } = await baixar('https://open.er-api.com/v6/latest/USD');
  const paises = Object.fromEntries(Object.entries(moedas).map(([p, moeda]) => [p, { moeda, litro: null }]));
  let comPreco = 0;
  for (const [p, d] of Object.entries(data)) {
    const litros = LITROS[d.units?.gasoline];
    const cotacao = rates[d.currencies?.gasoline];
    if (!paises[p] || !d.prices?.gasoline || !litros || !cotacao || !rates[paises[p].moeda]) continue;
    const dolares = d.prices.gasoline / litros / cotacao;
    // Fora desta faixa é erro de unidade ou de moeda na fonte.
    if (dolares < 0.01 || dolares > 5) {
      console.warn(`Preço descartado: ${p} ${d.prices.gasoline} ${d.currencies.gasoline}`);
      continue;
    }
    paises[p].litro = Number((dolares * rates[paises[p].moeda]).toPrecision(3));
    comPreco += 1;
  }
  if (comPreco < 100) throw new Error('resposta incompleta');
  await writeFile('docs/dados/paises.json', JSON.stringify({
    fonte: 'OpenVan.camp (CC BY 4.0)', atualizadoEm: meta.updated_at.slice(0, 10), paises,
  }));
  return `${comPreco} países com preço da gasolina`;
}

for (const [nome, tarefa] of [['Pedágios', () => pedagios(process.argv[2])], ['Cidades', () => cidades(process.argv[3])], ['Preços', precos]]) {
  try {
    console.log(`${nome}: ${await tarefa()}.`);
  } catch (e) {
    console.warn(`${nome}: a fonte falhou (${e.message}). Os dados atuais foram mantidos.`);
  }
}
