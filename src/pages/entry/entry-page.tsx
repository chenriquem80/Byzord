import { useEffect, useMemo, useRef, useState } from "react";
import { findAlias, useBarcodeAliases } from "@/lib/barcode-aliases";
import { dedupeManufacturers } from "@/lib/manufacturers";
import { useNavigate } from "react-router-dom";
import { usePermissions } from "@/hooks/use-permissions";
import { canWriteStore } from "@/lib/permissions";
import { Camera, Check, Plus, QrCode, X } from "lucide-react";
import { SectionCard } from "@/components/shared/section-card";
import { LabelCard, parseLabelQr, type LabelData } from "@/components/shared/label-card";
import { isSameItem, normText, searchTermMatches } from "@/lib/product-match";
import { QrScannerDialog } from "@/components/shared/qr-scanner-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { products as mockProducts, stores as mockStores, suppliers } from "@/data/mock-data";
import { useAuth } from "@/contexts/auth-context";
import { formatCurrency } from "@/lib/format";
import { supabase, selectAll } from "@/lib/database";
import type { Product } from "@/types/domain";

type Manufacturer = Product["manufacturers"][0];

type SearchRow = {
  product: Product;
  mf: Manufacturer;
  totalStock: number;
};

type EntryItem = {
  key: string;
  product: Product;
  mf: Manufacturer;
  quantities: Record<string, string>;
  locations: Record<string, string>;
  /** Lojas em que a localização foi digitada nesta entrada */
  editedLocations?: Record<string, boolean>;
  cost: number;
};

