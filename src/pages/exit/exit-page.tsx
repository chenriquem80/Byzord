import { useEffect, useMemo, useRef, useState } from "react";
import { findAlias, useBarcodeAliases } from "@/lib/barcode-aliases";
import { dedupeManufacturers } from "@/lib/manufacturers";
import { usePermissions } from "@/hooks/use-permissions";
import { canWriteStore } from "@/lib/permissions";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Camera, X } from "lucide-react";
import { Html5Qrcode, Html5QrcodeSupportedFormats } from "html5-qrcode";
import { SectionCard } from "@/components/shared/section-card";
import { isSameItem, searchTermMatches } from "@/lib/product-match";
import { parseLabelQr } from "@/components/shared/label-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { products as mockProducts, stores as mockStores } from "@/data/mock-data";
import { useAuth } from "@/contexts/auth-context";
import { formatCurrency } from "@/lib/format";
import { saleSchema } from "@/lib/schemas";
import { supabase, selectAll } from "@/lib/database";
import type { Product } from "@/types/domain";

type SaleFormValues = {
  storeId: string;
  productId: string;
  manufacturer: string;
  productName: string;
  customer: string;
  customerVehicle: string;
  plate: string;
  paymentMethod: string;
  quantity: number;
  price: number;
  discount: number;
  note?: string;
};

