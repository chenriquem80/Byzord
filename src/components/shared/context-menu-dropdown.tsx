import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Pencil, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Props = {
  value: string;
  options: string[];
  onChange: (value: string) => void;
  onOptionsChange: (options: string[]) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  /** Campo de texto que filtra as opções enquanto digita */
  searchable?: boolean;
};

/** Compara sem acento e sem diferenciar maiúsculas ("degrade" acha "DEGRADÊ") */
const fold = (v: string) => v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleUpperCase("pt-BR").trim();

export function ContextMenuDropdown({
  value, options, onChange, onOptionsChange,
  placeholder = "Selecione", disabled, className, searchable,
}: Props) {
  // Texto digitado na busca (null = mostrando o valor escolhido)
  const [typed, setTyped] = useState<string | null>(null);
  const [highlight, setHighlight] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const visibleOptions = searchable && typed ? options.filter((o) => fold(o).includes(fold(typed))) : options;
  const [open, setOpen] = useState(false);
  const [dropPos, setDropPos] = useState({ top: 0, left: 0, width: 0 });
  const [showAdd, setShowAdd] = useState(false);
  const [newItem, setNewItem] = useState("");
  const [ctxMenu, setCtxMenu] = useState<{ visible: boolean; item: string; x: number; y: number }>({ visible: false, item: "", x: 0, y: 0 });
  const [editDialog, setEditDialog] = useState<{ open: boolean; original: string; value: string }>({ open: false, original: "", value: "" });
  const btnRef = useRef<HTMLElement>(null);
  const addRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function onClickOutside(_e: MouseEvent) {
      setOpen(false);
      setTyped(null);
      setCtxMenu((m) => ({ ...m, visible: false }));
    }
    if (open || ctxMenu.visible) {
      document.addEventListener("mousedown", onClickOutside);
      return () => document.removeEventListener("mousedown", onClickOutside);
    }
  }, [open, ctxMenu.visible]);

  // Recalcula posição do dropdown ao rolar, para fixed seguir o botão
  useEffect(() => {
    if (!open) return;
    function updatePos() {
      if (btnRef.current) {
        const rect = btnRef.current.getBoundingClientRect();
        setDropPos({ top: rect.bottom, left: rect.left, width: rect.width });
      }
    }
    window.addEventListener("scroll", updatePos, true);
    return () => window.removeEventListener("scroll", updatePos, true);
  }, [open]);

  function handleOpen() {
    if (disabled) return;
    if (!open && btnRef.current) {
      const rect = btnRef.current.getBoundingClientRect();
      // fixed positioning é relativo ao viewport, sem somar scroll
      setDropPos({ top: rect.bottom, left: rect.left, width: rect.width });
    }
    setOpen((v) => !v);
  }

  function openSearch() {
    if (disabled) return;
    if (btnRef.current) {
      const rect = btnRef.current.getBoundingClientRect();
      setDropPos({ top: rect.bottom, left: rect.left, width: rect.width });
    }
    setOpen(true);
  }

  function choose(item: string) {
    onChange(item);
    setTyped(null);
    setOpen(false);
  }

  function handleSearchKey(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") { e.preventDefault(); openSearch(); setHighlight((h) => Math.min(h + 1, visibleOptions.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setHighlight((h) => Math.max(h - 1, 0)); }
    else if (e.key === "Enter") {
      e.preventDefault();
      if (open && visibleOptions[highlight]) { choose(visibleOptions[highlight]); inputRef.current?.blur(); }
    } else if (e.key === "Escape") { setTyped(null); setOpen(false); }
  }

  // Saiu do campo: aceita o texto só se for exatamente uma opção existente
  function handleSearchBlur() {
    if (typed !== null) {
      const exact = options.find((o) => fold(o) === fold(typed));
      if (exact) onChange(exact);
      else if (!typed.trim()) onChange("");
    }
    setTyped(null);
    setOpen(false);
  }

  function handleAdd() {
    const trimmed = newItem.trim();
    if (!trimmed) return;
    // Já existe igual (mesmo que só mude acento/maiúscula): usa o cadastrado
    const same = options.find((o) => fold(o) === fold(trimmed));
    if (same) { onChange(same); setNewItem(""); setShowAdd(false); return; }
    onOptionsChange([...options, trimmed]);
    onChange(trimmed);
    setNewItem("");
    setShowAdd(false);
  }

  function handleDelete(item: string) {
    onOptionsChange(options.filter((o) => o !== item));
    if (value === item) onChange("");
    setCtxMenu((m) => ({ ...m, visible: false }));
  }

  function handleSaveEdit() {
    const trimmed = editDialog.value.trim();
    if (!trimmed) return;
    onOptionsChange(options.map((o) => (o === editDialog.original ? trimmed : o)));
    if (value === editDialog.original) onChange(trimmed);
    setEditDialog({ open: false, original: "", value: "" });
  }

  return (
    <>
      <div className={`space-y-2 ${className ?? ""}`}>
        <div className="flex gap-2">
          <div className="relative flex-1">
            {searchable ? (
              <div className="relative">
                <input
                  ref={(el) => { (inputRef as any).current = el; (btnRef as any).current = el; }}
                  type="text"
                  disabled={disabled}
                  value={typed ?? value}
                  placeholder={placeholder}
                  onFocus={(e) => { e.target.select(); setHighlight(0); openSearch(); }}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={openSearch}
                  onChange={(e) => { setTyped(e.target.value); setHighlight(0); openSearch(); }}
                  onKeyDown={handleSearchKey}
                  onBlur={handleSearchBlur}
                  className="flex h-11 w-full rounded-xl border border-border bg-white py-2 pl-4 pr-9 text-sm text-slate-900 shadow-sm outline-none transition placeholder:text-slate-400 hover:border-primary focus:border-primary focus:ring-2 focus:ring-primary/20 disabled:bg-slate-50 disabled:text-slate-400"
                />
                <ChevronDown className="pointer-events-none absolute right-4 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
              </div>
            ) : (
            <button
              ref={btnRef as any}
              type="button"
              disabled={disabled}
              onClick={handleOpen}
              className="flex h-11 w-full items-center justify-between rounded-xl border border-border bg-white px-4 py-2 text-sm shadow-sm outline-none transition hover:border-primary focus:border-primary focus:ring-2 focus:ring-primary/20 disabled:bg-slate-50 disabled:text-slate-400"
            >
              <span className={value ? "text-slate-900" : "text-slate-400"}>{value || placeholder}</span>
              <ChevronDown className="size-4 shrink-0 text-slate-400" />
            </button>
            )}
          </div>

          {!disabled && (
            <button
              type="button"
              onClick={() => { setShowAdd((v) => !v); setNewItem(""); setTimeout(() => addRef.current?.focus(), 50); }}
              className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-border bg-white text-slate-500 shadow-sm transition-colors hover:border-primary hover:text-primary"
              title="Adicionar novo item"
            >
              <Plus className="size-4" />
            </button>
          )}
        </div>

        {showAdd && (
          <div className="flex gap-2">
            <Input
              ref={addRef}
              value={newItem}
              onChange={(e) => setNewItem(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); handleAdd(); } if (e.key === "Escape") setShowAdd(false); }}
              placeholder="Novo item..."
              className="flex-1"
            />
            <Button type="button" size="sm" onClick={handleAdd} disabled={!newItem.trim()}>
              <Check className="size-3.5" />
            </Button>
            <button type="button" onClick={() => setShowAdd(false)} className="flex size-9 items-center justify-center rounded-xl text-slate-400 hover:text-slate-600">
              <X className="size-4" />
            </button>
          </div>
        )}
      </div>

      {/* Dropdown list — portal para ficar acima de tudo */}
      {open && createPortal(
        <div
          className="fixed z-[9999] max-h-60 overflow-auto rounded-xl border border-border bg-white shadow-lg"
          style={{ top: dropPos.top + 4, left: dropPos.left, width: dropPos.width }}
          onMouseDown={(e) => { e.stopPropagation(); if (searchable) e.preventDefault(); }}
        >
          {!typed && (
            <button type="button" className="w-full px-4 py-2 text-left text-sm text-slate-400 hover:bg-slate-50"
              onClick={() => choose("")}>
              {placeholder}
            </button>
          )}
          {visibleOptions.length === 0 && (
            <p className="px-4 py-2 text-sm text-slate-400">Nada encontrado. Use o + para adicionar.</p>
          )}
          {visibleOptions.map((item, i) => (
            <button
              key={item}
              type="button"
              onContextMenu={(e) => { e.preventDefault(); setCtxMenu({ visible: true, item, x: e.clientX, y: e.clientY }); setOpen(false); }}
              onClick={() => choose(item)}
              onMouseEnter={() => searchable && setHighlight(i)}
              className={`w-full px-4 py-2 text-left text-sm hover:bg-slate-50 ${value === item ? "bg-primary/5 font-semibold text-primary" : "text-slate-900"} ${searchable && typed && i === highlight ? "bg-slate-100" : ""}`}
            >
              {item}
            </button>
          ))}
        </div>,
        document.body
      )}

      {/* Context menu */}
      {ctxMenu.visible && createPortal(
        <div
          className="fixed z-[9999] min-w-[160px] overflow-hidden rounded-xl border border-border bg-white shadow-lg"
          style={{ top: ctxMenu.y, left: ctxMenu.x }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div className="border-b border-border px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
            {ctxMenu.item}
          </div>
          <button type="button"
            className="flex w-full items-center gap-2 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
            onClick={() => { setEditDialog({ open: true, original: ctxMenu.item, value: ctxMenu.item }); setCtxMenu((m) => ({ ...m, visible: false })); }}>
            <Pencil className="size-3.5" /> Editar
          </button>
          <button type="button"
            className="flex w-full items-center gap-2 px-3 py-2 text-sm text-red-600 hover:bg-red-50"
            onClick={() => handleDelete(ctxMenu.item)}>
            <Trash2 className="size-3.5" /> Excluir
          </button>
        </div>,
        document.body
      )}

      {/* Edit dialog */}
      {editDialog.open && createPortal(
        <div className="fixed inset-0 z-[9998] flex items-center justify-center bg-black/40">
          <div className="w-full max-w-sm rounded-2xl border border-border bg-white p-6 shadow-xl">
            <p className="text-base font-semibold text-slate-900">Editar item</p>
            <Input
              className="mt-3"
              value={editDialog.value}
              onChange={(e) => setEditDialog((d) => ({ ...d, value: e.target.value }))}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); handleSaveEdit(); } if (e.key === "Escape") setEditDialog({ open: false, original: "", value: "" }); }}
              autoFocus
            />
            <div className="mt-4 flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setEditDialog({ open: false, original: "", value: "" })}>
                <X className="size-3.5" /> Cancelar
              </Button>
              <Button type="button" size="sm" onClick={handleSaveEdit} disabled={!editDialog.value.trim()}>
                <Check className="size-3.5" /> Salvar
              </Button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
}
