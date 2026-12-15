import * as L from '../vendor/leaflet-src.esm.js';
import { buscarEnderecos, buscarRota, buscarLocais, ErroDeServico } from './servicos.js';
import { pedagiosNaRota } from './pedagios.js';
import { pontoNoKm } from './geo.js';
import { validar, planejarParadas, calcularCustos, formatarHora, formatarDuracao } from './planejador.js';

const $ = (id) => document.getElementById(id);
const reais = (v) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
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
const mapa = L.map('mapa', { scrollWheelZoom: false }).setView([-15.8, -50], 4);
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
        opcoes = await buscarEnderecos(texto, signal);
        if (signal.aborted) return;
        mostrarErro(id, opcoes.length ? '' : 'Nenhum lugar encontrado. Tente só o nome da cidade.');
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
const CAMPOS_HORA = ['saida', 'almoco', 'jantar'];
const CHAVE = 'parada-certa';

function mostrarErro(id, msg) {
  $(`erro-${id}`).textContent = msg;
  $(id).setAttribute('aria-invalid', String(Boolean(msg)));
  $(id).setAttribute('aria-describedby', `erro-${id}`);
}

function lerDados() {
  const d = {};
  for (const c of CAMPOS_NUMERO) {
    const t = $(c).value.trim().replace(',', '.');
    d[c] = t === '' ? NaN : Number(t);
  }
  if (!Number.isInteger(d.pessoas)) d.pessoas = NaN;
  for (const c of CAMPOS_HORA) {
    const [h, m] = $(c).value.split(':').map(Number);
    d[c] = h * 60 + m;
  }
  return d;
}

function lembrarCarro() {
  const valores = [...CAMPOS_NUMERO, ...CAMPOS_HORA].map((c) => [c, $(c).value]);
  try {
    localStorage.setItem(CHAVE, JSON.stringify(Object.fromEntries(valores)));
  } catch { /* navegação privada: segue sem lembrar */ }
}

try {
  const salvo = JSON.parse(localStorage.getItem(CHAVE) ?? '{}');
  for (const c of [...CAMPOS_NUMERO, ...CAMPOS_HORA]) {
    if (typeof salvo[c] === 'string') $(c).value = salvo[c];
  }
} catch { /* dados salvos inválidos: usa os valores iniciais */ }

function estado(texto, falha = false) {
  $('estado').textContent = texto;
  $('estado').classList.toggle('falha', falha);
}

let pedagios;
function carregarPedagios() {
  pedagios ??= fetch('dados/pedagios.json')
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status))))
    .catch(() => {
      pedagios = undefined;
      throw new ErroDeServico('A lista de pedágios não carregou. Recarregue a página.');
    });
  return pedagios;
}

$('formulario').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const dados = lerDados();
  const erros = validar(dados);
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
    const [perfil, base] = await Promise.all([buscarRota(origem, destino), carregarPedagios()]);
    if (perfil.distanciaKm < 1) throw new ErroDeServico('A origem e o destino são praticamente o mesmo lugar.');
    const noCaminho = pedagiosNaRota(perfil, base.pedagios, dados.precoPedagio);
    mostrar({
      perfil,
      dados,
      origem,
      destino,
      atualizadoEm: base.atualizadoEm,
      pedagios: noCaminho,
      custos: calcularCustos(perfil.distanciaKm, dados, noCaminho),
      ...planejarParadas(perfil, dados),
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
function montarPlaca({ perfil, custos, dados, pedagios: pracas, chegadaFinal }) {
  const linhas = [
    [`Combustível (${numero(custos.litros, 1)} L)`, reais(custos.combustivel)],
    [pracas.length === 1 ? '1 pedágio' : `${pracas.length} pedágios`, reais(custos.pedagio)],
    ['Distância', `${numero(perfil.distanciaKm)} km`],
    ['Ao volante', formatarDuracao(perfil.duracaoMin)],
    ['Chegada com paradas', formatarHora(chegadaFinal)],
  ];
  if (dados.pessoas > 1) linhas.splice(2, 0, [`Por pessoa (${dados.pessoas})`, reais(custos.porPessoa)]);
  return el('div', { className: 'placa' },
    el('p', { textContent: 'Custo estimado' }),
    el('p', { className: 'total', id: 'total', textContent: reais(custos.total) }),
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
        el('td', { textContent: reais(p.preco) + (p.estimado ? ' *' : '') }))))),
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
      .bindPopup(el('span', { textContent: `Pedágio ${p.nome}: ${reais(p.preco)}` }))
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
