// Nomes de países em português e moedas.
import { simples } from './cidades.js';

const nomes = new Intl.DisplayNames(['pt-BR'], { type: 'region' });
export const nomeDoPais = (codigo) => {
  try { return nomes.of(codigo); } catch { return codigo; }
};

let porNome;
function codigoDoPais(texto) {
  if (!porNome) {
    porNome = new Map([['eua', 'US'], ['usa', 'US'], ['reino unido', 'GB'], ['inglaterra', 'GB'], ['escocia', 'GB'], ['holanda', 'NL'], ['alemanha', 'DE'], ['russia', 'RU']]);
    const letras = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
    for (const a of letras) {
      for (const b of letras) {
        const nome = nomeDoPais(a + b);
        // Códigos antigos repetem nomes: vale o primeiro.
        if (nome !== a + b && !porNome.has(simples(nome))) porNome.set(simples(nome), a + b);
      }
    }
  }
  return porNome.get(simples(texto)) ?? null;
}

/** "Paris, França" vira { lugar: 'Paris', filtro: 'FR' }. */
export function separarPais(texto) {
  const corte = texto.lastIndexOf(',');
  const filtro = corte > 0 ? codigoDoPais(texto.slice(corte + 1)) : null;
  return { lugar: (filtro ? texto.slice(0, corte) : texto).trim(), filtro };
}

/** "França", "França e Itália", "França, Itália e Suíça". */
export const listar = (itens) => new Intl.ListFormat('pt-BR').format(itens);

export const formatarDinheiro = (valor, moeda) => valor.toLocaleString('pt-BR', { style: 'currency', currency: moeda });
export const simbolo = (moeda) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: moeda })
  .formatToParts(0).find((p) => p.type === 'currency').value;

/** País do aparelho da pessoa ("pt-PT" é Portugal). Sem essa informação, Brasil. */
export function paisDoAparelho(idioma, paises) {
  const pais = /-([A-Z]{2})$/.exec(idioma ?? '')?.[1];
  return pais && paises[pais] ? pais : 'BR';
}
