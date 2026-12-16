import * as L from '../vendor/leaflet-src.esm.js';
import { buscarEnderecos, buscarRota, buscarLocais, buscarCambio, ErroDeServico } from './servicos.js';
import { pedagiosNaRota, blocosDaRota, situacaoDosPedagios } from './pedagios.js';
import { formatarDinheiro, listar, nomeDoPais, paisDoAparelho, simbolo } from './paises.js';
import { pontoNoKm } from './geo.js';
import {
  validar, planejarParadas, calcularCustos, emKmPorLitro, deKmPorLitro, formatarHora, formatarDuracao,
} from './planejador.js';

const $ = (id) => document.getElementById(id);
const numero = (v, casas = 0) => v.toLocaleString('pt-BR', { maximumFractionDigits: casas });

/** Cria um elemento. Texto sempre entra como texto, nunca como HTML. */
function el(tag, props = {}, ...filhos) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k in e) e[k] = v;
    else e.setAttribute(k, v);
  }
  e.append(...filhos);
  return e;
}

/* ---------- Mapa ---------- */
const mapa = L.map('mapa', { scrollWheelZoom: false }).setView([15, 0], 2);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
}).addTo(mapa);
const camada = L.layerGroup().addTo(mapa);

function pino(latlon, texto, titulo, ponta = false) {
  const icone = L.divIcon({ className: `pino${ponta ? ' ponta' : ''}`, html: texto, iconSize: [28, 28] });
  return L.marker(latlon, { icon: icone, title: titulo, alt: titulo })
    .bindPopup(el('span', { textContent: titulo }))
    .addTo(camada);
}

/* ---------- Busca de endereço ---------- */
const lugares = { origem: null, destino: null };

function ligarBusca(id) {
  const campo = $(id);
  const lista = $(`lista-${id}`);
  let opcoes = [];
  let ativa = -1;
  let espera;
  let controle;

  const fechar = () => {
    lista.hidden = true;
    ativa = -1;
    campo.setAttribute('aria-expanded', 'false');
    campo.removeAttribute('aria-activedescendant');
  };
  const escolher = (i) => {
    const l = opcoes[i];
    lugares[id] = l;
    campo.value = [l.nome, l.detalhe].filter(Boolean).join(', ');
    mostrarErro(id, '');
    fechar();
    if (id === 'origem') {
      mudarPais(l.pais);
      if ($('resultado').hidden) mapa.setView([l.lat, l.lon], 6);
    }
  };
  const marcar = (i) => {
    ativa = (i + opcoes.length) % opcoes.length;
    [...lista.children].forEach((li, n) => li.setAttribute('aria-selected', String(n === ativa)));
    campo.setAttribute('aria-activedescendant', `${id}-op-${ativa}`);
    lista.children[ativa].scrollIntoView({ block: 'nearest' });
  };

  campo.addEventListener('input', () => {
    lugares[id] = null;
    clearTimeout(espera);
    controle?.abort();
    fechar();
    const texto = campo.value.trim();
    if (texto.length < 3) return;
    espera = setTimeout(async () => {
      controle = new AbortController();
      const { signal } = controle;
      try {
        opcoes = await buscarEnderecos(texto, signal, {
          pais,
          perto: id === 'destino' && lugares.origem ? [lugares.origem.lat, lugares.origem.lon] : null,
        });
        if (signal.aborted) return;
        mostrarErro(id, opcoes.length ? '' : 'Nenhum lugar encontrado. Tente a cidade e o país, como em Paris, França.');
        if (!opcoes.length || document.activeElement !== campo) return;
        lista.replaceChildren(...opcoes.map((l, i) => {
          const li = el('li', { id: `${id}-op-${i}`, role: 'option', 'aria-selected': 'false' }, l.nome, el('small', { textContent: l.detalhe }));
          // mousedown não pode tirar o foco do campo, senão a lista fecha antes do clique.
          li.addEventListener('mousedown', (e) => e.preventDefault());
          li.addEventListener('click', () => escolher(i));
          return li;
        }));
        lista.hidden = false;
        campo.setAttribute('aria-expanded', 'true');
      } catch (e) {
        if (!signal.aborted) mostrarErro(id, e.message);
      }
    }, 350);
  });
  campo.addEventListener('keydown', (e) => {
    if (lista.hidden) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); marcar(ativa + 1); }
    if (e.key === 'ArrowUp') { e.preventDefault(); marcar(ativa < 0 ? -1 : ativa - 1); }
    if (e.key === 'Enter') { e.preventDefault(); escolher(Math.max(ativa, 0)); }
    if (e.key === 'Escape') fechar();
  });
  campo.addEventListener('blur', fechar);
}

