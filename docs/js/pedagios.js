import { pontoMaisProximo, diferencaRumo } from './geo.js';

/**
 * Lê o preço para carro no formato do OpenStreetMap, por exemplo
 * "4.20BRL/motorcar;0.00BRL/motorcycle". Se houver mais de um preço
 * (dia útil e fim de semana), fica com o maior, para não subestimar.
 */
export function precoCarro(charge) {
  if (!charge) return null;
  const partes = charge.split(';');
  const doCarro = partes.filter((p) => /motorcar/.test(p));
  const usar = doCarro.length ? doCarro : partes.filter((p) => !p.includes('/'));
  const valores = usar
    .map((p) => p.match(/(\d+(?:[.,]\d+)?)\s*(?:BRL|R\$)|(?:BRL|R\$)\s*(\d+(?:[.,]\d+)?)/))
    .filter(Boolean)
    .map((m) => Number((m[1] ?? m[2]).replace(',', '.')));
  return valores.length ? Math.max(...valores) : null;
}

const PERTO_KM = 0.04;
const MESMA_PRACA_KM = 1;
const MESMO_NOME_KM = 5;

// "Jacareí - 1" e "Jacareí - 3" são cabines da mesma praça.
const nomeDaPraca = (nome) => nome.replace(/\s*-\s*\d+$/, '');

/**
 * Encontra os pedágios por onde a rota passa.
 * Cabines da mesma praça são agrupadas, e as do sentido contrário, ignoradas.
 */
export function pedagiosNaRota(perfil, pedagios, precoMedio = 0) {
  const lats = perfil.pontos.map((p) => p[0]);
  const lons = perfil.pontos.map((p) => p[1]);
  const lim = (xs, f) => xs.reduce((a, b) => f(a, b));
  const [s, n, o, l] = [lim(lats, Math.min), lim(lats, Math.max), lim(lons, Math.min), lim(lons, Math.max)];

  const achados = [];
  for (const [lat, lon, nome, preco, rumo] of pedagios) {
    if (lat < s - 0.01 || lat > n + 0.01 || lon < o - 0.01 || lon > l + 0.01) continue;
    const p = pontoMaisProximo(perfil, [lat, lon], PERTO_KM);
    if (!p) continue;
    // No OpenStreetMap, a direção da cabine aponta para quem chega: é o contrário da rota.
    if (rumo !== null && diferencaRumo(rumo, p.rumo) < 90) continue;
    achados.push({ lat, lon, nome, preco, km: p.km, distancia: p.distancia });
  }
  achados.sort((a, b) => a.km - b.km);

  const pracas = [];
  for (const a of achados) {
    const ultima = pracas.at(-1);
    const mesmoNome = ultima && nomeDaPraca(a.nome) === nomeDaPraca(ultima.nome);
    if (ultima && a.km - ultima.km < (mesmoNome ? MESMO_NOME_KM : MESMA_PRACA_KM)) {
      const troca = (ultima.preco === null && a.preco !== null)
        || (a.distancia < ultima.distancia && (a.preco !== null || ultima.preco === null));
      if (troca) pracas[pracas.length - 1] = a;
    } else pracas.push(a);
  }
  return pracas.map(({ distancia, ...p }) => ({
    ...p, nome: nomeDaPraca(p.nome), estimado: p.preco === null, preco: p.preco ?? precoMedio,
  }));
}
