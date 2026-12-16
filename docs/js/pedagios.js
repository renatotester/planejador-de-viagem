import { pontoMaisProximo, diferencaRumo } from './geo.js';

const OUTRO_USO = /person|adult|child|day|hour|\/ ?hr|night|week|month|annual|year/i;
const CARRO = /motorcar|motocar|\bcars?\b|pkw|vehicle|categor[ií]a i(?![iv])|kat ?1\b/i;
const OUTRO_VEICULO = /motorcycl|hgv|ghv|goods|\bbus|taxi|truck|axle|bicycl|trailer|categor|kat/i;
const MOEDA = { '€': 'EUR', '£': 'GBP', R$: 'BRL', RM: 'MYR', RUR: 'RUB' };
const COM_CODIGO = /(\d+(?:[.,]\d+)*)\s*([A-Z]{3})\b|\b([A-Z]{3})\s*(\d+(?:[.,]\d+)*)/;
const COM_SIMBOLO = /(R\$|RM|[€£$])\s*(\d+(?:[.,]\d+)*)|(\d+(?:[.,]\d+)*)\s*([€£$])/;

// "6,000" é seis mil; "7,50" é sete e cinquenta.
const lerNumero = (t) => Number(t.replace(/,(?=\d{3}(?:\D|$))/g, '').replace(',', '.'));

/**
 * Lê o preço para carro no formato do OpenStreetMap, por exemplo
 * "4.20BRL/motorcar;0.00BRL/motorcycle". Se houver mais de um preço
 * (dia útil e fim de semana), fica com o maior, para não subestimar.
 * Devolve [valor, moeda], ou null quando não dá para ter certeza.
 */
export function precoCarro(charge, moedaLocal = 'BRL') {
  if (!charge) return null;
  const partes = charge.split(';').filter((p) => !OUTRO_USO.test(p));
  const doCarro = partes.filter((p) => CARRO.test(p));
  const usar = doCarro.length ? doCarro : partes.filter((p) => !OUTRO_VEICULO.test(p));
  const valores = usar.map((p) => {
    const c = p.match(COM_CODIGO);
    if (c) {
      const codigo = c[2] ?? c[3];
      return [lerNumero(c[1] ?? c[4]), MOEDA[codigo] ?? codigo];
    }
    const s = p.match(COM_SIMBOLO);
    // O cifrão sozinho é a moeda do lugar: dólar, peso…
    return s && [lerNumero(s[2] ?? s[3]), MOEDA[s[1] ?? s[4]] ?? moedaLocal];
  }).filter((v) => v && Number.isFinite(v[0]));
  if (!valores.length || valores.some((v) => v[1] !== valores[0][1])) return null;
  valores.sort((a, b) => a[0] - b[0]);
  // Uma lista longa sem dizer o veículo são categorias: carro é a mais barata.
  return !doCarro.length && valores.length > 3 ? valores[0] : valores.at(-1);
}

/** Blocos de 5 graus por onde a rota passa, para baixar só os pedágios necessários. */
export function blocosDaRota(perfil) {
  const bloco = (g) => Math.floor(g / 5) * 5;
  return [...new Set(perfil.pontos.map(([lat, lon]) => `${bloco(lat)}_${bloco(lon)}`))];
}

// Países em que o carro paga um selo por período, e não por praça.
export const COM_VINHETA = new Set(['AT', 'BG', 'CH', 'CZ', 'HU', 'MD', 'RO', 'SI', 'SK']);

/**
 * Diz o que se sabe dos pedágios da viagem, para nunca mostrar "zero" quando a verdade é "não sei".
 * @param trechos [{ pais, de, ate, kmPedagio }] em km da rota; null se o serviço não informou
 */
export function situacaoDosPedagios(pracas, trechos, paises) {
  const semPreco = new Set();
  for (const t of trechos ?? []) {
    const aqui = pracas.filter((p) => p.km >= t.de && p.km <= t.ate);
    const trechoSemPraca = !aqui.length && t.kmPedagio > 1 && !COM_VINHETA.has(t.pais);
    if (trechoSemPraca || aqui.some((p) => p.preco === null)) semPreco.add(t.pais);
  }
  return {
    vinheta: paises.filter((p) => COM_VINHETA.has(p)),
    semPreco: [...semPreco],
    faltaPreco: semPreco.size > 0 || pracas.some((p) => p.preco === null),
    comPreco: pracas.filter((p) => p.preco !== null).length,
    conferido: trechos !== null,
  };
}

const PERTO_KM = 0.04;
const MESMA_PRACA_KM = 1;
const MESMO_NOME_KM = 5;

// "Jacareí - 1" e "Jacareí - 3" são cabines da mesma praça.
const nomeDaPraca = (nome) => nome.replace(/\s*-\s*\d+$/, '');

/**
 * Encontra os pedágios por onde a rota passa.
 * Cabines da mesma praça são agrupadas, e as do sentido contrário, ignoradas.
 * Praça sem preço usa o valor informado pela pessoa. Sem esse valor, fica com preço null.
 * @param converter (valor, moeda) => valor na moeda da viagem, ou null
 */
export function pedagiosNaRota(perfil, pedagios, precoInformado = null, converter = (v) => v) {
  const lats = perfil.pontos.map((p) => p[0]);
  const lons = perfil.pontos.map((p) => p[1]);
  const lim = (xs, f) => xs.reduce((a, b) => f(a, b));
  const [s, n, o, l] = [lim(lats, Math.min), lim(lats, Math.max), lim(lons, Math.min), lim(lons, Math.max)];

  const achados = [];
  for (const [lat, lon, nome, valor, rumo, moeda] of pedagios) {
    if (lat < s - 0.01 || lat > n + 0.01 || lon < o - 0.01 || lon > l + 0.01) continue;
    const p = pontoMaisProximo(perfil, [lat, lon], PERTO_KM);
    if (!p) continue;
    // No OpenStreetMap, a direção da cabine aponta para quem chega: é o contrário da rota.
    if (rumo !== null && diferencaRumo(rumo, p.rumo) < 90) continue;
    const preco = valor === null ? null : converter(valor, moeda);
    achados.push({ lat, lon, nome: nome || 'Pedágio', preco, km: p.km, distancia: p.distancia });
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
    ...p,
    nome: nomeDaPraca(p.nome),
    estimado: p.preco === null && precoInformado !== null,
    preco: p.preco ?? precoInformado,
  }));
}
