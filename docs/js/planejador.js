import { minutoNoKm, kmNoMinuto } from './geo.js';

// Regras do planejamento. Horários em minutos contados da meia-noite do dia da saída.
export const REGRAS = {
  dirigirSemPausaMin: 120,   // pausa a cada 2 h ao volante
  margemPostoKm: 10,         // procura o posto antes de chegar na reserva
  juntarPostoKm: 80,         // se o posto estiver perto da próxima parada, abastece nela
  juntarRefeicaoMin: 40,     // se a refeição estiver próxima, come nesta parada
  janelaRefeicaoMin: 120,    // até quanto depois do horário ainda vale parar para comer
  ignorarPausaFinalMin: 30,  // não para se faltar pouco para chegar
  duracao: { refeicao: 45, descanso: 15, abastecer: 10 },
  diaLongoMin: 8 * 60,       // acima disso, sugere dormir no caminho
};

/** @param precoNormal preço médio do litro no país: 6 reais no Brasil, 170 ienes no Japão */
export function validar(d, precoNormal = null) {
  const erros = {};
  const entre = (campo, min, max, msg) => {
    if (!(Number.isFinite(d[campo]) && d[campo] >= min && d[campo] <= max)) erros[campo] = msg;
  };
  entre('consumo', 1, 50, 'Informe um consumo entre 1 e 50 km/L (de 2 a 100 L/100 km).');
  entre('tanque', 5, 200, 'Informe um tanque entre 5 e 200 litros.');
  entre('nivel', 0, 100, 'Informe o nível do tanque entre 0% e 100%.');
  entre('reserva', 0, 50, 'Informe uma reserva entre 0% e 50%.');
  entre('precoLitro', 0.0001, precoNormal ? precoNormal * 5 : 1e7, Number.isFinite(d.precoLitro)
    ? 'Confira o preço: está muito longe do normal neste país.' : 'Informe o preço do litro.');
  // Em branco: o pedágio sem preço fica fora da conta, e o site avisa.
  if (d.precoPedagio !== null) entre('precoPedagio', 0, precoNormal ? precoNormal * 40 : 1e7, 'Confira o valor, ou deixe em branco.');
  entre('pessoas', 1, 9, 'Informe de 1 a 9 pessoas.');
  for (const c of ['saida', 'almoco', 'jantar']) entre(c, 0, 1439, 'Informe um horário.');
  return erros;
}

