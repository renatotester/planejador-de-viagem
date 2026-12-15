// Contas de distância e posição sobre a rota. Coordenadas sempre em [lat, lon].
const R = 6371;
const rad = (g) => (g * Math.PI) / 180;

export function distanciaKm([a1, o1], [a2, o2]) {
  const s = Math.sin(rad(a2 - a1) / 2) ** 2
    + Math.cos(rad(a1)) * Math.cos(rad(a2)) * Math.sin(rad(o2 - o1) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

/** Direção do trecho, em graus (0 = norte, 90 = leste). */
export function rumoGraus([a1, o1], [a2, o2]) {
  const x = (o2 - o1) * Math.cos(rad((a1 + a2) / 2));
  return (Math.atan2(x, a2 - a1) * 180 / Math.PI + 360) % 360;
}

export function diferencaRumo(a, b) {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/**
 * Monta o perfil da rota: para cada ponto, quantos km e minutos já se passaram.
 * @param pontos   [[lat, lon], ...]
 * @param metros   distância de cada trecho (um a menos que os pontos)
 * @param segundos duração de cada trecho
 */
export function criarPerfil(pontos, metros, segundos) {
  const km = [0];
  const min = [0];
  for (let i = 0; i < metros.length; i++) {
    km.push(km[i] + metros[i] / 1000);
    min.push(min[i] + segundos[i] / 60);
  }
  return { pontos, km, min, distanciaKm: km.at(-1), duracaoMin: min.at(-1) };
}

function interpolar(xs, ys, x) {
  if (x <= xs[0]) return ys[0];
  if (x >= xs.at(-1)) return ys.at(-1);
  let a = 0;
  let b = xs.length - 1;
  while (b - a > 1) {
    const m = (a + b) >> 1;
    if (xs[m] <= x) a = m; else b = m;
  }
  const f = xs[b] === xs[a] ? 0 : (x - xs[a]) / (xs[b] - xs[a]);
  return Array.isArray(ys[a])
    ? ys[a].map((v, i) => v + (ys[b][i] - v) * f)
    : ys[a] + (ys[b] - ys[a]) * f;
}

export const minutoNoKm = (p, km) => interpolar(p.km, p.min, km);
export const kmNoMinuto = (p, min) => interpolar(p.min, p.km, min);
export const pontoNoKm = (p, km) => interpolar(p.km, p.pontos, km);

/** Ponto da rota mais perto de um lugar: distância (km), km da rota e direção. */
export function pontoMaisProximo(perfil, lugar, limiteKm = Infinity) {
  const { pontos, km } = perfil;
  const kx = 111.32 * Math.cos(rad(lugar[0]));
  const ky = 110.57;
  let melhor = null;
  let d2 = limiteKm === Infinity ? Infinity : limiteKm ** 2;
  for (let i = 0; i < pontos.length - 1; i++) {
    const ax = (pontos[i][1] - lugar[1]) * kx;
    const ay = (pontos[i][0] - lugar[0]) * ky;
    const bx = (pontos[i + 1][1] - lugar[1]) * kx;
    const by = (pontos[i + 1][0] - lugar[0]) * ky;
    const dx = bx - ax;
    const dy = by - ay;
    const c = dx * dx + dy * dy;
    const t = c ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / c)) : 0;
    const e = (ax + t * dx) ** 2 + (ay + t * dy) ** 2;
    if (e < d2) {
      d2 = e;
      melhor = { i, km: km[i] + t * (km[i + 1] - km[i]) };
    }
  }
  if (!melhor) return null;
  return { distancia: Math.sqrt(d2), km: melhor.km, rumo: rumoGraus(pontos[melhor.i], pontos[melhor.i + 1]) };
}
