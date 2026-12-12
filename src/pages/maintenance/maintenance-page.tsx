import { useState } from "react";
import { Link } from "react-router-dom";
import { Combine, Database, RefreshCw, Search, Trash2 } from "lucide-react";
import { SectionCard } from "@/components/shared/section-card";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/auth-context";
import { supabase, selectAll } from "@/lib/database";
import { normText } from "@/lib/product-match";

/** Manutenção é exclusiva do administrador */
function AdminOnly({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  if (user?.role !== "ADMIN") {
    return <p className="rounded-2xl bg-rose-50 px-4 py-3 text-sm text-rose-700">Área exclusiva para administradores.</p>;
  }
  return <>{children}</>;
}

// ── Indexar banco de dados ───────────────────────────────────────────────────

export function ReindexPage() {
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<{ tabela: string; linhas: number }[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [doneAt, setDoneAt] = useState<string | null>(null);

  async function run() {
    if (!supabase) return;
    setRunning(true); setError(null); setResult(null);
    const started = performance.now();
    const { data, error: err } = await supabase.rpc("maintenance_reindex");
    setRunning(false);
    if (err) {
      setError(/maintenance_reindex|function|does not exist|schema cache/i.test(err.message)
        ? "A função de indexação ainda não foi criada no banco. Rode o arquivo supabase/maintenance_reindex.sql no SQL Editor do Supabase."
        : `Erro ao indexar: ${err.message}`);
      return;
    }
    setResult((data ?? []) as { tabela: string; linhas: number }[]);
    setDoneAt(`${new Date().toLocaleString("pt-BR")} — ${((performance.now() - started) / 1000).toFixed(1)} s`);
  }

  return (
    <AdminOnly>
      <SectionCard
        title="Indexar banco de dados"
        description="Reconstrói os índices e atualiza as estatísticas das tabelas principais, para as buscas continuarem rápidas. Pode rodar a qualquer momento; leva poucos segundos."
        action={
          <Button onClick={run} disabled={running}>
            {running ? <RefreshCw className="size-4 animate-spin" /> : <Database className="size-4" />}
            {running ? "Indexando..." : "Indexar agora"}
          </Button>
        }
      >
        {error && <p className="rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</p>}
        {!error && !result && !running && (
          <p className="py-6 text-center text-sm text-slate-400">Clique em Indexar agora para começar.</p>
        )}
        {result && (
          <div className="space-y-3">
            <p className="rounded-xl bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-700">
              Banco indexado com sucesso. {doneAt}
            </p>
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full text-sm">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Tabela</th>
                    <th className="px-3 py-2 text-right text-xs font-semibold uppercase tracking-wide text-slate-500">Registros</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {result.map((r) => (
                    <tr key={r.tabela}>
                      <td className="px-3 py-2 text-slate-700">{TABLE_LABELS[r.tabela] ?? r.tabela}</td>
                      <td className="px-3 py-2 text-right font-semibold text-slate-900">{Number(r.linhas).toLocaleString("pt-BR")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </SectionCard>
    </AdminOnly>
  );
}

const TABLE_LABELS: Record<string, string> = {
  products: "Produtos",
  product_manufacturers: "Fabricantes dos produtos",
  product_store_inventory: "Estoque por loja",
  product_vehicle_compatibility: "Veículos compatíveis",
  vehicles: "Veículos",
  stock_movements: "Movimentações",
  agenda: "Agenda",
  profiles: "Usuários",
  stores: "Lojas",
  suppliers: "Fornecedores",
};

// ── Verificar duplicidades ───────────────────────────────────────────────────

type DupProduct = { id: string; name: string; glassType: string; feature: string; lado: string; manufacturers: string[]; stock: number };
type DupManufacturer = { productId: string; productName: string; manufacturer: string; rows: { id: string; stock: number; hasInventory: boolean }[] };
type DupInventory = { productId: string; productName: string; manufacturer: string; store: string; lado: string; condition: string; count: number;
  rows: { id: string; stock: number; min: number; location: string; updatedAt: string }[] };
type DupCompat = { productId: string; productName: string; vehicle: string; ids: string[] };

type Report = {
  products: DupProduct[][];
  manufacturers: DupManufacturer[];
  inventories: DupInventory[];
  compats: DupCompat[];
};

export function DuplicatesPage() {
  const [loading, setLoading] = useState(false);
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [merging, setMerging] = useState(false);

  async function check() {
    if (!supabase) return;
    setLoading(true); setError(null); setMessage(null);
    const [pRes, mRes, iRes, cRes, sRes] = await Promise.all([
      selectAll("products", "id, name, glass_type, feature, lado"),
      selectAll("product_manufacturers", "id, product_id, manufacturer"),
      selectAll("product_store_inventory", "id, manufacturer_id, store_id, stock, min_quantity, location, updated_at, lado, special_condition"),
      selectAll("product_vehicle_compatibility", "id, product_id, vehicles(automaker, model, start_year, end_year, version)"),
      supabase.from("stores").select("id, name"),
    ]);
    const err = pRes.error ?? mRes.error ?? iRes.error ?? cRes.error ?? sRes.error;
    if (err) { setError(`Erro ao consultar: ${err.message}`); setLoading(false); return; }

    const products = (pRes.data ?? []) as any[];
    const mfs = (mRes.data ?? []) as any[];
    const invs = (iRes.data ?? []) as any[];
    const compats = (cRes.data ?? []) as any[];
    const storeName = new Map(((sRes.data ?? []) as any[]).map((s) => [s.id, s.name]));
    const productById = new Map(products.map((p) => [p.id, p]));
    const mfById = new Map(mfs.map((m) => [m.id, m]));
    const invsByMf = new Map<string, any[]>();
    for (const i of invs) invsByMf.set(i.manufacturer_id, [...(invsByMf.get(i.manufacturer_id) ?? []), i]);
    const stockOfMf = (id: string) => (invsByMf.get(id) ?? []).reduce((s, i) => s + (i.stock ?? 0), 0);

    // 1. Produtos iguais: mesmo nome, tipo, característica e lado
    const prodGroups = new Map<string, DupProduct[]>();
    for (const p of products) {
      const key = [p.name, p.glass_type, p.feature, p.lado].map(normText).join("|");
      const pm = mfs.filter((m) => m.product_id === p.id);
      const item: DupProduct = {
        id: p.id, name: (p.name ?? "").trim(), glassType: p.glass_type ?? "", feature: p.feature ?? "", lado: p.lado ?? "",
        manufacturers: pm.map((m) => m.manufacturer).filter(Boolean),
        stock: pm.reduce((s, m) => s + stockOfMf(m.id), 0),
      };
      prodGroups.set(key, [...(prodGroups.get(key) ?? []), item]);
    }

    // 2. Fabricante repetido dentro do mesmo produto
    const mfGroups = new Map<string, DupManufacturer>();
    for (const m of mfs) {
      const key = `${m.product_id}|${normText(m.manufacturer)}`;
      const g: DupManufacturer = mfGroups.get(key) ?? { productId: m.product_id, productName: productById.get(m.product_id)?.name ?? "?", manufacturer: m.manufacturer ?? "", rows: [] };
      g.rows.push({ id: m.id, stock: stockOfMf(m.id), hasInventory: (invsByMf.get(m.id) ?? []).length > 0 });
      mfGroups.set(key, g);
    }

    // 3. Estoque repetido: mesmo fabricante, loja, lado e condição em mais de uma linha
    const invGroups = new Map<string, DupInventory>();
    for (const i of invs) {
      const key = [i.manufacturer_id, i.store_id, normText(i.lado), normText(i.special_condition)].join("|");
      const m = mfById.get(i.manufacturer_id);
      const g: DupInventory = invGroups.get(key) ?? {
        productId: m?.product_id ?? "", productName: productById.get(m?.product_id)?.name ?? "?", manufacturer: m?.manufacturer ?? "?",
        store: storeName.get(i.store_id) ?? i.store_id ?? "?", lado: i.lado ?? "", condition: i.special_condition ?? "", count: 0, rows: [],
      };
      g.count++;
      g.rows.push({ id: i.id, stock: i.stock ?? 0, min: i.min_quantity ?? 0, location: i.location ?? "", updatedAt: i.updated_at ?? "" });
      invGroups.set(key, g);
    }

    // 4. Veículo compatível repetido no mesmo produto
    const compatGroups = new Map<string, DupCompat>();
    for (const c of compats) {
      const v = c.vehicles ?? {};
      const vehicle = [v.automaker, v.model, v.start_year && v.end_year ? `${v.start_year}/${v.end_year}` : "", v.version].filter(Boolean).join(" ");
      const key = `${c.product_id}|${normText(vehicle)}`;
      const g: DupCompat = compatGroups.get(key) ?? { productId: c.product_id, productName: productById.get(c.product_id)?.name ?? "?", vehicle, ids: [] };
      g.ids.push(c.id);
      compatGroups.set(key, g);
    }

    const byName = (a: { productName?: string; name?: string }, b: { productName?: string; name?: string }) =>
      (a.productName ?? a.name ?? "").localeCompare(b.productName ?? b.name ?? "", "pt-BR");
    setReport({
      products: [...prodGroups.values()].filter((g) => g.length > 1).sort((a, b) => byName(a[0], b[0])),
      manufacturers: [...mfGroups.values()].filter((g) => g.rows.length > 1).sort(byName),
      inventories: [...invGroups.values()].filter((g) => g.count > 1).sort(byName),
      compats: [...compatGroups.values()].filter((g) => g.ids.length > 1).sort(byName),
    });
    setLoading(false);
  }

  // Remove os fabricantes repetidos que não têm nenhum estoque (mantém o que tem estoque)
  async function removeEmptyManufacturers() {
    if (!supabase || !report) return;
    const ids = report.manufacturers.flatMap((g) => {
      const withInv = g.rows.filter((r) => r.hasInventory);
      const empty = g.rows.filter((r) => !r.hasInventory);
      // Todos vazios: mantém um
      return (withInv.length > 0 ? empty : empty.slice(1)).map((r) => r.id);
    });
    if (ids.length === 0) { setMessage("Nenhum fabricante vazio para remover."); return; }
    if (!window.confirm(`Remover ${ids.length} fabricante(s) repetido(s) sem estoque?`)) return;
    const { error: err } = await supabase.from("product_manufacturers").delete().in("id", ids);
    if (err) { setError(`Erro ao remover: ${err.message}`); return; }
    setMessage(`${ids.length} fabricante(s) repetido(s) removido(s).`);
    check();
  }

  // Remove as cópias repetidas de veículos compatíveis (mantém uma de cada)
  async function removeDuplicateCompats() {
    if (!supabase || !report) return;
    const ids = report.compats.flatMap((g) => g.ids.slice(1));
    if (ids.length === 0) return;
    if (!window.confirm(`Remover ${ids.length} veículo(s) compatível(is) repetido(s)? Fica uma cópia de cada.`)) return;
    const { error: err } = await supabase.from("product_vehicle_compatibility").delete().in("id", ids);
    if (err) { setError(`Erro ao remover: ${err.message}`); return; }
    setMessage(`${ids.length} veículo(s) compatível(is) repetido(s) removido(s).`);
    check();
  }

  // Cadastro que fica na unificação: o de maior estoque (empate: o primeiro)
  const keeperOf = (group: DupProduct[]) => group.reduce((best, p) => (p.stock > best.stock ? p : best), group[0]);

  // Junta os cadastros de cada grupo em um só. Cada fabricante continua com o próprio estoque,
  // e o código das etiquetas antigas continua lendo (vira apelido do cadastro que ficou).
  async function mergeGroups(groups: DupProduct[][]) {
    if (!supabase || groups.length === 0) return;
    const n = groups.reduce((s, g) => s + g.length - 1, 0);
    const what = groups.length === 1 ? `os ${groups[0].length} cadastros de ${groups[0][0].name}` : `${groups.length} grupos (${n} cadastros a juntar)`;
    if (!window.confirm(`Unificar ${what}?\n\nCada fabricante continua com o próprio estoque. As etiquetas já impressas continuam funcionando no QR code.`)) return;
    setMerging(true); setError(null); setMessage(null);
    let done = 0;
    for (const g of groups) {
      const keep = keeperOf(g);
      const { data, error: err } = await supabase.rpc("merge_products", { p_keep: keep.id, p_merge: g.filter((p) => p.id !== keep.id).map((p) => p.id) });
      if (err) { setError(`Erro ao unificar ${g[0].name}: ${err.message}`); break; }
      done += Number(data ?? 0);
    }
    setMerging(false);
    if (done > 0) setMessage(`${done} cadastro(s) unificado(s).`);
    check();
  }

  // Junta as linhas repetidas de estoque em uma só: soma o saldo, fica o maior mínimo e a localização preenchida
  async function mergeInventoryRows(groups: DupInventory[]) {
    if (!supabase || groups.length === 0) return;
    const extra = groups.reduce((s, g) => s + g.rows.length - 1, 0);
    const what = groups.length === 1 ? `as ${groups[0].rows.length} linhas de ${groups[0].productName} (${groups[0].manufacturer} · ${groups[0].store})` : `as linhas repetidas de estoque (${extra} linha(s) a juntar)`;
    if (!window.confirm(`Juntar ${what}? O saldo é somado em uma linha só.`)) return;
    setMerging(true); setError(null); setMessage(null);
    let removed = 0;
    for (const g of groups) {
      const rows = [...g.rows].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      const keep = rows[0];
      const stock = rows.reduce((s, r) => s + r.stock, 0);
      const min = Math.max(...rows.map((r) => r.min));
      const location = rows.find((r) => r.location.trim())?.location ?? keep.location;
      const { error: e1 } = await supabase.from("product_store_inventory").update({ stock, min_quantity: min, location }).eq("id", keep.id);
      if (e1) { setError(`Erro ao juntar ${g.productName}: ${e1.message}`); break; }
      const others = rows.slice(1).map((r) => r.id);
      const { error: e2 } = await supabase.from("product_store_inventory").delete().in("id", others);
      if (e2) { setError(`Erro ao juntar ${g.productName}: ${e2.message}`); break; }
      removed += others.length;
    }
    setMerging(false);
    if (removed > 0) setMessage(`Estoque duplicado corrigido: ${removed} linha(s) juntada(s).`);
    check();
  }

  const total = report ? report.products.length + report.manufacturers.length + report.inventories.length + report.compats.length : 0;
  const openLink = (id: string) => (
    <Link to={`/app/produtos?id=${id}`} target="_blank" className="text-xs font-semibold text-primary hover:underline">Abrir cadastro</Link>
  );

  return (
    <AdminOnly>
      <div className="space-y-6">
        <SectionCard
          title="Verificar duplicidades"
          description="Procura cadastros repetidos: produtos iguais, fabricante repetido no mesmo produto, estoque em duplicidade e veículos compatíveis repetidos."
          action={
            <Button onClick={check} disabled={loading}>
              {loading ? <RefreshCw className="size-4 animate-spin" /> : <Search className="size-4" />}
              {loading ? "Verificando..." : "Verificar agora"}
            </Button>
          }
        >
          {error && <p className="mb-3 rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</p>}
          {message && <p className="mb-3 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-700">{message}</p>}
          {!report ? (
            <p className="py-6 text-center text-sm text-slate-400">Clique em Verificar agora para procurar duplicidades.</p>
          ) : total === 0 ? (
            <p className="rounded-xl bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-700">Nenhuma duplicidade encontrada. 👍</p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-4">
              {[
                ["Produtos iguais", report.products.length],
                ["Fabricante repetido", report.manufacturers.length],
                ["Estoque duplicado", report.inventories.length],
                ["Veículo repetido", report.compats.length],
              ].map(([label, n]) => (
                <div key={label as string} className={`rounded-xl border p-3 ${n ? "border-amber-200 bg-amber-50" : "border-border bg-white"}`}>
                  <p className="text-xs text-slate-500">{label}</p>
                  <p className="text-2xl font-bold text-slate-900">{n}</p>
                </div>
              ))}
            </div>
          )}
        </SectionCard>

        {report && report.products.length > 0 && (
          <SectionCard
            title="Produtos iguais"
            description="Mesmo nome, tipo, característica e lado em cadastros separados. Ao unificar, fica o cadastro com mais estoque e cada fabricante continua com o próprio estoque."
            action={
              <Button size="sm" onClick={() => mergeGroups(report.products)} disabled={merging}>
                <Combine className="size-3.5" /> {merging ? "Unificando..." : "Unificar todos"}
              </Button>
            }
          >
            <div className="space-y-3">
              {report.products.map((group) => (
                <div key={group[0].id} className="rounded-xl border border-border p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold text-slate-900">
                      {group[0].name} <span className="font-normal text-slate-500">· {[group[0].glassType, group[0].feature, group[0].lado && `lado ${group[0].lado}`].filter(Boolean).join(" · ")}</span>
                    </p>
                    <Button size="sm" variant="outline" onClick={() => mergeGroups([group])} disabled={merging}>
                      <Combine className="size-3.5" /> Unificar
                    </Button>
                  </div>
                  <ul className="mt-2 space-y-1">
                    {group.map((p) => (
                      <li key={p.id} className="flex flex-wrap items-center gap-x-3 text-sm text-slate-700">
                        <span>Fabricante{p.manufacturers.length !== 1 ? "s" : ""}: {p.manufacturers.join(", ") || "—"} · {p.stock} un.</span>
                        {p.id === keeperOf(group).id && (
                          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">fica este</span>
                        )}
                        {openLink(p.id)}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </SectionCard>
        )}

        {report && report.manufacturers.length > 0 && (
          <SectionCard
            title="Fabricante repetido no mesmo produto"
            description="O mesmo fabricante aparece mais de uma vez dentro de um produto. O repetido sem estoque pode ser removido sem risco."
            action={
              <Button size="sm" variant="outline" onClick={removeEmptyManufacturers}>
                <Trash2 className="size-3.5" /> Remover os vazios
              </Button>
            }
          >
            <ul className="space-y-2">
              {report.manufacturers.map((g) => (
                <li key={g.rows[0].id} className="flex flex-wrap items-center gap-x-3 rounded-xl border border-border p-3 text-sm">
                  <span className="font-semibold text-slate-900">{g.productName}</span>
                  <span className="text-slate-600">{g.manufacturer} × {g.rows.length}</span>
                  <span className="text-slate-500">({g.rows.map((r) => (r.hasInventory ? `${r.stock} un.` : "sem estoque")).join(" / ")})</span>
                  {openLink(g.productId)}
                </li>
              ))}
            </ul>
          </SectionCard>
        )}

        {report && report.inventories.length > 0 && (
          <SectionCard
            title="Estoque duplicado"
            description="O mesmo item (fabricante, loja, lado e condição) tem mais de uma linha de estoque. Juntar soma o saldo em uma linha só."
            action={
              <Button size="sm" onClick={() => mergeInventoryRows(report.inventories)} disabled={merging}>
                <Combine className="size-3.5" /> {merging ? "Juntando..." : "Juntar todas"}
              </Button>
            }
          >
            <ul className="space-y-2">
              {report.inventories.map((g, i) => (
                <li key={i} className="flex flex-wrap items-center gap-x-3 rounded-xl border border-border p-3 text-sm">
                  <span className="font-semibold text-slate-900">{g.productName}</span>
                  <span className="text-slate-600">{[g.manufacturer, g.store, g.lado && `lado ${g.lado}`, g.condition && `cond. ${g.condition}`].filter(Boolean).join(" · ")}</span>
                  <span className="text-slate-500">{g.count} linhas ({g.rows.map((r) => `${r.stock} un.`).join(" + ")})</span>
                  {g.productId && openLink(g.productId)}
                  <Button size="sm" variant="outline" className="ml-auto" onClick={() => mergeInventoryRows([g])} disabled={merging}>
                    <Combine className="size-3.5" /> Juntar
                  </Button>
                </li>
              ))}
            </ul>
          </SectionCard>
        )}

        {report && report.compats.length > 0 && (
          <SectionCard
            title="Veículo compatível repetido"
            description="O mesmo veículo aparece mais de uma vez na lista de compatíveis do produto."
            action={
              <Button size="sm" variant="outline" onClick={removeDuplicateCompats}>
                <Trash2 className="size-3.5" /> Remover repetidos
              </Button>
            }
          >
            <ul className="space-y-2">
              {report.compats.map((g) => (
                <li key={g.ids[0]} className="flex flex-wrap items-center gap-x-3 rounded-xl border border-border p-3 text-sm">
                  <span className="font-semibold text-slate-900">{g.productName}</span>
                  <span className="text-slate-600">{g.vehicle || "—"} × {g.ids.length}</span>
                  {openLink(g.productId)}
                </li>
              ))}
            </ul>
          </SectionCard>
        )}
      </div>
    </AdminOnly>
  );
}
