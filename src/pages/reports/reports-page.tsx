import { useEffect, useMemo, useState } from "react";
import { FileDown, RefreshCw } from "lucide-react";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { SectionCard } from "@/components/shared/section-card";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { normText } from "@/lib/product-match";
import { CANCEL_TYPE, CANCELLED_TRANSFER_TYPE, fetchCancelledExitIds, isCountedExit, markCancelled, movementLabel, signedQuantity } from "@/lib/stock-cancel";
import { supabase } from "@/lib/database";
import { useAuth } from "@/contexts/auth-context";
import { canAccessPage } from "@/lib/permissions";


type StoreRow = { id: string; name: string };

// ── Relatório 1: Estoque atual por loja ─────────────────────────────────────

type StockRow = {
  product_name: string;
  manufacturer: string;
  brand: string;
  glass_type: string;
  feature: string;
  location: string;
  stock: number;
  min_quantity: number;
  store_name: string;
};

/** Administrador e gerente veem as duas lojas; os demais, só a loja deles. */
const seesAllStores = (role?: string) => role === "ADMIN" || role === "GERENTE";

function StockByStoreReport() {
  const [stores, setStores] = useState<StoreRow[]>([]);
  const [storeId, setStoreId] = useState("all");
  const [rows, setRows] = useState<StockRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [fetched, setFetched] = useState(false);
  const [brandFilter, setBrandFilter] = useState("");
  const [glassTypeFilter, setGlassTypeFilter] = useState("");

  useEffect(() => {
    if (!supabase) return;
    supabase.from("stores").select("id, name").then(({ data }) => {
      if (data) setStores(data);
    });
  }, []);

  async function fetchReport() {
    if (!supabase) return;
    setLoading(true);
    let q = supabase
      .from("product_store_inventory")
      .select("stock, min_quantity, location, stores(id, name), product_manufacturers(manufacturer, products(name, glass_type, feature, brand))")
      .order("stock", { ascending: false });
    if (storeId !== "all") q = q.eq("store_id", storeId);
    const { data, error } = await q;
    if (error) { console.error(error); setLoading(false); return; }
    const mapped: StockRow[] = (data ?? []).map((r: any) => ({
      product_name: r.product_manufacturers?.products?.name?.trim() ?? "—",
      manufacturer: r.product_manufacturers?.manufacturer ?? "—",
      brand: r.product_manufacturers?.products?.brand ?? "—",
      glass_type: r.product_manufacturers?.products?.glass_type ?? "—",
      feature: r.product_manufacturers?.products?.feature ?? "—",
      location: r.location ?? "—",
      stock: r.stock ?? 0,
      min_quantity: r.min_quantity ?? 0,
      store_name: r.stores?.name ?? "—",
    }));
    setBrandFilter("");
    setGlassTypeFilter("");
    setRows(mapped);
    setFetched(true);
    setLoading(false);
  }

  const uniqueBrands = useMemo(() => [...new Set(rows.map((r) => r.brand).filter((b) => b && b !== "—"))].sort(), [rows]);
  const uniqueGlassTypes = useMemo(() => [...new Set(rows.map((r) => r.glass_type).filter((t) => t && t !== "—"))].sort(), [rows]);

  const filteredRows = useMemo(() => rows.filter((r) =>
    (!brandFilter || r.brand === brandFilter) &&
    (!glassTypeFilter || r.glass_type === glassTypeFilter)
  ), [rows, brandFilter, glassTypeFilter]);

  const totalStock = useMemo(() => filteredRows.reduce((sum, r) => sum + r.stock, 0), [filteredRows]);

  function exportPdf() {
    const doc = new jsPDF({ orientation: "landscape" });
    const storeName = storeId === "all" ? "Todas as lojas" : (stores.find((s) => s.id === storeId)?.name ?? "");
    doc.setFontSize(14);
    doc.text("Estoque Atual por Loja", 14, 16);
    doc.setFontSize(9);
    doc.setTextColor(120);
    const filters = [
      brandFilter ? `Marca: ${brandFilter}` : null,
      glassTypeFilter ? `Tipo: ${glassTypeFilter}` : null,
    ].filter(Boolean).join("   •   ");
    doc.text(`Loja: ${storeName}${filters ? `   •   ${filters}` : ""}   •   Gerado em: ${new Date().toLocaleString("pt-BR")}`, 14, 23);
    doc.setTextColor(0);
    autoTable(doc, {
      startY: 28,
      head: [["Loja", "Produto", "Fabricante", "Marca", "Tipo", "Característica", "Localização", "Estoque", "Mínimo"]],
      body: [
        ...filteredRows.map((r) => [r.store_name, r.product_name, r.manufacturer, r.brand, r.glass_type, r.feature, r.location, r.stock, r.min_quantity]),
        ["", "", "", "", "", "", "TOTAL", totalStock, ""],
      ],
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [30, 64, 175], textColor: 255, fontStyle: "bold" },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      didParseCell: (data) => {
        const isTotal = data.row.index === filteredRows.length;
        if (isTotal) {
          data.cell.styles.fontStyle = "bold";
          data.cell.styles.fillColor = [241, 245, 249];
        }
        if (!isTotal && data.section === "body" && data.column.index === 7) {
          const stock = Number(data.cell.raw);
          const min = Number(filteredRows[data.row.index]?.min_quantity ?? 0);
          if (min > 0 && stock < min) data.cell.styles.textColor = [220, 38, 38];
        }
      },
    });
    doc.save("estoque_por_loja.pdf");
  }

  return (
    <SectionCard
      title="Estoque atual por loja"
      description="Saldo de cada produto em cada loja, com localização e quantidade mínima."
      action={
        <div className="flex items-center gap-2">
          <Select value={storeId} onChange={(e) => setStoreId(e.target.value)} className="w-44">
            <option value="all">Todas as lojas</option>
            {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
          <Button size="sm" onClick={fetchReport} disabled={loading}>
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
            Consultar
          </Button>
          {rows.length > 0 && (
            <Button size="sm" variant="outline" onClick={exportPdf}>
              <FileDown className="size-3.5" /> PDF
            </Button>
          )}
        </div>
      }
    >
      {!fetched ? (
        <p className="py-8 text-center text-sm text-slate-400">Selecione a loja e clique em Consultar.</p>
      ) : rows.length === 0 ? (
        <p className="py-8 text-center text-sm text-slate-400">Nenhum registro encontrado.</p>
      ) : (
        <>
          {/* Filtros por marca e tipo */}
          <div className="mb-4 flex flex-wrap gap-3">
            <Select value={brandFilter} onChange={(e) => setBrandFilter(e.target.value)} className="w-48">
              <option value="">Todas as marcas</option>
              {uniqueBrands.map((b) => <option key={b} value={b}>{b}</option>)}
            </Select>
            <Select value={glassTypeFilter} onChange={(e) => setGlassTypeFilter(e.target.value)} className="w-48">
              <option value="">Todos os tipos</option>
              {uniqueGlassTypes.map((t) => <option key={t} value={t}>{t}</option>)}
            </Select>
            {(brandFilter || glassTypeFilter) && (
              <button type="button" onClick={() => { setBrandFilter(""); setGlassTypeFilter(""); }}
                className="text-xs text-slate-500 underline hover:text-slate-700">
                Limpar filtros
              </button>
            )}
          </div>

          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-sm">
              <thead className="bg-slate-50">
                <tr>
                  {["Loja", "Produto", "Fabricante", "Marca", "Tipo", "Característica", "Localização", "Estoque", "Mínimo"].map((h) => (
                    <th key={h} className="px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-slate-500 whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredRows.map((r, i) => (
                  <tr key={i} className="hover:bg-slate-50">
                    <td className="px-3 py-2 text-slate-700 whitespace-nowrap">{r.store_name}</td>
                    <td className="px-3 py-2 font-medium text-slate-900">{r.product_name}</td>
                    <td className="px-3 py-2 text-slate-600 whitespace-nowrap">{r.manufacturer}</td>
                    <td className="px-3 py-2 text-slate-600 whitespace-nowrap">{r.brand}</td>
                    <td className="px-3 py-2 text-slate-600 whitespace-nowrap">{r.glass_type}</td>
                    <td className="px-3 py-2 text-slate-600 whitespace-nowrap">{r.feature}</td>
                    <td className="px-3 py-2 text-slate-500 whitespace-nowrap">{r.location}</td>
                    <td className={`px-3 py-2 font-semibold whitespace-nowrap ${r.stock < r.min_quantity && r.min_quantity > 0 ? "text-rose-600" : "text-slate-900"}`}>
                      {r.stock}
                    </td>
                    <td className="px-3 py-2 text-slate-500 whitespace-nowrap">{r.min_quantity}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-300 bg-slate-50">
                  <td colSpan={7} className="px-3 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Total — {filteredRows.length} item{filteredRows.length !== 1 ? "s" : ""}
                  </td>
                  <td className="px-3 py-2.5 text-base font-bold text-slate-900">{totalStock}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        </>
      )}
    </SectionCard>
  );
}

// ── Relatório 2: Itens em estoque (stock > 0) ───────────────────────────────

function StockAvailableReport() {
  const [stores, setStores] = useState<StoreRow[]>([]);
  const [storeId, setStoreId] = useState("all");
  const [rows, setRows] = useState<StockRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [fetched, setFetched] = useState(false);
  const [brandFilter, setBrandFilter] = useState("");
  const [glassTypeFilter, setGlassTypeFilter] = useState("");
  const [sortKey, setSortKey] = useState<"produto" | "localizacao" | null>(null);
  const [logoDataUrl, setLogoDataUrl] = useState<string | null>(null);

  useEffect(() => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0);
      setLogoDataUrl(canvas.toDataURL("image/png"));
    };
    img.src = "/logo.png";
  }, []);

  useEffect(() => {
    if (!supabase) return;
    supabase.from("stores").select("id, name").then(({ data }) => {
      if (data) setStores(data);
    });
  }, []);

  async function fetchReport() {
    if (!supabase) return;
    setLoading(true);
    let q = supabase
      .from("product_store_inventory")
      .select("stock, min_quantity, location, stores(id, name), product_manufacturers(manufacturer, products(name, glass_type, feature, brand))")
      .gt("stock", 0)
      .order("stock", { ascending: false });
    if (storeId !== "all") q = q.eq("store_id", storeId);
    const { data, error } = await q;
    if (error) { console.error(error); setLoading(false); return; }
    const mapped: StockRow[] = (data ?? []).map((r: any) => ({
      product_name: r.product_manufacturers?.products?.name?.trim() ?? "—",
      manufacturer: r.product_manufacturers?.manufacturer ?? "—",
      brand: r.product_manufacturers?.products?.brand ?? "—",
      glass_type: r.product_manufacturers?.products?.glass_type ?? "—",
      feature: r.product_manufacturers?.products?.feature ?? "—",
      location: r.location ?? "—",
      stock: r.stock ?? 0,
      min_quantity: r.min_quantity ?? 0,
      store_name: r.stores?.name ?? "—",
    }));
    setBrandFilter("");
    setGlassTypeFilter("");
    setRows(mapped);
    setFetched(true);
    setLoading(false);
  }

  const uniqueBrands = useMemo(() => [...new Set(rows.map((r) => r.brand).filter((b) => b && b !== "—"))].sort(), [rows]);
  const uniqueGlassTypes = useMemo(() => [...new Set(rows.map((r) => r.glass_type).filter((t) => t && t !== "—"))].sort(), [rows]);

  const filteredRows = useMemo(() => rows.filter((r) =>
    (!brandFilter || r.brand === brandFilter) &&
    (!glassTypeFilter || r.glass_type === glassTypeFilter)
  ), [rows, brandFilter, glassTypeFilter]);

  const sortedFilteredRows = useMemo(() => {
    if (!sortKey) return filteredRows;
    return [...filteredRows].sort((a, b) => {
      if (sortKey === "produto") return a.product_name.localeCompare(b.product_name, "pt-BR");
      return a.location.localeCompare(b.location, "pt-BR", { numeric: true });
    });
  }, [filteredRows, sortKey]);

  const totalStock = useMemo(() => filteredRows.reduce((sum, r) => sum + r.stock, 0), [filteredRows]);

  function exportPdf() {
    const doc = new jsPDF({ orientation: "landscape" });
    const pageW = 297;
    const storeName = storeId === "all" ? "Todas as lojas" : (stores.find((s) => s.id === storeId)?.name ?? "");

    // Logo canto superior direito
    if (logoDataUrl) {
      const logoW = 28;
      const logoH = logoW * (227 / 482);
      doc.addImage(logoDataUrl, "PNG", pageW - logoW - 10, 6, logoW, logoH);
    }

    doc.setFontSize(14);
    doc.setTextColor(185, 28, 28);
    doc.text("Itens em Estoque", 14, 16);
    doc.setFontSize(9);
    doc.setTextColor(120);
    const filters = [
      brandFilter ? `Marca: ${brandFilter}` : null,
      glassTypeFilter ? `Tipo: ${glassTypeFilter}` : null,
    ].filter(Boolean).join("   •   ");
    doc.text(`Loja: ${storeName}${filters ? `   •   ${filters}` : ""}   •   Gerado em: ${new Date().toLocaleString("pt-BR")}`, 14, 23);
    doc.setTextColor(0);
    autoTable(doc, {
      startY: 30,
      head: [["Loja", "Produto", "Fabricante", "Marca", "Tipo", "Característica", "Localização", "Estoque"]],
      body: [
        ...sortedFilteredRows.map((r) => [r.store_name, r.product_name, r.manufacturer, r.brand, r.glass_type, r.feature, r.location, r.stock]),
        ["", "", "", "", "", "", "TOTAL", totalStock],
      ],
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [185, 28, 28], textColor: 255, fontStyle: "bold" },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      didParseCell: (data) => {
        const isTotal = data.row.index === sortedFilteredRows.length;
        if (isTotal) {
          data.cell.styles.fontStyle = "bold";
          data.cell.styles.fillColor = [241, 245, 249];
        }
      },
    });
    doc.save("itens_em_estoque.pdf");
  }

  return (
    <SectionCard
      title="Itens em estoque"
      description="Apenas produtos com quantidade disponível (estoque > 0), filtráveis por loja, tipo e marca."
      action={
        <div className="flex items-center gap-2">
          <Select value={storeId} onChange={(e) => setStoreId(e.target.value)} className="w-44">
            <option value="all">Todas as lojas</option>
            {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
          <Button size="sm" onClick={fetchReport} disabled={loading}>
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
            Consultar
          </Button>
          {rows.length > 0 && (
            <Button size="sm" variant="outline" onClick={exportPdf}>
              <FileDown className="size-3.5" /> PDF
            </Button>
          )}
        </div>
      }
    >
      {!fetched ? (
        <p className="py-8 text-center text-sm text-slate-400">Selecione a loja e clique em Consultar.</p>
      ) : rows.length === 0 ? (
        <p className="py-8 text-center text-sm text-slate-400">Nenhum item em estoque encontrado.</p>
      ) : (
        <>
          {/* Filtros por tipo e marca */}
          <div className="mb-4 flex flex-wrap gap-3">
            <Select value={glassTypeFilter} onChange={(e) => setGlassTypeFilter(e.target.value)} className="w-48">
              <option value="">Todos os tipos</option>
              {uniqueGlassTypes.map((t) => <option key={t} value={t}>{t}</option>)}
            </Select>
            <Select value={brandFilter} onChange={(e) => setBrandFilter(e.target.value)} className="w-48">
              <option value="">Todas as marcas</option>
              {uniqueBrands.map((b) => <option key={b} value={b}>{b}</option>)}
            </Select>
            {(brandFilter || glassTypeFilter) && (
              <button type="button" onClick={() => { setBrandFilter(""); setGlassTypeFilter(""); }}
                className="text-xs text-slate-500 underline hover:text-slate-700">
                Limpar filtros
              </button>
            )}
          </div>

          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-sm">
              <thead className="bg-slate-50">
                <tr>
                  {["Loja", "Produto", "Fabricante", "Marca", "Tipo", "Característica", "Localização", "Estoque"].map((h) => {
                    const isSortable = h === "Produto" || h === "Localização";
                    const key = h === "Produto" ? "produto" : "localizacao";
                    const isActive = isSortable && sortKey === key;
                    return (
                      <th
                        key={h}
                        onContextMenu={isSortable ? (e) => { e.preventDefault(); setSortKey(isActive ? null : key); } : undefined}
                        title={isSortable ? "Clique direito para ordenar por este campo" : undefined}
                        className={`px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide whitespace-nowrap select-none ${isActive ? "text-emerald-700 bg-emerald-50" : "text-slate-500"} ${isSortable ? "cursor-context-menu" : ""}`}
                      >
                        {h}{isActive && <span className="ml-1">↑</span>}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {sortedFilteredRows.map((r, i) => (
                  <tr key={i} className="hover:bg-slate-50">
                    <td className="px-3 py-2 text-slate-700 whitespace-nowrap">{r.store_name}</td>
                    <td className="px-3 py-2 font-medium text-slate-900">{r.product_name}</td>
                    <td className="px-3 py-2 text-slate-600 whitespace-nowrap">{r.manufacturer}</td>
                    <td className="px-3 py-2 text-slate-600 whitespace-nowrap">{r.brand}</td>
                    <td className="px-3 py-2 text-slate-600 whitespace-nowrap">{r.glass_type}</td>
                    <td className="px-3 py-2 text-slate-600 whitespace-nowrap">{r.feature}</td>
                    <td className="px-3 py-2 text-slate-500 whitespace-nowrap">{r.location}</td>
                    <td className="px-3 py-2 font-semibold whitespace-nowrap text-emerald-700">
                      {r.stock}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-300 bg-slate-50">
                  <td colSpan={7} className="px-3 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Total — {filteredRows.length} item{filteredRows.length !== 1 ? "s" : ""}
                  </td>
                  <td className="px-3 py-2.5 text-base font-bold text-emerald-700">{totalStock}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </>
      )}
    </SectionCard>
  );
}

// ── Relatório 3: Itens abaixo do estoque mínimo ─────────────────────────────

type MinStockRow = StockRow & { lado: string; special_condition: string };

function BelowMinimumReport() {
  const { user } = useAuth();
  // Funcionário vê só a própria loja; administrador escolhe qualquer loja
  const lockedStoreId = user && !seesAllStores(user.role) && user.storeId ? user.storeId : null;
  const [stores, setStores] = useState<StoreRow[]>([]);
  const [storeId, setStoreId] = useState(lockedStoreId ?? "all");
  const [glassTypeFilter, setGlassTypeFilter] = useState("");
  const [rows, setRows] = useState<MinStockRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [fetched, setFetched] = useState(false);
  const [queryError, setQueryError] = useState<string | null>(null);

  useEffect(() => {
    if (!supabase) return;
    supabase.from("stores").select("id, name").then(({ data }) => {
      if (data) setStores(data);
    });
  }, []);

  async function fetchReport() {
    if (!supabase) return;
    setLoading(true);
    setQueryError(null);
    const effectiveStoreId = lockedStoreId ?? storeId;
    // Busca todos os registros (em páginas de 1000) — o estoque de todos os fabricantes conta no grupo
    const data: any[] = [];
    for (let from = 0; ; from += 1000) {
      let q = supabase
        .from("product_store_inventory")
        .select("*, stores(id, name), product_manufacturers(manufacturer, products(name, glass_type, feature, brand))")
        .order("id")
        .range(from, from + 999);
      if (effectiveStoreId !== "all") q = q.eq("store_id", effectiveStoreId);
      const { data: page, error } = await q;
      if (error) {
        console.error(error);
        setQueryError(`Erro ao consultar: ${error.message}`);
        setLoading(false);
        return;
      }
      data.push(...(page ?? []));
      if (!page || page.length < 1000) break;
    }

    // Agrupa por loja + produto + tipo + característica (+ condição/lado), ignorando o fabricante:
    // estoque = soma de todos os fabricantes; mínimo = o maior mínimo cadastrado no grupo
    const groups = new Map<string, MinStockRow & { locations: Set<string> }>();
    for (const r of data) {
      const p = r.product_manufacturers?.products;
      const row = {
        product_name: p?.name?.trim() ?? "—",
        glass_type: p?.glass_type ?? "—",
        feature: p?.feature ?? "—",
        store_name: r.stores?.name ?? "—",
        lado: r.lado ?? "",
        special_condition: r.special_condition ?? "",
      };
      const key = [row.store_name, row.product_name, row.glass_type, row.feature, row.special_condition, row.lado]
        .map((v) => String(v).trim().replace(/\s+/g, " ").toLocaleUpperCase("pt-BR")).join("|");
      const g = groups.get(key) ?? { ...row, manufacturer: "", brand: "", location: "", stock: 0, min_quantity: 0, locations: new Set<string>() };
      g.stock += r.stock ?? 0;
      g.min_quantity = Math.max(g.min_quantity, r.min_quantity ?? 0);
      if (r.location) g.locations.add(String(r.location).trim());
      groups.set(key, g);
    }
    const mapped: MinStockRow[] = [...groups.values()]
      // Mínimo 0 não entra; só entra quem está abaixo do mínimo (igual ou acima fica de fora)
      .filter((g) => g.min_quantity > 0 && g.stock < g.min_quantity)
      .map(({ locations, ...g }) => ({ ...g, location: [...locations].join(", ") || "—" }))
      // Maior falta primeiro
      .sort((a: MinStockRow, b: MinStockRow) =>
        (b.min_quantity - b.stock) - (a.min_quantity - a.stock) || a.product_name.localeCompare(b.product_name, "pt-BR"));
    setGlassTypeFilter("");
    setRows(mapped);
    setFetched(true);
    setLoading(false);
  }

  const uniqueGlassTypes = useMemo(() => [...new Set(rows.map((r) => r.glass_type).filter((t) => t && t !== "—"))].sort(), [rows]);
  const filteredRows = useMemo(() => rows.filter((r) => !glassTypeFilter || r.glass_type === glassTypeFilter), [rows, glassTypeFilter]);
  const totalMissing = useMemo(() => filteredRows.reduce((sum, r) => sum + (r.min_quantity - r.stock), 0), [filteredRows]);
  const variant = (r: MinStockRow) => [r.special_condition, r.lado].filter(Boolean).join(" ") || "—";

  const HEAD = ["Loja", "Produto", "Tipo", "Característica", "Cond./Lado", "Localização", "Estoque", "Mínimo", "Faltam"];

  function exportPdf() {
    const doc = new jsPDF({ orientation: "landscape" });
    const sid = lockedStoreId ?? storeId;
    const storeName = sid === "all" ? "Todas as lojas" : (stores.find((s) => s.id === sid)?.name ?? "");
    doc.setFontSize(14);
    doc.text("Itens Abaixo do Estoque Mínimo", 14, 16);
    doc.setFontSize(9);
    doc.setTextColor(120);
    doc.text(
      `Loja: ${storeName}${glassTypeFilter ? `   •   Tipo: ${glassTypeFilter}` : ""}   •   Gerado em: ${new Date().toLocaleString("pt-BR")}`,
      14, 23,
    );
    doc.setTextColor(0);
    autoTable(doc, {
      startY: 28,
      head: [HEAD],
      body: [
        ...filteredRows.map((r) => [r.store_name, r.product_name, r.glass_type, r.feature, variant(r), r.location, r.stock, r.min_quantity, r.min_quantity - r.stock]),
        ["", "", "", "", "", "", "", "TOTAL", totalMissing],
      ],
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [220, 38, 38], textColor: 255, fontStyle: "bold" },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      didParseCell: (data) => {
        const isTotal = data.row.index === filteredRows.length;
        if (isTotal) {
          data.cell.styles.fontStyle = "bold";
          data.cell.styles.fillColor = [241, 245, 249];
        } else if (data.section === "body" && (data.column.index === 6 || data.column.index === 8)) {
          data.cell.styles.textColor = [220, 38, 38];
          data.cell.styles.fontStyle = "bold";
        }
      },
    });
    doc.save("abaixo_estoque_minimo.pdf");
  }

  return (
    <SectionCard
      title="Abaixo do estoque mínimo"
      description="Itens com quantidade atual menor que o estoque mínimo cadastrado. Itens iguais ou acima do mínimo não aparecem."
      action={
        <div className="flex flex-wrap items-center gap-2">
          <Select value={lockedStoreId ?? storeId} onChange={(e) => setStoreId(e.target.value)} className="w-44" disabled={!!lockedStoreId}>
            {!lockedStoreId && <option value="all">Todas as lojas</option>}
            {stores.filter((s) => !lockedStoreId || s.id === lockedStoreId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
          <Button size="sm" onClick={fetchReport} disabled={loading}>
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
            Consultar
          </Button>
          {filteredRows.length > 0 && (
            <Button size="sm" variant="outline" onClick={exportPdf}>
              <FileDown className="size-3.5" /> PDF
            </Button>
          )}
        </div>
      }
    >
      {queryError && <p className="mb-4 rounded-xl bg-rose-50 px-4 py-2 text-sm text-rose-700">{queryError}</p>}
      {!fetched ? (
        <p className="py-8 text-center text-sm text-slate-400">Selecione a loja e clique em Consultar.</p>
      ) : rows.length === 0 ? (
        <p className="py-8 text-center text-sm text-slate-400">Nenhum item abaixo do estoque mínimo.</p>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap gap-3">
            <Select value={glassTypeFilter} onChange={(e) => setGlassTypeFilter(e.target.value)} className="w-48">
              <option value="">Todos os tipos</option>
              {uniqueGlassTypes.map((t) => <option key={t} value={t}>{t}</option>)}
            </Select>
          </div>
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-sm">
              <thead className="bg-slate-50">
                <tr>
                  {HEAD.map((h) => (
                    <th key={h} className="px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-slate-500 whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredRows.map((r, i) => (
                  <tr key={i} className="hover:bg-slate-50">
                    <td className="px-3 py-2 text-slate-700 whitespace-nowrap">{r.store_name}</td>
                    <td className="px-3 py-2 font-medium text-slate-900">{r.product_name}</td>
                    <td className="px-3 py-2 text-slate-600 whitespace-nowrap">{r.glass_type}</td>
                    <td className="px-3 py-2 text-slate-600 whitespace-nowrap">{r.feature}</td>
                    <td className="px-3 py-2 text-slate-600 whitespace-nowrap">{variant(r)}</td>
                    <td className="px-3 py-2 text-slate-500 whitespace-nowrap">{r.location}</td>
                    <td className="px-3 py-2 font-semibold text-rose-600 whitespace-nowrap">{r.stock}</td>
                    <td className="px-3 py-2 text-slate-500 whitespace-nowrap">{r.min_quantity}</td>
                    <td className="px-3 py-2 font-bold text-rose-600 whitespace-nowrap">{r.min_quantity - r.stock}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-300 bg-slate-50">
                  <td colSpan={8} className="px-3 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Total — {filteredRows.length} item{filteredRows.length !== 1 ? "s" : ""} abaixo do mínimo
                  </td>
                  <td className="px-3 py-2.5 text-base font-bold text-rose-600">{totalMissing}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </>
      )}
    </SectionCard>
  );
}

// ── Relatório 4: Movimentações por loja ─────────────────────────────────────

type MovRow = {
  created_at: string;
  type: string;
  product_name: string;
  manufacturer: string;
  store_name: string;
  quantity: number;
  user_name: string;
  note: string | null;
  glass_type?: string | null;
  feature?: string | null;
};

function localDateStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function MovementByStoreReport() {
  const today = localDateStr();
  const { user } = useAuth();
  // Funcionário vê só a movimentação da própria loja; administrador escolhe qualquer loja
  const lockedStoreId = user && !seesAllStores(user.role) && user.storeId ? user.storeId : null;
  const [stores, setStores] = useState<StoreRow[]>([]);
  const [storeId, setStoreId] = useState(lockedStoreId ?? "all");
  const [dateFrom, setDateFrom] = useState(today);
  const [dateTo, setDateTo] = useState(today);
  const [typeFilter, setTypeFilter] = useState("all");
  const [rows, setRows] = useState<MovRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [fetched, setFetched] = useState(false);
  const [queryError, setQueryError] = useState<string | null>(null);

  useEffect(() => {
    if (!supabase) return;
    supabase.from("stores").select("id, name").then(({ data }) => {
      if (data) setStores(data);
    });
  }, []);

  async function fetchReport() {
    if (!supabase) return;
    setLoading(true);
    setQueryError(null);
    const start = new Date(dateFrom + "T00:00:00");
    const end = new Date(dateTo + "T23:59:59.999");
    let q = supabase
      .from("stock_movements")
      .select("id, created_at, type, product_name, manufacturer, store_name, quantity, user_name, note, glass_type, feature")
      .gte("created_at", start.toISOString())
      .lte("created_at", end.toISOString())
      .order("created_at", { ascending: false });
    const effectiveStoreId = lockedStoreId ?? storeId;
    if (effectiveStoreId !== "all") {
      const storeName = stores.find((s) => s.id === effectiveStoreId)?.name ?? "";
      if (!storeName) {
        setQueryError("Loja não encontrada. Recarregue a página e tente novamente.");
        setLoading(false);
        return;
      }
      q = q.eq("store_name", storeName);
    }
    if (typeFilter !== "all") q = q.eq("type", typeFilter);
    const [{ data, error }, cancelled] = await Promise.all([q, fetchCancelledExitIds(start)]);
    const errorMessage = error?.message ?? cancelled.error;
    if (errorMessage) {
      console.error(errorMessage);
      setQueryError(`Erro ao consultar: ${errorMessage}`);
    }
    // A saída cancelada já aparece marcada; o registro do cancelamento fica em Ações por usuário
    setRows(markCancelled(data ?? [], cancelled.ids).filter((r) => r.type !== CANCEL_TYPE));
    setFetched(true);
    setLoading(false);
  }

  function exportPdf() {
    const doc = new jsPDF({ orientation: "landscape" });
    const storeName = storeId === "all" ? "Todas as lojas" : (stores.find((s) => s.id === storeId)?.name ?? "");
    const typeLabel = typeFilter === "all" ? "Entrada + Saída" : typeFilter;
    doc.setFontSize(14);
    doc.text("Movimentações por Loja", 14, 16);
    doc.setFontSize(9);
    doc.setTextColor(120);
    doc.text(
      `Loja: ${storeName}   •   Tipo: ${typeLabel}   •   Período: ${dateFrom} a ${dateTo}   •   Gerado em: ${new Date().toLocaleString("pt-BR")}`,
      14, 23
    );
    doc.text(`Entradas: ${totalEntradas} un.   |   Saídas: ${totalSaidas} un.`, 14, 29);
    doc.setTextColor(0);
    autoTable(doc, {
      startY: 34,
      head: [["Data", "Hora", "Tipo", "Loja", "Produto", "Fabricante", "Tipo Item", "Característica", "Qtd", "Usuário", "Observação"]],
      body: rows.map((r) => {
        const d = new Date(r.created_at);
        return [
          d.toLocaleDateString("pt-BR"),
          d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }),
          movementLabel(r), r.store_name, r.product_name, r.manufacturer,
          r.glass_type || "—", r.feature || "—",
          signedQuantity(r),
          r.user_name || "—", r.note || "—",
        ];
      }),
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [30, 64, 175], textColor: 255, fontStyle: "bold" },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      didParseCell: (data) => {
        if (data.section === "body" && data.column.index === 2) {
          const type = String(data.cell.raw);
          data.cell.styles.textColor = type === "Entrada" ? [109, 40, 217] : [180, 83, 9];
        }
      },
    });
    doc.save("movimentacoes_por_loja.pdf");
  }

  const totalEntradas = rows.filter((r) => r.type === "Entrada").reduce((s, r) => s + r.quantity, 0);
  const totalSaidas = rows.filter(isCountedExit).reduce((s, r) => s + r.quantity, 0);

  return (
    <SectionCard
      title="Movimentações por loja"
      description="Entradas e saídas de estoque filtradas por loja e período."
      action={
        <div className="flex flex-wrap items-center gap-2">
          <Select value={lockedStoreId ?? storeId} onChange={(e) => setStoreId(e.target.value)} className="w-40" disabled={!!lockedStoreId}>
            {!lockedStoreId && <option value="all">Todas as lojas</option>}
            {stores.filter((s) => !lockedStoreId || s.id === lockedStoreId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
          <Select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className="w-36">
            <option value="all">Entrada + Saída</option>
            <option value="Entrada">Somente entradas</option>
            <option value="Saída">Somente saídas</option>
          </Select>
          <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="w-38" />
          <span className="text-sm text-slate-400">até</span>
          <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="w-38" />
          <Button size="sm" onClick={fetchReport} disabled={loading}>
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
            Consultar
          </Button>
          {rows.length > 0 && (
            <Button size="sm" variant="outline" onClick={exportPdf}>
              <FileDown className="size-3.5" /> PDF
            </Button>
          )}
        </div>
      }
    >
      {queryError && (
        <p className="mb-4 rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-700">{queryError}</p>
      )}
      {!fetched ? (
        <p className="py-8 text-center text-sm text-slate-400">Selecione os filtros e clique em Consultar.</p>
      ) : rows.length === 0 ? (
        <p className="py-8 text-center text-sm text-slate-400">Nenhuma movimentação no período selecionado.</p>
      ) : (
        <>
          <div className="mb-4 flex gap-4">
            <div className="rounded-xl bg-violet-50 px-4 py-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-violet-600">Total entradas</p>
              <p className="mt-1 text-2xl font-bold text-violet-700">{totalEntradas} un.</p>
            </div>
            <div className="rounded-xl bg-amber-50 px-4 py-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-amber-600">Total saídas</p>
              <p className="mt-1 text-2xl font-bold text-amber-700">{totalSaidas} un.</p>
            </div>
          </div>
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-sm">
              <thead className="bg-slate-50">
                <tr>
                  {["Data", "Hora", "Tipo", "Loja", "Produto", "Fabricante", "Tipo Item", "Característica", "Qtd", "Usuário", "Observação"].map((h) => (
                    <th key={h} className="px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-slate-500 whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((r, i) => {
                  const d = new Date(r.created_at);
                  const isEntry = r.type === "Entrada";
                  return (
                    <tr key={i} className="hover:bg-slate-50">
                      <td className="px-3 py-2 text-slate-600 whitespace-nowrap">{d.toLocaleDateString("pt-BR")}</td>
                      <td className="px-3 py-2 text-slate-500 whitespace-nowrap">{d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${isEntry ? "bg-violet-100 text-violet-700" : "bg-amber-100 text-amber-700"}`}>
                          {movementLabel(r)}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-slate-700 whitespace-nowrap">{r.store_name}</td>
                      <td className="px-3 py-2 font-medium text-slate-900">{r.product_name}</td>
                      <td className="px-3 py-2 text-slate-600 whitespace-nowrap">{r.manufacturer}</td>
                      <td className="px-3 py-2 text-slate-600 whitespace-nowrap">{r.glass_type || "—"}</td>
                      <td className="px-3 py-2 text-slate-600 whitespace-nowrap">{r.feature || "—"}</td>
                      <td className={`px-3 py-2 font-semibold whitespace-nowrap ${isEntry ? "text-violet-700" : "text-amber-700"}`}>
                        {signedQuantity(r)}
                      </td>
                      <td className="px-3 py-2 text-slate-500 whitespace-nowrap">{r.user_name || "—"}</td>
                      <td className="px-3 py-2 text-slate-400">{r.note || "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="border-t border-border px-3 py-2 text-xs text-slate-400">{rows.length} registro{rows.length !== 1 ? "s" : ""}</p>
          </div>
        </>
      )}
    </SectionCard>
  );
}

// ── Relatório 3: Ações por usuário ──────────────────────────────────────────

type UserActionRow = {
  created_at: string;
  type: string;
  product_name: string;
  store_name: string;
  manufacturer: string;
  quantity: number;
  user_name: string;
  note: string | null;
};

function UserActionReport() {
  const today = localDateStr();
  const { user } = useAuth();
  // Funcionário só vê as movimentações da própria loja
  const lockedStoreName = user && !seesAllStores(user.role) ? user.storeName ?? "" : null;
  const [users, setUsers] = useState<string[]>([]);
  const [selectedUser, setSelectedUser] = useState("all");
  const [dateFrom, setDateFrom] = useState(today);
  const [dateTo, setDateTo] = useState(today);
  const [typeFilter, setTypeFilter] = useState("all");
  const [rows, setRows] = useState<UserActionRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [fetched, setFetched] = useState(false);
  const [queryError, setQueryError] = useState<string | null>(null);

  useEffect(() => {
    if (!supabase) return;
    // Busca usuários da tabela de perfis
    let profilesQuery = supabase
      .from("profiles")
      .select("name")
      .neq("name", "");
    if (lockedStoreName !== null && user?.storeId) profilesQuery = profilesQuery.eq("store_id", user.storeId);
    profilesQuery
      .then(({ data, error }) => {
        if (!error && data) {
          const unique = [...new Set((data as any[]).map((r) => r.name).filter(Boolean))] as string[];
          if (unique.length > 0) { setUsers(unique); return; }
        }
        // Fallback: nomes únicos dos movimentos existentes
        supabase!.from("stock_movements").select("user_name").then(({ data: d2 }) => {
          if (d2) {
            const unique2 = [...new Set((d2 as any[]).map((r) => r.user_name).filter(Boolean))] as string[];
            setUsers(unique2);
          }
        });
      });
  }, []);

  async function fetchReport() {
    if (!supabase) return;
    setLoading(true);
    setQueryError(null);
    const start = new Date(dateFrom + "T00:00:00");
    const end = new Date(dateTo + "T23:59:59.999");
    let q = supabase
      .from("stock_movements")
      .select("id, created_at, type, product_name, store_name, manufacturer, quantity, user_name, note, glass_type, feature")
      .gte("created_at", start.toISOString())
      .lte("created_at", end.toISOString())
      .order("user_name", { ascending: true })
      .order("created_at", { ascending: false });
    if (selectedUser !== "all") q = q.eq("user_name", selectedUser);
    if (typeFilter !== "all") q = q.eq("type", typeFilter);
    if (lockedStoreName !== null) q = q.eq("store_name", lockedStoreName);
    const [{ data, error }, cancelled] = await Promise.all([q, fetchCancelledExitIds(start)]);
    const errorMessage = error?.message ?? cancelled.error;
    if (errorMessage) { console.error(errorMessage); setQueryError(`Erro ao consultar: ${errorMessage}`); }
    setRows(markCancelled(data ?? [], cancelled.ids));
    setFetched(true);
    setLoading(false);
  }

  function exportPdf() {
    const doc = new jsPDF({ orientation: "landscape" });
    const userLabel = selectedUser === "all" ? "Todos os usuários" : selectedUser;
    const typeLabel = typeFilter === "all" ? "Entrada + Saída" : typeFilter;
    doc.setFontSize(14);
    doc.text("Ações por Usuário", 14, 16);
    doc.setFontSize(9);
    doc.setTextColor(120);
    doc.text(
      `Usuário: ${userLabel}   •   Tipo: ${typeLabel}   •   Período: ${dateFrom} a ${dateTo}   •   Gerado em: ${new Date().toLocaleString("pt-BR")}`,
      14, 23
    );
    const totalEnt = rows.filter((r) => r.type === "Entrada").reduce((s, r) => s + r.quantity, 0);
    const totalSai = rows.filter(isCountedExit).reduce((s, r) => s + r.quantity, 0);
    doc.text(`Total entradas: ${totalEnt} un.   |   Total saídas: ${totalSai} un.   |   Registros: ${rows.length}`, 14, 29);
    doc.setTextColor(0);
    autoTable(doc, {
      startY: 34,
      head: [["Usuário", "Data", "Hora", "Tipo", "Loja", "Produto", "Fabricante", "Qtd", "Observação"]],
      body: rows.map((r) => {
        const d = new Date(r.created_at);
        return [
          r.user_name || "—",
          d.toLocaleDateString("pt-BR"),
          d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }),
          movementLabel(r), r.store_name, r.product_name, r.manufacturer,
          signedQuantity(r),
          r.note || "—",
        ];
      }),
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [30, 64, 175], textColor: 255, fontStyle: "bold" },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      didParseCell: (data) => {
        if (data.section === "body" && data.column.index === 3) {
          const type = String(data.cell.raw);
          data.cell.styles.textColor = type === "Entrada" ? [109, 40, 217] : [180, 83, 9];
        }
      },
    });
    doc.save("acoes_por_usuario.pdf");
  }

  // Agrupa por usuário para exibição
  const byUser = rows.reduce<Record<string, UserActionRow[]>>((acc, r) => {
    const key = r.user_name || "Sem usuário";
    if (!acc[key]) acc[key] = [];
    acc[key].push(r);
    return acc;
  }, {});

  return (
    <SectionCard
      title="Ações por usuário"
      description="Entradas e saídas registradas por cada operador no período selecionado."
      action={
        <div className="flex flex-wrap items-center gap-2">
          <Select value={selectedUser} onChange={(e) => setSelectedUser(e.target.value)} className="w-44">
            <option value="all">Todos os usuários</option>
            {users.map((u) => <option key={u} value={u}>{u}</option>)}
          </Select>
          <Select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className="w-44">
            <option value="all">Todas as ações</option>
            <option value="Entrada">Entrada de estoque</option>
            <option value="Saída">Saída de estoque</option>
            <option value="Cadastro">Cadastro de produto</option>
            <option value="Edição">Edição de produto</option>
          </Select>
          <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="w-38" />
          <span className="text-sm text-slate-400">até</span>
          <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="w-38" />
          <Button size="sm" onClick={fetchReport} disabled={loading}>
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
            Consultar
          </Button>
          {rows.length > 0 && (
            <Button size="sm" variant="outline" onClick={exportPdf}>
              <FileDown className="size-3.5" /> PDF
            </Button>
          )}
        </div>
      }
    >
      {queryError && (
        <p className="mb-4 rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-700">{queryError}</p>
      )}
      {!fetched ? (
        <p className="py-8 text-center text-sm text-slate-400">Selecione os filtros e clique em Consultar.</p>
      ) : rows.length === 0 ? (
        <p className="py-8 text-center text-sm text-slate-400">Nenhuma ação encontrada no período selecionado.</p>
      ) : (
        <div className="space-y-4">
          {Object.entries(byUser).map(([userName, userRows]) => {
            const entradas = userRows.filter((r) => r.type === "Entrada").reduce((s, r) => s + r.quantity, 0);
            const saidas = userRows.filter(isCountedExit).reduce((s, r) => s + r.quantity, 0);
            return (
              <div key={userName}>
                <div className="mb-2 flex items-center gap-3">
                  <p className="font-semibold text-slate-800">{userName}</p>
                  <span className="rounded-full bg-violet-100 px-2 py-0.5 text-xs font-semibold text-violet-700">+{entradas} un.</span>
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-700">-{saidas} un.</span>
                  <span className="text-xs text-slate-400">{userRows.length} registro{userRows.length !== 1 ? "s" : ""}</span>
                </div>
                <div className="overflow-x-auto rounded-xl border border-border">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50">
                      <tr>
                        {["Data", "Hora", "Tipo", "Loja", "Produto", "Fabricante", "Qtd", "Observação"].map((h) => (
                          <th key={h} className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-500 whitespace-nowrap">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {userRows.map((r, i) => {
                        const d = new Date(r.created_at);
                        const isEntry = r.type === "Entrada";
                        return (
                          <tr key={i} className="hover:bg-slate-50">
                            <td className="px-3 py-2 text-slate-600 whitespace-nowrap">{d.toLocaleDateString("pt-BR")}</td>
                            <td className="px-3 py-2 text-slate-500 whitespace-nowrap">{d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</td>
                            <td className="px-3 py-2 whitespace-nowrap">
                              <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                                r.type === "Entrada" ? "bg-violet-100 text-violet-700" :
                                r.type === "Saída" ? "bg-amber-100 text-amber-700" :
                                r.type === "Cadastro" ? "bg-emerald-100 text-emerald-700" :
                                "bg-blue-100 text-blue-700"
                              }`}>
                                {movementLabel(r)}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-slate-700 whitespace-nowrap">{r.store_name}</td>
                            <td className="px-3 py-2 font-medium text-slate-900">{r.product_name}</td>
                            <td className="px-3 py-2 text-slate-600 whitespace-nowrap">{r.manufacturer}</td>
                            <td className={`px-3 py-2 font-semibold whitespace-nowrap ${isEntry ? "text-violet-700" : "text-amber-700"}`}>
                              {signedQuantity(r)}
                            </td>
                            <td className="px-3 py-2 text-slate-400">{r.note || "—"}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </SectionCard>
  );
}

// ── Relatório 4: Alterações por item ────────────────────────────────────────

type ItemChangeRow = {
  created_at: string;
  product_name: string;
  manufacturer: string;
  user_name: string;
  note: string | null;
  type: string;
  glass_type: string | null;
};

function thirtyDaysAgoStr() {
  const d = new Date();
  d.setDate(d.getDate() - 30);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function ItemChangeReport() {
  const today = localDateStr();
  const [search, setSearch] = useState("");
  const [glassTypeFilter, setGlassTypeFilter] = useState("");
  const [dateFrom, setDateFrom] = useState(thirtyDaysAgoStr);
  const [dateTo, setDateTo] = useState(today);
  const [rows, setRows] = useState<ItemChangeRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [fetched, setFetched] = useState(false);
  const [queryError, setQueryError] = useState<string | null>(null);

  async function fetchReport() {
    if (!supabase) return;
    setLoading(true);
    setQueryError(null);
    setGlassTypeFilter("");
    setSearch("");
    const start = new Date(dateFrom + "T00:00:00");
    const end = new Date(dateTo + "T23:59:59.999");
    const { data, error } = await supabase
      .from("stock_movements")
      .select("created_at, type, product_name, manufacturer, user_name, note, glass_type")
      .in("type", ["Edição", "Cadastro"])
      .gte("created_at", start.toISOString())
      .lte("created_at", end.toISOString())
      .order("created_at", { ascending: false });
    if (error) { console.error(error); setQueryError(`Erro ao consultar: ${error.message}`); setLoading(false); return; }
    const movements = data ?? [];

    // glass_type pode estar nulo nos movimentos antigos — enriquece via tabela products
    const nullNames = [...new Set(movements.filter((m) => !m.glass_type).map((m) => normText(m.product_name)))];
    let glassMap: Record<string, string> = {};
    if (nullNames.length > 0) {
      const { data: prods } = await supabase
        .from("products")
        .select("name, glass_type");
      glassMap = Object.fromEntries((prods ?? []).map((p: any) => [normText(p.name), p.glass_type ?? ""]));
    }
    setRows(movements.map((m) => ({ ...m, glass_type: m.glass_type || glassMap[normText(m.product_name)] || null })));
    setFetched(true);
    setLoading(false);
  }

  const uniqueGlassTypes = [...new Set(rows.map((r) => r.glass_type).filter(Boolean))].sort() as string[];

  const filtered = rows
    .filter((r) => !glassTypeFilter || r.glass_type === glassTypeFilter)
    .filter((r) => !search.trim() || r.product_name.toLowerCase().includes(search.toLowerCase()));

  function exportPdf() {
    const doc = new jsPDF({ orientation: "landscape" });
    doc.setFontSize(14);
    doc.text("Alterações por Item", 14, 16);
    doc.setFontSize(9);
    doc.setTextColor(120);
    doc.text(`Período: ${dateFrom} a ${dateTo}   •   Gerado em: ${new Date().toLocaleString("pt-BR")}`, 14, 23);
    doc.setTextColor(0);
    autoTable(doc, {
      startY: 28,
      head: [["Data", "Hora", "Ação", "Produto", "Fabricante", "Usuário", "Campos Alterados"]],
      body: filtered.map((r) => {
        const d = new Date(r.created_at);
        return [
          d.toLocaleDateString("pt-BR"),
          d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }),
          r.type, r.product_name, r.manufacturer, r.user_name || "—", r.note || "—",
        ];
      }),
      styles: { fontSize: 7, cellPadding: 2 },
      headStyles: { fillColor: [30, 64, 175], textColor: 255, fontStyle: "bold" },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: { 6: { cellWidth: 100 } },
    });
    doc.save("alteracoes_por_item.pdf");
  }

  return (
    <SectionCard
      title="Alterações por item"
      description="Histórico detalhado de cadastros e edições de produtos, com os campos que foram modificados."
      action={
        <div className="flex flex-wrap items-center gap-2">
          <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="w-38" />
          <span className="text-sm text-slate-400">até</span>
          <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="w-38" />
          <Button size="sm" onClick={fetchReport} disabled={loading}>
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
            Consultar
          </Button>
          {fetched && (
            <Select value={glassTypeFilter} onChange={(e) => { setGlassTypeFilter(e.target.value); setSearch(""); }} className="w-44">
              <option value="">Todos os tipos</option>
              {uniqueGlassTypes.map((t) => <option key={t} value={t}>{t}</option>)}
            </Select>
          )}
          {fetched && (
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar produto..."
              className="w-48"
            />
          )}
          {filtered.length > 0 && (
            <Button size="sm" variant="outline" onClick={exportPdf}>
              <FileDown className="size-3.5" /> PDF
            </Button>
          )}
        </div>
      }
    >
      {queryError && (
        <p className="mb-4 rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-700">{queryError}</p>
      )}
      {!fetched ? (
        <p className="py-8 text-center text-sm text-slate-400">Selecione o período e clique em Consultar.</p>
      ) : filtered.length === 0 ? (
        <p className="py-8 text-center text-sm text-slate-400">Nenhuma alteração encontrada no período.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full text-sm">
            <thead className="bg-slate-50">
              <tr>
                {["Data", "Hora", "Ação", "Produto", "Fabricante", "Usuário", "Campos Alterados"].map((h) => (
                  <th key={h} className="px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-slate-500 whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filtered.map((r, i) => {
                const d = new Date(r.created_at);
                const isEdit = r.type === "Edição";
                const changes = r.note ? r.note.split(" | ") : [];
                return (
                  <tr key={i} className="hover:bg-slate-50 align-top">
                    <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{d.toLocaleDateString("pt-BR")}</td>
                    <td className="px-3 py-2.5 text-slate-500 whitespace-nowrap">{d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${isEdit ? "bg-blue-100 text-blue-700" : "bg-emerald-100 text-emerald-700"}`}>
                        {r.type}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 font-medium text-slate-900 whitespace-nowrap">{r.product_name}</td>
                    <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{r.manufacturer || "—"}</td>
                    <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{r.user_name || "—"}</td>
                    <td className="px-3 py-2.5 max-w-md">
                      {changes.length > 0 ? (
                        <ul className="space-y-0.5">
                          {changes.map((c, ci) => (
                            <li key={ci} className="text-xs text-slate-600">{c}</li>
                          ))}
                        </ul>
                      ) : (
                        <span className="text-xs text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="border-t border-border px-3 py-2 text-xs text-slate-400">{filtered.length} registro{filtered.length !== 1 ? "s" : ""}</p>
        </div>
      )}
    </SectionCard>
  );
}

// ── Relatório: Transferências entre lojas ───────────────────────────────────

type TransferRow = {
  id: string;
  type: string;
  created_at: string;
  product_name: string;
  store_name: string;
  manufacturer: string;
  quantity: number;
  user_name: string;
  note: string | null;
};

function TransferReport() {
  const today = localDateStr();
  const { user } = useAuth();
  // Funcionário só vê as transferências que envolvem a própria loja
  const lockedStoreName = user && !seesAllStores(user.role) ? user.storeName ?? "" : null;
  const [mode, setMode] = useState<"day" | "range">("day");
  const [dateFrom, setDateFrom] = useState(today);
  const [dateTo, setDateTo] = useState(today);
  const [direction, setDirection] = useState("all");
  const [rows, setRows] = useState<TransferRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [fetched, setFetched] = useState(false);
  const [queryError, setQueryError] = useState<string | null>(null);

  const endDate = mode === "day" ? dateFrom : dateTo;
  const periodLabel = mode === "day" || dateFrom === endDate
    ? new Date(dateFrom + "T00:00:00").toLocaleDateString("pt-BR")
    : `${new Date(dateFrom + "T00:00:00").toLocaleDateString("pt-BR")} a ${new Date(endDate + "T00:00:00").toLocaleDateString("pt-BR")}`;

  async function fetchReport() {
    if (!supabase) return;
    if (endDate < dateFrom) { setQueryError("A data final é anterior à data inicial."); return; }
    setLoading(true);
    setQueryError(null);
    const start = new Date(dateFrom + "T00:00:00");
    const end = new Date(endDate + "T23:59:59.999");
    let q = supabase
      .from("stock_movements")
      .select("id, type, created_at, product_name, store_name, manufacturer, quantity, user_name, note")
      .eq("type", "Transferência")
      .gte("created_at", start.toISOString())
      .lte("created_at", end.toISOString())
      .order("created_at", { ascending: false });
    if (lockedStoreName) q = q.ilike("store_name", `%${lockedStoreName}%`);
    const [{ data, error }, cancelled] = await Promise.all([q, fetchCancelledExitIds(start)]);
    const errorMessage = error?.message ?? cancelled.error;
    if (errorMessage) { console.error(errorMessage); setQueryError(`Erro ao consultar: ${errorMessage}`); }
    // Transferência cancelada não entra no relatório nem no total
    setRows(markCancelled((data ?? []) as TransferRow[], cancelled.ids).filter((r) => r.type !== CANCELLED_TRANSFER_TYPE));
    setFetched(true);
    setLoading(false);
  }

  const routes = [...new Set(rows.map((r) => r.store_name).filter(Boolean))].sort();
  const filtered = direction === "all" ? rows : rows.filter((r) => r.store_name === direction);
  const total = filtered.reduce((sum, r) => sum + (r.quantity ?? 0), 0);
  // Lado e condição ficam na observação ("Transferência de X para Y | Lado: D | Condição: B")
  const details = (note: string | null) => (note ?? "").split(" | ").slice(1).join(" · ");

  function exportPdf() {
    const doc = new jsPDF({ orientation: "landscape" });
    doc.setFontSize(14);
    doc.text("Transferências entre lojas", 14, 16);
    doc.setFontSize(9);
    doc.setTextColor(120);
    doc.text(`Período: ${periodLabel}   •   ${direction === "all" ? "Todas as direções" : direction}   •   Gerado em: ${new Date().toLocaleString("pt-BR")}`, 14, 23);
    doc.text(`Total transferido: ${total} un.   |   Registros: ${filtered.length}`, 14, 29);
    doc.setTextColor(0);
    autoTable(doc, {
      startY: 34,
      head: [["Data", "Hora", "De → Para", "Produto", "Fabricante", "Lado / condição", "Qtd", "Usuário"]],
      body: filtered.map((r) => {
        const d = new Date(r.created_at);
        return [
          d.toLocaleDateString("pt-BR"),
          d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }),
          r.store_name, r.product_name, r.manufacturer || "—", details(r.note) || "—", String(r.quantity), r.user_name || "—",
        ];
      }),
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [30, 64, 175], textColor: 255, fontStyle: "bold" },
      alternateRowStyles: { fillColor: [248, 250, 252] },
    });
    doc.save("transferencias.pdf");
  }

  return (
    <SectionCard
      title="Transferências"
      description="Transferências de mercadoria entre as lojas em uma data ou em um intervalo de datas."
      action={
        <div className="flex flex-wrap items-center gap-2">
          <Select value={mode} onChange={(e) => setMode(e.target.value as "day" | "range")} className="w-40">
            <option value="day">Uma data</option>
            <option value="range">Intervalo de datas</option>
          </Select>
          <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="w-38" />
          {mode === "range" && (
            <>
              <span className="text-sm text-slate-400">até</span>
              <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="w-38" />
            </>
          )}
          <Button size="sm" onClick={fetchReport} disabled={loading}>
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
            Consultar
          </Button>
          {fetched && routes.length > 1 && (
            <Select value={direction} onChange={(e) => setDirection(e.target.value)} className="w-48">
              <option value="all">Todas as direções</option>
              {routes.map((r) => <option key={r} value={r}>{r}</option>)}
            </Select>
          )}
          {filtered.length > 0 && (
            <Button size="sm" variant="outline" onClick={exportPdf}>
              <FileDown className="size-3.5" /> PDF
            </Button>
          )}
        </div>
      }
    >
      {queryError && (
        <p className="mb-4 rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-700">{queryError}</p>
      )}
      {!fetched ? (
        <p className="py-8 text-center text-sm text-slate-400">Escolha a data ou o intervalo e clique em Consultar.</p>
      ) : filtered.length === 0 ? (
        <p className="py-8 text-center text-sm text-slate-400">Nenhuma transferência em {periodLabel}.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full text-sm">
            <thead className="bg-slate-50">
              <tr>
                {["Data", "Hora", "De → Para", "Produto", "Fabricante", "Lado / condição", "Qtd", "Usuário"].map((h) => (
                  <th key={h} className="px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-slate-500 whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filtered.map((r, i) => {
                const d = new Date(r.created_at);
                return (
                  <tr key={i} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{d.toLocaleDateString("pt-BR")}</td>
                    <td className="px-3 py-2.5 text-slate-500 whitespace-nowrap">{d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span className="rounded-full bg-sky-100 px-2 py-0.5 text-xs font-semibold text-sky-700">{r.store_name}</span>
                    </td>
                    <td className="px-3 py-2.5 font-medium text-slate-900">{r.product_name}</td>
                    <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{r.manufacturer || "—"}</td>
                    <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{details(r.note) || "—"}</td>
                    <td className="px-3 py-2.5 font-semibold text-slate-900 whitespace-nowrap">{r.quantity}</td>
                    <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{r.user_name || "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="border-t border-border px-3 py-2 text-xs text-slate-500">
            {filtered.length} transferência{filtered.length !== 1 ? "s" : ""} • {total} un. transferida{total !== 1 ? "s" : ""}
          </p>
        </div>
      )}
    </SectionCard>
  );
}

// ── Página principal ─────────────────────────────────────────────────────────

export function ReportsPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "ADMIN";

  const canSeeEstoque    = !user || canAccessPage(user, "/app/relatorios/itens-estoque");
  const canSeeMinimo     = !user || canAccessPage(user, "/app/relatorios/estoque-minimo");
  const canSeeMov        = !user || canAccessPage(user, "/app/relatorios/movimentacoes");
  const canSeeAcoes      = !user || canAccessPage(user, "/app/relatorios/acoes-usuario");
  const canSeeAlteracoes = !user || canAccessPage(user, "/app/relatorios/alteracoes-item");

  return (
    <div className="space-y-6">
      {canSeeEstoque    && <StockAvailableReport />}
      {canSeeMinimo     && <BelowMinimumReport />}
      {canSeeMov        && <MovementByStoreReport />}
      {canSeeMov        && <TransferReport />}
      {canSeeAcoes      && <UserActionReport />}
      {canSeeAlteracoes && <ItemChangeReport />}
      {/* Estoque atual por loja (todos os itens, inclusive zerados): exclusivo para administradores */}
      {isAdmin && <StockByStoreReport />}
    </div>
  );
}
