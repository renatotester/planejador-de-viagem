// Cidades grandes com o nome em português. A busca de endereços só conhece o nome original:
// "Joanesburgo" achava uma rua em Minas Gerais, e não a cidade da África do Sul.
export const simples = (t) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

/**
 * Cidades com exatamente o nome digitado, da maior para a menor.
 * @param cidades [[nomes, lat, lon, país, habitantes], ...]; o último nome é o original
 */
export function cidadesComNome(texto, cidades, filtro = null) {
  const q = simples(texto);
  return cidades
    .filter(([nomes, , , pais]) => (!filtro || pais === filtro) && nomes.some((n) => simples(n) === q))
    .sort((a, b) => b[4] - a[4])
    .map(([nomes, lat, lon, pais]) => ({ nome: nomes.find((n) => simples(n) === q), original: nomes.at(-1), lat, lon, pais }));
}
