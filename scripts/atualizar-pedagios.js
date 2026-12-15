// Baixa os pedágios do Brasil no OpenStreetMap e grava docs/dados/pedagios.json.
// Uso: npm run pedagios            (baixa de novo)
//      npm run pedagios -- arq.json (usa um arquivo já baixado)
import { readFile, writeFile } from 'node:fs/promises';
import { precoCarro } from '../docs/js/pedagios.js';

const CONSULTA = `[out:json][timeout:170];
area["ISO3166-1"="BR"][admin_level=2]->.b;
(node[barrier=toll_booth](area.b);node[highway=toll_gantry](area.b););
out;`;

async function baixar() {
  const r = await fetch('https://overpass-api.de/api/interpreter', {
    method: 'POST',
    headers: { 'User-Agent': 'planejador-de-viagem-script/1.0', Accept: 'application/json' },
    body: new URLSearchParams({ data: CONSULTA }),
    signal: AbortSignal.timeout(180000),
  });
  if (!r.ok) throw new Error(`O OpenStreetMap respondeu ${r.status}. Tente de novo em alguns minutos.`);
  return r.json();
}

const arquivo = process.argv[2];
const dados = arquivo ? JSON.parse(await readFile(arquivo, 'utf8')) : await baixar();
if (!dados.elements?.length) throw new Error('A resposta veio vazia. O arquivo atual foi mantido.');

// Pórtico eletrônico sem preço costuma ser só de leitura: contar como pedágio inflaria o custo.
const cobram = dados.elements.filter(({ tags }) => tags.barrier === 'toll_booth' || precoCarro(tags.charge) !== null);

const pedagios = cobram.map(({ lat, lon, tags }) => {
  const rumo = Number(tags.direction);
  return [
    Number(lat.toFixed(5)),
    Number(lon.toFixed(5)),
    (tags.name || tags.note || tags.operator || 'Pedágio').slice(0, 60),
    precoCarro(tags.charge),
    tags.direction && Number.isFinite(rumo) ? rumo : null,
  ];
});
const atualizadoEm = (dados.osm3s?.timestamp_osm_base || new Date().toISOString()).slice(0, 10);
await writeFile('docs/dados/pedagios.json', JSON.stringify({ fonte: 'OpenStreetMap (ODbL)', atualizadoEm, pedagios }));
console.log(`${pedagios.length} pedágios, ${pedagios.filter((p) => p[3] !== null).length} com preço (${atualizadoEm}).`);
