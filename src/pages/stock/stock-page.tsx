import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { dedupeManufacturers } from "@/lib/manufacturers";
import { useNavigate } from "react-router-dom";
import type { ColumnDef } from "@tanstack/react-table";
import { Car, Check, Images, MapPin, Pencil, RefreshCw, Trash2, X } from "lucide-react";
import { DataTable } from "@/components/shared/data-table";
import { SectionCard } from "@/components/shared/section-card";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { normText } from "@/lib/product-match";
import { formatCurrency, formatMonthYear } from "@/lib/format";
import { products as mockProducts, stores as mockStores } from "@/data/mock-data";
import { supabase, selectAll } from "@/lib/database";
import { compatKey, dedupeCompatibilities } from "@/lib/compatibility";
import { usePermissions } from "@/hooks/use-permissions";
import { useAuth } from "@/contexts/auth-context";
import { canWriteStore } from "@/lib/permissions";
import type { Product } from "@/types/domain";


type Compat = Product["compatibilities"][number];

function CompatPopup({ compatibilities, allCompats, readOnly, onChanged }: {
  compatibilities: Product["compatibilities"];
  /** Todas as linhas de compatibilidade dos produtos com esse nome (inclui as repetidas) */
  allCompats: Product["compatibilities"];
  readOnly: boolean;
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState<{ item: Compat; x: number; y: number } | null>(null);
  const [editing, setEditing] = useState<{ item: Compat; automaker: string; model: string; startYear: string; endYear: string; version: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (compatibilities.length === 0) return <span className="text-xs text-slate-400">—</span>;

  // Linhas iguais (mesmo veículo) em outros cadastros do mesmo nome: altera/exclui todas juntas
  const sameRows = (item: Compat) => allCompats.filter((c) => compatKey(c) === compatKey(item));

  async function handleDelete(item: Compat) {
    setMenu(null);
    if (!supabase) return;
    if (!window.confirm(`Excluir ${item.automaker} ${item.model} dos veículos compatíveis?`)) return;
    setBusy(true); setError(null);
    const ids = sameRows(item).map((c) => c.id);
    const { error: err } = await supabase.from("product_vehicle_compatibility").delete().in("id", ids.length ? ids : [item.id]);
    setBusy(false);
    if (err) { setError(`Erro ao excluir: ${err.message}`); return; }
    onChanged();
  }

  async function handleSave() {
    if (!editing || !supabase) return;
    const automaker = editing.automaker.trim().toLocaleUpperCase("pt-BR");
    const model = editing.model.trim().toLocaleUpperCase("pt-BR");
    if (!automaker || !model) { setError("Informe montadora e modelo."); return; }
    setBusy(true); setError(null);
    const ids = sameRows(editing.item).map((c) => c.id);
    const rowIds = ids.length ? ids : [editing.item.id];
    const vehicle = {
      automaker, model,
      start_year: Number(editing.startYear) || new Date().getFullYear(),
      end_year: Number(editing.endYear) || new Date().getFullYear(),
      version: editing.version.trim().toLocaleUpperCase("pt-BR"),
    };
    let e1: { message: string } | null = null;
    let e2: { message: string } | null = null;
    const { data: links, error: linkErr } = await supabase.from("product_vehicle_compatibility").select("vehicle_id").in("id", rowIds);
    e1 = linkErr;
    const vehicleIds = [...new Set((links ?? []).map((l: any) => l.vehicle_id).filter(Boolean))];
    if (!e1 && vehicleIds.length > 0) {
      // O veículo também é usado por outro produto? Então cria um veículo novo só para este
      const { data: users } = await supabase.from("product_vehicle_compatibility").select("id").in("vehicle_id", vehicleIds);
      const shared = (users ?? []).some((u: any) => !rowIds.includes(u.id));
      if (shared) {
        const { data: created, error: insErr } = await supabase.from("vehicles").insert(vehicle).select("id").single();
        e2 = insErr;
        if (!insErr && created) {
          const { error: upErr } = await supabase.from("product_vehicle_compatibility").update({ vehicle_id: created.id }).in("id", rowIds);
          e2 = upErr;
        }
      } else {
        const { error: upErr } = await supabase.from("vehicles").update(vehicle).in("id", vehicleIds);
        e2 = upErr;
      }
    }
    setBusy(false);
    if (e1 || e2) { setError(`Erro ao salvar: ${(e1 ?? e2)!.message}`); return; }
    setEditing(null);
    onChanged();
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title={`${compatibilities.length} veículo${compatibilities.length !== 1 ? "s" : ""} compatíve${compatibilities.length !== 1 ? "is" : "l"}`}
        className="flex items-center gap-1 rounded-lg border border-border bg-white px-2 py-1.5 text-xs font-medium text-slate-600 shadow-sm transition-colors hover:border-primary hover:text-primary"
      >
        <Car className="size-3.5 shrink-0" />
        {compatibilities.length}
      </button>
      <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) { setMenu(null); setEditing(null); setError(null); } }}>
        <DialogContent className="max-w-sm" onClick={() => setMenu(null)}>
          <DialogHeader>
            <DialogTitle>Veículos compatíveis</DialogTitle>
            <DialogDescription>
              {compatibilities.length} veículo{compatibilities.length !== 1 ? "s" : ""} cadastrado{compatibilities.length !== 1 ? "s" : ""}
              {!readOnly && " — clique com o botão direito para alterar ou excluir"}
            </DialogDescription>
          </DialogHeader>
          {error && <p className="rounded-lg bg-rose-50 px-2 py-1.5 text-xs text-rose-600">{error}</p>}
          <ul className="max-h-72 space-y-1 overflow-y-auto">
            {compatibilities.map((c) => editing?.item.id === c.id ? (
              <li key={c.id} className="space-y-2 rounded-lg border border-primary/40 bg-white p-2">
                <div className="grid grid-cols-2 gap-2">
                  <Input value={editing.automaker} onChange={(e) => setEditing({ ...editing, automaker: e.target.value })} placeholder="Montadora" className="h-9 text-xs" />
                  <Input value={editing.model} onChange={(e) => setEditing({ ...editing, model: e.target.value })} placeholder="Modelo" className="h-9 text-xs" />
                  <Input value={editing.startYear} onChange={(e) => setEditing({ ...editing, startYear: e.target.value.replace(/\D/g, "").slice(0, 4) })} placeholder="Ano inicial" inputMode="numeric" className="h-9 text-xs" />
                  <Input value={editing.endYear} onChange={(e) => setEditing({ ...editing, endYear: e.target.value.replace(/\D/g, "").slice(0, 4) })} placeholder="Ano final" inputMode="numeric" className="h-9 text-xs" />
                  <Input value={editing.version} onChange={(e) => setEditing({ ...editing, version: e.target.value })} placeholder="Versão (opcional)" className="col-span-2 h-9 text-xs" />
                </div>
                <div className="flex justify-end gap-2">
                  <Button type="button" size="sm" variant="outline" onClick={() => { setEditing(null); setError(null); }} disabled={busy}>
                    <X className="size-3.5" /> Cancelar
                  </Button>
                  <Button type="button" size="sm" onClick={handleSave} disabled={busy}>
                    <Check className="size-3.5" /> {busy ? "Salvando..." : "Salvar"}
                  </Button>
                </div>
              </li>
            ) : (
              <li
                key={c.id}
                onContextMenu={(e) => {
                  if (readOnly) return;
                  e.preventDefault();
                  // A janela é centralizada com transform: o menu fica posicionado em relação a ela
                  const box = (e.currentTarget.closest("[role=dialog]") as HTMLElement | null)?.getBoundingClientRect();
                  setMenu({ item: c, x: e.clientX - (box?.left ?? 0), y: e.clientY - (box?.top ?? 0) });
                }}
                className={`rounded-lg bg-slate-50 px-2 py-1.5 text-xs text-slate-700 ${readOnly ? "" : "cursor-context-menu hover:bg-slate-100"}`}
              >
                <span className="font-medium">{c.automaker} {c.model}</span>
                {c.generation ? ` · ${c.generation}` : ""}
                {(c.startYear || c.endYear) ? ` · ${c.startYear}/${c.endYear}` : ""}
                {c.version ? ` · ${c.version}` : ""}
              </li>
            ))}
          </ul>
          {menu && (
            <div
              className="absolute z-[60] min-w-[150px] overflow-hidden rounded-xl border border-border bg-white shadow-lg"
              style={{ top: menu.y, left: menu.x }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="border-b border-border px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
                {menu.item.automaker} {menu.item.model}
              </div>
              <button type="button" className="flex w-full items-center gap-2 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
                onClick={() => {
                  const it = menu.item;
                  setMenu(null); setError(null);
                  setEditing({ item: it, automaker: it.automaker, model: it.model, startYear: it.startYear ? String(it.startYear) : "", endYear: it.endYear ? String(it.endYear) : "", version: it.version ?? "" });
                }}>
                <Pencil className="size-3.5" /> Alterar
              </button>
              <button type="button" className="flex w-full items-center gap-2 px-3 py-2 text-sm text-red-600 hover:bg-red-50"
                onClick={() => handleDelete(menu.item)}>
                <Trash2 className="size-3.5" /> Excluir
              </button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

interface StockRow {
  product: Product;
  manufacturerId: string;
  characteristic: string;
  lado: string | null;
  store1Quantity: number;
  store2Quantity: number;
  store1Special: number;
  store2Special: number;
  /** Condição especial por loja, ex.: "1 R, 2 B" */
  store1SpecialText: string;
  store2SpecialText: string;
  store1Location: string;
  store2Location: string;
  totalQuantity: number;
  productName: string;
  code: string;
  manufacturer: string;
  cost: number;
  price: number;
  lastPurchaseDate: string;
  /** Linha que junta o mesmo produto, característica e tipo de fabricantes diferentes */
  members?: StockRow[];
  costMax?: number;
}

/** Texto "qtd condição" por loja, somando a mesma condição: ["1 R", "1 R, 2 B"] -> "2 R, 2 B" */
function specialText(list: { condition: string; stock: number }[]): string {
  const totals = new Map<string, number>();
  for (const { condition, stock } of list) if (stock > 0) totals.set(condition, (totals.get(condition) ?? 0) + stock);
  return [...totals.entries()].map(([c, n]) => `${n} ${c}`).join(", ");
}
function mergeSpecialText(texts: string[]): string {
  return specialText(texts.flatMap((t) => t.split(", ").filter(Boolean).map((part) => {
    const [n, c] = part.split(" ");
    return { condition: c, stock: Number(n) };
  })));
}

/** Junta as linhas de mesmo produto, característica e tipo (fabricantes e lados diferentes). */
function groupSameItems(list: StockRow[]): StockRow[] {
  const groups = new Map<string, StockRow[]>();
  for (const row of list) {
    const key = [row.productName, row.characteristic, row.product.glassType].map(normText).join("|");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(row);
  }
  return [...groups.values()].map((items) => {
    if (items.length === 1) return items[0];
    const sum = (pick: (r: StockRow) => number) => items.reduce((total, r) => total + pick(r), 0);
    const uniq = (values: string[]) => [...new Set(values.flatMap((v) => v.split(", ")).map((v) => v.trim()).filter(Boolean))].join(", ");
    const lados = [...new Set(items.map((r) => r.lado).filter(Boolean))] as string[];
    const costs = items.map((r) => r.cost);
    const makers = [...new Set(items.map((r) => r.manufacturer))];
    return {
      ...items[0],
      lado: lados.length > 0 ? lados.join(", ") : null,
      store1Quantity: sum((r) => r.store1Quantity),
      store2Quantity: sum((r) => r.store2Quantity),
      store1Special: sum((r) => r.store1Special),
      store2Special: sum((r) => r.store2Special),
      store1SpecialText: mergeSpecialText(items.map((r) => r.store1SpecialText)),
      store2SpecialText: mergeSpecialText(items.map((r) => r.store2SpecialText)),
      store1Location: uniq(items.map((r) => r.store1Location)),
      store2Location: uniq(items.map((r) => r.store2Location)),
      totalQuantity: sum((r) => r.totalQuantity),
      // Mesmo fabricante: "lados" só quando os lados são diferentes; senão são cadastros repetidos
      manufacturer: makers.length > 1
        ? `${makers.length} fabricantes`
        : `${makers[0]} (${items.length} ${lados.length === items.length ? "lados" : "cadastros"})`,
      cost: Math.min(...costs),
      costMax: Math.max(...costs),
      lastPurchaseDate: items.map((r) => r.lastPurchaseDate).filter(Boolean).sort().pop() ?? "",
      members: items,
    };
  });
}

interface ContextMenu {
  visible: boolean;
  x: number;
  y: number;
  row: StockRow | null;
}

// Valor do select para buscar em todos os tipos ("" = tipo ainda não selecionado)
const ALL_GLASS_TYPES = "__all__";

export function StockPage() {
  const navigate = useNavigate();
  const { readOnly, showCostPrice } = usePermissions();
  const { user: authUser } = useAuth();
  const [query, setQuery] = useState("");
  const [glassType, setGlassType] = useState("");
  // Fabricantes de um item, abertos ao clicar na linha agrupada ou na característica
  const [selectedGroup, setSelectedGroup] = useState<StockRow[] | null>(null);
  const [dbProducts, setDbProducts] = useState<Product[] | null>(null);
  const [dbStores, setDbStores] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [sortBy, setSortBy] = useState<"produto" | "localizacao">("produto");

  // Context menu (botão direito)
  const [ctxMenu, setCtxMenu] = useState<ContextMenu>({ visible: false, x: 0, y: 0, row: null });
  const ctxRef = useRef<HTMLDivElement>(null);

  // Dialog de edição rápida
  const [editDialog, setEditDialog] = useState<{ open: boolean; productId: string; name: string; saving: boolean }>({
    open: false, productId: "", name: "", saving: false,
  });

  // Dialog de fotos
  const [photoDialog, setPhotoDialog] = useState<{ open: boolean; productName: string; urls: string[]; loading: boolean }>({
    open: false, productName: "", urls: [], loading: false,
  });
  // Nomes de produto que possuem foto (qualquer product_id com esse nome)
  const [productsWithPhotos, setProductsWithPhotos] = useState<Set<string>>(new Set());
  // Mapa nome → todos os product_ids (para buscar fotos de todos quando o nome coincide)
  const productNameToIds = useRef<Map<string, string[]>>(new Map());
  // Mapa nome → compatibilidades agregadas de todos os produtos com esse nome
  const [productNameCompats, setProductNameCompats] = useState<Map<string, Product["compatibilities"]>>(new Map());

  // Dialog de detalhes da condição especial
  const [condDialog, setCondDialog] = useState<{
    open: boolean;
    productName: string;
    manufacturer: string;
    items: { condition: string; storeName: string; stock: number }[];
  }>({ open: false, productName: "", manufacturer: "", items: [] });

  // Dialog de detalhes mobile
  const [mobileDetail, setMobileDetail] = useState<StockRow | null>(null);

  // Dialog de edição de lado do inventário
  const [ladoDialog, setLadoDialog] = useState<{
    open: boolean;
    row: StockRow | null;
    value: string;
    saving: boolean;
    error?: string | null;
  }>({ open: false, row: null, value: "", saving: false });

  async function handleSaveLado() {
    if (!supabase || !ladoDialog.row) return;
    setLadoDialog((d) => ({ ...d, saving: true, error: null }));
    const mf = ladoDialog.row.product.manufacturers.find((m) => m.id === ladoDialog.row!.manufacturerId);
    const invIds = (mf?.inventories ?? [])
      .filter((i) => ((i as any).lado ?? null) === ladoDialog.row!.lado)
      .map((i) => i.id);
    const newLado = ladoDialog.value || null;
    const hasOther = (mf?.inventories ?? []).some((i) => (i.lado ?? null) === newLado);
    if (newLado !== ladoDialog.row.lado && hasOther) {
      setLadoDialog((d) => ({ ...d, saving: false, error: `Este item já tem um registro ${newLado ? `do lado ${newLado}` : "sem lado"} neste fabricante.` }));
      return;
    }
    const { error } = await supabase.from("product_store_inventory").update({ lado: newLado }).in("id", invIds);
    if (error) {
      setLadoDialog((d) => ({ ...d, saving: false, error: `Erro ao salvar o lado: ${error.message}` }));
      return;
    }
    setLadoDialog((d) => ({ ...d, open: false, saving: false }));
    fetchData();
  }

  // Dialog de exclusão de produto
  const [deleteDialog, setDeleteDialog] = useState<{ open: boolean; row: StockRow | null; deleting: boolean }>({
    open: false, row: null, deleting: false,
  });

  // Excluir o produto apaga o estoque de todas as lojas: não-administrador só exclui
  // quando não há saldo em loja que não seja a dele
  const deleteBlocked = !!deleteDialog.row && deleteDialog.row.product.manufacturers.some((m) =>
    m.inventories.some((i) => i.stock > 0 && !canWriteStore(authUser, i.storeId)),
  );

  async function handleDeleteProduct() {
    if (!supabase || !deleteDialog.row || deleteBlocked) return;
    setDeleteDialog((d) => ({ ...d, deleting: true }));
    const productId = deleteDialog.row.product.id;
    const mfIds = deleteDialog.row.product.manufacturers.map((m) => m.id);
    if (mfIds.length > 0) {
      await supabase.from("product_store_inventory").delete().in("manufacturer_id", mfIds);
      await supabase.from("product_manufacturers").delete().in("id", mfIds);
    }
    await supabase.from("product_vehicle_compatibility").delete().eq("product_id", productId);
    await supabase.from("products").delete().eq("id", productId);
    setDeleteDialog({ open: false, row: null, deleting: false });
    fetchData();
  }

  async function openPhotoDialog(product: Product) {
    setPhotoDialog({ open: true, productName: product.name, urls: [], loading: true });
    if (supabase) {
      // Busca fotos de todos os product_ids que compartilham o mesmo nome
      const ids = productNameToIds.current.get(product.name) ?? [product.id];
      const { data } = await supabase.from("product_photos").select("url").in("product_id", ids);
      setPhotoDialog((d) => ({ ...d, loading: false, urls: (data ?? []).map((p: any) => p.url) }));
    } else {
      setPhotoDialog((d) => ({ ...d, loading: false, urls: product.photos ?? [] }));
    }
  }

  // Fecha o menu de contexto ao clicar fora
  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (ctxRef.current && !ctxRef.current.contains(e.target as Node)) {
        setCtxMenu((m) => ({ ...m, visible: false }));
      }
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, []);

  function handleContextMenu(e: React.MouseEvent, row: StockRow) {
    e.preventDefault();
    if (readOnly) return;
    setCtxMenu({ visible: true, x: e.clientX, y: e.clientY, row });
  }

  function openEditDialog() {
    if (!ctxMenu.row) return;
    setEditDialog({ open: true, productId: ctxMenu.row.product.id, name: ctxMenu.row.product.name, saving: false });
    setCtxMenu((m) => ({ ...m, visible: false }));
  }

  async function handleSaveName() {
    if (!editDialog.productId || !editDialog.name.trim()) return;
    setEditDialog((d) => ({ ...d, saving: true }));
    if (supabase) {
      await supabase.from("products").update({ name: editDialog.name.trim() }).eq("id", editDialog.productId);
    }
    setEditDialog((d) => ({ ...d, open: false, saving: false }));
    fetchData();
  }

  const fetchData = useCallback(async () => {
    if (!supabase) { setLoading(false); return; }
    setLoading(true);

    const [storesResp, productsResp, mfResp, invResp, compatResp, photosResp] = await Promise.all([
      supabase.from("stores").select("*"),
      selectAll("products"),
      selectAll("product_manufacturers"),
      selectAll("product_store_inventory"),
      supabase.from("product_vehicle_compatibility").select("*, vehicles(*)"),
      supabase.from("product_photos").select("product_id"),
    ]);

    const stores = storesResp.data ?? [];
    const rawProducts = productsResp.data ?? [];
    const rawMf = mfResp.data ?? [];
    const rawInv = invResp.data ?? [];
    const rawCompat = compatResp.data ?? [];

    // Agrupa product_ids por nome de produto
    const nameToIds = new Map<string, string[]>();
    rawProducts.forEach((p: any) => {
      const name = ((p.name ?? "") as string).trim();
      if (!nameToIds.has(name)) nameToIds.set(name, []);
      nameToIds.get(name)!.push(p.id);
    });
    productNameToIds.current = nameToIds;

    // Nomes que possuem pelo menos uma foto
    const photoIds = new Set((photosResp.data ?? []).map((ph: any) => ph.product_id as string));
    const namesWithPhotos = new Set<string>();
    rawProducts.forEach((p: any) => { if (photoIds.has(p.id)) namesWithPhotos.add((p.name ?? "").trim()); });
    setProductsWithPhotos(namesWithPhotos);

    setDbStores(stores);

    if (rawProducts.length === 0 || rawMf.length === 0) {
      setDbProducts(null);
      setLoading(false);
      return;
    }

    const mapped: Product[] = rawProducts.map((p: any) => {
      const mfs = rawMf.filter((mf: any) => mf.product_id === p.id);
      const manufacturers = mfs.map((mf: any) => {
        const mfId = mf.id;
        const invs = rawInv.filter(
          (inv: any) => inv.manufacturer_id === mfId
        );
        const store = stores.find((s: any) => s.id === mf.store_id);
        return {
          id: mf.id,
          manufacturer: mf.manufacturer ?? "",
          cost: mf.cost ?? mf.current_cost ?? 0,
          price: mf.price ?? mf.sale_price ?? 0,
          lastPurchaseDate: mf.last_purchase_date ?? "",
          supplier: mf.supplier ?? "",
          inventories: invs.map((inv: any) => {
            const invStore = stores.find((s: any) => s.id === inv.store_id);
            return {
              id: inv.id,
              storeId: inv.store_id,
              storeName: invStore?.name ?? store?.name ?? "",
              location: inv.location ?? "",
              stock: inv.stock ?? inv.stock_quantity ?? 0,
              minQuantity: inv.min_quantity ?? inv.minimum_quantity ?? 0,
              specialCondition: inv.special_condition ?? null,
              lado: inv.lado ?? null,
            };
          }),
        };
      });

      return {
        id: p.id,
        supplierCode: "",
        barcode: p.barcode ?? "",
        name: (p.name ?? "").trim(),
        glassType: p.glass_type ?? "",
        feature: p.feature ?? "",
        lado: p.lado ?? null,
        brand: p.brand ?? "",
        description: p.description ?? "",
        photos: [],
        status: p.status ?? "ativo",
        notes: p.notes ?? "",
        isTypeB: p.is_type_b ?? false,
        isTypeR: p.is_type_r ?? false,
        manufacturers: dedupeManufacturers(manufacturers),
        compatibilities: rawCompat
          .filter((c: any) => c.product_id === p.id)
          .map((c: any) => ({
            id: c.id,
            automaker: c.vehicles?.automaker ?? "",
            model: c.vehicles?.model ?? "",
            generation: c.vehicles?.generation ?? "",
            startYear: c.vehicles?.start_year ?? 0,
            endYear: c.vehicles?.end_year ?? 0,
            version: c.vehicles?.version ?? "",
            note: c.note ?? "",
          })),
      };
    });

    // Agrega compatibilidades por nome de produto, sem repetir o mesmo veículo
    const nameCompats = new Map<string, Product["compatibilities"]>();
    mapped.forEach((p) => {
      nameCompats.set(p.name, dedupeCompatibilities([...(nameCompats.get(p.name) ?? []), ...p.compatibilities]));
    });
    setProductNameCompats(nameCompats);

    setDbProducts(mapped);
    setLoading(false);
  }, []);

  useEffect(() => { fetchData(); }, [fetchData]);

  const stores = dbStores.length > 0 ? dbStores : mockStores;
  // Mostra dados do banco se disponíveis; caso contrário, usa mock
  const products = dbProducts ?? mockProducts;

  const rows = useMemo<StockRow[]>(() => {
    const seen = new Set<string>();
    return products
      .filter((product) => {
        const text = `${product.name} ${product.brand} ${product.glassType} ${product.feature} ${product.compatibilities
          .map((item) => `${item.automaker} ${item.model} ${item.generation} ${item.version}`)
          .join(" ")}`.toLowerCase();
        const matchesQuery = query
          ? query.toLowerCase().split(/\s+/).filter(Boolean).every((term) => {
              const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
              return new RegExp(`\\b${escaped}`).test(text);
            })
          : true;
        const matchesGlassType = glassType && glassType !== ALL_GLASS_TYPES ? product.glassType === glassType : true;
        return matchesQuery && matchesGlassType;
      })
      .flatMap((product) => {
        if (product.manufacturers.length === 0) return [];
        return product.manufacturers.flatMap((manufacturer) => {
          // Agrupa inventários por lado (null = sem lado definido)
          const ladoGroups = new Map<string | null, typeof manufacturer.inventories>();
          for (const inv of manufacturer.inventories) {
            const ladoKey = (inv as any).lado ?? null;
            if (!ladoGroups.has(ladoKey)) ladoGroups.set(ladoKey, []);
            ladoGroups.get(ladoKey)!.push(inv);
          }
          if (ladoGroups.size === 0) ladoGroups.set(product.lado ?? null, []);

          return [...ladoGroups.entries()].map(([lado, invs]) => {
            const regularInvs = invs.filter((i) => !(i as any).specialCondition);
            const specialInvs  = invs.filter((i) =>  (i as any).specialCondition);

            const store1Quantity = regularInvs.filter((i) => i.storeId === stores[0]?.id).reduce((s, i) => s + i.stock, 0);
            const store2Quantity = regularInvs.filter((i) => i.storeId === stores[1]?.id).reduce((s, i) => s + i.stock, 0);
            const store1Special  = specialInvs.filter((i)  => i.storeId === stores[0]?.id).reduce((s, i) => s + i.stock, 0);
            const store2Special  = specialInvs.filter((i)  => i.storeId === stores[1]?.id).reduce((s, i) => s + i.stock, 0);
            // Localização por loja (sem repetir quando houver mais de um registro)
            const locationOf = (storeId?: string) =>
              [...new Set(invs.filter((i) => i.storeId === storeId).map((i) => (i.location ?? "").trim()).filter(Boolean))].join(", ");

            return {
              product,
              manufacturerId: manufacturer.id,
              characteristic: product.feature,
              lado,
              store1Quantity,
              store2Quantity,
              store1Special,
              store2Special,
              store1SpecialText: specialText(specialInvs.filter((i) => i.storeId === stores[0]?.id).map((i) => ({ condition: (i as any).specialCondition, stock: i.stock }))),
              store2SpecialText: specialText(specialInvs.filter((i) => i.storeId === stores[1]?.id).map((i) => ({ condition: (i as any).specialCondition, stock: i.stock }))),
              store1Location: locationOf(stores[0]?.id),
              store2Location: locationOf(stores[1]?.id),
              totalQuantity: store1Quantity + store2Quantity,
              productName: product.name,
              code: product.barcode,
              manufacturer: manufacturer.manufacturer,
              cost: manufacturer.cost,
              price: manufacturer.price,
              lastPurchaseDate: manufacturer.lastPurchaseDate,
            };
          });
        });
      })
      .filter((row) => {
        const key = `${row.product.id}-${row.manufacturer}-${row.cost}-${row.lado ?? ""}`;
        if (seen.has(key)) return false;
        seen.add(key);
        // Itens zerados também aparecem: o cadastro existe mesmo sem estoque
        return true;
      });
  }, [glassType, query, products, stores]);

  const sortedRows = useMemo(() => {
    const cmp = (a?: string | null, b?: string | null) => (a ?? "").localeCompare(b ?? "", "pt-BR", { numeric: true });
    // Nome; no mesmo nome, agrupa característica, tipo, lado e fabricante
    const byName = (a: StockRow, b: StockRow) =>
      cmp(normText(a.productName), normText(b.productName))
      || cmp(a.characteristic, b.characteristic)
      || cmp(a.product.glassType, b.product.glassType)
      || cmp(a.lado, b.lado)
      || cmp(a.manufacturer, b.manufacturer);
    if (sortBy === "localizacao") {
      return [...rows].sort((a, b) => {
        const locA = (a.store1Location || a.store2Location || "").toLowerCase();
        const locB = (b.store1Location || b.store2Location || "").toLowerCase();
        if (!locA && !locB) return byName(a, b);
        if (!locA) return 1;
        if (!locB) return -1;
        return cmp(locA, locB) || byName(a, b);
      });
    }
    return [...rows].sort(byName);
  }, [rows, sortBy]);

  const locationGroups = useMemo<[string, StockRow[]][]>(() => {
    if (sortBy !== "localizacao") return [];
    const map = new Map<string, StockRow[]>();
    sortedRows.forEach((row) => {
      const loc = row.store1Location || row.store2Location || "Sem localização";
      if (!map.has(loc)) map.set(loc, []);
      map.get(loc)!.push(row);
    });
    return [...map.entries()];
  }, [sortedRows, sortBy]);

  // Modo Produto: mesmo produto, característica e tipo numa linha só (a localização continua por item)
  const displayRows = useMemo(() => (sortBy === "produto" ? groupSameItems(sortedRows) : sortedRows), [sortedRows, sortBy]);
  const openGroup = (row: StockRow) => setSelectedGroup(row.members ?? [row]);

  const columns: ColumnDef<StockRow>[] = [
      {
        accessorKey: "productName",
        header: "Produto",
        size: 170,
        cell: ({ row }) => (
          <span
            onContextMenu={(e) => row.original.members ? e.preventDefault() : handleContextMenu(e, row.original)}
            className="cursor-context-menu select-none"
          >
            <button
              type="button"
              className="text-left underline-offset-2 hover:underline hover:text-primary"
              onClick={() => row.original.members
                ? openGroup(row.original)
                : navigate(`/app/produtos?id=${row.original.product.id}&mf=${row.original.manufacturerId}&lado=${encodeURIComponent(row.original.lado ?? "")}&view=1`)}
            >
              {row.original.productName}
            </button>
          </span>
        ),
      },
      {
        accessorKey: "characteristic",
        header: () => <span className="block text-center">Característica</span>,
        size: 110,
        cell: ({ row }) => (
          <div className="text-center">
            <button
              className="font-semibold text-primary underline-offset-4 hover:underline"
              onClick={() => openGroup(row.original)}
            >
              {row.original.characteristic}
            </button>
          </div>
        ),
      },
      {
        id: "glassType",
        header: "Tipo",
        size: 100,
        cell: ({ row }) => row.original.product.glassType,
      },
      {
        accessorKey: "lado",
        header: () => <span className="block text-center">Lado</span>,
        size: 40,
        cell: ({ row }) => row.original.members ? (
          <div className="text-center font-semibold">{row.original.lado ?? <span className="text-slate-300">—</span>}</div>
        ) : (
          <div className="text-center">
            <button
              type="button"
              title={readOnly ? undefined : "Clique para editar o lado"}
              disabled={readOnly}
              onClick={() => setLadoDialog({ open: true, row: row.original, value: row.original.lado ?? "", saving: false, error: null })}
              className="rounded px-1.5 py-0.5 font-semibold transition enabled:hover:bg-slate-100"
            >
              {row.original.lado ?? <span className="text-slate-300">—</span>}
            </button>
          </div>
        ),
      },
      {
        id: "specialCondition",
        header: "Cond.",
        size: 45,
        cell: ({ row }) => {
          const { store1Special, store2Special } = row.original;
          const hasSpecial = store1Special > 0 || store2Special > 0;
          if (!hasSpecial) return <span className="text-slate-300">—</span>;
          return (
            <button
              type="button"
              className="space-y-0.5 whitespace-nowrap text-left text-xs text-slate-600 underline-offset-2 hover:text-primary hover:underline"
              onClick={() => {
                if (row.original.members) { openGroup(row.original); return; }
                const mf = row.original.product.manufacturers.find(m => m.id === row.original.manufacturerId);
                const items = (mf?.inventories ?? [])
                  .filter((i) => (i as any).specialCondition)
                  .map((i) => ({
                    condition: (i as any).specialCondition as string,
                    storeName: i.storeName,
                    stock: i.stock,
                  }));
                setCondDialog({ open: true, productName: row.original.productName, manufacturer: row.original.manufacturer, items });
              }}
            >
              {/* Quantidade com a letra da condição (B, R ou BR) */}
              {store1Special > 0 && <div>{stores[0]?.code ?? "L1"}: <span className="font-semibold">{row.original.store1SpecialText}</span></div>}
              {store2Special > 0 && <div>{stores[1]?.code ?? "L2"}: <span className="font-semibold">{row.original.store2SpecialText}</span></div>}
            </button>
          );
        },
      },
      { accessorKey: "store1Quantity", header: stores[0]?.code ?? "Loja 1", size: 35 },
      { accessorKey: "store2Quantity", header: stores[1]?.code ?? "Loja 2", size: 35 },
      {
        accessorKey: "manufacturer",
        header: "Fabricante",
        size: 100,
        cell: ({ row }) => row.original.members ? (
          <button
            type="button"
            title={row.original.members.map((m) => m.manufacturer).join(", ")}
            onClick={() => openGroup(row.original)}
            className="whitespace-nowrap font-semibold text-primary underline-offset-4 hover:underline"
          >
            {row.original.manufacturer}
          </button>
        ) : row.original.manufacturer,
      },
      ...(showCostPrice ? [{
        accessorKey: "cost",
        header: "Preço compra",
        size: 75,
        cell: ({ row }: any) => row.original.members && row.original.costMax !== row.original.cost ? (
          <div className="whitespace-nowrap text-xs leading-tight">
            <div>{formatCurrency(row.original.cost)}</div>
            <div className="text-slate-400">a {formatCurrency(row.original.costMax)}</div>
          </div>
        ) : <span className="whitespace-nowrap">{formatCurrency(row.original.cost)}</span>,
      }] : []),
      {
        accessorKey: "lastPurchaseDate",
        header: "Última compra",
        size: 60,
        cell: ({ row }) => formatMonthYear(row.original.lastPurchaseDate),
      },
      {
        id: "location",
        header: "Localização",
        size: 85,
        cell: ({ row }) => {
          const { store1Location, store2Location } = row.original;
          if (!store1Location && !store2Location) return <span className="text-slate-300">—</span>;
          return (
            <div className="space-y-0.5 text-xs text-slate-600">
              {store1Location && <div>{stores[0]?.code ?? "L1"}: <span className="font-semibold">{store1Location}</span></div>}
              {store2Location && <div>{stores[1]?.code ?? "L2"}: <span className="font-semibold">{store2Location}</span></div>}
            </div>
          );
        },
      },
      {
        id: "photos",
        header: "Foto",
        size: 40,
        cell: ({ row }) => productsWithPhotos.has(row.original.product.name) ? (
          <button
            type="button"
            title="Ver fotos"
            onClick={() => openPhotoDialog(row.original.product)}
            className="flex size-7 items-center justify-center rounded-lg border border-border bg-white text-slate-500 shadow-sm transition-colors hover:border-primary hover:text-primary"
          >
            <Images className="size-3.5" />
          </button>
        ) : null,
      },
      {
        id: "compat",
        header: "Compat.",
        size: 55,
        cell: ({ row }) => (
          <CompatPopup
            compatibilities={productNameCompats.get(row.original.product.name) ?? row.original.product.compatibilities}
            allCompats={products.filter((p) => p.name === row.original.product.name).flatMap((p) => p.compatibilities)}
            readOnly={readOnly}
            onChanged={fetchData}
          />
        ),
      },
      {
        id: "actions",
        header: "",
        size: 70,
        cell: ({ row }) => readOnly ? null : row.original.members ? (
          <button
            type="button"
            title="Ver e alterar cada fabricante"
            onClick={() => openGroup(row.original)}
            className="whitespace-nowrap rounded-lg border border-border px-2 py-1 text-xs font-semibold text-slate-600 transition-colors hover:border-primary hover:bg-primary/5 hover:text-primary"
          >
            Ver itens
          </button>
        ) : (
          <div className="flex gap-1">
            <button
              type="button"
              title="Alterar produto"
              onClick={() => navigate(`/app/produtos?id=${row.original.product.id}&mf=${row.original.manufacturerId}&lado=${encodeURIComponent(row.original.lado ?? "")}`)}
              className="flex size-7 items-center justify-center rounded-lg border border-border text-slate-500 transition-colors hover:border-primary hover:bg-primary/5 hover:text-primary"
            >
              <Pencil className="size-3.5" />
            </button>
            <button
              type="button"
              title="Excluir produto"
              onClick={() => setDeleteDialog({ open: true, row: row.original, deleting: false })}
              className="flex size-7 items-center justify-center rounded-lg border border-red-200 text-red-400 transition-colors hover:border-red-400 hover:bg-red-50 hover:text-red-600"
            >
              <Trash2 className="size-3.5" />
            </button>
          </div>
        ),
      },
  ];

  return (
    <div className="space-y-6">
            <SectionCard
        title="Busca de Produto"
        description="Selecione o tipo do item e depois filtre por nome, código ou ano para consultar o estoque em todas as lojas."
      >
        <div className="flex flex-wrap gap-4 items-end">
          <FormField label="1. Tipo do item" className="w-64 shrink-0">
            <Select value={glassType} onChange={(e) => setGlassType(e.target.value)} placeholder="Selecione o tipo do item">
              <option value={ALL_GLASS_TYPES}>Todos os itens</option>
              {[...new Set(products.map((item) => item.glassType))].filter(Boolean).map((item) => (
                <option key={item} value={item}>{item}</option>
              ))}
            </Select>
          </FormField>
          <FormField label="2. Produto" className="flex-1 min-w-48">
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              disabled={!glassType}
              placeholder={glassType ? "Digite o nome do produto (ex: Parabrisa Gol)" : "Selecione primeiro o tipo do item"}
              className="disabled:cursor-not-allowed disabled:bg-slate-50"
            />
          </FormField>
        </div>
      </SectionCard>

      <SectionCard
        title="Resultado"
        description="Itens iguais de fabricantes diferentes aparecem juntos: clique no item para ver cada fabricante e loja."
        action={
          <div className="flex flex-wrap items-center justify-end gap-2">
            <div className="flex gap-0.5 rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setSortBy("produto")}
                className={`rounded px-3 py-1 font-semibold transition-colors ${sortBy === "produto" ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}
              >
                Produto
              </button>
              <button
                type="button"
                onClick={() => setSortBy("localizacao")}
                className={`flex items-center gap-1 rounded px-3 py-1 font-semibold transition-colors ${sortBy === "localizacao" ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}
              >
                <MapPin className="size-3" />
                Localização
              </button>
            </div>
            <Button size="sm" variant="outline" onClick={fetchData} disabled={loading}>
              <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
              Atualizar
            </Button>
          </div>
        }
      >
        {loading ? (
          <p className="py-8 text-center text-sm text-slate-500">Carregando estoque...</p>
        ) : !glassType ? (
          <p className="py-8 text-center text-sm text-slate-500">Selecione o tipo do item para ver o estoque.</p>
        ) : rows.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500">Nenhum produto encontrado.</p>
        ) : (
          <>
            {/* Lista compacta — apenas mobile */}
            <div className="lg:hidden">
              {sortBy === "localizacao" ? (
                // Agrupado por localização
                <div>
                  {locationGroups.map(([loc, groupRows]) => (
                    <div key={loc} className="mb-4">
                      <div className="mb-1.5 flex items-center gap-1.5 px-1">
                        <MapPin className="size-3.5 text-primary" />
                        <span className="text-xs font-bold uppercase tracking-wide text-primary">{loc}</span>
                        <span className="text-xs text-slate-400">· {groupRows.length} item{groupRows.length !== 1 ? "s" : ""}</span>
                      </div>
                      <div className="space-y-2">
                        {groupRows.map((row, i) => {
                          const showLado = !/parabrisa|vigia/i.test(row.product.glassType);
                          return (
                            <button
                              key={i}
                              type="button"
                              onClick={() => (row.members ? openGroup(row) : setMobileDetail(row))}
                              className="flex w-full items-center justify-between gap-3 rounded-xl border border-border bg-white px-4 py-3 text-left transition active:bg-slate-50"
                            >
                              <div className="min-w-0">
                                <p className="truncate text-sm font-semibold text-slate-900">{row.productName}</p>
                                <p className="text-xs text-slate-500">
                                  {row.characteristic}
                                  {showLado && row.lado ? ` · ${row.lado}` : ""}
                                </p>
                                <p className="text-xs text-slate-400">{row.manufacturer}</p>
                              </div>
                              <div className="shrink-0 text-right text-xs text-slate-600">
                                <p>{stores[0]?.code ?? "L1"}: <span className="font-bold text-slate-900">{row.store1Quantity}</span></p>
                                {stores[1] && <p>{stores[1]?.code ?? "L2"}: <span className="font-bold text-slate-900">{row.store2Quantity}</span></p>}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                // Lista por produto (padrão)
                <div className="space-y-2">
                  {displayRows.map((row, i) => {
                    const showLado = !/parabrisa|vigia/i.test(row.product.glassType);
                    return (
                      <button
                        key={i}
                        type="button"
                        onClick={() => (row.members ? openGroup(row) : setMobileDetail(row))}
                        className="flex w-full items-center justify-between gap-3 rounded-xl border border-border bg-white px-4 py-3 text-left transition active:bg-slate-50"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-slate-900">{row.productName}</p>
                          <p className="text-xs text-slate-500">
                            {row.characteristic}
                            {showLado && row.lado ? ` · ${row.lado}` : ""}
                          </p>
                          <p className="text-xs text-slate-400">{row.manufacturer}</p>
                        </div>
                        <div className="shrink-0 text-right text-xs text-slate-600">
                          <p>{stores[0]?.code ?? "L1"}: <span className="font-bold text-slate-900">{row.store1Quantity}</span></p>
                          {stores[1] && <p>{stores[1]?.code ?? "L2"}: <span className="font-bold text-slate-900">{row.store2Quantity}</span></p>}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Tabela completa — apenas desktop */}
            <div className="hidden lg:block">
              <DataTable compact columns={columns} data={displayRows} />
            </div>
          </>
        )}
      </SectionCard>

      {/* Menu de contexto (botão direito) */}
      {ctxMenu.visible && ctxMenu.row && (
        <div
          ref={ctxRef}
          style={{ top: ctxMenu.y, left: ctxMenu.x }}
          className="fixed z-50 min-w-[180px] rounded-xl border border-slate-200 bg-white py-1 shadow-xl"
        >
          <p className="truncate px-3 py-1.5 text-xs font-semibold text-slate-400">{ctxMenu.row.productName}</p>
          <hr className="my-1 border-slate-100" />
          <button
            onClick={openEditDialog}
            className="flex w-full items-center gap-2 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
          >
            <Pencil className="size-3.5 text-primary" />
            Editar descrição
          </button>
          <button
            onClick={() => { navigate(`/app/produtos?id=${ctxMenu.row!.product.id}&mf=${ctxMenu.row!.manufacturerId}&lado=${encodeURIComponent(ctxMenu.row!.lado ?? "")}`); setCtxMenu((m) => ({ ...m, visible: false })); }}
            className="flex w-full items-center gap-2 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
          >
            <Pencil className="size-3.5 text-slate-500" />
            Editar produto completo
          </button>
        </div>
      )}

      {/* Dialog de edição rápida de nome */}
      <Dialog open={editDialog.open} onOpenChange={(open) => !open && setEditDialog((d) => ({ ...d, open: false }))}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Editar descrição do produto</DialogTitle>
            <DialogDescription>Altere o nome/descrição e clique em Salvar.</DialogDescription>
          </DialogHeader>
          <div className="mt-4 space-y-4">
            <Input
              value={editDialog.name}
              onChange={(e) => setEditDialog((d) => ({ ...d, name: e.target.value }))}
              onKeyDown={(e) => { if (e.key === "Enter") handleSaveName(); if (e.key === "Escape") setEditDialog((d) => ({ ...d, open: false })); }}
              placeholder="Nome do produto"
              autoFocus
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setEditDialog((d) => ({ ...d, open: false }))}>
                <X className="size-3.5" /> Cancelar
              </Button>
              <Button size="sm" onClick={handleSaveName} disabled={editDialog.saving || !editDialog.name.trim()}>
                <Check className="size-3.5" /> {editDialog.saving ? "Salvando..." : "Salvar"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={!!selectedGroup} onOpenChange={(open) => !open && setSelectedGroup(null)}>
        {selectedGroup ? (() => {
          const groupRows = selectedGroup;
          const first = groupRows[0];
          return (
            <DialogContent className="max-w-3xl">
              <DialogHeader>
                <DialogTitle>{first.productName}</DialogTitle>
                <DialogDescription>
                  {first.characteristic} · {first.product.glassType} — {groupRows.length} fabricante{groupRows.length !== 1 ? "s" : ""}, estoque por loja.
                </DialogDescription>
              </DialogHeader>
              <div className="mt-4 space-y-4 overflow-y-auto max-h-[60vh]">
                {groupRows.map((row) => (
                  <div key={`${row.product.id}-${row.manufacturerId}-${row.lado ?? ""}`} className="rounded-2xl border border-border overflow-hidden">
                    <div className="bg-slate-50 px-4 py-2 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-900 text-sm">{row.manufacturer}</span>
                        {row.lado && <span className="rounded border border-slate-300 px-1.5 text-xs font-semibold text-slate-600">Lado {row.lado}</span>}
                        {(row.store1Special + row.store2Special) > 0 && <span className="rounded bg-amber-100 px-1.5 text-xs font-semibold text-amber-700">Cond. especial: {mergeSpecialText([row.store1SpecialText, row.store2SpecialText])}</span>}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${(row.store1Quantity + row.store2Quantity) > 0 ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-700"}`}>
                          {row.store1Quantity + row.store2Quantity} un.
                        </span>
                        {!readOnly && (
                          <>
                            <button
                              type="button"
                              title="Alterar este fabricante"
                              onClick={() => navigate(`/app/produtos?id=${row.product.id}&mf=${row.manufacturerId}&lado=${encodeURIComponent(row.lado ?? "")}`)}
                              className="flex size-7 items-center justify-center rounded-lg border border-border bg-white text-slate-500 transition-colors hover:border-primary hover:text-primary"
                            >
                              <Pencil className="size-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                    <table className="w-full text-sm">
                      <thead className="bg-white border-b border-border">
                        <tr>
                          <th className="px-4 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Loja</th>
                          <th className="px-4 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Estoque</th>
                          {showCostPrice && <th className="px-4 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Custo</th>}
                          <th className="px-4 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Venda</th>
                          <th className="px-4 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Localização</th>
                        </tr>
                      </thead>
                      <tbody>
                        {row.product.manufacturers
                          .find((m) => m.id === row.manufacturerId)
                          ?.inventories.filter((inv) => (inv.lado ?? null) === row.lado).map((inv) => (
                            <tr key={inv.id} className="border-t border-border">
                              <td className="px-4 py-2">{inv.storeName}</td>
                              <td className="px-4 py-2">{inv.stock}</td>
                              {showCostPrice && <td className="px-4 py-2">{formatCurrency(row.cost)}</td>}
                              <td className="px-4 py-2">{formatCurrency(row.price)}</td>
                              <td className="px-4 py-2 text-slate-500">{inv.location || "—"}</td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                ))}
              </div>
            </DialogContent>
          );
        })() : null}
      </Dialog>

      {/* Dialog de detalhe da condição especial */}
      <Dialog open={condDialog.open} onOpenChange={(open) => !open && setCondDialog((d) => ({ ...d, open: false }))}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Condição especial — {condDialog.productName}</DialogTitle>
            <DialogDescription>{condDialog.manufacturer}</DialogDescription>
          </DialogHeader>
          <div className="mt-2 divide-y divide-border rounded-xl border border-border overflow-hidden">
            {condDialog.items.length === 0 ? (
              <p className="p-4 text-sm text-slate-400">Nenhum item com condição especial encontrado.</p>
            ) : (
              condDialog.items.map((item, i) => (
                <div key={i} className="flex items-center justify-between px-4 py-3">
                  <div className="flex items-center gap-2">
                    <span className={`rounded px-2 py-0.5 text-xs font-bold ${item.condition === 'B' ? 'bg-amber-100 text-amber-700' : item.condition === 'R' ? 'bg-sky-100 text-sky-700' : 'bg-purple-100 text-purple-700'}`}>
                      {item.condition}
                    </span>
                    <span className="text-sm text-slate-700">{item.storeName}</span>
                  </div>
                  <span className="text-sm font-semibold text-slate-900">{item.stock} un.</span>
                </div>
              ))
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Dialog de fotos do produto */}
      <Dialog open={photoDialog.open} onOpenChange={(open) => !open && setPhotoDialog((d) => ({ ...d, open: false }))}>
        <DialogContent className="w-[60vw] max-w-[60vw]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Images className="size-5 text-primary" />
              Fotos — {photoDialog.productName}
            </DialogTitle>
            <DialogDescription>Imagens cadastradas para este produto.</DialogDescription>
          </DialogHeader>
          <div className="mt-2">
            {photoDialog.loading ? (
              <p className="py-8 text-center text-sm text-slate-500">Carregando fotos...</p>
            ) : photoDialog.urls.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-400">Nenhuma foto cadastrada para este produto.</p>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {photoDialog.urls.map((url, i) => (
                  <a key={i} href={url} target="_blank" rel="noopener noreferrer">
                    <img
                      src={url}
                      alt={`Foto ${i + 1}`}
                      className="aspect-square w-full rounded-xl border border-border object-contain bg-slate-100 shadow-sm transition hover:opacity-90"
                    />
                  </a>
                ))}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Dialog de edição de lado */}
      <Dialog open={ladoDialog.open} onOpenChange={(open) => !open && setLadoDialog((d) => ({ ...d, open: false }))}>
        <DialogContent className="max-w-xs">
          <DialogHeader>
            <DialogTitle>Editar lado</DialogTitle>
            <DialogDescription>
              {ladoDialog.row?.productName} — {ladoDialog.row?.manufacturer}
            </DialogDescription>
          </DialogHeader>
          <div className="mt-4 space-y-4">
            <Select
              value={ladoDialog.value}
              onChange={(e) => setLadoDialog((d) => ({ ...d, value: e.target.value }))}
            >
              <option value="">Sem lado</option>
              <option value="D">D — Direito</option>
              <option value="E">E — Esquerdo</option>
              <option value="D/E">D/E — Ambos</option>
            </Select>
            {ladoDialog.error && <p className="text-sm text-rose-600">{ladoDialog.error}</p>}
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setLadoDialog((d) => ({ ...d, open: false }))}>
                <X className="size-3.5" /> Cancelar
              </Button>
              <Button size="sm" onClick={handleSaveLado} disabled={ladoDialog.saving}>
                <Check className="size-3.5" /> {ladoDialog.saving ? "Salvando..." : "Salvar"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Dialog de detalhes mobile */}
      <Dialog open={!!mobileDetail} onOpenChange={(open) => !open && setMobileDetail(null)}>
        {mobileDetail && (() => {
          const row = mobileDetail;
          const showLado = !/parabrisa|vigia/i.test(row.product.glassType);
          const mf = row.product.manufacturers.find((m) => m.id === row.manufacturerId);
          return (
            <DialogContent className="max-w-sm">
              <DialogHeader>
                <DialogTitle>{row.productName}</DialogTitle>
                <DialogDescription>
                  {row.characteristic}{showLado && row.lado ? ` · Lado ${row.lado}` : ""} · {row.manufacturer}
                </DialogDescription>
              </DialogHeader>
              <div className="mt-2 space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  {(mf?.inventories ?? []).filter((inv) => (inv.lado ?? null) === row.lado).map((inv) => (
                    <div key={inv.id} className="rounded-xl border border-border bg-slate-50 p-3">
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{inv.storeName}</p>
                      <p className="mt-1 text-2xl font-bold text-slate-900">{inv.stock} <span className="text-sm font-normal text-slate-400">un.</span></p>
                      {inv.location && <p className="mt-1 text-xs text-slate-500"><span className="text-slate-400">Loc: </span>{inv.location}</p>}
                    </div>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-3 text-sm">
                  {showCostPrice && (
                    <div className="rounded-xl border border-border bg-white p-3">
                      <p className="text-xs text-slate-400">Preço compra</p>
                      <p className="font-semibold text-slate-900">{formatCurrency(row.cost)}</p>
                    </div>
                  )}
                  <div className="rounded-xl border border-border bg-white p-3">
                    <p className="text-xs text-slate-400">Última compra</p>
                    <p className="font-semibold text-slate-900">{formatMonthYear(row.lastPurchaseDate) || "—"}</p>
                  </div>
                </div>
                {row.product.compatibilities.length > 0 && (
                  <div className="rounded-xl border border-border bg-white p-3">
                    <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Veículos compatíveis</p>
                    <ul className="space-y-1">
                      {dedupeCompatibilities(row.product.compatibilities).map((c) => (
                        <li key={c.id} className="text-xs text-slate-700">
                          {c.automaker} {c.model}{c.generation ? ` · ${c.generation}` : ""}{(c.startYear || c.endYear) ? ` · ${c.startYear}/${c.endYear}` : ""}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </DialogContent>
          );
        })()}
      </Dialog>

      {/* Dialog de exclusão de produto */}
      <Dialog open={deleteDialog.open} onOpenChange={(open) => !open && setDeleteDialog((d) => ({ ...d, open: false }))}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Excluir produto</DialogTitle>
            <DialogDescription>
              <strong>{deleteDialog.row?.productName}</strong> será excluído permanentemente, incluindo todos os registros de estoque, lados e fabricantes. Esta ação não pode ser desfeita.
            </DialogDescription>
          </DialogHeader>
          {deleteBlocked && (
            <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800">
              Este produto tem saldo em outra loja. Apenas um administrador pode excluí-lo.
            </p>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" size="sm" onClick={() => setDeleteDialog((d) => ({ ...d, open: false }))}>
              <X className="size-3.5" /> Cancelar
            </Button>
            <Button
              size="sm"
              className="bg-red-600 hover:bg-red-700 text-white"
              onClick={handleDeleteProduct}
              disabled={deleteDialog.deleting || deleteBlocked}
            >
              <Trash2 className="size-3.5" /> {deleteDialog.deleting ? "Excluindo..." : "Excluir"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

