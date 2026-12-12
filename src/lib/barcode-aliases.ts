import { useEffect, useState } from "react";
import { supabase } from "@/lib/database";

/** Código de barras de um cadastro que foi unificado → cadastro (e fabricante) que ficou */
export type BarcodeAlias = { barcode: string; productId: string; manufacturerId: string | null };

/** Carrega os códigos antigos dos cadastros unificados (etiquetas já impressas continuam funcionando) */
export function useBarcodeAliases(): BarcodeAlias[] {
  const [aliases, setAliases] = useState<BarcodeAlias[]>([]);
  useEffect(() => {
    if (!supabase) return;
    supabase.from("product_barcode_aliases").select("barcode, product_id, manufacturer_id").then(({ data }) => {
      setAliases((data ?? []).map((a: any) => ({ barcode: a.barcode, productId: a.product_id, manufacturerId: a.manufacturer_id })));
    });
  }, []);
  return aliases;
}

const clean = (v: string) => v.replace(/[^\x20-\x7E]/g, "").trim();

/** Apelido que corresponde ao código lido (mesmas regras do código de barras normal) */
export function findAlias(aliases: BarcodeAlias[], code: string): BarcodeAlias | undefined {
  const c = clean(code);
  if (!c) return undefined;
  return aliases.find((a) => {
    const bc = clean(a.barcode);
    return bc && (bc === c || c.endsWith(bc) || bc.endsWith(c));
  });
}