/* ---------- Formulário ---------- */
const CAMPOS_NUMERO = ['consumo', 'tanque', 'precoLitro', 'nivel', 'reserva', 'pessoas', 'precoPedagio'];
const CAMPOS_FIXOS = CAMPOS_NUMERO.filter((c) => !c.startsWith('preco'));
const CAMPOS_HORA = ['saida', 'almoco', 'jantar'];
const CHAVE = 'parada-certa';

function mostrarErro(id, msg) {
  $(`erro-${id}`).textContent = msg;
  $(id).setAttribute('aria-invalid', String(Boolean(msg)));
  $(id).setAttribute('aria-describedby', `erro-${id}`);
}

/* País da saída: define a moeda e os preços iniciais. */
const { paises, atualizadoEm: precosDe } = await fetch('dados/paises.json')
  .then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status))))
  .catch(() => ({ paises: { BR: { moeda: 'BRL', litro: null } }, atualizadoEm: '' }));
let pais = 'BR';
let moeda = 'BRL';
let unidade = 'kml';
let salvos = {};
const editados = new Set();

function mudarPais(novo) {
  const info = paises[novo] ?? { moeda: 'USD', litro: null };
  // O preço digitado continua valendo só enquanto a moeda for a mesma.
  if (info.moeda !== moeda) editados.clear();
  pais = novo;
  moeda = info.moeda;
  document.querySelectorAll('.moeda').forEach((e) => { e.textContent = simbolo(moeda); });
  const meu = salvos.precos?.[novo] ?? {};
  if (!editados.has('precoLitro')) $('precoLitro').value = meu.precoLitro ?? String(info.litro ?? '').replace('.', ',');
  if (!editados.has('precoPedagio')) $('precoPedagio').value = meu.precoPedagio ?? (novo === 'BR' ? '10,00' : '');
  $('dica-preco').textContent = info.litro
    ? `Média da gasolina em ${precosDe.slice(5, 7)}/${precosDe.slice(0, 4)}: ${nomeDoPais(novo)}`
    : `Sem preço médio: ${nomeDoPais(novo)}`;
}
for (const c of ['precoLitro', 'precoPedagio']) $(c).addEventListener('input', () => editados.add(c));

$('unidade').addEventListener('change', () => {
  const kmL = emKmPorLitro(Number($('consumo').value.replace(',', '.')), unidade);
  unidade = $('unidade').value;
  if (kmL > 0) $('consumo').value = numero(deKmPorLitro(kmL, unidade), 1);
});

function lerDados() {
  const d = {};
  for (const c of CAMPOS_NUMERO) {
    const t = $(c).value.trim().replace(',', '.');
    d[c] = t === '' ? NaN : Number(t);
  }
  d.consumo = emKmPorLitro(d.consumo, unidade);
  if ($('precoPedagio').value.trim() === '') d.precoPedagio = null;
  if (!Number.isInteger(d.pessoas)) d.pessoas = NaN;
  for (const c of CAMPOS_HORA) {
    const [h, m] = $(c).value.split(':').map(Number);
    d[c] = h * 60 + m;
  }
  return d;
}

function lembrarCarro() {
  const valores = [...CAMPOS_FIXOS, ...CAMPOS_HORA, 'unidade'].map((c) => [c, $(c).value]);
  // Guarda só o preço que a pessoa digitou, porque a média do país muda toda semana.
  const precos = { ...salvos.precos, [pais]: { ...salvos.precos?.[pais] } };
  for (const c of editados) precos[pais][c] = $(c).value;
  salvos = { ...Object.fromEntries(valores), precos };
  try {
    localStorage.setItem(CHAVE, JSON.stringify(salvos));
  } catch { /* navegação privada: segue sem lembrar */ }
}

try {
  salvos = JSON.parse(localStorage.getItem(CHAVE) ?? '{}') ?? {};
  for (const c of [...CAMPOS_FIXOS, ...CAMPOS_HORA]) {
    if (typeof salvos[c] === 'string') $(c).value = salvos[c];
  }
  if (['l100', 'mpg'].includes(salvos.unidade)) {
    unidade = salvos.unidade;
    $('unidade').value = unidade;
  }
} catch { /* dados salvos inválidos: usa os valores iniciais */ }
mudarPais(paisDoAparelho(navigator.language, paises));

function estado(texto, falha = false) {
  $('estado').textContent = texto;
  $('estado').classList.toggle('falha', falha);
}

