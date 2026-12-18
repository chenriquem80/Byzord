type ItemLike = { name?: string | null; glassType?: string | null; feature?: string | null };

/** Compara textos sem diferenciar maiúsculas nem espaços sobrando ("PALIO " = "PALIO"). */
export const normText = (v?: string | null) => (v ?? "").trim().replace(/\s+/g, " ").toLocaleUpperCase("pt-BR");

/** Mesmo item (nome, tipo e característica), ainda que cadastrado mais de uma vez. */
export function isSameItem(a: ItemLike, b: ItemLike): boolean {
  return normText(a.name) === normText(b.name)
    && normText(a.glassType) === normText(b.glassType)
    && normText(a.feature) === normText(b.feature);
}

/**
 * Uma palavra da busca aparece no texto (já em minúsculas).
 * Número só vale inteiro: "2" acha "TIGGO 2", mas não "20/21" nem "TIGGO 8 22/27".
 * wordStart: o termo precisa começar uma palavra ("pal" acha "PALIO", não "SPALIO").
 */
export function searchTermMatches(text: string, term: string, wordStart = false): boolean {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (/^\d+$/.test(term)) return new RegExp(`(?<!\\d)${escaped}(?!\\d)`).test(text);
  return wordStart ? new RegExp(`\\b${escaped}`).test(text) : text.includes(term);
}
