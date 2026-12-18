import { useEffect, useMemo, useState } from "react";
import { findAlias, useBarcodeAliases } from "@/lib/barcode-aliases";
import { dedupeManufacturers } from "@/lib/manufacturers";
import { ArrowLeftRight, QrCode, Search } from "lucide-react";
import { parseLabelQr } from "@/components/shared/label-card";
import { QrScannerDialog } from "@/components/shared/qr-scanner-dialog";
import { SectionCard } from "@/components/shared/section-card";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { products as mockProducts, stores as mockStores } from "@/data/mock-data";
import { useAuth } from "@/contexts/auth-context";
import { supabase, selectAll } from "@/lib/database";
import { usePermissions } from "@/hooks/use-permissions";
import { canWriteStore } from "@/lib/permissions";
import { ReadOnlyNotice } from "@/components/shared/read-only-notice";
import type { Product } from "@/types/domain";
import { TransferHistory } from "./transfer-history";
import { searchTermMatches } from "@/lib/product-match";

type Manufacturer = Product["manufacturers"][0];

// Cada lado + condição especial tem saldo próprio e é transferido separadamente
const variantKey = (inv: { lado?: string | null; specialCondition?: string | null }) =>
  `${inv.lado ?? ""}|${inv.specialCondition ?? ""}`;

