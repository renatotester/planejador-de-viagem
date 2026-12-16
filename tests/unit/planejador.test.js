import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { criarPerfil, pontoMaisProximo, rumoGraus, diferencaRumo, kmNoMinuto, pontoNoKm } from '../../docs/js/geo.js';
import { precoCarro, pedagiosNaRota, situacaoDosPedagios, blocosDaRota } from '../../docs/js/pedagios.js';
import { separarPais, formatarDinheiro, simbolo, listar, paisDoAparelho } from '../../docs/js/paises.js';
import { cidadesComNome } from '../../docs/js/cidades.js';
import { lerTrechos } from '../../docs/js/servicos.js';
import {
  validar, planejarParadas, calcularCustos, emKmPorLitro, deKmPorLitro, formatarHora, formatarDuracao,
} from '../../docs/js/planejador.js';

// Estrada reta para o leste, a 100 km/h constantes: fácil de conferir na mão.
const GRAU_KM = 111.32;
function estrada(km) {
  const n = Math.ceil(km / 5);
  const pontos = Array.from({ length: n + 1 }, (_, i) => [0, (km * i) / n / GRAU_KM]);
  return criarPerfil(pontos, Array(n).fill((km / n) * 1000), Array(n).fill(((km / n) / 100) * 3600));
}
const carro = (mudancas = {}) => ({
  consumo: 10, tanque: 50, nivel: 100, reserva: 10, precoLitro: 6, precoPedagio: 10, pessoas: 1,
  saida: 8 * 60, almoco: 12 * 60, jantar: 19 * 60, ...mudancas,
});
const resumo = (p) => p.paradas.map((x) => `${formatarHora(x.chegada)} ${x.motivos.join('+')}`);

describe('Paradas', () => {
  test('viagem curta não tem parada', () => {
    assert.deepEqual(planejarParadas(estrada(100), carro()).paradas, []);
  });

  test('descanso depois de 2 horas ao volante', () => {
    const { paradas, chegadaFinal } = planejarParadas(estrada(300), carro({ saida: 14 * 60 }));
    assert.equal(paradas.length, 1);
    assert.equal(Math.round(paradas[0].km), 200);
    assert.equal(formatarHora(chegadaFinal), '17:15');
  });

  test('não para para descansar se faltam só 30 minutos', () => {
    assert.equal(planejarParadas(estrada(250), carro({ saida: 14 * 60 })).paradas.length, 0);
    assert.equal(planejarParadas(estrada(251), carro({ saida: 14 * 60 })).paradas.length, 1);
  });

  test('a parada do almoço cai no horário do almoço', () => {
    assert.deepEqual(resumo(planejarParadas(estrada(300), carro({ saida: 11 * 60 }))), ['12:00 Almoço']);
  });

  test('quem sai depois do horário do almoço não ganha parada para almoçar', () => {
    assert.deepEqual(resumo(planejarParadas(estrada(200), carro({ saida: 12 * 60 + 1 }))), []);
  });

  test('descanso perto do almoço vira parada única', () => {
    assert.deepEqual(resumo(planejarParadas(estrada(350), carro({ saida: 9 * 60 + 30 }))), ['11:30 Almoço']);
  });

  test('nunca roda abaixo da reserva, com vários carros e distâncias', () => {
    for (const km of [300, 700, 1500, 3000]) {
      for (const consumo of [5, 8, 14]) {
        for (const tanque of [20, 45, 80]) {
          for (const nivel of [15, 50, 100]) {
            const d = carro({ consumo, tanque, nivel });
            const { paradas } = planejarParadas(estrada(km), d);
            let litros = (tanque * nivel) / 100;
            let antes = 0;
            for (const p of [...paradas, { km }]) {
              litros -= (p.km - antes) / consumo;
              const contexto = JSON.stringify({ km, consumo, tanque, nivel, parada: p.km });
              assert.ok(litros >= tanque * 0.1 - 0.001, `abaixo da reserva: ${contexto}`);
              if (p.abastecer) litros = tanque;
              antes = p.km;
            }
          }
        }
      }
    }
  });

  test('nunca dirige mais de 2 h e 30 min sem parar', () => {
    for (const km of [260, 500, 999, 2500]) {
      const { paradas } = planejarParadas(estrada(km), carro());
      const marcos = [0, ...paradas.map((p) => p.km), km];
      for (let i = 1; i < marcos.length; i++) assert.ok(marcos[i] - marcos[i - 1] <= 250.01);
    }
  });

  test('tanque na reserva: abastece na saída e avisa', () => {
    const { paradas, avisos } = planejarParadas(estrada(100), carro({ nivel: 5 }));
    assert.equal(paradas[0].km, 0);
    assert.ok(paradas[0].abastecer);
    assert.match(avisos[0], /reserva/);
  });

  test('avisa quando são mais de 8 horas ao volante', () => {
    assert.equal(planejarParadas(estrada(800), carro()).avisos.length, 0);
    assert.match(planejarParadas(estrada(810), carro()).avisos[0], /dois dias/);
  });

  test('viagem de vários dias almoça e janta uma vez por dia', () => {
    const { paradas } = planejarParadas(estrada(3000), carro());
    const refeicoes = paradas.filter((p) => p.come).map((p) => `${Math.floor(p.chegada / 1440)} ${p.motivos[0]}`);
    assert.equal(new Set(refeicoes).size, refeicoes.length);
    assert.deepEqual(refeicoes.slice(0, 3), ['0 Almoço', '0 Jantar', '1 Almoço']);
  });
});

