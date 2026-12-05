/**
 * Fabricante repetido no mesmo produto (mesmo nome, ex: dois "THERMOGLASS"):
 * esconde o que não tem nenhum estoque cadastrado quando existe outro com o mesmo nome.
 * Sem isso, a busca pelo nome (QR code, saída) pegava o cadastro vazio e não deixava dar baixa.
 */
export function dedupeManufacturers<T extends { manufacturer: string; inventories: unknown[] }>(list: T[]): T[] {
  const key = (m: T) => (m.manufacturer ?? "").trim().toLocaleUpperCase("pt-BR");
  return list
    .filter((m) => m.inventories.length > 0 || !list.some((o) => o !== m && key(o) === key(m) && o.inventories.length > 0))
    // ainda repetido (os dois com ou sem estoque): o que tem estoque vem primeiro
    .sort((a, b) => (key(a) === key(b) ? b.inventories.length - a.inventories.length : 0));
}