const baixados = new Map();
function baixarPedagios(arquivo) {
  if (!baixados.has(arquivo)) {
    baixados.set(arquivo, fetch(`dados/pedagios/${arquivo}.json`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status))))
      .catch(() => {
        baixados.delete(arquivo);
        throw new ErroDeServico('A lista de pedágios não carregou. Recarregue a página.');
      }));
  }
  return baixados.get(arquivo);
}

async function pedagiosDaViagem(perfil, precoInformado) {
  const { blocos, atualizadoEm } = await baixarPedagios('indice');
  const daRota = blocosDaRota(perfil).filter((b) => blocos.includes(b));
  const lista = (await Promise.all(daRota.map(baixarPedagios))).flat();
  // Só consulta o câmbio quando a rota tem preço em outra moeda.
  const deFora = lista.filter((p) => p[3] !== null && p[5] !== moeda);
  const cambio = pedagiosNaRota(perfil, deFora).length ? await buscarCambio(moeda) : null;
  const converter = (valor, de) => {
    if (de === moeda) return valor;
    return cambio?.[de] ? valor / cambio[de] : null;
  };
  return { pracas: pedagiosNaRota(perfil, lista, precoInformado, converter), atualizadoEm };
}

$('formulario').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const dados = lerDados();
  const erros = validar(dados, paises[pais]?.litro);
  for (const id of ['origem', 'destino']) {
    if (!lugares[id]) erros[id] = 'Digite e escolha um lugar da lista.';
  }
  for (const c of ['origem', 'destino', ...CAMPOS_NUMERO, ...CAMPOS_HORA]) mostrarErro(c, erros[c] ?? '');
  const primeiro = [...$('formulario').querySelectorAll('input')].find((i) => erros[i.id]);
  if (primeiro) {
    if ($('mais').contains(primeiro)) $('mais').open = true;
    primeiro.focus();
    return;
  }

  lembrarCarro();
  $('planejar').disabled = true;
  $('resultado').hidden = true;
  estado('Calculando a rota…');
  try {
    const { origem, destino } = lugares;
    const rota = await buscarRota(origem, destino);
    const { perfil } = rota;
    if (perfil.distanciaKm < 1) throw new ErroDeServico('A origem e o destino são praticamente o mesmo lugar.');
    const { pracas, atualizadoEm } = await pedagiosDaViagem(perfil, dados.precoPedagio);
    const situacao = situacaoDosPedagios(pracas, rota.trechos, rota.paises);
    const plano = planejarParadas(perfil, dados);
    mostrar({
      perfil,
      moeda,
      situacao,
      dados,
      origem,
      destino,
      atualizadoEm,
      pedagios: pracas,
      custos: calcularCustos(perfil.distanciaKm, dados, pracas),
      ...plano,
      avisos: [...avisosDePedagio(situacao, pracas), ...avisosDeViagem(rota), ...plano.avisos],
    });
    estado('');
  } catch (e) {
    if (!(e instanceof ErroDeServico)) console.error(e);
    estado(e instanceof ErroDeServico ? e.message : 'Algo deu errado ao montar a viagem. Tente de novo.', true);
  } finally {
    $('planejar').disabled = false;
  }
});

/* ---------- Resultado ---------- */
function avisosDePedagio({ vinheta, semPreco, faltaPreco, conferido }, pracas) {
  const avisos = [];
  if (faltaPreco) {
    const onde = semPreco.length ? ` (${listar(semPreco.map(nomeDoPais))})` : '';
    avisos.push(`Esta rota tem pedágio sem preço informado${onde}. Esse valor não está no total. Consulte antes de viajar.`);
  } else if (!conferido && !pracas.length) {
    avisos.push('Não há informação de pedágio para esta rota. Consulte antes de viajar.');
  }
  if (vinheta.length) {
    avisos.push(`Para usar rodovias, o carro costuma precisar de vinheta, um selo comprado antes da viagem: ${listar(vinheta.map(nomeDoPais))}. Ela não está no total.`);
  }
  return avisos;
}

function avisosDeViagem({ paises: daRota, balsa }) {
  const avisos = [];
  if (balsa) avisos.push('A rota usa balsa. O preço e a espera da balsa não estão na conta.');
  if (daRota.length > 1) {
    avisos.push(`Países no caminho: ${listar(daRota.map(nomeDoPais))}. A conta usa o mesmo preço de combustível na viagem toda. Confira os documentos exigidos na fronteira.`);
  }
  return avisos;
}