describe('Custos', () => {
  test('combustível, pedágio e divisão por pessoa', () => {
    const c = calcularCustos(500, carro({ pessoas: 4 }), [{ preco: 10.5 }, { preco: 9.5 }]);
    assert.deepEqual(c, { litros: 50, combustivel: 300, pedagio: 20, total: 320, porPessoa: 80 });
  });
});

describe('Pedágios', () => {
  const rota = estrada(100);
  const em = (km, extra = {}) => {
    const { norteMetros = 0, nome = 'Praça', preco = 10, rumo = 270 } = extra;
    return [norteMetros / 110570, km / GRAU_KM, nome, preco, rumo];
  };

  test('conta a cabine que fica de frente para quem chega', () => {
    assert.equal(pedagiosNaRota(rota, [em(50, { rumo: 270 })]).length, 1);
  });
  test('ignora a cabine do sentido contrário', () => {
    assert.equal(pedagiosNaRota(rota, [em(50, { rumo: 90 })]).length, 0);
  });
  test('ignora praça em estrada vizinha', () => {
    assert.equal(pedagiosNaRota(rota, [em(50, { norteMetros: 60 })]).length, 0);
    assert.equal(pedagiosNaRota(rota, [em(50, { norteMetros: 20 })]).length, 1);
  });
  test('várias cabines da mesma praça contam uma vez', () => {
    const nomes = (...c) => pedagiosNaRota(rota, c).map((p) => p.nome);
    assert.deepEqual(nomes(em(50, { nome: 'Norte' }), em(50.5, { nome: 'Sul' })), ['Norte']);
    assert.deepEqual(nomes(em(50, { nome: 'Jacareí - 1' }), em(52, { nome: 'Jacareí - 3' })), ['Jacareí']);
    assert.equal(pedagiosNaRota(rota, [em(30), em(60)]).length, 2);
  });
  test('sem preço cadastrado usa o valor informado e marca como estimado', () => {
    const [p] = pedagiosNaRota(rota, [em(50, { preco: null })], 12);
    assert.equal(p.preco, 12);
    assert.equal(p.estimado, true);
  });
  test('sem preço e sem valor informado: não inventa, e o total fica sem ele', () => {
    const [p] = pedagiosNaRota(rota, [em(50, { preco: null })]);
    assert.equal(p.preco, null);
    assert.equal(p.estimado, false);
    assert.equal(calcularCustos(100, carro(), [p, { preco: 5 }]).pedagio, 5);
  });
  test('converte o preço de outra moeda; sem cotação, fica sem preço', () => {
    const praca = [[0, 50 / GRAU_KM, 'Praça', 10, 270, 'CHF']];
    assert.equal(pedagiosNaRota(rota, praca, null, (v, m) => (m === 'CHF' ? v * 2 : v))[0].preco, 20);
    assert.equal(pedagiosNaRota(rota, praca, null, () => null)[0].preco, null);
  });
  test('blocos seguem a grade de 5 graus, também no hemisfério sul e oeste', () => {
    assert.deepEqual(blocosDaRota({ pontos: [[-23.5, -46.6], [-23.4, -44.9], [0.1, -0.1]] }), ['-25_-50', '-25_-45', '0_-5']);
  });
  test('pedágio gratuito continua gratuito', () => {
    const [p] = pedagiosNaRota(rota, [em(50, { preco: 0 })], 12);
    assert.equal(p.preco, 0);
    assert.equal(p.estimado, false);
  });

  for (const [texto, esperado, moedaLocal] of [
    ['4.20BRL/motorcar;0.00BRL/motorcycle;4.20BRL/hgv/axle', [4.2, 'BRL']],
    ['Mo-Fr 12.30BRL/motorcar;Sa-Su 18.40BRL/motorcar;Mo-Fr 43.30BRL/hgv', [18.4, 'BRL']],
    ['R$ 7,50', [7.5, 'BRL']],
    ['$1.25 USD', [1.25, 'USD']],
    ['2,75€/car', [2.75, 'EUR']],
    ['$30', [30, 'MXN'], 'MXN'],
    ['110 RUR', [110, 'RUB']],
    ['6,000 KHR', [6000, 'KHR']],
    ['1.80 MYR/motorcar; 0.90 MYR/taxi; 5.40 MYR/hgv', [1.8, 'MYR']],
    ['14500 COP/Categoría I;18950 COP/Categoría II;42448 COP/Categoría III', [14500, 'COP']],
    ['27000 VND;41000 VND;58000 VND;108000VND', [27000, 'VND']],
    ['5 EUR/person', null],
    ['10 USD/day', null],
    ['4.85', null],
    ['0.00BRL/motorcycle', null],
    [undefined, null],
  ]) {
    test(`lê o preço de "${texto}"`, () => assert.deepEqual(precoCarro(texto, moedaLocal), esperado));
  }
});

