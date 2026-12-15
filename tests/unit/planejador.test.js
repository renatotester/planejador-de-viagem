import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { criarPerfil, pontoMaisProximo, rumoGraus, diferencaRumo, kmNoMinuto, pontoNoKm } from '../../docs/js/geo.js';
import { precoCarro, pedagiosNaRota } from '../../docs/js/pedagios.js';
import { validar, planejarParadas, calcularCustos, formatarHora, formatarDuracao } from '../../docs/js/planejador.js';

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
  test('pedágio gratuito continua gratuito', () => {
    const [p] = pedagiosNaRota(rota, [em(50, { preco: 0 })], 12);
    assert.equal(p.preco, 0);
    assert.equal(p.estimado, false);
  });

  for (const [texto, esperado] of [
    ['4.20BRL/motorcar;0.00BRL/motorcycle;4.20BRL/hgv/axle', 4.2],
    ['Mo-Fr 12.30BRL/motorcar;Sa-Su 18.40BRL/motorcar;Mo-Fr 43.30BRL/hgv', 18.4],
    ['R$ 7,50', 7.5],
    ['0.00BRL/motorcycle', null],
    [undefined, null],
  ]) {
    test(`lê o preço de "${texto}"`, () => assert.equal(precoCarro(texto), esperado));
  }
});

describe('Validação', () => {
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