/** Calcula as paradas da viagem a partir do perfil da rota e dos dados do carro. */
export function planejarParadas(perfil, d, regras = REGRAS) {
  const total = perfil.distanciaKm;
  const alcanceCheio = d.tanque * (1 - d.reserva / 100) * d.consumo;
  let limiteKm = Math.max(0, d.tanque * ((d.nivel - d.reserva) / 100) * d.consumo);

  // Refeições de vários dias; a que já passou na hora da saída não conta.
  let refeicoes = Array.from({ length: 20 }, (_, dia) => dia)
    .flatMap((dia) => [{ nome: 'Almoço', as: dia * 1440 + d.almoco }, { nome: 'Jantar', as: dia * 1440 + d.jantar }])
    .filter((r) => r.as >= d.saida)
    .sort((a, b) => a.as - b.as);

  const paradas = [];
  let km = 0;
  let relogio = d.saida;
  let dirigidoDesdePausa = 0;

  while (paradas.length < 100) {
    const minAqui = minutoNoKm(perfil, km);
    const falta = perfil.duracaoMin - minAqui;
    const candidatos = [];

    if (limiteKm < total) {
      const margem = Math.min(regras.margemPostoKm, (limiteKm - km) / 2);
      candidatos.push(Math.max(km, limiteKm - margem));
    }

    const ateDescanso = regras.dirigirSemPausaMin - dirigidoDesdePausa;
    if (falta - ateDescanso > regras.ignorarPausaFinalMin) {
      candidatos.push(kmNoMinuto(perfil, minAqui + ateDescanso));
    }

    refeicoes = refeicoes.filter((r) => relogio <= r.as + regras.janelaRefeicaoMin);
    const proxima = refeicoes[0];
    const ateRefeicao = proxima ? Math.max(0, proxima.as - relogio) : Infinity;
    if (falta - ateRefeicao > regras.ignorarPausaFinalMin) {
      candidatos.push(kmNoMinuto(perfil, minAqui + ateRefeicao));
    }

    if (!candidatos.length) break;
    const kmParada = Math.min(...candidatos);
    const viagem = minutoNoKm(perfil, kmParada) - minAqui;
    const chegada = relogio + viagem;

    const abastecer = limiteKm < total && limiteKm - kmParada <= regras.juntarPostoKm;
    const come = proxima && chegada >= proxima.as - regras.juntarRefeicaoMin
      && chegada <= proxima.as + regras.janelaRefeicaoMin;
    const descansa = !come && dirigidoDesdePausa + viagem >= regras.dirigirSemPausaMin - 0.01;

    const motivos = [];
    if (come) motivos.push(proxima.nome);
    if (descansa) motivos.push('Descanso');
    if (abastecer) motivos.push('Abastecer');

    const duracao = (come ? regras.duracao.refeicao : 0)
      + (descansa ? regras.duracao.descanso : 0)
      + (abastecer ? regras.duracao.abastecer : 0);

    paradas.push({ km: kmParada, chegada, saida: chegada + duracao, duracao, motivos, abastecer, come: Boolean(come), descansa });

    if (come) refeicoes.shift();
    if (abastecer) limiteKm = kmParada + alcanceCheio;
    km = kmParada;
    relogio = chegada + duracao;
    dirigidoDesdePausa = 0;
  }

  const chegadaFinal = relogio + perfil.duracaoMin - minutoNoKm(perfil, km);
  return { paradas, chegadaFinal, avisos: criarAvisos(perfil, d, chegadaFinal, regras) };
}

function criarAvisos(perfil, d, chegadaFinal, regras) {
  const avisos = [];
  if (d.nivel <= d.reserva) avisos.push('O tanque já está na reserva. Abasteça antes de pegar a estrada.');
  if (perfil.duracaoMin > regras.diaLongoMin) {
    avisos.push('São mais de 8 horas ao volante. Considere dividir a viagem em dois dias e dormir no caminho.');
  } else if (chegadaFinal % 1440 < 5 * 60 && chegadaFinal >= 1440) {
    avisos.push('A chegada fica para a madrugada. Sair mais cedo evita dirigir com sono.');
  }
  return avisos;
}

export function calcularCustos(distanciaKm, d, pedagios) {
  const litros = distanciaKm / d.consumo;
  const combustivel = litros * d.precoLitro;
  const pedagio = pedagios.reduce((s, p) => s + (p.preco ?? 0), 0);
  const total = combustivel + pedagio;
  return { litros, combustivel, pedagio, total, porPessoa: total / d.pessoas };
}

const KM_L_POR_MPG = 0.425144; // galão dos Estados Unidos

/** Converte entre km/L e a medida escolhida. Em L/100 km, a conta é a mesma nos dois sentidos. */
export function emKmPorLitro(valor, unidade) {
  if (unidade === 'l100') return valor > 0 ? 100 / valor : NaN;
  return unidade === 'mpg' ? valor * KM_L_POR_MPG : valor;
}
export function deKmPorLitro(kmL, unidade) {
  if (unidade === 'l100') return 100 / kmL;
  return unidade === 'mpg' ? kmL / KM_L_POR_MPG : kmL;
}

export function formatarHora(min) {
  const m = Math.round(min);
  const dia = Math.floor(m / 1440);
  const hora = `${String(Math.floor((m % 1440) / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  return dia ? `${hora} (+${dia} ${dia === 1 ? 'dia' : 'dias'})` : hora;
}

export function formatarDuracao(min) {
  const m = Math.round(min);
  const h = Math.floor(m / 60);
  if (!h) return `${m} min`;
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}