describe('O que o site diz sobre os pedágios', () => {
  const trecho = (pais, de, ate, kmPedagio) => ({ pais, de, ate, kmPedagio });
  test('todos com preço: nada falta', () => {
    const s = situacaoDosPedagios([{ km: 50, preco: 10 }], [trecho('BR', 0, 100, 80)], ['BR']);
    assert.equal(s.faltaPreco, false);
    assert.equal(s.comPreco, 1);
  });
  test('trecho com cobrança e sem praça no mapa: avisa o país', () => {
    const s = situacaoDosPedagios([{ km: 50, preco: 10 }], [trecho('BR', 0, 100, 80), trecho('AR', 100, 200, 60)], ['BR', 'AR']);
    assert.deepEqual(s.semPreco, ['AR']);
    assert.equal(s.faltaPreco, true);
  });
  test('praça sem preço: avisa o país', () => {
    assert.deepEqual(situacaoDosPedagios([{ km: 5, preco: null }], [trecho('PT', 0, 100, 80)], ['PT']).semPreco, ['PT']);
  });
  test('país com vinheta não aparece como pedágio sem preço', () => {
    const s = situacaoDosPedagios([], [trecho('AT', 0, 100, 80)], ['AT']);
    assert.deepEqual([s.vinheta, s.faltaPreco], [['AT'], false]);
  });
  test('estrada sem cobrança', () => {
    const s = situacaoDosPedagios([], [trecho('BR', 0, 100, 0)], ['BR']);
    assert.deepEqual([s.faltaPreco, s.conferido], [false, true]);
  });
  test('serviço reserva: não afirma que não há pedágio', () => {
    assert.equal(situacaoDosPedagios([], null, ['BR']).conferido, false);
  });
  test('soma os km com cobrança em cada país', () => {
    const c = (geometry_index, admin_index, classes) => ({ geometry_index, admin_index, classes });
    const perna = {
      admins: [{ iso_3166_1: 'FR' }, { iso_3166_1: 'IT' }],
      steps: [{ intersections: [c(0, 0), c(1, 0, ['toll'])] }, { intersections: [c(2, 1, ['toll', 'motorway']), c(3, 1)] }],
    };
    assert.deepEqual(lerTrechos(perna, [0, 10, 30, 60, 100]), [trecho('FR', 0, 30, 20), trecho('IT', 30, 100, 30)]);
  });
});

describe('Cidades com nome em português', () => {
  const cidades = JSON.parse(readFileSync('docs/dados/cidades.json', 'utf8')).cidades;
  for (const [texto, pais] of [
    ['Berlim', 'DE'], ['Londres', 'GB'], ['Nova York', 'US'], ['nova iorque', 'US'], ['Budapeste', 'HU'], ['Joanesburgo', 'ZA'],
    ['Cairo', 'EG'], ['Alexandria', 'EG'], ['Tóquio', 'JP'], ['Pequim', 'CN'], ['Moscou', 'RU'], ['Moscovo', 'RU'], ['Belém', 'BR'],
    ['São Paulo', 'BR'], ['Cidade do Cabo', 'ZA'], ['Atenas', 'GR'], ['Estocolmo', 'SE'],
  ]) {
    test(`${texto} fica em ${pais}`, () => assert.equal(cidadesComNome(texto, cidades)[0]?.pais, pais));
  }
  test('respeita o país escolhido', () => assert.deepEqual(cidadesComNome('Londres', cidades, 'FR'), []));
});