export function EntryPage() {
  const { readOnly, showCostPrice } = usePermissions();
  const { user: authUser } = useAuth();
  const isAdmin = authUser?.role === "ADMIN";
  const navigate = useNavigate();
  const [products, setProducts] = useState<Product[]>(mockProducts);
  const [stores, setStores] = useState(mockStores);
  const [codeQuery, setCodeQuery] = useState("");
  const [glassTypeFilter, setGlassTypeFilter] = useState("");
  const [entryItems, setEntryItems] = useState<EntryItem[]>([]);
  const [suppliersList, setSuppliersList] = useState<string[]>(suppliers.map((s) => s.name));
  const [showAddSupplier, setShowAddSupplier] = useState(false);
  const [newSupplier, setNewSupplier] = useState("");
  const newSupplierRef = useRef<HTMLInputElement>(null);
  const [selectedSupplier, setSelectedSupplier] = useState(suppliers[0].name);
  const [manufacturersList, setManufacturersList] = useState<string[]>([]);
  const [selectedManufacturer, setSelectedManufacturer] = useState("");
  const [showAddManufacturer, setShowAddManufacturer] = useState(false);
  const [newManufacturer, setNewManufacturer] = useState("");
  const newManufacturerRef = useRef<HTMLInputElement>(null);
  const [purchaseDate, setPurchaseDate] = useState(new Date().toISOString().split("T")[0]);
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [note, setNote] = useState("");
  const [entryPhoto, setEntryPhoto] = useState<string | null>(null);
  const entryPhotoRef = useRef<HTMLInputElement>(null);
  const [isTypeB, setIsTypeB] = useState(false);
  const [isTypeR, setIsTypeR] = useState(false);
  const [isLadoD, setIsLadoD] = useState(false);
  const [isLadoE, setIsLadoE] = useState(false);
  const [isLadoA, setIsLadoA] = useState(false);
  const [selectedStoreId, setSelectedStoreId] = useState<string>("all");
  const [saving, setSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [showPrintDialog, setShowPrintDialog] = useState(false);
  const entryListRef = useRef<HTMLDivElement>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  // Códigos antigos de cadastros unificados
  const barcodeAliases = useBarcodeAliases();
  const [scanMessage, setScanMessage] = useState<{ type: "ok" | "warn" | "error"; text: string } | null>(null);

  useEffect(() => {
    async function fetchData() {
      if (!supabase) return;
      const [storesResp, productsResp, mfResp, invResp, compatResp] = await Promise.all([
        supabase.from("stores").select("*"),
        selectAll("products"),
        selectAll("product_manufacturers"),
        selectAll("product_store_inventory"),
        supabase.from("product_vehicle_compatibility").select("*, vehicles(*)"),
      ]);
      const dbStores = storesResp.data ?? [];
      const rawProducts = productsResp.data ?? [];
      const rawMf = mfResp.data ?? [];
      const rawInv = invResp.data ?? [];
      const rawCompat = compatResp.data ?? [];

      if (dbStores.length > 0) {
        setStores(dbStores);
        // Usa a loja do funcionário logado como padrão; senão "all"
        const userStore = authUser?.storeId && dbStores.find((s: any) => s.id === authUser.storeId);
        if (userStore) setSelectedStoreId((authUser as any).storeId);
      }

      const uniqueSuppliers = [...new Set(rawMf.map((mf: any) => mf.supplier).filter(Boolean))] as string[];
      const uniqueManufacturers = [...new Set(rawMf.map((mf: any) => mf.manufacturer).filter(Boolean))] as string[];
      if (uniqueSuppliers.length > 0) {
        setSuppliersList(uniqueSuppliers);
        setSelectedSupplier(uniqueSuppliers[0]);
      }
      if (uniqueManufacturers.length > 0) setManufacturersList(uniqueManufacturers);

      if (rawProducts.length > 0) {
        const mapped: Product[] = rawProducts.map((p: any) => {
          const mfs = rawMf.filter((mf: any) => mf.product_id === p.id);
          const manufacturers: Manufacturer[] = mfs.map((mf: any) => {
            const mfId = mf.id;
            const invs = rawInv.filter(
              (inv: any) => inv.manufacturer_id === mfId
            );
            return {
              id: mf.id,
              manufacturer: mf.manufacturer ?? "",
              cost: mf.cost ?? mf.current_cost ?? 0,
              price: mf.price ?? mf.sale_price ?? 0,
              lastPurchaseDate: mf.last_purchase_date ?? "",
              supplier: mf.supplier ?? "",
              inventories: invs.map((inv: any) => {
                const invStore = dbStores.find((s: any) => s.id === inv.store_id);
                return {
                  id: inv.id,
                  storeId: inv.store_id,
                  storeName: invStore?.name ?? "",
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
        setProducts(mapped);
      }
      setLoaded(true);
    }
    fetchData();
  }, []);

  const lastItem = entryItems.length > 0 ? entryItems[entryItems.length - 1] : null;

  /**
   * Localização que vai na etiqueta: a digitada na entrada (loja selecionada; senão a loja que
   * está recebendo quantidade; senão qualquer uma preenchida), e só então a já cadastrada.
   */
  function labelLocation(item: EntryItem): string {
    const typed = (storeId: string) => locationFor(item, storeId).trim();
    if (selectedStoreId !== "all" && typed(selectedStoreId)) return typed(selectedStoreId);
    const receiving = stores.find((s: any) => Number(item.quantities[s.id] ?? 0) > 0 && typed(s.id));
    if (receiving) return typed(receiving.id);
    const anyTyped = stores.find((s: any) => typed(s.id));
    if (anyTyped) return typed(anyTyped.id);
    const inventories = targetOf(item).mf?.inventories ?? item.mf.inventories;
    return (inventories.find((inv) => inv.storeId === selectedStoreId) ?? inventories[0])?.location ?? "";
  }

  const chosenLado: string | null = [isLadoA && "A", isLadoD && "D", isLadoE && "E"].filter(Boolean).join("/") || null;

  /** Lados já cadastrados no item (usa o lado do produto quando o fabricante ainda não tem estoque). */
  function ladosOf(product: Product, mf?: Manufacturer): (string | null)[] {
    const lados = [...new Set((mf?.inventories ?? []).map((inv) => inv.lado ?? null))];
    return lados.length > 0 ? lados : [product.lado ?? null];
  }

  /**
   * Registro que recebe a entrada. Com outro fabricante escolhido, usa o já cadastrado neste
   * produto ou em outro cadastro do mesmo item ("PALIO" e "PALIO "), para não abrir uma
   * segunda linha no Estoque. Sem mf, o fabricante ainda não existe e será criado.
   */
  function targetOf(item: EntryItem): { product: Product; mf?: Manufacturer } {
    const wanted = normText(selectedManufacturer);
    if (!wanted || wanted === normText(item.mf.manufacturer)) return { product: item.product, mf: item.mf };
    const own = item.product.manufacturers.find((m) => normText(m.manufacturer) === wanted);
    if (own) return { product: item.product, mf: own };
    const lados = chosenLado ? [chosenLado] : ladosOf(item.product, item.mf);
    for (const product of products) {
      if (product.id === item.product.id || !isSameItem(product, item.product)) continue;
      const mf = product.manufacturers.find((m) => normText(m.manufacturer) === wanted);
      if (mf && ladosOf(product, mf).some((l) => lados.includes(l))) return { product, mf };
    }
    return { product: item.product };
  }

  /** Localização da loja: a digitada; senão a do registro que vai receber a entrada. */
  function locationFor(item: EntryItem, storeId: string): string {
    const typed = item.locations[storeId] ?? "";
    const { mf } = targetOf(item);
    if (item.editedLocations?.[storeId] || !mf || mf.id === item.mf.id) return typed;
    return mf.inventories.find((inv) => inv.storeId === storeId)?.location || typed;
  }

  /** Lado que recebe a entrada: o marcado na tela; senão o do próprio item, se não houver dúvida. */
  function resolveLado(item: EntryItem): { lado: string | null; ambiguous: boolean } {
    if (chosenLado) return { lado: chosenLado, ambiguous: false };
    const target = targetOf(item);
    const lados = ladosOf(target.product, target.mf);
    if (lados.length === 1) return { lado: lados[0], ambiguous: false };
    return { lado: null, ambiguous: !lados.includes(null) };
  }

  const currentLabel = useMemo(() => {
    if (!lastItem) return null;
    // A etiqueta leva o nome do produto (a lista de compatíveis pode ter outro veículo primeiro)
    const vehicleLabel = lastItem.product.name;
    const yearRange = "";
    const dateLabel = purchaseDate
      ? new Date(purchaseDate + "T00:00:00").toLocaleDateString("pt-BR", { month: "numeric", year: "numeric" })
      : "";
    return {
      vehicleLabel,
      yearRange,
      feature: lastItem.product.feature,
      glassType: lastItem.product.glassType,
      lado: resolveLado(lastItem).lado,
      manufacturer: selectedManufacturer || lastItem.mf.manufacturer,
      supplier: selectedSupplier,
      location: labelLocation(lastItem),
      purchaseSummary: `${lastItem.cost} - ${dateLabel}`,
      storeName: stores[0]?.name ?? "",
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastItem, selectedManufacturer, selectedSupplier, isLadoA, isLadoD, isLadoE, selectedStoreId, stores]);

  const totalQuantity = useMemo(
    () =>
      entryItems.reduce((sum, item) =>
        sum + Object.values(item.quantities).reduce((s, v) => s + (Number(v) > 0 ? Number(v) : 0), 0),
        0,
      ),
    [entryItems],
  );

  const searchResults = useMemo<SearchRow[]>(() => {
    const terms = codeQuery.toLowerCase().split(/\s+/).filter(Boolean);
    const seen = new Set<string>();
    return products
      .filter((item) => {
        const matchesType = glassTypeFilter ? item.glassType === glassTypeFilter : true;
        if (!matchesType) return false;
        if (terms.length === 0) return true;
        const compat = item.compatibilities.map((c) => `${c.automaker} ${c.model} ${c.generation} ${c.version}`).join(" ");
        const text = `${item.name} ${item.description} ${item.glassType} ${item.feature} ${item.brand} ${compat}`.toLowerCase();
        return terms.every((term) => searchTermMatches(text, term));
      })
      .flatMap((product) =>
        product.manufacturers.map((mf) => ({
          product,
          mf,
          totalStock: mf.inventories
            .filter((inv) => selectedStoreId === "all" || inv.storeId === selectedStoreId)
            .reduce((s, inv) => s + inv.stock, 0),
        })),
      )
      .filter((row) => {
        const key = `${row.product.id}-${row.mf.manufacturer}-${row.mf.cost}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
  }, [codeQuery, glassTypeFilter, products, selectedStoreId]);

  function handleAddItem(row: SearchRow, initialQty = 0) {
    const key = `${row.product.id}-${row.mf.id}-${Date.now()}`;
    const quantities: Record<string, string> = {};
    const locations: Record<string, string> = {};
    stores.forEach((store) => {
      quantities[store.id] = initialQty > 0 && store.id === selectedStoreId ? String(initialQty) : "0";
      const inv = row.mf.inventories.find((i) => i.storeId === store.id);
      locations[store.id] = inv?.location ?? "";
    });
    setEntryItems((prev) => [...prev, { key, product: row.product, mf: row.mf, quantities, locations, cost: row.mf.cost ?? 0 }]);
    setTimeout(() => entryListRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  }

  // Leitura do QR code da etiqueta: adiciona o produto/fabricante à entrada e
  // preenche lado e condição especial conforme a etiqueta
  function handleScan(raw: string) {
    setScannerOpen(false);
    const clean = raw.replace(/[^ -~]/g, "").trim();
    const parsed = parseLabelQr(clean);
    const code = parsed ? parsed.productCode.replace(/[^ -~]/g, "").trim() : clean;
    const norm = (v?: string | null) => (v ?? "").trim().toLocaleUpperCase("pt-BR");
    // Etiqueta de um cadastro que foi unificado: o código antigo leva ao cadastro que ficou
    const alias = findAlias(barcodeAliases, code);
    const candidates = products.filter((p) => {
      if (alias && alias.productId === p.id) return true;
      const bc = (p.barcode ?? "").replace(/[^ -~]/g, "").trim();
      if (bc && (bc === code || code.endsWith(bc) || bc.endsWith(code))) return true;
      // Produto sem código de barras: a etiqueta usa o nome como código
      return !bc && norm(p.name) === norm(code);
    });
    // Lados cadastrados como produtos separados: prefere o que tem o fabricante e o lado da etiqueta
    const matchesLado = (p: Product, mf: Manufacturer) => ladosOf(p, mf).some((l) => norm(l) === norm(parsed?.lado));
    // e procura também nos outros cadastros do mesmo item
    const sameItems = products.filter((p) => !candidates.includes(p) && candidates.some((c) => isSameItem(c, p)));
    const found = [...candidates, ...sameItems].find((p) => parsed && p.manufacturers.some((m) => norm(m.manufacturer) === norm(parsed.manufacturer) && matchesLado(p, m)))
      ?? candidates.find((p) => parsed && p.manufacturers.some((m) => matchesLado(p, m)))
      ?? candidates[0];
    if (!found) {
      setScanMessage({ type: "error", text: `Produto não encontrado para o código "${code}". Busque pelo nome ou cadastre em Novo Item.` });
      return;
    }
    if (found.manufacturers.length === 0) {
      setScanMessage({ type: "error", text: `${found.name} não tem fabricante cadastrado. Cadastre o fabricante em Produtos.` });
      return;
    }
    const byName = parsed?.manufacturer
      ? found.manufacturers.find((m) => norm(m.manufacturer) === norm(parsed.manufacturer))
      : undefined;
    const mf = byName ?? found.manufacturers.find((m) => m.id === alias?.manufacturerId) ?? found.manufacturers[0];

    if (parsed) {
      // Etiqueta nova: lado e condição vêm do QR
      const lados = (parsed.lado ?? "").toUpperCase().split("/");
      setIsLadoA(lados.includes("A"));
      setIsLadoD(lados.includes("D"));
      setIsLadoE(lados.includes("E"));
      const cond = (parsed.specialCondition ?? "").toUpperCase();
      setIsTypeB(cond.includes("B"));
      setIsTypeR(cond.includes("R"));
      if (parsed.manufacturer) {
        if (!manufacturersList.includes(mf.manufacturer) && byName) setManufacturersList((prev) => [...prev, mf.manufacturer]);
        if (!byName && !manufacturersList.includes(parsed.manufacturer)) setManufacturersList((prev) => [...prev, parsed.manufacturer!]);
        setSelectedManufacturer(byName ? mf.manufacturer : parsed.manufacturer);
      }
    }

    const row: SearchRow = { product: found, mf, totalStock: 0 };
    if (isAlreadyAdded(row)) {
      setScanMessage({ type: "warn", text: `${found.name} (${mf.manufacturer}) já está na entrada. Ajuste a quantidade abaixo.` });
    } else {
      handleAddItem(row, 1);
      const extras = [
        parsed?.lado ? `lado ${parsed.lado}` : null,
        parsed?.specialCondition ? `condição ${parsed.specialCondition}` : null,
      ].filter(Boolean).join(", ");
      const warn = !parsed
        ? " Etiqueta antiga: confira fabricante, lado e condição."
        : parsed.manufacturer && !byName ? ` Fabricante ${parsed.manufacturer} ainda não existe neste produto e será criado ao salvar.` : "";
      setScanMessage({
        type: warn ? "warn" : "ok",
        text: `${found.name} — ${byName?.manufacturer ?? mf.manufacturer} adicionado${extras ? ` (${extras})` : ""}.${warn}`,
      });
    }
  }

  function updateItemCost(key: string, value: string) {
    setEntryItems((prev) =>
      prev.map((item) => item.key === key ? { ...item, cost: parseFloat(value) || 0 } : item)
    );
  }

  function updateItemLocation(key: string, storeId: string, value: string) {
    setEntryItems((prev) =>
      prev.map((item) =>
        item.key === key
          ? { ...item, locations: { ...item.locations, [storeId]: value }, editedLocations: { ...item.editedLocations, [storeId]: true } }
          : item,
      ),
    );
  }

  function updateItemQuantity(key: string, storeId: string, value: string) {
    setEntryItems((prev) =>
      prev.map((item) =>
        item.key === key
          ? { ...item, quantities: { ...item.quantities, [storeId]: value } }
          : item,
      ),
    );
  }

  function removeItem(key: string) {
    setEntryItems((prev) => prev.filter((item) => item.key !== key));
  }

  function handleAddManufacturer() {
    const trimmed = newManufacturer.trim();
    if (!trimmed || manufacturersList.includes(trimmed)) return;
    setManufacturersList((prev) => [...prev, trimmed]);
    setSelectedManufacturer(trimmed);
    setShowAddManufacturer(false);
    setNewManufacturer("");
  }

  function handleAddSupplier() {
    const trimmed = newSupplier.trim();
    if (!trimmed || suppliersList.includes(trimmed)) return;
    setSuppliersList((prev) => [...prev, trimmed]);
    setSelectedSupplier(trimmed);
    setShowAddSupplier(false);
    setNewSupplier("");
  }

  // Fecha o diálogo ao imprimir; com vários itens, só depois da última etiqueta
  const printedKeys = useRef(new Set<string>());
  function handleLabelPrinted(key: string) {
    printedKeys.current.add(key);
    if (entryItems.every((item) => printedKeys.current.has(item.key))) closePrintDialog();
  }

  function closePrintDialog() {
    printedKeys.current.clear();
    setShowPrintDialog(false);
    handleCancel();
  }

  async function handleSaveEntry() {
    if (!supabase || entryItems.length === 0) return;
    const ambiguousItem = entryItems.find((item) => resolveLado(item).ambiguous);
    if (ambiguousItem) {
      setSaveError(`${ambiguousItem.product.name} tem estoque em mais de um lado. Marque o lado (D, E ou A) antes de salvar.`);
      return;
    }
    setSaving(true);
    const specialCond: string | null = isTypeB && isTypeR ? "BR" : isTypeB ? "B" : isTypeR ? "R" : null;

    async function upsertInventory(mfId: string, storeId: string, ladoValue: string | null, qty: number, location?: string) {
      let q = supabase!
        .from("product_store_inventory")
        .select("id, stock")
        .eq("manufacturer_id", mfId)
        .eq("store_id", storeId);

      if (specialCond) q = q.eq("special_condition", specialCond);
      else q = q.is("special_condition", null);

      if (ladoValue) q = q.eq("lado", ladoValue);
      else q = q.is("lado", null);

      // limit(1): registros repetidos do mesmo lado não podem travar a entrada
      const { data: existing, error: selErr } = await (q as any).order("id").limit(1).maybeSingle();
      if (selErr) throw new Error(`Erro ao buscar inventário: ${selErr.message}`);

      if (existing) {
        const updateData: Record<string, any> = { stock: (existing.stock ?? 0) + qty };
        if (location !== undefined) updateData.location = location;
        const { error: updErr } = await supabase!
          .from("product_store_inventory")
          .update(updateData)
          .eq("id", existing.id);
        if (updErr) throw new Error(`Erro ao atualizar estoque: ${updErr.message}`);
      } else {
        const row: Record<string, any> = { manufacturer_id: mfId, store_id: storeId, stock: qty, min_quantity: 0 };
        if (specialCond) row.special_condition = specialCond;
        if (ladoValue) row.lado = ladoValue;
        if (location !== undefined) row.location = location;
        const { data: inserted, error: insErr } = await supabase!
          .from("product_store_inventory")
          .insert(row)
          .select("id, lado")
          .single();
        if (insErr) throw new Error(`Erro ao inserir estoque: ${insErr.message}`);
        if (ladoValue && (inserted as any)?.lado !== ladoValue) {
          throw new Error(
            `O lado "${ladoValue}" não foi salvo. A coluna "lado" existe no banco mas o schema cache do Supabase precisa ser recarregado: acesse Supabase → API → Reload Schema e tente novamente.`
          );
        }
      }
    }

    try {
      for (const item of entryItems) {
        const itemLado = resolveLado(item).lado;
        const existingMf = targetOf(item).mf;

        let mfId: string;
        if (existingMf) {
          mfId = existingMf.id;
        } else {
          const { data: newMfData, error: mfErr } = await supabase
            .from("product_manufacturers")
            .insert({
              product_id: item.product.id,
              manufacturer: selectedManufacturer,
              cost: item.cost,
              price: item.mf.price,
              supplier: selectedSupplier,
              last_purchase_date: purchaseDate || null,
            })
            .select()
            .single();
          if (mfErr) throw mfErr;
          mfId = newMfData.id;
        }

        for (const store of stores) {
          const qty = Number(item.quantities[store.id] ?? 0);
          if (qty <= 0 || !canWriteStore(authUser, store.id)) continue;
          await upsertInventory(mfId, store.id, itemLado, qty, locationFor(item, store.id));
        }

        if (existingMf) {
          await supabase.from("product_manufacturers")
            .update({ supplier: selectedSupplier, last_purchase_date: purchaseDate || null })
            .eq("id", mfId);
        }
      }
      // Registra movimentação no log
      for (const item of entryItems) {
        const mfName = selectedManufacturer || item.mf.manufacturer;
        const itemLado = resolveLado(item).lado;
        for (const store of stores) {
          const qty = Number(item.quantities[store.id] ?? 0);
          if (qty <= 0 || !canWriteStore(authUser, store.id)) continue;
          const noteParts = [
            itemLado ? `Lado: ${itemLado}` : null,
            specialCond ? `Condição: ${specialCond}` : null,
            invoiceNumber ? `NF: ${invoiceNumber}` : null,
            note || null,
          ].filter(Boolean);
          const { error: mvErr } = await supabase.from("stock_movements").insert({
            type: "Entrada",
            product_name: targetOf(item).product.name,
            store_name: store.name,
            manufacturer: mfName,
            user_name: authUser?.name ?? "",
            quantity: qty,
            note: noteParts.length > 0 ? noteParts.join(" | ") : null,
          });
          if (mvErr) {
            console.error("Erro ao registrar movimentação de entrada:", mvErr.message);
            setSaveError(`Entrada salva, mas falha ao registrar no log: ${mvErr.message}`);
          }
        }
      }
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 3000);
      setShowPrintDialog(true);
    } catch (err: any) {
      console.error("Erro ao salvar entrada:", err);
      setSaveError(err?.message ?? "Erro ao salvar entrada. Verifique o console.");
    } finally {
      setSaving(false);
    }
  }

  function handleCancel() {
    setEntryItems([]);
    setCodeQuery("");
    setGlassTypeFilter("");
    setSelectedManufacturer("");
    setShowAddSupplier(false);
    setNewSupplier("");
    setShowAddManufacturer(false);
    setNewManufacturer("");
    setIsLadoD(false);
    setIsLadoE(false);
    setIsLadoA(false);
    setSelectedStoreId(authUser?.storeId ?? "all");
  }

  const isAlreadyAdded = (row: SearchRow) =>
    entryItems.some((item) => item.product.id === row.product.id && item.mf.id === row.mf.id);

  return (
    <div className="space-y-6">
      <QrScannerDialog open={scannerOpen} onClose={() => setScannerOpen(false)} onScan={handleScan} />
      <SectionCard
        title="Nova entrada"
        description={loaded ? `${products.length} produto${products.length !== 1 ? "s" : ""} cadastrado${products.length !== 1 ? "s" : ""}` : "Carregando produtos..."}
      >
        <div className="space-y-6">
          {saveSuccess && (
            <div className="flex items-center gap-2 rounded-2xl bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-700">
              <Check className="size-4" />
              Entrada registrada com sucesso!
            </div>
          )}
          {saveError && (
            <div className="flex items-start justify-between gap-2 rounded-2xl bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">
              <span>{saveError}</span>
              <button type="button" onClick={() => setSaveError(null)} className="shrink-0">
                <X className="size-4" />
              </button>
            </div>
          )}

          <div className="grid gap-4 xl:grid-cols-[1.2fr_0.8fr]">
            <div className="space-y-4">
              {/* Search — igual ao estoque: texto + dropdown de tipo */}
              {!readOnly && (
                <Button type="button" className="w-full md:w-auto" onClick={() => { setScanMessage(null); setScannerOpen(true); }}>
                  <QrCode className="size-4" />
                  Ler QR code
                </Button>
              )}
              {scanMessage && (
                <div className={`flex items-start justify-between gap-2 rounded-2xl px-4 py-3 text-sm font-medium ${
                  scanMessage.type === "ok" ? "bg-emerald-50 text-emerald-700"
                    : scanMessage.type === "warn" ? "bg-amber-50 text-amber-800" : "bg-rose-50 text-rose-700"}`}>
                  <span>{scanMessage.text}</span>
                  <button type="button" onClick={() => setScanMessage(null)} className="shrink-0">
                    <X className="size-4" />
                  </button>
                </div>
              )}
              {/* Igual ao estoque: primeiro o tipo do item, depois o nome */}
              <div className="grid items-end gap-4 md:grid-cols-[16rem_1fr_auto]">
                <FormField label="1. Tipo do item">
                  <Select value={glassTypeFilter} onChange={(e) => setGlassTypeFilter(e.target.value)} placeholder="Selecione o tipo do item">
                    {[...new Set(products.map((p) => p.glassType).filter(Boolean))].map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </Select>
                </FormField>
                <FormField label="2. Produto">
                  <Input
                    value={codeQuery}
                    onChange={(e) => setCodeQuery(e.target.value)}
                    disabled={!glassTypeFilter}
                    placeholder={glassTypeFilter ? "Digite o nome do produto (ex: Parabrisa Gol)" : "Selecione primeiro o tipo do item"}
                    className="disabled:cursor-not-allowed disabled:bg-slate-50"
                  />
                </FormField>
                <Button variant="outline" onClick={() => navigate("/app/produtos")}>
                  <Plus className="size-4" />
                  Novo Item
                </Button>
              </div>

              {/* Search results — exibe assim que há texto ou filtro */}
              {(codeQuery.trim() || glassTypeFilter) && (
                <div className="overflow-hidden rounded-2xl border border-border bg-white shadow-sm">
                  <p className="border-b border-border px-4 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                    {searchResults.length} produto{searchResults.length !== 1 ? "s" : ""} encontrado{searchResults.length !== 1 ? "s" : ""}
                    {searchResults.length > 0 ? " — clique em Adicionar" : ""}
                  </p>
                  {searchResults.length > 0 && (
                    <div className="divide-y divide-border">
                      {searchResults.map((row, i) => {
                        const added = isAlreadyAdded(row);
                        return (
                          <div
                            key={`${row.product.id}-${i}`}
                            className="flex w-full items-center justify-between px-4 py-3"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <p className="font-semibold text-slate-900">{row.product.name}</p>
                                <span className="shrink-0 rounded-md bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
                                  {row.product.feature}
                                </span>
                              </div>
                              <p className="text-sm text-slate-500">
                                {row.product.glassType} • {row.product.brand}{ladosOf(row.product, row.mf).some(Boolean) ? ` • Lado ${ladosOf(row.product, row.mf).filter(Boolean).join(" e ")}` : ""}
                              </p>
                              <p className="mt-0.5 text-xs font-medium text-slate-400">
                                Fabricante: {row.mf.manufacturer}{showCostPrice ? ` • Custo: ${formatCurrency(row.mf.cost)}` : ""}
                              </p>
                            </div>
                            <div className="ml-4 flex shrink-0 items-center gap-2">
                              <span className={`rounded-full px-3 py-1 text-xs font-semibold ${row.totalStock > 0 ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-700"}`}>
                                {row.totalStock} un.
                              </span>
                              {added ? (
                                <span className="rounded-full border border-border px-3 py-1 text-xs font-semibold text-slate-400">
                                  Adicionado
                                </span>
                              ) : (
                                <Button size="sm" onClick={() => handleAddItem(row)}>
                                  <Plus className="size-3.5" />
                                  Adicionar
                                </Button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Entry items list */}
              {entryItems.length > 0 && (
                <div ref={entryListRef} className="space-y-4">
                  <p className="text-sm font-semibold text-slate-700">
                    Itens da entrada ({entryItems.length})
                  </p>

                  {/* Shared fields */}
                  <div className="grid gap-4 rounded-2xl border border-border bg-white p-4 md:grid-cols-2 xl:grid-cols-3">
                    {/* Linha 1: Fornecedor | Fabricante | Data da compra */}
                    <FormField label="Fornecedor">
                      {showAddSupplier ? (
                        <div className="flex gap-2">
                          <Input
                            ref={newSupplierRef}
                            value={newSupplier}
                            onChange={(e) => setNewSupplier(e.target.value)}
                            placeholder="Nome do fornecedor"
                            onKeyDown={(e) => e.key === "Enter" && handleAddSupplier()}
                          />
                          <Button type="button" size="sm" onClick={handleAddSupplier}><Check className="size-4" /></Button>
                          <Button type="button" size="sm" variant="outline" onClick={() => { setShowAddSupplier(false); setNewSupplier(""); }}><X className="size-4" /></Button>
                        </div>
                      ) : (
                        <div className="flex gap-2">
                          <Select value={selectedSupplier} onChange={(e) => setSelectedSupplier(e.target.value)} className="flex-1">
                            {suppliersList.map((s) => (
                              <option key={s} value={s}>{s}</option>
                            ))}
                          </Select>
                          <Button type="button" size="sm" variant="outline" onClick={() => { setShowAddSupplier(true); setTimeout(() => newSupplierRef.current?.focus(), 50); }}>
                            <Plus className="size-4" />
                          </Button>
                        </div>
                      )}
                    </FormField>
                    <FormField label="Fabricante">
                      {showAddManufacturer ? (
                        <div className="flex gap-2">
                          <Input
                            ref={newManufacturerRef}
                            value={newManufacturer}
                            onChange={(e) => setNewManufacturer(e.target.value)}
                            placeholder="Nome do fabricante"
                            onKeyDown={(e) => e.key === "Enter" && handleAddManufacturer()}
                          />
                          <Button type="button" size="sm" onClick={handleAddManufacturer}><Check className="size-4" /></Button>
                          <Button type="button" size="sm" variant="outline" onClick={() => { setShowAddManufacturer(false); setNewManufacturer(""); }}><X className="size-4" /></Button>
                        </div>
                      ) : (
                        <div className="flex gap-2">
                          <Select value={selectedManufacturer} onChange={(e) => setSelectedManufacturer(e.target.value)} className="flex-1">
                            <option value="">Selecione</option>
                            {manufacturersList.map((m) => (
                              <option key={m} value={m}>{m}</option>
                            ))}
                          </Select>
                          <Button type="button" size="sm" variant="outline" onClick={() => { setShowAddManufacturer(true); setTimeout(() => newManufacturerRef.current?.focus(), 50); }}>
                            <Plus className="size-4" />
                          </Button>
                        </div>
                      )}
                    </FormField>
                    <FormField label="Data da compra">
                      <Input value={purchaseDate} onChange={(e) => setPurchaseDate(e.target.value)} type="date" />
                    </FormField>

                    {/* Linha 2: Loja | Condição especial | Número da NF */}
                    <FormField label="Loja">
                      {/* Entrada só na loja do usuário; administrador escolhe qualquer loja */}
                      <Select value={selectedStoreId} onChange={(e) => setSelectedStoreId(e.target.value)} disabled={!isAdmin}>
                        {isAdmin && <option value="all">Todas as lojas</option>}
                        {stores.map((s: any) => (
                          <option key={s.id} value={s.id}>{s.name}</option>
                        ))}
                      </Select>
                    </FormField>
                    <FormField label="Condição especial">
                      <div className="flex items-center gap-4 rounded-xl border border-border bg-white px-4 py-2.5 shadow-sm">
                        <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
                          <input type="checkbox" checked={isTypeB} onChange={(e) => setIsTypeB(e.target.checked)} className="size-4 accent-primary" />
                          B
                        </label>
                        <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
                          <input type="checkbox" checked={isTypeR} onChange={(e) => setIsTypeR(e.target.checked)} className="size-4 accent-primary" />
                          R
                        </label>
                      </div>
                    </FormField>
                    <FormField label="Número da NF">
                      <Input value={invoiceNumber} onChange={(e) => setInvoiceNumber(e.target.value)} placeholder="000123" />
                    </FormField>

                    {/* Linha 3: Lado | Foto */}
                    <FormField label="Lado">
                      <div className="flex items-center gap-4 rounded-xl border border-border bg-white px-4 py-2.5 shadow-sm">
                        <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
                          <input type="checkbox" checked={isLadoD} onChange={(e) => setIsLadoD(e.target.checked)} className="size-4 accent-primary" />
                          D
                        </label>
                        <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
                          <input type="checkbox" checked={isLadoE} onChange={(e) => setIsLadoE(e.target.checked)} className="size-4 accent-primary" />
                          E
                        </label>
                        <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
                          <input type="checkbox" checked={isLadoA} onChange={(e) => setIsLadoA(e.target.checked)} className="size-4 accent-primary" />
                          A
                        </label>
                      </div>
                    </FormField>
                    <FormField label="Foto">
                      <input
                        ref={entryPhotoRef}
                        type="file"
                        accept="image/*"
                        capture="environment"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          const reader = new FileReader();
                          reader.onload = (ev) => setEntryPhoto(ev.target?.result as string);
                          reader.readAsDataURL(file);
                        }}
                      />
                      {entryPhoto ? (
                        <div className="relative w-fit">
                          <img
                            src={entryPhoto}
                            alt="Foto da entrada"
                            className="h-24 w-36 rounded-xl border border-border object-cover"
                          />
                          <button
                            type="button"
                            onClick={() => setEntryPhoto(null)}
                            className="absolute -right-2 -top-2 rounded-full border border-border bg-white p-0.5 text-slate-500 shadow hover:text-rose-600"
                          >
                            <X className="size-3.5" />
                          </button>
                        </div>
                      ) : (
                        <Button type="button" variant="outline" className="w-full" onClick={() => entryPhotoRef.current?.click()}>
                          <Camera className="size-4" />
                          Adicionar foto
                        </Button>
                      )}
                    </FormField>

                    {/* Linha 4: Observação (largura total) */}
                    <FormField label="Observação" className="md:col-span-2 xl:col-span-3">
                      <Textarea value={note} onChange={(e) => setNote(e.target.value)} />
                    </FormField>
                  </div>

                  {/* Per-item rows */}
                  {entryItems.map((item) => {
                    const itemTotal = Object.values(item.quantities).reduce(
                      (s, v) => s + (Number(v) > 0 ? Number(v) : 0), 0,
                    );
                    return (
                      <div
                        key={item.key}
                        className="overflow-hidden rounded-2xl border border-border bg-white shadow-sm"
                      >
                        <div className="flex items-start justify-between border-b border-border bg-slate-50 px-4 py-3">
                          <div>
                            <p className="font-semibold text-slate-900">
                              {item.product.name}
                            </p>
                            <p className="text-sm text-slate-500">
                              {item.product.glassType} • {item.product.feature}{resolveLado(item).lado ? ` • Lado ${resolveLado(item).lado}` : ""} • Fabricante: {item.mf.manufacturer}{showCostPrice ? ` • Custo: ${formatCurrency(item.mf.cost)}` : ""}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => removeItem(item.key)}
                            className="ml-4 shrink-0 rounded-full p-1 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600"
                          >
                            <X className="size-4" />
                          </button>
                        </div>

                        <div className="divide-y divide-border">
                          {stores.filter((store: any) => selectedStoreId === "all" || store.id === selectedStoreId).map((store) => {
                            const inventory =
                              targetOf(item).mf?.inventories.find((inv) => inv.storeId === store.id);
                            return (
                              <div
                                key={store.id}
                                className={`grid gap-4 px-4 py-3 ${showCostPrice ? "md:grid-cols-[1.2fr_0.8fr_1fr_0.8fr]" : "md:grid-cols-[1.2fr_0.8fr_1fr]"}`}
                              >
                                <div>
                                  <p className="font-medium text-slate-800">{store.name}</p>
                                  <p className="text-sm text-slate-500">
                                    Estoque atual: {inventory?.stock ?? 0}
                                  </p>
                                </div>
                                <div>
                                  <p className="text-xs uppercase tracking-[0.12em] text-slate-500">Quantidade</p>
                                  <Input
                                    type="number"
                                    min="0"
                                    value={item.quantities[store.id] ?? "0"}
                                    onChange={(e) => updateItemQuantity(item.key, store.id, e.target.value)}
                                  />
                                </div>
                                <div>
                                  <p className="text-xs uppercase tracking-[0.12em] text-slate-500">Localização</p>
                                  <Input
                                    value={locationFor(item, store.id)}
                                    onChange={(e) => updateItemLocation(item.key, store.id, e.target.value)}
                                    placeholder="Ex: 45B"
                                  />
                                </div>
                                {showCostPrice && (
                                  <div>
                                    <p className="text-xs uppercase tracking-[0.12em] text-slate-500">Custo (R$)</p>
                                    <Input
                                      type="number"
                                      step="0.01"
                                      min="0"
                                      value={item.cost}
                                      onChange={(e) => updateItemCost(item.key, e.target.value)}
                                    />
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>

                        <div className="border-t border-border bg-slate-50 px-4 py-2 text-right text-xs font-medium text-slate-500">
                          Subtotal: <span className="font-semibold text-slate-800">{itemTotal} un.</span>
                        </div>
                      </div>
                    );
                  })}

                  {!readOnly && (
                    <div className="flex flex-col gap-3 md:flex-row">
                      <Button
                        size="lg"
                        onClick={handleSaveEntry}
                        disabled={saving || totalQuantity <= 0}
                      >
                        {saving ? "Salvando..." : "Adicionar"}
                      </Button>
                      <Button size="lg" variant="outline" onClick={handleCancel}>
                        Cancelar
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Right column */}
            <div className="space-y-4">
              <div className="rounded-2xl border border-border bg-slate-50 p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Resumo da entrada
                </p>
                <p className="mt-1 text-2xl font-bold text-slate-950">{totalQuantity} un.</p>
                <p className="text-xs text-slate-400">
                  {selectedStoreId === "all"
                    ? stores.map((s: any) => s.name).join(" + ")
                    : (stores.find((s: any) => s.id === selectedStoreId) as any)?.name ?? ""}
                </p>
              </div>

              {lastItem && currentLabel && (
                <div className="rounded-3xl border border-dashed border-border bg-slate-100 p-5">
                  <LabelCard
                    label={{
                      productCode: targetOf(lastItem).product.barcode || lastItem.product.name,
                      vehicleLabel: currentLabel.vehicleLabel,
                      yearRange: currentLabel.yearRange,
                      feature: currentLabel.feature,
                      lado: currentLabel.lado,
                      glassType: currentLabel.glassType,
                      manufacturer: currentLabel.manufacturer,
                      supplier: currentLabel.supplier,
                      location: currentLabel.location,
                      purchaseSummary: currentLabel.purchaseSummary,
                      specialCondition: isTypeB && isTypeR ? "BR" : isTypeB ? "B" : isTypeR ? "R" : null,
                    }}
                    wrapperClassName="flex flex-col items-center gap-3"
                  />
                </div>
              )}
            </div>
          </div>
        </div>
      </SectionCard>

      {/* Diálogo pós-entrada: imprimir etiqueta */}
      <Dialog open={showPrintDialog} onOpenChange={(open) => { if (!open) closePrintDialog(); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Entrada registrada!</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-slate-600">Deseja imprimir a{entryItems.length > 1 ? "s" : ""} etiqueta{entryItems.length > 1 ? "s" : ""}?</p>
          <div className="mt-4 space-y-6">
            {entryItems.map((item) => {
              const vehicleLabel = item.product.name;
              const yearRange = "";
              const dateLabel = purchaseDate
                ? new Date(purchaseDate + "T00:00:00").toLocaleDateString("pt-BR", { month: "numeric", year: "numeric" })
                : "";
              const labelData: LabelData = {
                productCode: targetOf(item).product.barcode || item.product.name,
                vehicleLabel,
                yearRange,
                feature: item.product.feature,
                glassType: item.product.glassType,
                lado: resolveLado(item).lado,
                manufacturer: selectedManufacturer || item.mf.manufacturer,
                supplier: selectedSupplier,
                location: labelLocation(item),
                purchaseSummary: `${item.cost} - ${dateLabel}`,
                specialCondition: isTypeB && isTypeR ? "BR" : isTypeB ? "B" : isTypeR ? "R" : null,
              };
              return <LabelCard key={item.key} label={labelData} onPrint={() => handleLabelPrinted(item.key)} />;
            })}
          </div>
          <Button variant="outline" className="mt-4 w-full" onClick={closePrintDialog}>
            Fechar sem imprimir
          </Button>
        </DialogContent>
      </Dialog>
    </div>
  );
}
