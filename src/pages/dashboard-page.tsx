import { AlertTriangle, ArrowLeft, ArrowRight, PackageMinus, PackagePlus, RefreshCw, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";

import { SectionCard } from "@/components/shared/section-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { normText } from "@/lib/product-match";
import { CANCEL_TYPE, CANCELLED_EXIT_TYPE, CANCELLED_TRANSFER_TYPE, cancelIdOf, isAdjustmentExit, markCancelled } from "@/lib/stock-cancel";
import { supabase } from "@/lib/database";
import { useAuth } from "@/contexts/auth-context";
import { canAccessPage, type AppPage } from "@/lib/permissions";

const mobileNavItems = [
  { title: "Novo Atendimento", route: "/app/atendimento", icon: "ClipboardList", bg: "bg-blue-50", text: "text-blue-700", border: "border-blue-100" },
  { title: "Consulta de Atendimento", route: "/app/atendimento-consulta", icon: "Search", bg: "bg-indigo-50", text: "text-indigo-700", border: "border-indigo-100" },
  { title: "Orçamento", route: "/app/orcamento", icon: "Calculator", bg: "bg-emerald-50", text: "text-emerald-700", border: "border-emerald-100" },
  { title: "Consulta de Estoque", route: "/app/estoque", icon: "Package", bg: "bg-amber-50", text: "text-amber-700", border: "border-amber-100" },
  { title: "Entrada de Estoque", route: "/app/entrada", icon: "PackagePlus", bg: "bg-violet-50", text: "text-violet-700", border: "border-violet-100" },
  { title: "Saída de Estoque", route: "/app/saida", icon: "ShoppingCart", bg: "bg-rose-50", text: "text-rose-700", border: "border-rose-100" },
];

type StockMovement = {
  id: string;
  type: string;
  product_name: string;
  store_name: string;
  manufacturer: string;
  user_name: string;
  quantity: number;
  note: string | null;
  glass_type?: string | null;
  feature?: string | null;
  created_at: string;
};

type DbStore = { id: string; name: string; city: string };

type BelowMinItem = {
  id: string;
  stock: number;
  min_quantity: number;
  manufacturer: string;
  productName: string;
  glassType: string | null;
  storeName: string;
};

function isTodayLocal(dateStr: string): boolean {
  const d = new Date(dateStr);
  const today = new Date();
  return (
    d.getFullYear() === today.getFullYear() &&
    d.getMonth() === today.getMonth() &&
    d.getDate() === today.getDate()
  );
}

export function DashboardPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "ADMIN";
  const isManager = user?.role === "GERENTE";
  const isEstoquista = user?.role === "ESTOQUISTA";
  const seeAllStores = isAdmin || isManager;
  const canAccessAgenda = user ? canAccessPage(user, "/app/agenda") : false;
  const showAgenda = canAccessAgenda && !isEstoquista;
  const showBelowMin = isEstoquista;
  const hasRightPanel = showAgenda || showBelowMin;

  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [loadingMovements, setLoadingMovements] = useState(true);
  const [dbStores, setDbStores] = useState<DbStore[]>([]);
  const [agendaItems, setAgendaItems] = useState<{ id: string; description: string; user_name: string | null }[]>([]);
  const [loadingAgenda, setLoadingAgenda] = useState(true);
  const [belowMinItems, setBelowMinItems] = useState<BelowMinItem[]>([]);
  const [loadingBelowMin, setLoadingBelowMin] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<{ visible: boolean; x: number; y: number; movement: StockMovement | null }>({ visible: false, x: 0, y: 0, movement: null });
  const [cancelling, setCancelling] = useState(false);

  async function fetchMovements() {
    setLoadingMovements(true);
    if (!supabase) { setLoadingMovements(false); return; }
    // Busca últimas 48h para cobrir fuso horário e filtra por data local no cliente
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 1);
    cutoff.setHours(0, 0, 0, 0);
    let movQuery = supabase
      .from("stock_movements")
      .select("id, type, product_name, store_name, manufacturer, user_name, quantity, note, glass_type, feature, created_at")
      .gte("created_at", cutoff.toISOString())
      .order("created_at", { ascending: false });
    // Funcionário: movimentações da própria loja e transferências ("Taubaté → Pinda") que a envolvem
    if (!seeAllStores && user?.storeName) {
      movQuery = movQuery.or(`store_name.eq."${user.storeName}",store_name.like."*→*"`);
    }
    const { data, error } = await movQuery;
    if (error) { console.error("stock_movements:", error.message); }
    const ownStore = !seeAllStores ? user?.storeName ?? "" : "";
    const involvesOwnStore = (m: { store_name: string | null }) =>
      !ownStore || (m.store_name ?? "").split("→").some((name) => name.trim() === ownStore);
    const todayOnly = (data ?? []).filter((m) => m.created_at && isTodayLocal(m.created_at) && involvesOwnStore(m));
    // Saída cancelada continua na lista, marcada; o registro do cancelamento não vira outra linha
    const cancelledIds = new Set(todayOnly.filter((m) => m.type === CANCEL_TYPE).map((m) => cancelIdOf(m.id)));
    setMovements(markCancelled(todayOnly, cancelledIds).filter((m) => m.type !== CANCEL_TYPE));
    setLoadingMovements(false);
  }

  async function fetchStores() {
    if (!supabase) return;
    const { data } = await supabase.from("stores").select("id, name, city").order("id");
    if (data) setDbStores(data);
  }

  async function fetchAgenda() {
    setLoadingAgenda(true);
    if (!supabase) { setLoadingAgenda(false); return; }
    const today = new Date();
    const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    const { data } = await supabase
      .from("agenda")
      .select("id, description, user_name")
      .eq("event_date", iso)
      .order("created_at", { ascending: false });
    setAgendaItems(data ?? []);
    setLoadingAgenda(false);
  }

  async function fetchBelowMin() {
    if (!supabase) return;
    setLoadingBelowMin(true);
    let q = supabase
      .from("product_store_inventory")
      .select("id, stock, min_quantity, store_id, product_manufacturers(manufacturer, products(name, glass_type)), stores(name)")
      .gte("min_quantity", 1);
    if (!seeAllStores && user?.storeId) {
      q = q.eq("store_id", user.storeId);
    }
    const { data } = await q;
    const filtered: BelowMinItem[] = (data ?? [])
      .filter((row: any) => (row.min_quantity ?? 0) >= 1 && row.stock < row.min_quantity)
      .map((row: any) => ({
        id: row.id,
        stock: row.stock,
        min_quantity: row.min_quantity,
        manufacturer: row.product_manufacturers?.manufacturer ?? "",
        productName: row.product_manufacturers?.products?.name ?? "",
        glassType: row.product_manufacturers?.products?.glass_type ?? null,
        storeName: row.stores?.name ?? "",
      }));
    setBelowMinItems(filtered);
    setLoadingBelowMin(false);
  }

  function refresh() {
    fetchMovements();
    if (showAgenda) fetchAgenda();
    if (showBelowMin) fetchBelowMin();
  }

  useEffect(() => {
    fetchMovements();
    fetchStores();
    if (showAgenda) fetchAgenda();
    if (showBelowMin) fetchBelowMin();
    const interval = setInterval(() => {
      fetchMovements();
      if (showAgenda) fetchAgenda();
      if (showBelowMin) fetchBelowMin();
    }, 60_000);
    return () => clearInterval(interval);
  }, []);

  const isEntryType = (m: StockMovement) => m.type === "Entrada" || m.type === "entrada";
  // Baixa com observação "Ajuste" não conta como saída
  const isExitType = (m: StockMovement) => (m.type === "Saída" || m.type === "saida" || m.type === "Saida") && !isAdjustmentExit(m);
  const plural = (n: number, word: string) => `${n} ${word}${n !== 1 ? "s" : ""}`;
  const entries = movements.filter(isEntryType);
  const exits   = movements.filter(isExitType);

  // Uma seção por loja; transferências envolvem as duas e edições de cadastro não têm loja
  const storeNames = dbStores.filter((store) => seeAllStores || store.id === user?.storeId).map((store) => store.name);
  const groupNameOf = (m: StockMovement) =>
    storeNames.includes(m.store_name) ? m.store_name
      : m.type === "Transferência" || m.type === CANCELLED_TRANSFER_TYPE ? "Transferências entre lojas"
      : m.store_name || "Cadastros e edições";
  const movementGroups = [...new Set([...storeNames, ...movements.map(groupNameOf)])].map((name) => ({
    name,
    isStore: storeNames.includes(name),
    items: movements.filter((m) => groupNameOf(m) === name),
  }));

  // Painel de transferências no resumo, entre as duas lojas (estoquista: a própria loja e a outra)
  const summaryStores = dbStores.filter((store) => seeAllStores || store.id === user?.storeId);
  const ownStoreRow = dbStores.find((store) => store.id === user?.storeId);
  const panelStores = seeAllStores
    ? summaryStores
    : ownStoreRow ? [ownStoreRow, ...dbStores.filter((store) => store.id !== ownStoreRow.id)] : [];
  const showTransferPanel = (seeAllStores || isEstoquista) && panelStores.length === 2;
  const transfersBetween = (from: string, to: string) =>
    movements.filter((m) => m.type === "Transferência" && m.store_name === `${from} → ${to}`);
  const transferRoutes = showTransferPanel
    ? [
        { label: "ida", forward: true, list: transfersBetween(panelStores[0].name, panelStores[1].name) },
        { label: "volta", forward: false, list: transfersBetween(panelStores[1].name, panelStores[0].name) },
      ].map((route) => ({ ...route, units: route.list.reduce((sum, m) => sum + (m.quantity ?? 0), 0) }))
    : [];
  const cancelledTransfers = movements.filter((m) => m.type === CANCELLED_TRANSFER_TYPE).length;

  function handleContextMenu(e: React.MouseEvent, movement: StockMovement) {
    if (!isAdmin) return;
    e.preventDefault();
    // Não deixa o menu sair da tela
    const x = Math.max(8, Math.min(e.clientX, window.innerWidth - 300));
    const y = Math.max(8, Math.min(e.clientY, window.innerHeight - 170));
    setCtxMenu({ visible: true, x, y, movement });
  }

  async function doCancelExit(movement: StockMovement) {
    if (!supabase || cancelling) return;
    if (!window.confirm(`Cancelar baixa de "${movement.product_name}"?\nRetornará ${movement.quantity} un. ao estoque de ${movement.store_name}.`)) return;
    setCancelling(true);
    try {
      const { data: store } = await supabase.from("stores").select("id").eq("name", movement.store_name).single();
      if (!store) { alert("Loja não encontrada."); return; }

      // Devolve para o mesmo produto, fabricante, lado e condição da saída
      const { data: invRows, error: invErr } = await supabase
        .from("product_store_inventory")
        .select("id, stock, lado, special_condition, product_manufacturers!inner(manufacturer, products!inner(name, glass_type, feature))")
        .eq("store_id", store.id)
        .eq("product_manufacturers.manufacturer", movement.manufacturer);
      if (invErr) { alert("Erro ao buscar estoque: " + invErr.message); return; }
      const fromNote = (label: string) =>
        (movement.note ?? "").match(new RegExp(`(?:^|[|] )${label}: ([^|]+)`))?.[1].trim() || null;
      const lado = fromNote("Lado");
      const cond = fromNote("Condição");
      const candidates = (invRows ?? []).filter((inv: any) => {
        const p = inv.product_manufacturers?.products;
        // A saída guarda o nome da época, que pode ter espaço sobrando
        return normText(p?.name) === normText(movement.product_name)
          && (!movement.glass_type || p?.glass_type === movement.glass_type)
          && (!movement.feature || p?.feature === movement.feature)
          && (inv.special_condition ?? null) === cond;
      });
      // Saída antiga não informa o lado: só cancela se houver um único registro possível
      const exact = candidates.filter((inv: any) => (inv.lado ?? null) === lado);
      const matches = exact.length > 0 ? exact : lado ? [] : candidates;
      if (matches.length === 0) { alert("Registro de estoque não encontrado."); return; }
      if (matches.length > 1) { alert("Há mais de um item igual no estoque (lado ou produto repetido). Ajuste a quantidade manualmente em Produtos."); return; }
      const invData = matches[0];

      // Grava o cancelamento antes de devolver: o id único impede cancelar a mesma saída duas vezes
      const exitTime = new Date(movement.created_at).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
      const { error: cancelErr } = await supabase.from("stock_movements").insert({
        id: cancelIdOf(movement.id),
        type: CANCEL_TYPE,
        product_name: movement.product_name,
        store_name: movement.store_name,
        manufacturer: movement.manufacturer,
        user_name: user?.name ?? "",
        quantity: movement.quantity,
        note: [`Saída de ${exitTime} cancelada${movement.user_name ? ` (baixa de ${movement.user_name})` : ""}`, movement.note].filter(Boolean).join(" | "),
        glass_type: movement.glass_type ?? null,
        feature: movement.feature ?? null,
      });
      if (cancelErr?.code === "23505") { alert("Esta saída já foi cancelada."); fetchMovements(); return; }
      if (cancelErr) { alert("Erro ao cancelar saída: " + cancelErr.message); return; }

      // Só grava se o saldo não mudou desde a leitura; senão lê de novo e repete
      let stock: number = invData.stock;
      let returned = false;
      for (let attempt = 0; attempt < 5 && !returned; attempt++) {
        const { data: updated, error: updErr } = await supabase
          .from("product_store_inventory")
          .update({ stock: stock + movement.quantity })
          .eq("id", invData.id)
          .eq("stock", stock)
          .select("id");
        if (updErr) break;
        if ((updated ?? []).length > 0) { returned = true; break; }
        const { data: fresh } = await supabase.from("product_store_inventory").select("stock").eq("id", invData.id).maybeSingle();
        if (!fresh) break;
        stock = fresh.stock;
      }
      if (!returned) {
        alert(`A saída foi marcada como cancelada, mas o estoque não foi devolvido. Some ${movement.quantity} un. de "${movement.product_name}" (${movement.manufacturer}) em ${movement.store_name} pela tela de Estoque.`);
      }
      setMovements((prev) => prev.map((m) => (m.id === movement.id ? { ...m, type: CANCELLED_EXIT_TYPE } : m)));
    } finally {
      setCancelling(false);
    }
  }

  async function cancelExit() {
    if (!ctxMenu.movement) return;
    setCtxMenu((c) => ({ ...c, visible: false }));
    await doCancelExit(ctxMenu.movement);
  }

  function handleMobileTap(item: StockMovement) {
    // No computador o cancelamento é só pelo botão direito
    if (!isAdmin || window.matchMedia("(min-width: 1024px)").matches) return;
    const isExit = item.type === "Saída" || item.type === "saida" || item.type === "Saida";
    if (!isExit) return;
    doCancelExit(item);
  }

  function renderMovement(item: StockMovement) {
    const isEntry = item.type === "Entrada";
    const isCancelled = item.type === CANCELLED_EXIT_TYPE || item.type === CANCELLED_TRANSFER_TYPE;
    const canCancel = isAdmin && item.type.toLowerCase().replace("í", "i") === "saida";
    return (
      <div
        key={item.id}
        onContextMenu={(e) => handleContextMenu(e, item)}
        onClick={() => handleMobileTap(item)}
        className={`flex items-start justify-between gap-2 rounded-2xl border p-3 lg:items-center lg:gap-4 lg:p-4 ${isEntry ? "border-violet-100 bg-violet-50/40" : isCancelled ? "border-slate-200 bg-slate-50 opacity-70" : "border-amber-100 bg-amber-50/40"} ${canCancel ? "cursor-pointer lg:cursor-context-menu" : ""}`}
        title={canCancel ? "Clique com o botão direito para cancelar esta baixa" : undefined}
      >
        <div className="flex min-w-0 flex-1 items-start gap-2.5 lg:items-center lg:gap-3">
          <div className={`shrink-0 rounded-xl p-2 ${isEntry ? "bg-violet-100" : "bg-amber-100"}`}>
            {isEntry
              ? <PackagePlus className="size-4 text-violet-600" />
              : <PackageMinus className="size-4 text-amber-600" />
            }
          </div>
          <div className="min-w-0">
            <p className={`break-words text-sm font-semibold text-slate-900 lg:truncate lg:text-base ${isCancelled ? "line-through" : ""}`}>{item.product_name}</p>
            <p className="mt-0.5 break-words text-xs text-slate-500 lg:text-sm">
              {[item.type === "Transferência" || item.type === CANCELLED_TRANSFER_TYPE ? item.store_name : "", item.manufacturer, item.user_name].filter(Boolean).join(" • ")}
            </p>
            {(item.glass_type || item.feature) && (
              <p className="mt-0.5 text-xs text-slate-500">
                {[item.glass_type, item.feature].filter(Boolean).join(" • ")}
              </p>
            )}
            {item.note && <p className="mt-0.5 break-words text-xs text-slate-400">{item.note}</p>}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <Badge className={`whitespace-nowrap ${isEntry ? "bg-violet-100 text-violet-700" : isCancelled ? "bg-slate-200 text-slate-600" : "bg-amber-100 text-amber-700"}`}>
            {isEntry ? "+" : ""}{Math.abs(item.quantity)} un.
          </Badge>
          <p className="mt-1 text-xs text-slate-400">
            {new Date(item.created_at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}
          </p>
          {isCancelled && <p className="mt-1 text-xs font-semibold text-rose-500">Cancelada</p>}
          {isAdjustmentExit(item) && <p className="mt-1 text-xs font-semibold text-slate-500">Ajuste</p>}
          {canCancel && (
            <p className="mt-1 text-[10px] leading-tight text-rose-500 lg:hidden">toque p/<br />cancelar</p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6" onClick={() => ctxMenu.visible && setCtxMenu((c) => ({ ...c, visible: false }))}>
      {/* Atalhos de navegação — apenas mobile */}
      <div className="grid w-full grid-cols-2 gap-2 lg:hidden">
        {mobileNavItems.filter((item) => user && canAccessPage(user, item.route as AppPage)).map((item) => (
          <Link
            key={item.route}
            to={item.route}
            className={`flex min-w-0 items-center justify-center overflow-hidden rounded-2xl border p-4 ${item.bg} ${item.border} transition active:opacity-75`}
          >
            <span className={`min-w-0 text-center text-sm font-semibold leading-tight ${item.text}`}>{item.title}</span>
          </Link>
        ))}
      </div>

      {/* Resumo simplificado por loja — mobile, administrador e gerente */}
      {seeAllStores && dbStores.length > 0 && (
        <div className="grid grid-cols-2 gap-2 lg:hidden">
          {dbStores.map((store) => (
            <div key={store.id} className="min-w-0 rounded-2xl border border-border bg-white p-3">
              <p className="truncate text-center text-sm font-semibold text-slate-900">{store.name}</p>
              <div className="mt-2 grid grid-cols-2 gap-1.5 text-center">
                <div className="rounded-xl bg-violet-50 px-1 py-2">
                  <p className="text-xl font-bold leading-none text-violet-700">{entries.filter((m) => m.store_name === store.name).length}</p>
                  <p className="mt-1 text-[11px] text-violet-600">Entradas</p>
                </div>
                <div className="rounded-xl bg-amber-50 px-1 py-2">
                  <p className="text-xl font-bold leading-none text-amber-700">{exits.filter((m) => m.store_name === store.name).length}</p>
                  <p className="mt-1 text-[11px] text-amber-600">Saídas</p>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Transferências do dia entre as lojas — mobile */}
      {showTransferPanel && (
        <Link to="/app/transferencia" className="block rounded-2xl border border-sky-100 bg-sky-50/50 p-3 active:opacity-75 lg:hidden">
          <p className="text-center text-sm font-semibold text-slate-900">Transferências hoje</p>
          <div className="mt-2 grid grid-cols-2 gap-1.5 text-center">
            {transferRoutes.map((route) => (
              <div key={route.label} className="min-w-0 rounded-xl bg-white px-1 py-2">
                <p className="text-xl font-bold leading-none text-sky-700">{route.units} <span className="text-xs font-medium">un.</span></p>
                <p className="mt-1 flex items-center justify-center gap-1 text-[11px] text-sky-600">
                  <span className="truncate">{(route.forward ? panelStores[0] : panelStores[1]).name}</span>
                  <ArrowRight className="size-3 shrink-0" />
                  <span className="truncate">{(route.forward ? panelStores[1] : panelStores[0]).name}</span>
                </p>
              </div>
            ))}
          </div>
          {cancelledTransfers > 0 && (
            <p className="mt-1.5 text-center text-[11px] text-slate-500">{plural(cancelledTransfers, "transferência")} cancelada{cancelledTransfers !== 1 ? "s" : ""}</p>
          )}
        </Link>
      )}

      {/* Resumo por loja — admin/gerente veem todas; estoquista vê só a sua */}
      <div className={`${seeAllStores || isEstoquista ? "hidden lg:block" : "hidden"}`}>
        <SectionCard
          title="Resumo por loja"
          description="Visual rápido para comparar o saldo operacional entre as unidades."
          action={
            <Button size="sm" variant="outline" onClick={refresh} disabled={loadingMovements}>
              <RefreshCw className={`size-3.5 ${loadingMovements ? "animate-spin" : ""}`} />
              Atualizar
            </Button>
          }
        >
          <div className={`grid gap-4 ${showTransferPanel && summaryStores.length === 2 ? "md:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,1fr)]" : "md:grid-cols-2"}`}>
            {summaryStores.map((store, index) => {
              const entryCount = entries.filter((m) => m.store_name === store.name).length;
              const exitCount  = exits.filter((m) => m.store_name === store.name).length;
              return (
                <div key={store.id} className={`rounded-2xl border border-border bg-white p-5 ${showTransferPanel ? (index === 0 ? "md:order-1" : "md:order-3") : ""}`}>
                  <p className="text-lg font-semibold text-slate-900">{store.name}</p>
                  <p className="mt-1 text-sm text-slate-500">{(store as any).city ?? ""}</p>
                  <div className="mt-4 grid grid-cols-2 gap-3">
                    <div className="rounded-2xl bg-violet-50 p-4">
                      <p className="text-xs uppercase tracking-[0.12em] text-violet-600">Entradas hoje</p>
                      <p className="mt-2 text-2xl font-bold text-violet-700">{entryCount}</p>
                    </div>
                    <div className="rounded-2xl bg-amber-50 p-4">
                      <p className="text-xs uppercase tracking-[0.12em] text-amber-600">Saídas hoje</p>
                      <p className="mt-2 text-2xl font-bold text-amber-700">{exitCount}</p>
                    </div>
                  </div>
                </div>
              );
            })}
            {/* Transferências do dia entre as duas lojas, no meio */}
            {showTransferPanel && (
              <Link to="/app/transferencia" className="flex flex-col rounded-2xl border border-sky-100 bg-sky-50/50 p-5 transition hover:border-sky-200 md:order-2">
                <p className="text-lg font-semibold text-slate-900">Transferências</p>
                <p className="mt-1 text-sm text-slate-500">Entre as lojas hoje</p>
                <div className="mt-4 flex flex-1 flex-col justify-center gap-3">
                  {transferRoutes.map((route) => (
                    <div key={route.label} className="flex items-center justify-between gap-3 rounded-2xl bg-white p-3">
                      <span className="flex min-w-0 items-center gap-1.5 text-sm font-medium text-slate-700">
                        <span className="truncate">{panelStores[0].name}</span>
                        {route.forward
                          ? <ArrowRight className="size-4 shrink-0 text-sky-600" />
                          : <ArrowLeft className="size-4 shrink-0 text-sky-600" />}
                        <span className="truncate">{panelStores[1].name}</span>
                      </span>
                      <span className="whitespace-nowrap text-right">
                        <span className="text-2xl font-bold text-sky-700">{route.units}</span>
                        <span className="ml-1 text-xs text-sky-600">un.</span>
                      </span>
                    </div>
                  ))}
                  {cancelledTransfers > 0 && (
                    <p className="text-xs text-slate-500">{plural(cancelledTransfers, "transferência")} cancelada{cancelledTransfers !== 1 ? "s" : ""}</p>
                  )}
                </div>
              </Link>
            )}
          </div>
        </SectionCard>
      </div>

      <div className={`grid grid-cols-1 gap-6 ${hasRightPanel ? "xl:grid-cols-[minmax(0,1.25fr)_minmax(0,0.75fr)]" : ""}`}>
        {/* Movimentações do dia */}
        <SectionCard
          title="Movimentações do dia"
          description={`${movements.length} ${movements.length !== 1 ? "movimentações" : "movimentação"} registrada${movements.length !== 1 ? "s" : ""} hoje — ${entries.length} entrada${entries.length !== 1 ? "s" : ""}, ${exits.length} saída${exits.length !== 1 ? "s" : ""}.`}
          action={
            <Button size="sm" variant="outline" onClick={fetchMovements} disabled={loadingMovements}>
              <RefreshCw className={`size-3.5 ${loadingMovements ? "animate-spin" : ""}`} />
              Atualizar
            </Button>
          }
        >
          <div className="space-y-3">
            {loadingMovements ? (
              <p className="py-6 text-center text-sm text-slate-400">Carregando...</p>
            ) : movements.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-400">Nenhuma movimentação registrada hoje.</p>
            ) : (
              movementGroups.map((group) => (
                <section key={group.name} className="space-y-3 pt-2 first:pt-0">
                  <div className="flex flex-wrap items-center gap-2 border-b border-border pb-2">
                    <h4 className="mr-auto text-sm font-semibold uppercase tracking-wide text-slate-700">{group.name}</h4>
                    {group.isStore ? (
                      <>
                        <Badge className="bg-violet-100 text-violet-700">{plural(group.items.filter(isEntryType).length, "entrada")}</Badge>
                        <Badge className="bg-amber-100 text-amber-700">{plural(group.items.filter(isExitType).length, "saída")}</Badge>
                      </>
                    ) : (
                      <Badge className="bg-slate-100 text-slate-600">{plural(group.items.length, "registro")}</Badge>
                    )}
                  </div>
                  {group.items.length === 0 ? (
                    <p className="py-2 text-center text-sm text-slate-400">Nenhuma movimentação hoje.</p>
                  ) : (
                    group.items.map(renderMovement)
                  )}
                </section>
              ))
            )}
          </div>
        </SectionCard>

        {/* Agenda do dia — apenas para quem tem acesso */}
        {showAgenda && (
          <SectionCard
            title="Agenda do dia"
            description={`${agendaItems.length} registro${agendaItems.length !== 1 ? "s" : ""} hoje.`}
            action={
              <Button size="sm" variant="outline" onClick={fetchAgenda} disabled={loadingAgenda}>
                <RefreshCw className={`size-3.5 ${loadingAgenda ? "animate-spin" : ""}`} />
                Atualizar
              </Button>
            }
          >
            <div className="space-y-3">
              {loadingAgenda ? (
                <p className="py-6 text-center text-sm text-slate-400">Carregando...</p>
              ) : agendaItems.length === 0 ? (
                <p className="py-6 text-center text-sm text-slate-400">Nenhum registro na agenda hoje.</p>
              ) : (
                agendaItems.map((item) => (
                  <div key={item.id} className="rounded-2xl border border-border bg-white p-4">
                    <p className="whitespace-pre-wrap break-words text-sm text-slate-800">{item.description}</p>
                    {item.user_name && (
                      <p className="mt-2 text-xs text-slate-400">{item.user_name}</p>
                    )}
                  </div>
                ))
              )}
            </div>
          </SectionCard>
        )}

        {/* Produtos abaixo do mínimo — apenas para Estoquista */}
        {showBelowMin && (
          <SectionCard
            title="Abaixo do mínimo"
            description={`${belowMinItems.length} produto${belowMinItems.length !== 1 ? "s" : ""} abaixo do estoque mínimo.`}
            action={
              <Button size="sm" variant="outline" onClick={fetchBelowMin} disabled={loadingBelowMin}>
                <RefreshCw className={`size-3.5 ${loadingBelowMin ? "animate-spin" : ""}`} />
                Atualizar
              </Button>
            }
          >
            <div className="space-y-3">
              {loadingBelowMin ? (
                <p className="py-6 text-center text-sm text-slate-400">Carregando...</p>
              ) : belowMinItems.length === 0 ? (
                <p className="py-6 text-center text-sm text-slate-400">Nenhum produto abaixo do mínimo.</p>
              ) : (
                belowMinItems.map((item) => (
                  <div key={item.id} className="flex items-start justify-between gap-3 rounded-2xl border border-amber-100 bg-amber-50/40 p-4">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="shrink-0 rounded-xl bg-amber-100 p-2">
                        <AlertTriangle className="size-4 text-amber-600" />
                      </div>
                      <div className="min-w-0">
                        <p className="break-words text-sm font-semibold text-slate-900 lg:truncate lg:text-base">{item.productName}</p>
                        <p className="mt-0.5 text-sm text-slate-500">
                          {item.manufacturer}
                          {item.glassType ? ` • ${item.glassType}` : ""}
                        </p>
                        {seeAllStores && (
                          <p className="mt-0.5 text-xs text-slate-400">{item.storeName}</p>
                        )}
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <span className="rounded-full bg-rose-100 px-2.5 py-1 text-xs font-semibold text-rose-700">
                        {item.stock} / {item.min_quantity} un.
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </SectionCard>
        )}
      </div>

      {/* Menu de contexto — cancelar saída (admin) */}
      {ctxMenu.visible && ctxMenu.movement && createPortal(
        <>
          <div className="fixed inset-0 z-40" onClick={() => setCtxMenu((c) => ({ ...c, visible: false }))} />
          <div
            className="fixed z-50 min-w-[200px] rounded-xl border border-border bg-white py-1 shadow-xl"
            style={{ top: ctxMenu.y, left: ctxMenu.x }}
          >
            <div className="border-b border-border px-4 py-2">
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Movimentação</p>
              <p className="mt-0.5 text-sm font-medium text-slate-800 truncate">{ctxMenu.movement.product_name}</p>
            </div>
            {(ctxMenu.movement.type === "Saída" || ctxMenu.movement.type === "saida" || ctxMenu.movement.type === "Saida") ? (
              <button
                type="button"
                onClick={cancelExit}
                disabled={cancelling}
                className="flex w-full items-center gap-3 px-4 py-2.5 text-sm text-rose-600 hover:bg-rose-50 transition-colors"
              >
                <XCircle className="size-4 shrink-0" />
                {cancelling ? "Cancelando..." : "Cancelar baixa e devolver ao estoque"}
              </button>
            ) : (
              <p className="px-4 py-2.5 text-sm text-slate-400">{ctxMenu.movement.type === CANCELLED_EXIT_TYPE ? "Esta baixa já foi cancelada." : ctxMenu.movement.type === CANCELLED_TRANSFER_TYPE ? "Esta transferência já foi cancelada." : ctxMenu.movement.type === "Transferência" ? "Cancele a transferência em Estoque > Transferir." : "Cancelamento disponível apenas para saídas."}</p>
            )}
            <button
              type="button"
              onClick={() => setCtxMenu((c) => ({ ...c, visible: false }))}
              className="flex w-full items-center gap-3 px-4 py-2.5 text-sm text-slate-500 hover:bg-slate-50 transition-colors"
            >
              Fechar
            </button>
          </div>
        </>,
        document.body,
      )}
    </div>
  );
}