describe('Países', () => {
  for (const [texto, lugar, filtro] of [
    ['Paris, França', 'Paris', 'FR'], ['paris, franca', 'paris', 'FR'], ['Nova York, EUA', 'Nova York', 'US'],
    ['Lisboa', 'Lisboa', null], ['Rua Augusta, 100', 'Rua Augusta, 100', null], ['Berlim, Alemanha', 'Berlim', 'DE'],
  ]) {
    test(`entende "${texto}"`, () => assert.deepEqual(separarPais(texto), { lugar, filtro }));
  }
  test('dinheiro na moeda certa, com os centavos de cada uma', () => {
    assert.match(formatarDinheiro(10.5, 'EUR'), /€\s10,50/);
    assert.match(formatarDinheiro(1700, 'JPY'), /1\.700$/);
    assert.equal(simbolo('BRL'), 'R$');
  });
  test('lista em português', () => assert.equal(listar(['França', 'Itália', 'Suíça']), 'França, Itália e Suíça'));
  test('país do aparelho', () => {
    const paises = { BR: {}, PT: {} };
    assert.deepEqual(['pt-PT', 'pt-BR', 'pt', undefined, 'xx-ZZ'].map((i) => paisDoAparelho(i, paises)), ['PT', 'BR', 'BR', 'BR', 'BR']);
  });
});

describe('Consumo em outras medidas', () => {
  test('8 L/100 km são 12,5 km/L, e 30 mpg são 12,75 km/L', () => {
    assert.equal(emKmPorLitro(8, 'l100'), 12.5);
    assert.ok(Math.abs(emKmPorLitro(30, 'mpg') - 12.754) < 0.001);
  });
  test('ida e volta dá o mesmo valor', () => {
    for (const u of ['kml', 'l100', 'mpg']) assert.ok(Math.abs(emKmPorLitro(deKmPorLitro(12, u), u) - 12) < 1e-9);
  });
  test('consumo zero é recusado em qualquer medida', () => {
    for (const u of ['kml', 'l100', 'mpg']) assert.ok(validar(carro({ consumo: emKmPorLitro(0, u) })).consumo);
  });
});

describe('Validação', () => {
  test('o limite de preço segue o país', () => {
    assert.deepEqual(validar(carro({ precoLitro: 171, precoPedagio: null }), 171), {});
    assert.ok(validar(carro({ precoLitro: 171 }), 6.4).precoLitro);
    assert.match(validar(carro({ precoLitro: NaN })).precoLitro, /Informe/);
  });
  test('dados corretos não têm erro', () => assert.deepEqual(validar(carro()), {}));
  for (const [campo, valor] of [
    ['consumo', 0], ['consumo', 51], ['consumo', NaN], ['tanque', -1], ['nivel', 101],
    ['reserva', 51], ['precoLitro', 0], ['pessoas', 0], ['saida', NaN],
  ]) {
    test(`recusa ${campo} = ${valor}`, () => assert.deepEqual(Object.keys(validar(carro({ [campo]: valor }))), [campo]));
  }
  test('aceita os limites', () => {
    assert.deepEqual(validar(carro({ consumo: 1, tanque: 200, nivel: 0, reserva: 0, pessoas: 9 })), {});
  });
});

describe('Contas de posição e formato', () => {
  test('ponto, km e minuto batem entre si', () => {
    const p = estrada(100);
    assert.ok(Math.abs(kmNoMinuto(p, 30) - 50) < 1e-6);
    assert.ok(Math.abs(pontoNoKm(p, 50)[1] - 50 / GRAU_KM) < 1e-9);
    assert.ok(Math.abs(pontoMaisProximo(p, [0.01, 50 / GRAU_KM]).distancia - 1.1057) < 0.001);
  });
  test('direção da estrada', () => {
    assert.equal(Math.round(rumoGraus([0, 0], [0, 1])), 90);
    assert.equal(Math.round(rumoGraus([0, 0], [-1, 0])), 180);
    assert.equal(diferencaRumo(350, 10), 20);
  });
  test('hora passa para o dia seguinte', () => {
    assert.equal(formatarHora(1439), '23:59');
    assert.equal(formatarHora(1439.7), '00:00 (+1 dia)');
    assert.equal(formatarHora(2 * 1440 + 65), '01:05 (+2 dias)');
  });
  test('duração', () => {
    assert.equal(formatarDuracao(45), '45 min');
    assert.equal(formatarDuracao(120), '2 h');
    assert.equal(formatarDuracao(119.8), '2 h');
    assert.equal(formatarDuracao(135), '2 h 15 min');
  });
});
