import { useEffect, useRef, useState } from "react";
import { RefreshCw, XCircle } from "lucide-react";
import { SectionCard } from "@/components/shared/section-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useAuth } from "@/contexts/auth-context";
import { usePermissions } from "@/hooks/use-permissions";
import { supabase } from "@/lib/database";
import { CANCELLED_TRANSFER_TYPE, fetchCancelledExitIds, markCancelled } from "@/lib/stock-cancel";

type TransferRow = {
  id: string;
  type: string;
  created_at: string;
  product_name: string;
  store_name: string;
  manufacturer: string;
  quantity: number;
  user_name: string | null;
  note: string | null;
  glass_type: string | null;
  feature: string | null;
};

type CancelOption = { id: string; label: string; stock: number };

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// Lado e condição ficam na observação ("Transferência de X para Y | Lado: D | Condição: B")
const details = (r: TransferRow) =>
  [r.glass_type, r.feature, ...(r.note ?? "").split(" | ").slice(1)].filter(Boolean).join(" • ");

/** Transferências do dia (ou da data escolhida), com opção de cancelar */
export function TransferHistory({ refreshKey, onCancelled }: { refreshKey: number; onCancelled: () => void }) {
  const { user } = useAuth();
  const { readOnly } = usePermissions();
  const isAdmin = user?.role === "ADMIN";
  // Funcionário só vê as transferências que envolvem a própria loja
  const seesAll = isAdmin || user?.role === "GERENTE";
  const ownStore = user?.storeName ?? "";

  const [date, setDate] = useState(todayIso());
  const [rows, setRows] = useState<TransferRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  // Mais de um cadastro com o mesmo nome e fabricante: pergunta qual foi transferido
  const [choice, setChoice] = useState<{ rowId: string; options: CancelOption[]; selected: string } | null>(null);
  const requestRef = useRef(0);

  async function fetchRows() {
    if (!supabase || !user || !date) return;
    if (!seesAll && !ownStore) { setRows([]); return; }
    const request = ++requestRef.current;
    setLoading(true);
    const start = new Date(`${date}T00:00:00`);
    const end = new Date(`${date}T23:59:59.999`);
    let q = supabase
      .from("stock_movements")
      .select("id, type, created_at, product_name, store_name, manufacturer, quantity, user_name, note, glass_type, feature")
      .eq("type", "Transferência")
      .gte("created_at", start.toISOString())
      .lte("created_at", end.toISOString())
      .order("created_at", { ascending: false });
    if (!seesAll) q = q.ilike("store_name", `%${ownStore}%`);
    const [{ data, error: rowsErr }, cancelled] = await Promise.all([q, fetchCancelledExitIds(start)]);
    // A data mudou enquanto carregava: vale só a última consulta
    if (request !== requestRef.current) return;
    setLoading(false);
    const errorText = rowsErr?.message ?? cancelled.error;
    if (errorText) { setRows([]); setError(`Erro ao carregar transferências: ${errorText}`); return; }
    setRows(markCancelled((data ?? []) as TransferRow[], cancelled.ids));
  }

  useEffect(() => { fetchRows(); }, [date, refreshKey, seesAll, ownStore]);

  const canCancel = (r: TransferRow) =>
    !readOnly && r.type !== CANCELLED_TRANSFER_TYPE && (isAdmin || (!!ownStore && r.store_name.split("→")[0].trim() === ownStore));

  async function cancelTransfer(row: TransferRow, manufacturerId?: string) {
    if (!supabase || cancellingId) return;
    const [from, to] = row.store_name.split("→").map((s) => s.trim());
    if (!manufacturerId && !window.confirm(
      `Cancelar a transferência de "${row.product_name}" (${row.manufacturer})?\n${row.quantity} un. sairá de ${to} e voltará para ${from}.`,
    )) return;
    setError(null);
    setMessage(null);
    setCancellingId(row.id);
    const { data, error: rpcErr } = await supabase.rpc("cancel_transfer", { p_movement: row.id, p_manufacturer: manufacturerId ?? null });
    setCancellingId(null);
    if (rpcErr) { setError(rpcErr.message); fetchRows(); return; }
    const result = data as { status: string; options?: CancelOption[] } | null;
    if (result?.status === "choose") {
      setChoice({ rowId: row.id, options: result.options ?? [], selected: "" });
      return;
    }
    setChoice(null);
    setMessage(`Transferência cancelada: ${row.quantity} un. de "${row.product_name}" voltou para ${from}.`);
    fetchRows();
    onCancelled();
  }

  const active = rows.filter((r) => r.type !== CANCELLED_TRANSFER_TYPE);
  const total = active.reduce((sum, r) => sum + (r.quantity ?? 0), 0);

  return (
    <SectionCard
      title="Transferências realizadas"
      description="Veja as transferências do dia ou de outra data e cancele as indevidas."
      action={
        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="date"
            aria-label="Data das transferências"
            value={date}
            onChange={(e) => { setDate(e.target.value); setChoice(null); setError(null); setMessage(null); }}
            className="w-40"
          />
          <Button size="sm" variant="outline" onClick={fetchRows} disabled={loading}>
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
            Atualizar
          </Button>
        </div>
      }
    >
      {error && <p className="mb-4 rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-600">{error}</p>}
      {message && <p className="mb-4 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-700">{message}</p>}
      {rows.length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-400">{loading ? "Carregando..." : "Nenhuma transferência nesta data."}</p>
      ) : (
        <div className="space-y-2">
          {rows.map((r) => {
            const cancelled = r.type === CANCELLED_TRANSFER_TYPE;
            const [, to] = r.store_name.split("→").map((s) => s.trim());
            return (
              <div key={r.id} className={`rounded-2xl border p-4 ${cancelled ? "border-slate-200 bg-slate-50 opacity-70" : "border-border bg-white"}`}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className={`break-words font-semibold text-slate-900 ${cancelled ? "line-through" : ""}`}>{r.product_name}</p>
                    <p className="mt-0.5 text-sm text-slate-500">{[r.manufacturer, details(r)].filter(Boolean).join(" • ")}</p>
                    <p className="mt-1 text-xs text-slate-400">
                      {new Date(r.created_at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}
                      {r.user_name ? ` • ${r.user_name}` : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="whitespace-nowrap rounded-full bg-sky-100 px-2.5 py-1 text-xs font-semibold text-sky-700">{r.store_name}</span>
                    <span className="whitespace-nowrap text-sm font-bold text-slate-900">{r.quantity} un.</span>
                    {cancelled && <span className="text-xs font-semibold text-rose-500">Cancelada</span>}
                    {canCancel(r) && (
                      <Button size="sm" variant="outline" className="text-rose-600" disabled={!!cancellingId} onClick={() => cancelTransfer(r)}>
                        <XCircle className="size-4" />
                        {cancellingId === r.id ? "Cancelando..." : "Cancelar"}
                      </Button>
                    )}
                  </div>
                </div>
                {choice?.rowId === r.id && !cancelled && (
                  <div className="mt-3 rounded-xl bg-amber-50 p-3">
                    <p className="text-sm text-amber-800">Há mais de um cadastro com este nome e fabricante. Qual item foi transferido?</p>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <Select
                        aria-label="Item transferido"
                        value={choice.selected}
                        onChange={(e) => setChoice({ ...choice, selected: e.target.value })}
                        className="min-w-[220px] flex-1"
                      >
                        <option value="">Selecione o item</option>
                        {choice.options.map((o) => (
                          <option key={o.id} value={o.id} disabled={o.stock < r.quantity}>{o.label} ({o.stock} un. em {to})</option>
                        ))}
                      </Select>
                      <Button size="sm" disabled={!choice.selected || !!cancellingId} onClick={() => cancelTransfer(r, choice.selected)}>
                        Confirmar cancelamento
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => setChoice(null)}>Voltar</Button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
          <p className="pt-1 text-xs text-slate-500">
            {active.length} transferência{active.length !== 1 ? "s" : ""} • {total} un.
            {rows.length > active.length ? ` • ${rows.length - active.length} cancelada${rows.length - active.length !== 1 ? "s" : ""}` : ""}
          </p>
        </div>
      )}
    </SectionCard>
  );
}