function linhaDoPedagio({ situacao, pedagios: pracas, custos, moeda: m }) {
  let titulo = 'Pedágio';
  if (pracas.length) titulo = pracas.length === 1 ? '1 pedágio' : `${pracas.length} pedágios`;
  if (situacao.comPreco) return [titulo, `${situacao.faltaPreco ? 'a partir de ' : ''}${formatarDinheiro(custos.pedagio, m)}`];
  if (situacao.faltaPreco) return [titulo, 'sem preço'];
  if (situacao.vinheta.length) return [titulo, 'vinheta'];
  return [titulo, situacao.conferido ? 'nenhum no mapa' : 'sem informação'];
}

function tituloDoTotal({ faltaPreco, comPreco }) {
  if (!faltaPreco) return 'Custo estimado';
  return comPreco ? 'Custo estimado, sem parte dos pedágios' : 'Custo estimado, sem os pedágios';
}

const precoDaPraca = (p, m) => (p.preco === null ? 'sem preço' : formatarDinheiro(p.preco, m));

function montarPlaca(v) {
  const { perfil, custos, dados, chegadaFinal } = v;
  const dinheiro = (x) => formatarDinheiro(x, v.moeda);
  const linhas = [
    [`Combustível (${numero(custos.litros, 1)} L)`, dinheiro(custos.combustivel)],
    linhaDoPedagio(v),
    ['Distância', `${numero(perfil.distanciaKm)} km`],
    ['Ao volante', formatarDuracao(perfil.duracaoMin)],
    ['Chegada com paradas', formatarHora(chegadaFinal)],
  ];
  if (dados.pessoas > 1) linhas.splice(2, 0, [`Por pessoa (${dados.pessoas})`, dinheiro(custos.porPessoa)]);
  return el('div', { className: 'placa' },
    el('p', { textContent: tituloDoTotal(v.situacao) }),
    el('p', { className: 'total', id: 'total', textContent: dinheiro(custos.total) }),
    el('dl', {}, ...linhas.flatMap(([t, d]) => [el('dt', { textContent: t }), el('dd', { textContent: d })])));
}

function montarEstrada(v) {
  const marco = (hora, texto) => el('h3', {}, el('time', { textContent: formatarHora(hora) }), texto);
  const itens = v.paradas.map((p, i) => {
    const li = el('li', {}, marco(p.chegada, p.motivos.join(' + ')),
      el('p', { className: 'meta', textContent: `km ${numero(p.km)}, parada de ${p.duracao} min` }));
    const grupos = [];
    if (p.abastecer) grupos.push(['posto', 'Onde abastecer']);
    if (p.come) grupos.push(['comida', 'Onde comer']);
    if (p.descansa && !p.abastecer) grupos.push(['cafe', 'Onde parar']);
    for (const [categoria, titulo] of grupos) {
      const caixa = el('div');
      li.append(caixa);
      carregarLocais(v, i, categoria, titulo, caixa);
    }
    return li;
  });
  return el('ol', { className: 'estrada', id: 'estrada' },
    el('li', {}, marco(v.dados.saida, `Saída de ${v.origem.nome}`)),
    ...itens,
    el('li', {}, marco(v.chegadaFinal, `Chegada em ${v.destino.nome}`)));
}

function montarPedagios(v) {
  if (!v.pedagios.length) return [];
  const nota = v.pedagios.some((p) => p.estimado) ? '* Sem preço cadastrado: usado o valor que você informou. ' : '';
  const data = v.atualizadoEm.split('-').reverse().join('/');
  return [
    el('h2', { textContent: 'Pedágios no caminho' }),
    el('table', {},
      el('thead', {}, el('tr', {}, ...['km', 'Praça', 'Preço'].map((t) => el('th', { scope: 'col', textContent: t })))),
      el('tbody', {}, ...v.pedagios.map((p) => el('tr', {},
        el('td', { textContent: numero(p.km) }),
        el('td', { textContent: p.nome }),
        el('td', { textContent: precoDaPraca(p, v.moeda) + (p.estimado ? ' *' : '') }))))),
    el('p', { className: 'meta', textContent: `${nota}Preços para carro, cadastrados por voluntários no OpenStreetMap (lista de ${data}).` }),
  ];
}