export function ExitPage() {
  const { readOnly } = usePermissions();
  const { user: authUser } = useAuth();
  const isAdmin = authUser?.role === "ADMIN";
  const form = useForm<SaleFormValues>({
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    resolver: zodResolver(saleSchema) as any,
    defaultValues: {
      storeId: authUser?.storeId ?? mockStores[0].id,
      productId: "",
      manufacturer: "",
      productName: "",
      customer: "",
      customerVehicle: "",
      plate: "",
      paymentMethod: "Cartão",
      quantity: 1,
      price: 0,
      discount: 0,
      note: "",
    },
  });

  const [codeQuery, setCodeQuery] = useState("");
  const [glassTypeFilter, setGlassTypeFilter] = useState("");
  const [dbProducts, setDbProducts] = useState<Product[] | null>(null);
  const [dbStores, setDbStores] = useState<typeof mockStores | null>(null);
  const [saleSpecialCond, setSaleSpecialCond] = useState<string | null>(null);
  const [saleLado, setSaleLado] = useState<string | null>(null);
  const [scanWarning, setScanWarning] = useState<string | null>(null);

  // Ao trocar de item manualmente, limpa lado/condição para não baixar a variação errada
  function resetVariant() {
    setSaleSpecialCond(null);
    setSaleLado(null);
    setScanWarning(null);
  }

  const allProducts = useMemo(() => dbProducts ?? mockProducts, [dbProducts]);
  const allStores = useMemo(() => dbStores ?? mockStores, [dbStores]);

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
      const stores = storesResp.data ?? [];
      const rawProducts = productsResp.data ?? [];
      const rawMf = mfResp.data ?? [];
      const rawInv = invResp.data ?? [];
      const rawCompat = compatResp.data ?? [];

      if (stores.length > 0) {
        setDbStores(stores);
        // Usa a loja do funcionário logado como padrão; senão primeira da lista
        const userStoreExists = authUser?.storeId && stores.some((s: any) => s.id === authUser.storeId);
        form.setValue("storeId", userStoreExists ? authUser!.storeId! : stores[0].id);
      }

      if (rawProducts.length > 0) {
        const mapped: Product[] = rawProducts.map((p: any) => {
          const mfs = rawMf.filter((mf: any) => mf.product_id === p.id);
          const manufacturers = mfs.map((mf: any) => {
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
        setDbProducts(mapped);
      }
    }
    fetchData();
  }, []);

  const searchResults = useMemo(() => {
    const terms = codeQuery.toLowerCase().split(/\s+/).filter(Boolean);
    const seen = new Set<string>();
    const selectedStoreId = form.watch("storeId");
    return allProducts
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
          // Estoque apenas da loja selecionada no formulário (de onde sai a baixa)
          totalStock: mf.inventories
            .filter((inv) => !selectedStoreId || inv.storeId === selectedStoreId)
            .reduce((s, inv) => s + inv.stock, 0),
        })),
      )
      .filter((row) => {
        const key = `${row.product.id}-${row.mf.manufacturer}-${row.mf.cost}`;
        if (seen.has(key)) return false;
        seen.add(key);
        // Oculta itens sem estoque na loja selecionada
        return !selectedStoreId || row.totalStock > 0;
      });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [codeQuery, glassTypeFilter, allProducts, form.watch("storeId")]);

  const [saving, setSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  // Códigos antigos de cadastros unificados
  const barcodeAliases = useBarcodeAliases();
  const [scannerError, setScannerError] = useState<string | null>(null);
  const [scannedCode, setScannedCode] = useState<string | null>(null);
  const [scannedCodeType, setScannedCodeType] = useState<"qr" | "barcode" | null>(null);
  const [pendingBarcode, setPendingBarcode] = useState<string | null>(null);
  const html5ScannerRef = useRef<Html5Qrcode | null>(null);

  async function handleOpenScanner() {
    // Solicita permissão diretamente — iOS mostra diálogo nativo apenas quando necessário
    // e memoriza a decisão; chamadas futuras abrem sem nenhuma confirmação.
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      stream.getTracks().forEach((t) => t.stop());
      setScannerOpen(true);
    } catch (err: any) {
      const name = (err as Error)?.name ?? "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        setScannerError("Câmera bloqueada. Vá em Ajustes → Safari → Câmera e permita o acesso.");
      } else {
        setScannerError("Não foi possível acessar a câmera.");
      }
      setScannerOpen(true);
    }
  }

  const selectedProduct = useMemo(
    () => form.watch("productId") ? (allProducts.find((item) => item.id === form.watch("productId")) ?? null) : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [form.watch("productId"), allProducts],
  );

  const manufacturerStock = useMemo(
    () => selectedProduct?.manufacturers.find((item) => item.manufacturer === form.watch("manufacturer")),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [form.watch("manufacturer"), selectedProduct],
  );

  // Registros de estoque da loja com a condição especial escolhida (podem variar por lado)
  const conditionInventories = useMemo(
    () => (manufacturerStock?.inventories ?? []).filter(
      (inv) => inv.storeId === form.watch("storeId") &&
        ((saleSpecialCond ? (inv as any).specialCondition === saleSpecialCond : !(inv as any).specialCondition))
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [form.watch("storeId"), manufacturerStock, saleSpecialCond],
  );

  // Lados com estoque disponível nessa loja/condição
  const ladoOptions = useMemo(
    () => conditionInventories.filter((inv) => (inv as any).lado && inv.stock > 0),
    [conditionInventories],
  );

  const selectedInventory = useMemo(() => {
    const ladoOf = (inv: any) => (inv.lado ?? null) as string | null;
    if (saleLado) {
      // Lado escolhido: registro com esse lado; senão o registro sem lado (lado salvo só no produto)
      return conditionInventories.find((inv) => ladoOf(inv) === saleLado)
        ?? conditionInventories.find((inv) => !ladoOf(inv));
    }
    const withoutLado = conditionInventories.find((inv) => !ladoOf(inv));
    if (withoutLado) return withoutLado;
    // Só existe um registro (com lado): usa ele; se houver vários lados, exige escolha
    return conditionInventories.length === 1 ? conditionInventories[0] : undefined;
  }, [conditionInventories, saleLado]);

  const needsLadoChoice = !selectedInventory && conditionInventories.length > 1;

  const specialInventories = useMemo(
    () => (manufacturerStock?.inventories ?? []).filter(
      (inv) => inv.storeId === form.watch("storeId") && (inv as any).specialCondition && inv.stock > 0
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [form.watch("storeId"), manufacturerStock],
  );

  async function onSubmit(values: SaleFormValues) {
    if (!supabase || !selectedInventory) return;
    setSaveError(null);
    if (!canWriteStore(authUser, values.storeId)) {
      setSaveError("Você só pode registrar saídas na loja em que está cadastrado.");
      return;
    }
    const qty = Number(values.quantity);
    const newStock = (selectedInventory.stock ?? 0) - qty;
    if (newStock < 0) {
      setSaveError("Estoque insuficiente para a quantidade informada.");
      return;
    }
    setSaving(true);
    try {
      const { error } = await supabase
        .from("product_store_inventory")
        .update({ stock: newStock })
        .eq("id", selectedInventory.id);
      if (error) throw error;
      const storeName = allStores.find((s) => s.id === values.storeId)?.name ?? values.storeId;
      const soldLado = (selectedInventory as any).lado ?? saleLado ?? null;
      const noteParts = [
        soldLado ? `Lado: ${soldLado}` : null,
        saleSpecialCond ? `Condição: ${saleSpecialCond}` : null,
        values.note || null,
      ].filter(Boolean);
      const { error: mvErr } = await supabase.from("stock_movements").insert({
        type: "Saída",
        product_name: selectedProduct?.name ?? values.productName,
        store_name: storeName,
        manufacturer: values.manufacturer,
        user_name: authUser?.name ?? "",
        quantity: qty,
        note: noteParts.length > 0 ? noteParts.join(" | ") : null,
        glass_type: selectedProduct?.glassType ?? null,
        feature: selectedProduct?.feature ?? null,
      });
      if (mvErr) {
        console.error("Erro ao registrar movimentação:", mvErr.message);
        setSaveError(`Saída registrada, mas falha no log: ${mvErr.message}`);
      }
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 4000);
      form.reset({
        storeId: values.storeId,
        productId: "",
        manufacturer: "",
        productName: "",
        customer: "",
        customerVehicle: "",
        plate: "",
        paymentMethod: values.paymentMethod,
        quantity: 1,
        price: 0,
        discount: 0,
        note: "",
      });
      setCodeQuery("");
      setGlassTypeFilter("");
      resetVariant();
      // Atualiza estoque local para refletir imediatamente
      selectedInventory.stock = newStock;
    } catch (err) {
      console.error("Erro ao registrar saída:", err);
      setSaveError("Erro ao registrar saída. Tente novamente.");
    } finally {
      setSaving(false);
    }
  }

  function handleBarcodeScan(rawCode: string) {
    const clean = rawCode.replace(/[^\x20-\x7E]/g, "").trim();
    // Etiquetas novas trazem fabricante, lado e condição no QR; antigas só o código
    const parsed = parseLabelQr(clean);
    const code = parsed ? parsed.productCode.replace(/[^\x20-\x7E]/g, "").trim() : clean;
    const norm = (v?: string | null) => (v ?? "").trim().toLocaleUpperCase("pt-BR");
    // Etiqueta de um cadastro que foi unificado: o código antigo leva ao cadastro que ficou
    const alias = findAlias(barcodeAliases, code);
    const candidates = allProducts.filter((p) => {
      if (alias && alias.productId === p.id) return true;
      const bc = (p.barcode ?? "").replace(/[^\x20-\x7E]/g, "").trim();
      if (bc && (bc === code || code.endsWith(bc) || bc.endsWith(code))) return true;
      // Produto sem código de barras: a etiqueta usa o nome como código
      return !!parsed && !bc && norm(p.name) === norm(code);
    });
    // Lados cadastrados como produtos separados: prefere o que tem o fabricante e o lado da etiqueta
    // e procura também nos outros cadastros do mesmo item
    const sameItems = allProducts.filter((p) => !candidates.includes(p) && candidates.some((c) => isSameItem(c, p)));
    const found = [...candidates, ...sameItems].find((p) => parsed && p.manufacturers.some((m) =>
      norm(m.manufacturer) === norm(parsed.manufacturer) && m.inventories.some((inv) => norm(inv.lado) === norm(parsed.lado)),
    )) ?? candidates[0];
    if (found && found.manufacturers.length > 0) {
      const storeId = form.getValues("storeId");
      const hasStockInStore = (mf: (typeof found.manufacturers)[number]) =>
        mf.inventories.some((inv) => inv.storeId === storeId && inv.stock > 0);
      const byName = parsed?.manufacturer
        ? found.manufacturers.find((m) => norm(m.manufacturer) === norm(parsed.manufacturer))
        : undefined;
      const mf = byName ?? found.manufacturers.find((m) => m.id === alias?.manufacturerId) ?? found.manufacturers.find(hasStockInStore) ?? found.manufacturers[0];

      form.setValue("productId", found.id);
      form.setValue("manufacturer", mf.manufacturer);
      form.setValue("price", mf.price);
      setSaleSpecialCond(parsed?.specialCondition ?? null);
      setSaleLado(parsed?.lado ?? null);

      if (parsed?.manufacturer && !byName) {
        setScanWarning(`Fabricante da etiqueta (${parsed.manufacturer}) não encontrado neste produto. Confira o fabricante antes de confirmar.`);
      } else if (!parsed && found.manufacturers.length > 1) {
        setScanWarning("Etiqueta antiga: o QR code não informa fabricante, lado nem condição. Confira esses campos antes de confirmar.");
      } else {
        setScanWarning(null);
      }
      stopScanner();
    } else {
      // Código lido mas produto não cadastrado: fecha scanner e aguarda seleção manual
      stopScanner();
      setPendingBarcode(code);
    }
  }

  function safeStopScanner(scanner: Html5Qrcode) {
    try {
      scanner.stop()
        .then(() => { try { scanner.clear(); } catch {} })
        .catch(() => { try { scanner.clear(); } catch {} });
    } catch {
      try { scanner.clear(); } catch {}
    }
  }

  function stopScanner() {
    const scanner = html5ScannerRef.current;
    html5ScannerRef.current = null; // zera antes para evitar duplo stop
    if (scanner) safeStopScanner(scanner);
    setScannerOpen(false);
    setScannerError(null);
    setScannedCode(null);
    setScannedCodeType(null);
  }

  // Inicia Html5Qrcode somente após o dialog estar montado no DOM
  useEffect(() => {
    if (!scannerOpen) return;

    let cancelled = false;

    async function start() {
      setScannerError(null);
      setScannedCode(null);
      await new Promise((r) => setTimeout(r, 400));
      if (cancelled) return;
      try {
        const scanner = new Html5Qrcode("html5qr-live-reader", {
          verbose: false,
          formatsToSupport: [
            Html5QrcodeSupportedFormats.QR_CODE,
            Html5QrcodeSupportedFormats.EAN_13,
            Html5QrcodeSupportedFormats.EAN_8,
            Html5QrcodeSupportedFormats.CODE_128,
            Html5QrcodeSupportedFormats.CODE_39,
          ],
        });
        html5ScannerRef.current = scanner;
        await scanner.start(
          { facingMode: "environment" },
          {
            fps: 15,
            qrbox: (w: number, h: number) => {
              const side = Math.floor(Math.min(w, h) * 0.75);
              return { width: side, height: side };
            },
          },
          (code, result) => {
            if (!cancelled) {
              const fmt = (result as any)?.result?.format?.format;
              const isQr = fmt === Html5QrcodeSupportedFormats.QR_CODE;
              setScannedCodeType(isQr ? "qr" : "barcode");
              handleBarcodeScan(code);
            }
          },
          () => {},
        );
      } catch (err: any) {
        if (cancelled) return;
        const name = (err as Error)?.name ?? "";
        if (name === "NotAllowedError" || name === "PermissionDeniedError" || err?.message?.includes("permission")) {
          setScannerError("Permissão de câmera negada. Habilite nas configurações do navegador.");
        } else if (name === "NotFoundError") {
          setScannerError("Nenhuma câmera encontrada neste dispositivo.");
        } else {
          setScannerError("Não foi possível iniciar a câmera.");
        }
      }
    }

    start();

    return () => {
      cancelled = true;
      const scanner = html5ScannerRef.current;
      html5ScannerRef.current = null; // zera antes para evitar conflito com stopScanner
      if (scanner) safeStopScanner(scanner);
    };
  }, [scannerOpen]);

  return (
    <div className="space-y-6">
      <SectionCard
        title="Busca de Produto"
        description="Filtre por nome, código ou ano para consultar o estoque em todas as lojas."
      >
        {pendingBarcode && (
          <div className="mb-4 flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4">
            <div className="flex-1">
              <p className="font-semibold text-amber-800">Código lido: <span className="font-mono">{pendingBarcode}</span></p>
              <p className="mt-0.5 text-sm text-amber-700">Produto não cadastrado com este código. Busque e selecione o produto abaixo — o código será vinculado automaticamente.</p>
            </div>
            <button type="button" onClick={() => setPendingBarcode(null)} className="shrink-0 text-amber-500 hover:text-amber-700">
              <X className="size-4" />
            </button>
          </div>
        )}
        {/* Igual à entrada: primeiro o tipo do item, depois o nome */}
        <div className="grid items-end gap-4 md:grid-cols-[16rem_1fr]">
          <FormField label="1. Tipo do item">
            <Select value={glassTypeFilter} onChange={(e) => setGlassTypeFilter(e.target.value)} placeholder="Selecione o tipo do item">
              {[...new Set(allProducts.map((p) => p.glassType).filter(Boolean))].map((t) => (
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
        </div>
        {(codeQuery.trim() || glassTypeFilter) && (
          <div className="mt-4 overflow-hidden rounded-2xl border border-border bg-white shadow-sm">
            <p className="border-b border-border px-4 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
              {searchResults.length} produto{searchResults.length !== 1 ? "s" : ""} encontrado{searchResults.length !== 1 ? "s" : ""}
              {searchResults.length > 0 ? " — clique para selecionar" : ""}
            </p>
            {searchResults.length > 0 && (
              <div className="divide-y divide-border">
                {searchResults.map((row, i) => (
                  <button
                    key={`${row.product.id}-${i}`}
                    type="button"
                    className="flex w-full items-center justify-between px-4 py-3 text-left transition-colors hover:bg-slate-50"
                    onClick={async () => {
                      resetVariant();
                      form.setValue("productId", row.product.id);
                      form.setValue("manufacturer", row.mf.manufacturer);
                      form.setValue("price", row.mf.price);
                      setCodeQuery("");
                      setGlassTypeFilter("");
                      // Salva o código de barras no produto para futuras leituras
                      if (pendingBarcode && supabase && !row.product.barcode) {
                        await supabase.from("products").update({ barcode: pendingBarcode }).eq("id", row.product.id);
                      }
                      setPendingBarcode(null);
                    }}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="font-semibold text-slate-900">{row.product.name}</p>
                        <span className="shrink-0 rounded-md bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
                          {row.product.feature}
                        </span>
                      </div>
                      <p className="text-sm text-slate-500">
                        {row.product.glassType} • {row.product.brand}
                        {(() => {
                          const selStore = form.watch("storeId");
                          const lados = [...new Set(
                            row.mf.inventories
                              .filter((inv) => inv.lado && inv.stock > 0 && (!selStore || inv.storeId === selStore))
                              .map((inv) => inv.lado as string),
                          )];
                          return lados.length > 0 ? ` • Lado ${lados.join(" e ")}` : "";
                        })()}
                      </p>
                      <p className="mt-0.5 text-xs font-medium text-slate-400">
                        Fabricante: {row.mf.manufacturer} • Preço: {formatCurrency(row.mf.price)}
                      </p>
                    </div>
                    <div className="ml-4 flex shrink-0 flex-col items-end gap-1">
                      {(() => {
                        const selStore = form.watch("storeId");
                        const condMap: Record<string, string> = { B: "Blind", R: "Risc", BR: "Blind/Risc" };
                        const conds = [...new Set(
                          row.mf.inventories
                            .filter((inv: any) => inv.specialCondition && inv.stock > 0 && (!selStore || inv.storeId === selStore))
                            .map((inv: any) => inv.specialCondition as string)
                        )];
                        return conds.map((c) => (
                          <span key={c} className="rounded-md bg-sky-100 px-2 py-0.5 text-xs font-semibold text-sky-700">
                            {condMap[c] ?? c}
                          </span>
                        ));
                      })()}
                      <span className={`rounded-full px-3 py-1 text-xs font-semibold ${row.totalStock > 0 ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-700"}`}>
                        {row.totalStock} un.
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </SectionCard>

      <SectionCard
        title="Registrar saída"
        description="O fluxo está preparado para baixar estoque, registrar saída e gerar movimentação com log."
        action={
          <div className="flex items-center gap-2">
            {selectedInventory && selectedInventory.stock === 0 && (
              <Badge className="bg-rose-100 text-rose-700">Venda bloqueada sem estoque</Badge>
            )}
            <button
              type="button"
              onClick={handleOpenScanner}
              className="flex items-center gap-1.5 rounded-xl border border-border bg-white px-3 py-1.5 text-sm font-medium text-slate-600 shadow-sm transition hover:border-primary hover:text-primary"
            >
              <Camera className="size-4" />
              Ler código
            </button>
          </div>
        }
      >
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">

          {/* Linha 1: Loja | Produto */}
          <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
            <FormField label="Loja" error={form.formState.errors.storeId?.message}>
              {/* Saída só na loja do usuário; administrador escolhe qualquer loja */}
              <Select
                value={form.watch("storeId")}
                onChange={(e) => form.setValue("storeId", e.target.value)}
                disabled={!isAdmin}
              >
                {allStores.map((item) => (
                  <option key={item.id} value={item.id}>{item.name}</option>
                ))}
              </Select>
            </FormField>
            <FormField label="Produto" error={form.formState.errors.productId?.message} className="xl:col-span-3">
              <Select
                value={form.watch("productId")}
                onChange={(e) => {
                  const productId = e.target.value;
                  resetVariant();
                  form.setValue("productId", productId);
                  const product = allProducts.find((p) => p.id === productId);
                  if (product && product.manufacturers.length > 0) {
                    form.setValue("manufacturer", product.manufacturers[0].manufacturer);
                    form.setValue("price", product.manufacturers[0].price);
                  } else {
                    form.setValue("manufacturer", "");
                    form.setValue("price", 0);
                  }
                }}
              >
                <option value="">Selecione um produto...</option>
                {allProducts.map((item) => (
                  <option key={item.id} value={item.id}>{item.name}{item.lado ? ` — Lado ${item.lado}` : ""}</option>
                ))}
              </Select>
            </FormField>
          </div>

          {/* Linha 2: Característica | Fabricante */}
          <div className="grid grid-cols-2 gap-4">
            <FormField label="Característica">
              <Input disabled value={selectedProduct?.feature ?? ""} />
            </FormField>
            <FormField label="Fabricante" error={form.formState.errors.manufacturer?.message}>
              <Select
                value={form.watch("manufacturer")}
                onChange={(e) => {
                  resetVariant();
                  form.setValue("manufacturer", e.target.value);
                  const mf = selectedProduct?.manufacturers.find((m) => m.manufacturer === e.target.value);
                  if (mf) form.setValue("price", mf.price);
                }}
              >
                {(selectedProduct?.manufacturers ?? []).map((item) => (
                  <option key={item.id} value={item.manufacturer}>{item.manufacturer}</option>
                ))}
              </Select>
            </FormField>
          </div>

          {/* Linha 3: Tipo do item | Quantidade | Em estoque */}
          <div className="grid grid-cols-3 gap-4">
            <FormField label="Tipo do item">
              <Input disabled value={selectedProduct?.glassType ?? ""} />
            </FormField>
            <div className="space-y-2">
              <label className="text-sm font-medium text-slate-700">Quantidade</label>
              <Input type="number" {...form.register("quantity")} />
              {form.formState.errors.quantity?.message && (
                <p className="text-sm text-danger">{form.formState.errors.quantity.message}</p>
              )}
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium text-slate-700">Em estoque</label>
              <div className="flex h-10 items-center rounded-2xl border border-border bg-slate-50 px-3 text-sm">
                <span className="text-slate-500">Disponível:</span>
                <span className="ml-1.5 font-semibold text-slate-900">{selectedInventory?.stock ?? 0}</span>
              </div>
            </div>
          </div>

          {/* Condição especial (se houver) */}
          {specialInventories.length > 0 && (
            <FormField label="Condição especial">
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-white px-3 py-2 shadow-sm">
                <button type="button" onClick={() => setSaleSpecialCond(null)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${!saleSpecialCond ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}>
                  Risc
                </button>
                {specialInventories.map((inv) => (
                  <button key={(inv as any).specialCondition} type="button"
                    onClick={() => setSaleSpecialCond((inv as any).specialCondition)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${saleSpecialCond === (inv as any).specialCondition ? "bg-sky-600 text-white" : "bg-sky-100 text-sky-700 hover:bg-sky-200"}`}>
                    {({ B: "Blind", R: "Risc", BR: "Blind/Risc" } as Record<string, string>)[(inv as any).specialCondition] ?? (inv as any).specialCondition} ({inv.stock} un.)
                  </button>
                ))}
              </div>
            </FormField>
          )}

          {/* Lado (se houver estoque separado por lado) */}
          {ladoOptions.length > 0 && (
            <FormField label="Lado">
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-white px-3 py-2 shadow-sm">
                {ladoOptions.map((inv) => {
                  const lado = (inv as any).lado as string;
                  const active = (selectedInventory as any)?.lado === lado;
                  return (
                    <button key={inv.id} type="button" onClick={() => setSaleLado(lado)}
                      className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${active ? "bg-violet-600 text-white" : "bg-violet-100 text-violet-700 hover:bg-violet-200"}`}>
                      {lado} ({inv.stock} un.)
                    </button>
                  );
                })}
              </div>
              {needsLadoChoice && (
                <p className="mt-1 text-xs font-medium text-amber-700">Selecione o lado para dar baixa.</p>
              )}
            </FormField>
          )}

          {scanWarning && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800">
              {scanWarning}
            </div>
          )}

          {/* Linha 4: Observação */}
          <FormField label="Observação">
            <Textarea {...form.register("note")} />
            <p className="mt-1 text-xs text-slate-400">Comece com "Ajuste" para acertar o saldo sem contar nos totais de saída.</p>
          </FormField>

          {/* Linha 5: Preço | Confirmar */}
          <div className="grid grid-cols-2 gap-4">
            <FormField label="Preço de venda" error={form.formState.errors.price?.message}>
              <Input type="number" step="0.01" {...form.register("price")} />
            </FormField>
            <div className="flex flex-col justify-end">
              {!readOnly && (
                <Button type="submit" size="lg" className="h-10 w-full"
                  disabled={saving || !selectedInventory || selectedInventory.stock <= 0}>
                  {saving ? "Registrando..." : "Confirmar saída"}
                </Button>
              )}
            </div>
          </div>

          {saveSuccess && (
            <div className="rounded-2xl bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-700">
              Saída registrada com sucesso!
            </div>
          )}
          {saveError && (
            <div className="rounded-2xl bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">
              {saveError}
            </div>
          )}
        </form>
      </SectionCard>

      {/* Scanner de câmera */}
      <Dialog open={scannerOpen} onOpenChange={(open) => { if (!open) stopScanner(); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Camera className="size-5" />
              Escanear código
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-3">
            <div id="html5qr-live-reader" className="overflow-hidden rounded-2xl" />

            {scannerError && (
              <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-600">{scannerError}</p>
            )}
            {scannedCode && !scannerError && (
              <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-700">
                {scannedCodeType === "qr" ? "QR Code" : "Código de barras"} lido: <strong>{scannedCode}</strong>
              </p>
            )}
            {!scannerError && !scannedCode && (
              <p className="text-center text-sm text-slate-500">
                Aponte a câmera para o QR Code ou código de barras
              </p>
            )}
            <Button variant="outline" className="w-full" onClick={stopScanner}>
              <X className="size-4" />
              Cancelar
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