export function TransferPage() {
  const { user: authUser } = useAuth();
  const { readOnly } = usePermissions();
  const isAdmin = authUser?.role === "ADMIN";
  const [query, setQuery] = useState("");
  const [glassTypeFilter, setGlassTypeFilter] = useState("");
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [selectedManufacturerId, setSelectedManufacturerId] = useState("");
  const [selectedVariant, setSelectedVariant] = useState("");
  const [fromStoreId, setFromStoreId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [saving, setSaving] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [historyKey, setHistoryKey] = useState(0);
  const [scannerOpen, setScannerOpen] = useState(false);
  // Códigos antigos de cadastros unificados
  const barcodeAliases = useBarcodeAliases();
  const [scanError, setScanError] = useState<string | null>(null);

  const [allProducts, setAllProducts] = useState<Product[]>(mockProducts);
  const [allStores, setAllStores] = useState(mockStores);

  async function fetchData(): Promise<Product[]> {
    if (!supabase) return [];
    const [storesResp, productsResp, mfResp, invResp, compatResp] = await Promise.all([
      supabase.from("stores").select("*"),
      selectAll("products"),
      selectAll("product_manufacturers"),
      selectAll("product_store_inventory"),
      supabase.from("product_vehicle_compatibility").select("*, vehicles(*)"),
    ]);
    const stores = storesResp.data ?? [];
    const rawProducts = productsResp.data ?? [];
    const rawMf = mfResp.data ?? [];
    const rawInv = invResp.data ?? [];
    const rawCompat = compatResp.data ?? [];

    if (stores.length > 0) {
      setAllStores(stores);
      // Usa a loja do funcionário logado como origem; senão primeira da lista
      // Não-administrador: origem sempre a própria loja
      setFromStoreId((prev) => {
        const userStore = authUser?.storeId && stores.some((s: any) => s.id === authUser.storeId);
        if (userStore && authUser?.role !== "ADMIN") return authUser!.storeId!;
        if (prev && stores.some((s: any) => s.id === prev)) return prev;
        return userStore ? authUser!.storeId! : stores[0].id;
      });
    }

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
              const invStore = stores.find((s: any) => s.id === inv.store_id);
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
      setAllProducts(mapped);
      return mapped;
    }
    return [];
  }

  useEffect(() => { fetchData(); }, []);

  useEffect(() => {
    if (allStores.length > 0 && !fromStoreId) {
      setFromStoreId(allStores[0].id);
    }
  }, [allStores, fromStoreId]);

  const toStoreId = useMemo(() => {
    const others = allStores.filter((s) => s.id !== fromStoreId);
    return others[0]?.id ?? "";
  }, [fromStoreId, allStores]);

  const fromStore = allStores.find((s) => s.id === fromStoreId);
  const toStore = allStores.find((s) => s.id === toStoreId);

  const glassTypes = useMemo(
    () => [...new Set(allProducts.map((p) => p.glassType).filter(Boolean))].sort(),
    [allProducts],
  );

  const searchResults = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    let pool = allProducts;
    if (glassTypeFilter) pool = pool.filter((p) => p.glassType === glassTypeFilter);
    if (terms.length === 0) return [];
    return pool.filter((p) => {
      const compat = p.compatibilities.map((c) => `${c.automaker} ${c.model} ${c.generation} ${c.version}`).join(" ");
      const text = `${p.name} ${p.description} ${p.glassType} ${p.feature} ${p.brand} ${compat}`.toLowerCase();
      return terms.every((t) => searchTermMatches(text, t));
    });
  }, [query, glassTypeFilter, allProducts]);

  const selectedManufacturer: Manufacturer | undefined = selectedProduct?.manufacturers.find(
    (m) => m.id === selectedManufacturerId,
  );

  const variants = useMemo(() => {
    const map = new Map<string, { key: string; label: string; fromStock: number }>();
    for (const inv of selectedManufacturer?.inventories ?? []) {
      const key = variantKey(inv);
      const v = map.get(key) ?? {
        key,
        label: [inv.lado ? `Lado ${inv.lado}` : "Sem lado", inv.specialCondition ? `Condição ${inv.specialCondition}` : null].filter(Boolean).join(" • "),
        fromStock: 0,
      };
      if (inv.storeId === fromStoreId) v.fromStock += inv.stock;
      map.set(key, v);
    }
    return [...map.values()];
  }, [selectedManufacturer, fromStoreId]);

  // Variação ativa: a escolhida; senão a primeira com saldo na origem
  const activeVariant = variants.find((v) => v.key === selectedVariant)
    ?? variants.find((v) => v.fromStock > 0)
    ?? variants[0];

  const stockIn = (storeId: string) =>
    (selectedManufacturer?.inventories ?? [])
      .filter((i) => i.storeId === storeId && variantKey(i) === activeVariant?.key)
      .reduce((s, i) => s + i.stock, 0);
  const fromStock = stockIn(fromStoreId);
  const toStock = stockIn(toStoreId);

  function handleSelectProduct(product: Product) {
    setSelectedProduct(product);
    setSelectedManufacturerId(product.manufacturers[0]?.id ?? "");
    setSelectedVariant("");
    setQuery(product.name);
    setSuccessMessage(null);
    setErrorMessage(null);
  }

  // Leitura do QR code da etiqueta: seleciona produto, fabricante e lado/condição
  function handleScan(raw: string) {
    setScannerOpen(false);
    setScanError(null);
    const clean = raw.replace(/[^ -~]/g, "").trim();
    const parsed = parseLabelQr(clean);
    const code = parsed ? parsed.productCode.replace(/[^ -~]/g, "").trim() : clean;
    const norm = (v?: string | null) => (v ?? "").trim().toLocaleUpperCase("pt-BR");
    // Etiqueta de um cadastro que foi unificado: o código antigo leva ao cadastro que ficou
    const alias = findAlias(barcodeAliases, code);
    const candidates = allProducts.filter((p) => {
      if (alias && alias.productId === p.id) return true;
      const bc = (p.barcode ?? "").replace(/[^ -~]/g, "").trim();
      if (bc && (bc === code || code.endsWith(bc) || bc.endsWith(code))) return true;
      return !bc && norm(p.name) === norm(code);
    });
    const ladoOf = (p: Product, inv: { lado?: string | null }) => norm(inv.lado ?? p.lado);
    const found = candidates.find((p) => parsed && p.manufacturers.some((m) =>
        norm(m.manufacturer) === norm(parsed.manufacturer) && m.inventories.some((i) => ladoOf(p, i) === norm(parsed.lado))))
      ?? candidates.find((p) => parsed && p.manufacturers.some((m) => norm(m.manufacturer) === norm(parsed.manufacturer)))
      ?? candidates[0];
    if (!found) {
      setScanError(`Produto não encontrado para o código "${code}". Busque pelo nome.`);
      return;
    }
    const mf = (parsed?.manufacturer ? found.manufacturers.find((m) => norm(m.manufacturer) === norm(parsed.manufacturer)) : undefined)
      ?? found.manufacturers.find((m) => m.id === alias?.manufacturerId)
      ?? found.manufacturers[0];
    if (!mf) {
      setScanError(`${found.name} não tem fabricante cadastrado.`);
      return;
    }
    setGlassTypeFilter("");
    handleSelectProduct(found);
    setSelectedManufacturerId(mf.id);
    if (parsed) {
      const inv = mf.inventories.find((i) => ladoOf(found, i) === norm(parsed.lado) && norm(i.specialCondition) === norm(parsed.specialCondition));
      setSelectedVariant(inv ? variantKey(inv) : "");
    }
  }

  // Transferência cancelada na lista: atualiza os saldos mostrados acima
  async function handleCancelled() {
    setSuccessMessage(null);
    const fresh = await fetchData();
    setSelectedProduct((prev) => (prev ? fresh.find((p) => p.id === prev.id) ?? prev : prev));
  }

  async function handleTransfer() {
    setSuccessMessage(null);
    setErrorMessage(null);

    const qty = Number(quantity);
    if (!selectedProduct || !selectedManufacturer) {
      setErrorMessage("Selecione um produto.");
      return;
    }
    // Só transfere a partir da própria loja (administrador: qualquer origem)
    if (!canWriteStore(authUser, fromStoreId)) {
      setErrorMessage("Você só pode transferir itens a partir da loja em que está cadastrado.");
      return;
    }
    if (!qty || qty <= 0) {
      setErrorMessage("Informe uma quantidade válida.");
      return;
    }
    if (!supabase) {
      setErrorMessage("Banco de dados não disponível.");
      return;
    }

    setSaving(true);
    try {
      const mfId = selectedManufacturer.id;

      // Busca dados frescos do banco para evitar usar estado desatualizado
      const { data: freshInvData, error: fetchErr } = await supabase
        .from("product_store_inventory")
        .select("id, stock, store_id, manufacturer_id, lado, special_condition")
        .eq("manufacturer_id", mfId);
      if (fetchErr) throw fetchErr;

      // Só o mesmo lado e a mesma condição especial, na origem e no destino
      const sameVariant = (freshInvData ?? []).filter((i: any) =>
        variantKey({ lado: i.lado, specialCondition: i.special_condition }) === activeVariant?.key,
      );
      const fromRows = sameVariant.filter((i: any) => i.store_id === fromStoreId);
      const freshFrom = fromRows.find((i: any) => i.stock >= qty) ?? fromRows[0];
      const freshTo   = sameVariant.find((i: any) => i.store_id === toStoreId);

      if (!freshFrom) throw new Error(`Inventário de origem não encontrado em ${fromStore?.name}.`);
      if (freshFrom.stock < qty)
        throw new Error(`Estoque insuficiente em ${fromStore?.name}. Disponível: ${freshFrom.stock} un.`);

      // Debita da origem
      const { error: err1 } = await supabase
        .from("product_store_inventory")
        .update({ stock: freshFrom.stock - qty })
        .eq("id", freshFrom.id);
      if (err1) throw err1;

      // Credita no destino (ou cria registro se não existir)
      if (freshTo) {
        const { error: err2 } = await supabase
          .from("product_store_inventory")
          .update({ stock: freshTo.stock + qty })
          .eq("id", freshTo.id);
        if (err2) throw err2;
      } else {
        const { error: err2 } = await supabase
          .from("product_store_inventory")
          .insert({
            manufacturer_id: mfId,
            store_id: toStoreId,
            stock: qty,
            min_quantity: 0,
            lado: freshFrom.lado ?? null,
            special_condition: freshFrom.special_condition ?? null,
          });
        if (err2) throw err2;
      }

      // Recarrega dados e atualiza selectedProduct imediatamente com saldos frescos
      const freshProducts = await fetchData();
      const freshProduct = freshProducts.find((p) => p.id === selectedProduct.id);
      if (freshProduct) setSelectedProduct(freshProduct);

      // Registra movimentação
      const { error: mvErr } = await supabase.from("stock_movements").insert({
        type: "Transferência",
        product_name: selectedProduct.name,
        store_name: `${fromStore?.name} → ${toStore?.name}`,
        manufacturer: selectedManufacturer?.manufacturer ?? "",
        user_name: authUser?.name ?? "",
        quantity: qty,
        glass_type: selectedProduct.glassType || null,
        feature: selectedProduct.feature || null,
        manufacturer_id: mfId,
        note: `Transferência de ${fromStore?.name} para ${toStore?.name}${freshFrom.lado ? ` | Lado: ${freshFrom.lado}` : ""}${freshFrom.special_condition ? ` | Condição: ${freshFrom.special_condition}` : ""}`,
      });
      if (mvErr) console.error("Erro ao registrar movimentação de transferência:", mvErr.message);
      setHistoryKey((k) => k + 1);

      setSuccessMessage(
        `${qty} un. de "${selectedProduct.name}" transferidas de ${fromStore?.name} para ${toStore?.name}.`,
      );
      setQuantity("1");
    } catch (err: any) {
      console.error("Erro na transferência:", err);
      const detail = err?.message ?? err?.details ?? JSON.stringify(err);
      setErrorMessage(`Erro: ${detail}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <SectionCard
        title="Transferência de Mercadoria"
        description="Busque o produto pela descrição e transfira o estoque entre as lojas."
      >
        <div className="space-y-6">
          {!readOnly && (
            <Button type="button" className="w-full md:w-auto" onClick={() => { setScanError(null); setScannerOpen(true); }}>
              <QrCode className="size-4" />
              Ler QR code
            </Button>
          )}
          {scanError && (
            <p className="rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-600">{scanError}</p>
          )}
          {/* Filtros + Busca */}
          <div className="grid gap-3 md:grid-cols-[auto_1fr]">
            <FormField label="Tipo do produto">
              <Select
                value={glassTypeFilter}
                onChange={(e) => {
                  setGlassTypeFilter(e.target.value);
                  setSelectedProduct(null);
                  setQuery("");
                }}
                className="min-w-[180px]"
              >
                <option value="">Todos os tipos</option>
                {glassTypes.map((type) => (
                  <option key={type} value={type}>{type}</option>
                ))}
              </Select>
            </FormField>

            <div className="relative">
              <FormField label="Buscar produto">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
                  <Input
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      setSelectedProduct(null);
                      setSuccessMessage(null);
                      setErrorMessage(null);
                    }}
                    placeholder="Digite a descrição, tipo ou marca..."
                    className="pl-10"
                  />
                </div>
              </FormField>

              {searchResults.length > 0 && !selectedProduct && (
                <div className="absolute z-10 mt-1 w-full rounded-2xl border border-border bg-white shadow-lg max-h-72 overflow-y-auto">
                  {searchResults.map((product) => {
                    const mfNames = product.manufacturers.map((m) => m.manufacturer).filter(Boolean);
                    return (
                      <button
                        key={product.id}
                        className="w-full px-4 py-3 text-left transition-colors first:rounded-t-2xl last:rounded-b-2xl hover:bg-slate-50"
                        onClick={() => handleSelectProduct(product)}
                      >
                        <p className="font-semibold text-slate-900">{product.name}</p>
                        <p className="text-sm text-slate-500">
                          {product.glassType} • {product.feature} • {product.brand}
                          {(() => {
                            const lados = [...new Set(product.manufacturers.flatMap((m) => m.inventories.map((i) => i.lado)).filter(Boolean))];
                            return lados.length > 0 ? ` • Lado ${lados.join(" e ")}` : "";
                          })()}
                        </p>
                        {mfNames.length > 0 && (
                          <p className="mt-0.5 text-xs text-primary font-medium">
                            Fabricante{mfNames.length > 1 ? "s" : ""}: {mfNames.join(", ")}
                          </p>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {selectedProduct && (
            <>
              <div className="rounded-2xl border border-border bg-slate-50 p-4">
                <p className="text-xs font-semibold uppercase tracking-[0.15em] text-slate-500">
                  Produto selecionado
                </p>
                <p className="mt-2 text-lg font-semibold text-slate-900">
                  {selectedProduct.name}
                </p>
                <p className="mt-1 text-sm text-slate-500">
                  {selectedProduct.glassType} • {selectedProduct.feature} • {selectedProduct.brand}
                </p>
                {selectedManufacturer && (
                  <p className="mt-1 text-sm font-medium text-primary">
                    Fabricante: {selectedManufacturer.manufacturer}
                  </p>
                )}
              </div>

              {selectedProduct.manufacturers.length > 1 && (
                <FormField label="Fabricante">
                  <Select
                    value={selectedManufacturerId}
                    onChange={(e) => { setSelectedManufacturerId(e.target.value); setSelectedVariant(""); }}
                  >
                    {selectedProduct.manufacturers.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.manufacturer}
                      </option>
                    ))}
                  </Select>
                </FormField>
              )}

              {variants.length > 1 ? (
                <FormField label="Lado / condição">
                  <Select value={activeVariant?.key ?? ""} onChange={(e) => setSelectedVariant(e.target.value)}>
                    {variants.map((v) => (
                      <option key={v.key} value={v.key}>{v.label} ({v.fromStock} un. em {fromStore?.name})</option>
                    ))}
                  </Select>
                </FormField>
              ) : activeVariant && activeVariant.key !== "|" ? (
                <p className="text-sm font-medium text-primary">{activeVariant.label}</p>
              ) : null}

              {/* Estoque atual */}
              <div className="grid gap-4 md:grid-cols-2">
                {allStores.map((store) => {
                  const stock = stockIn(store.id);
                  return (
                    <div
                      key={store.id}
                      className="rounded-2xl border border-border bg-white p-4 text-center"
                    >
                      <p className="text-sm font-semibold text-slate-700">{store.name}</p>
                      <p className="mt-2 text-3xl font-bold text-slate-900">{stock}</p>
                      <p className="text-sm text-slate-500">unidades</p>
                    </div>
                  );
                })}
              </div>

              {/* Configuração da transferência */}
              <div className="grid gap-4 md:grid-cols-3">
                <FormField label="Origem">
                  <Select value={fromStoreId} onChange={(e) => setFromStoreId(e.target.value)} disabled={!isAdmin}>
                    {allStores.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </Select>
                </FormField>

                <FormField label="Quantidade">
                  <Input
                    type="number"
                    min="1"
                    max={fromStock}
                    value={quantity}
                    onChange={(e) => setQuantity(e.target.value)}
                  />
                </FormField>

                <FormField label="Destino">
                  <Input value={toStore?.name ?? ""} disabled className="bg-slate-50 text-slate-500" />
                </FormField>
              </div>

              {/* Resumo da transferência */}
              <div className="flex items-center gap-4 rounded-2xl border border-border bg-slate-50 p-4">
                <div className="flex-1 text-center">
                  <p className="text-sm text-slate-500">{fromStore?.name}</p>
                  <p className="text-xl font-bold text-slate-900">{fromStock} un.</p>
                  <p className="text-xs text-slate-400">→ {Math.max(0, fromStock - Number(quantity))} un.</p>
                </div>
                <ArrowLeftRight className="size-6 shrink-0 text-primary" />
                <div className="flex-1 text-center">
                  <p className="text-sm text-slate-500">{toStore?.name}</p>
                  <p className="text-xl font-bold text-slate-900">{toStock} un.</p>
                  <p className="text-xs text-slate-400">→ {toStock + Number(quantity)} un.</p>
                </div>
              </div>

              {errorMessage && (
                <p className="rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-600">{errorMessage}</p>
              )}
              {successMessage && (
                <p className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-700">{successMessage}</p>
              )}

              {readOnly ? (
                <ReadOnlyNotice />
              ) : (
                <Button size="lg" className="w-full md:w-auto" onClick={handleTransfer} disabled={saving}>
                  <ArrowLeftRight className="size-4" />
                  {saving ? "Transferindo..." : "Confirmar Transferência"}
                </Button>
              )}
            </>
          )}
        </div>
      </SectionCard>
      <TransferHistory refreshKey={historyKey} onCancelled={handleCancelled} />
      <QrScannerDialog open={scannerOpen} onClose={() => setScannerOpen(false)} onScan={handleScan} />
    </div>
  );
}