function desenharMapa(v) {
  camada.clearLayers();
  const { pontos } = v.perfil;
  const traco = L.polyline(pontos, { color: '#fff', weight: 8, opacity: 0.9 }).addTo(camada);
  L.polyline(pontos, { color: '#00573a', weight: 5 }).addTo(camada);
  for (const p of v.pedagios) {
    L.circleMarker([p.lat, p.lon], { radius: 5, color: '#262b2e', weight: 2, fillColor: '#ffc72c', fillOpacity: 1 })
      .bindPopup(el('span', { textContent: `${p.nome}: ${precoDaPraca(p, v.moeda)}` }))
      .addTo(camada);
  }
  pino(pontos[0], 'A', `Saída: ${v.origem.nome}`, true);
  pino(pontos.at(-1), 'B', `Chegada: ${v.destino.nome}`, true);
  v.pinos = v.paradas.map((p, i) => pino(pontoNoKm(v.perfil, p.km), String(i + 1), `Parada ${i + 1}: ${p.motivos.join(' + ')}`));
  mapa.invalidateSize();
  mapa.fitBounds(traco.getBounds(), { padding: [35, 35] });
}

function mostrar(v) {
  v.escolhas = v.paradas.map(() => ({}));
  $('resumo-dados').textContent = `${v.origem.nome} → ${v.destino.nome} (alterar)`;
  $('dados').open = false;
  desenharMapa(v);
  $('resultado').replaceChildren(
    montarPlaca(v),
    ...v.avisos.map((a) => el('p', { className: 'aviso', textContent: a })),
    el('h2', { textContent: v.paradas.length ? 'Suas paradas' : 'Viagem direta, sem paradas' }),
    montarEstrada(v),
    el('a', { className: 'maps', id: 'abrir-maps', target: '_blank', rel: 'noopener', textContent: 'Abrir a rota no Google Maps' }),
    ...montarPedagios(v),
  );
  $('resultado').hidden = false;
  atualizarLinkDoMaps(v);
  $('painel').focus({ preventScroll: true });
  $('painel').scrollIntoView({ block: 'start' });
}

async function carregarLocais(v, i, categoria, titulo, caixa) {
  caixa.replaceChildren(el('p', { className: 'meta', textContent: 'Procurando locais…' }));
  let locais;
  try {
    locais = await buscarLocais(v.perfil, pontoNoKm(v.perfil, v.paradas[i].km), categoria);
  } catch {
    const tentar = el('button', { type: 'button', className: 'leve', textContent: 'Tentar de novo' });
    tentar.addEventListener('click', () => carregarLocais(v, i, categoria, titulo, caixa));
    caixa.replaceChildren(el('p', { className: 'meta', textContent: 'A busca de locais não respondeu.' }), tentar);
    return;
  }
  if (!locais.length) {
    caixa.replaceChildren(el('p', { className: 'meta', textContent: 'Nenhum local cadastrado neste trecho. Procure no Google Maps.' }));
    return;
  }
  const escolher = (l) => {
    v.escolhas[i][categoria] = l;
    v.pinos[i].setLatLng([l.lat, l.lon]);
    atualizarLinkDoMaps(v);
  };
  caixa.replaceChildren(el('fieldset', {}, el('legend', { textContent: titulo }), ...locais.map((l, n) => {
    const id = `local-${i}-${categoria}-${n}`;
    const radio = el('input', { type: 'radio', name: `local-${i}-${categoria}`, id, checked: n === 0 });
    radio.addEventListener('change', () => escolher(l));
    const distancia = l.desvioKm < 0.1 ? 'na beira da estrada' : `a ${numero(l.desvioKm, 1)} km da rota`;
    const busca = new URLSearchParams({ api: '1', query: [l.nome, l.cidade].filter(Boolean).join(', ') });
    return el('div', { className: 'local' }, radio,
      el('label', { htmlFor: id }, l.nome, el('small', { textContent: `${l.tipo}, ${distancia}` })),
      el('a', { href: `https://www.google.com/maps/search/?${busca}`, target: '_blank', rel: 'noopener', textContent: 'Avaliações', 'aria-label': `Avaliações de ${l.nome} no Google Maps` }));
  })));
  escolher(locais[0]);
}

function atualizarLinkDoMaps(v) {
  const link = $('abrir-maps');
  if (!link) return;
  const par = (p) => `${p.lat},${p.lon}`;
  const q = new URLSearchParams({ api: '1', travelmode: 'driving', origin: par(v.origem), destination: par(v.destino) });
  const pontos = v.escolhas.flatMap((e) => [e.posto, e.comida, e.cafe]).filter(Boolean).slice(0, 9);
  if (pontos.length) q.set('waypoints', pontos.map(par).join('|'));
  link.href = `https://www.google.com/maps/dir/?${q}`;
}

ligarBusca('origem');
ligarBusca('destino');
