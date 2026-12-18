import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { usePermissions } from "@/hooks/use-permissions";
import { canWriteStore } from "@/lib/permissions";
import { useForm } from "react-hook-form";
import type { FieldErrors } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { SectionCard } from "@/components/shared/section-card";
import { LabelCard, type LabelData } from "@/components/shared/label-card";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { products, stores } from "@/data/mock-data";
import { useAuth } from "@/contexts/auth-context";
import { formatCurrency, formatMonthYear } from "@/lib/format";
import { ImagePlus, Pencil, Trash2, X } from "lucide-react";
import { ContextMenuDropdown } from "@/components/shared/context-menu-dropdown";
import { supabase, selectAll } from "@/lib/database";
import { compatKey, dedupeCompatibilities } from "@/lib/compatibility";
import { productSchema } from "@/lib/schemas";
import { normText, searchTermMatches } from "@/lib/product-match";
import type { Product, VehicleCompatibility } from "@/types/domain";

type ProductFormValues = {
  supplierCode: string;
  barcode: string;
  name: string;
  isTypeB: boolean;
  isTypeR: boolean;
  ladoD: boolean;
  ladoE: boolean;
  ladoA: boolean;
  glassType: string;
  feature: string;
  manufacturer: string;
  brand: string;
  description: string;
  location: string;
  quantity: number;
  minimum: number;
  cost: number;
  price: number;
  lastPurchaseDate: string;
  lastSupplier: string;
  status: "ativo" | "inativo";
  notes?: string;
};

function generateUniqueBarcode(): string {
  const existing = new Set(products.map((p) => p.barcode));
  let code: string;
  do {
    code = "789" + String(Math.floor(Math.random() * 10_000_000_000)).padStart(10, "0");
  } while (existing.has(code));
  return code;
}

function getEmptyFormValues(): ProductFormValues {
  return {
    supplierCode: "",
    barcode: generateUniqueBarcode(),
    name: "",
    isTypeB: false,
    isTypeR: false,
    ladoD: false,
    ladoE: false,
    ladoA: false,
    glassType: "",
    feature: "",
    manufacturer: "",
    brand: "",
    description: "",
    location: "",
    quantity: 0,
    minimum: 0,
    cost: 0,
    price: 0,
    lastPurchaseDate: "",
    lastSupplier: "",
    status: "ativo",
    notes: "",
  };
}

function buildFormValues(p: Product, mfId?: string | null, storeId?: string | null, specialCondition?: string | null, lado: string | null = p.lado ?? null): ProductFormValues {
  const mf = (mfId ? p.manufacturers.find((m) => m.id === mfId) : null) ?? p.manufacturers[0];
  const inventory = storeId
    ? (mf?.inventories.find((i) => i.storeId === storeId) ?? mf?.inventories[0])
    : mf?.inventories[0];
  return {
    supplierCode: p.supplierCode,
    barcode: p.barcode,
    name: p.name,
    isTypeB: specialCondition === "B" || specialCondition === "BR",
    isTypeR: specialCondition === "R" || specialCondition === "BR",
    ladoD: lado?.includes("D") ?? false,
    ladoE: lado?.includes("E") ?? false,
    ladoA: lado?.includes("A") ?? false,
    glassType: p.glassType,
    feature: p.feature,
    manufacturer: mf?.manufacturer ?? "",
    brand: p.brand,
    description: p.description,
    location: inventory?.location ?? "",
    quantity: inventory?.stock ?? 0,
    minimum: inventory?.minQuantity ?? 0,
    cost: mf?.cost ?? 0,
    price: mf?.price ?? 0,
    lastPurchaseDate: (mf?.lastPurchaseDate ?? "").slice(0, 7), // campo é mês/ano (AAAA-MM)
    lastSupplier: mf?.supplier ?? "",
    status: p.status,
    notes: p.notes,
  };
}

// Campo mês/ano (AAAA-MM) → data gravada no banco como dia 1º do mês
function monthToDate(value: string | undefined): string | null {
  return value ? `${value.slice(0, 7)}-01` : null;
}

/** Marca padronizada: maiúsculas, sem espaços sobrando e com a grafia certa (ex: VOLKSWAGEM → VOLKSWAGEN) */
const BRAND_FIX: Record<string, string> = { VOLKSWAGEM: "VOLKSWAGEN", VW: "VOLKSWAGEN", CHERRY: "CHERY" };
function fixBrand(value?: string | null): string {
  const b = (value ?? "").trim().replace(/s+/g, " ").toLocaleUpperCase("pt-BR");
  return BRAND_FIX[b] ?? b;
}

const DRAFT_PREFIX = "draft-";

/** Item já cadastrado: um fabricante de um produto, com os lados que tem em estoque */
type ExistingItem = { productId: string; mfId: string; name: string; glassType: string; feature: string; manufacturer: string; lados: string[] };

export function ProductsPage() {
  const { readOnly, showCostPrice } = usePermissions();
  const { user: authUser } = useAuth();
  const isAdmin = authUser?.role === "ADMIN";
  // Loja do usuário (não-administrador edita estoque apenas dela)
  const ownStoreId = !isAdmin ? authUser?.storeId ?? null : null;

  const [searchParams, setSearchParams] = useSearchParams();
  const productId = searchParams.get("id");
  const manufacturerId = searchParams.get("mf");
  // Lado do item escolhido no estoque (?lado= vazio = sem lado; ausente = primeiro lado do fabricante)
  const ladoParam = searchParams.get("lado");
  const viewOnly = searchParams.get("view") === "1";
  const isReadOnly = readOnly || viewOnly;
  const [savedMessage, setSavedMessage] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [showLabelDialog, setShowLabelDialog] = useState(false);
  const [pendingLabelData, setPendingLabelData] = useState<LabelData | null>(null);
  const [selectedStoreId, setSelectedStoreId] = useState<string>("");
  const DEFAULT_GLASS_TYPES = ["PARABRISA", "VIGIA", "PORTA DIANTEIRA", "PORTA TRASEIRA", "LATERAL FIXA", "QUEBRA-VENTO", "TETO SOLAR"];
  const DEFAULT_FEATURES = ["VERDE", "VERDE C/ SENSOR", "DEGRADÊ", "DEGRADÊ C/ SENSOR", "INCOLOR", "TÉRMICO"];
  const DEFAULT_MANUFACTURERS = ["AGC", "PILKINGTON", "SAINT-GOBAIN", "FANAVID", "XYG", "OUTRO"];

  const [glassTypes, setGlassTypes] = useState(DEFAULT_GLASS_TYPES);
  const [features, setFeatures] = useState(DEFAULT_FEATURES);
  const [manufacturers, setManufacturers] = useState(DEFAULT_MANUFACTURERS);
  const [suppliersList, setSuppliersList] = useState<string[]>([]);
  // Marcas já cadastradas, para sugerir enquanto digita
  const [brandsList, setBrandsList] = useState<string[]>([]);
  const [brandOpen, setBrandOpen] = useState(false);
  const [brandHighlight, setBrandHighlight] = useState(0);
  // Itens já cadastrados (produto + fabricante + lados), para barrar cadastro repetido
  const [existingItems, setExistingItems] = useState<ExistingItem[]>([]);

  const [dbStores, setDbStores] = useState<any[]>([]);
  const [newProductStoreId, setNewProductStoreId] = useState<string>("");

  // Campos de estoque controlados por estado independente do react-hook-form
  const [invLocation, setInvLocation] = useState("");
  const [invQuantity, setInvQuantity] = useState(0);
  const [invMinimum, setInvMinimum] = useState(0);

  // Veículos compatíveis
  const [compatibilities, setCompatibilities] = useState<VehicleCompatibility[]>([]);
  const [showAddVehicle, setShowAddVehicle] = useState(false);
  const [addingVehicle, setAddingVehicle] = useState(false);
  const [vehicleError, setVehicleError] = useState<string | null>(null);
  const [vehicleForm, setVehicleForm] = useState({
    automaker: "", model: "",
    startYear: String(new Date().getFullYear()),
    endYear: String(new Date().getFullYear()),
    version: "",
  });
  const [editingVehicleId, setEditingVehicleId] = useState<string | null>(null);
  const [editVehicleForm, setEditVehicleForm] = useState({
    automaker: "", model: "",
    startYear: "", endYear: "", version: "",
  });
  const [savingVehicle, setSavingVehicle] = useState(false);
  const [knownAutomakers, setKnownAutomakers] = useState<string[]>([]);
  const [automakerDropdownOpen, setAutomakerDropdownOpen] = useState(false);
  const [editAutomakerDropdownOpen, setEditAutomakerDropdownOpen] = useState(false);

  useEffect(() => {
    async function fetchOptions() {
      if (!supabase) return;
      const [{ data: pData }, { data: mfData }, { data: storesData }, { data: suppData }, { data: vehiclesData }, { data: invLados }] = await Promise.all([
        selectAll("products", "id, name, glass_type, feature, lado, brand"),
        selectAll("product_manufacturers", "id, product_id, manufacturer, supplier"),
        supabase.from("stores").select("id, name, code"),
        supabase.from("suppliers").select("name"),
        supabase.from("vehicles").select("automaker"),
        selectAll("product_store_inventory", "manufacturer_id, lado"),
      ]);
      if (pData && mfData) {
        const productById = new Map(pData.map((p: any) => [p.id, p]));
        const ladosByMf = new Map<string, Set<string>>();
        for (const inv of invLados ?? []) {
          if (!ladosByMf.has(inv.manufacturer_id)) ladosByMf.set(inv.manufacturer_id, new Set());
          ladosByMf.get(inv.manufacturer_id)!.add(inv.lado ?? "");
        }
        setExistingItems(mfData.flatMap((m: any) => {
          const p: any = productById.get(m.product_id);
          if (!p) return [];
          const lados = ladosByMf.get(m.id) ?? new Set<string>();
          if (lados.size === 0) lados.add(p.lado ?? "");
          return [{ productId: p.id, mfId: m.id, name: p.name ?? "", glassType: p.glass_type ?? "", feature: p.feature ?? "", manufacturer: m.manufacturer ?? "", lados: [...lados] }];
        }));
      }
      if (pData) {
        setBrandsList([...new Set(pData.map((r: any) => fixBrand(r.brand)).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR")) as string[]);
        const dbTypes = pData.map((r: any) => r.glass_type).filter(Boolean).map((v: string) => v.toUpperCase());
        const dbFeatures = pData.map((r: any) => r.feature).filter(Boolean).map((v: string) => v.toUpperCase());
        setGlassTypes([...new Set([...DEFAULT_GLASS_TYPES, ...dbTypes])]);
        // Junta variações só de acento ("TERMICO" e "TÉRMICO"), ficando a forma acentuada
        const byFold = new Map<string, string>();
        for (const f of [...DEFAULT_FEATURES, ...dbFeatures]) {
          const k = f.normalize("NFD").replace(/[̀-ͯ]/g, "").trim();
          const cur = byFold.get(k);
          if (!cur || (cur === k && f !== k)) byFold.set(k, f);
        }
        setFeatures([...byFold.values()]);
      }
      if (mfData) {
        const dbMfrs = mfData.map((r: any) => r.manufacturer).filter(Boolean).map((v: string) => v.toUpperCase());
        setManufacturers([...new Set([...DEFAULT_MANUFACTURERS, ...dbMfrs])]);
        const dbSupps = mfData.map((r: any) => r.supplier).filter(Boolean).map((v: string) => v.toUpperCase());
        setSuppliersList((prev) => [...new Set([...prev, ...dbSupps])]);
      }
      if (suppData) {
        const dbSupps = suppData.map((r: any) => r.name).filter(Boolean);
        setSuppliersList((prev) => [...new Set([...prev, ...dbSupps])]);
      }
      if (storesData && storesData.length > 0) {
        setDbStores(storesData);
        const ownInList = ownStoreId && storesData.some((st: any) => st.id === ownStoreId) ? ownStoreId : null;
        setSelectedStoreId((prev) => ownInList ?? (prev || storesData[0].id));
        setNewProductStoreId((prev) => ownInList ?? (prev || storesData[0].id));
      }
      if (vehiclesData) {
        const dbAutomakers = vehiclesData.map((r: any) => r.automaker).filter(Boolean);
        setKnownAutomakers([...new Set<string>(dbAutomakers)]);
      }
    }
    fetchOptions();
  }, []);

  const [currentProduct, setCurrentProduct] = useState<Product | null>(null);
  // Lado dos registros de estoque que estão sendo editados
  const [editingLado, setEditingLado] = useState<string | null>(null);
  const [photoUrls, setPhotoUrls] = useState<string[]>([]);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const photoInputRef = useRef<HTMLInputElement>(null);

  const isEditing = currentProduct !== null;

  // Fabricante ativo: prioriza o ?mf= da URL, senão usa o primeiro
  const activeMf = currentProduct
    ? ((manufacturerId ? currentProduct.manufacturers.find((m) => m.id === manufacturerId) : null) ?? currentProduct.manufacturers[0])
    : null;

  const form = useForm<ProductFormValues>({
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    resolver: zodResolver(productSchema) as any,
    defaultValues: getEmptyFormValues(),
  });

  // Novo cadastro: itens com o mesmo nome e, entre eles, o que é exatamente igual
  const [watchName, watchType, watchFeature, watchMf, watchD, watchE, watchA] = form.watch(["name", "glassType", "feature", "manufacturer", "ladoD", "ladoE", "ladoA"]);
  const sameNameItems = useMemo(() => {
    if (isEditing || normText(watchName).length < 3) return [];
    return existingItems.filter((it) => normText(it.name) === normText(watchName));
  }, [isEditing, watchName, existingItems]);
  // Enquanto digita o nome: cadastros parecidos (todas as palavras digitadas aparecem no nome)
  const similarItems = useMemo(() => {
    const fold = (v: string) => normText(v).normalize("NFD").replace(/[̀-ͯ]/g, "");
    const terms = fold(watchName ?? "").split(/\s+/).filter(Boolean);
    if (isEditing || terms.join("").length < 2) return [];
    const exact = normText(watchName);
    // Só os nomes, sem repetir
    const names = new Map<string, string>();
    for (const it of existingItems) {
      const k = normText(it.name);
      if (k !== exact && !names.has(k) && terms.every((t) => searchTermMatches(fold(it.name), t))) names.set(k, it.name.trim());
    }
    return [...names.values()].sort((a, b) => a.localeCompare(b, "pt-BR")).slice(0, 30);
  }, [isEditing, watchName, existingItems]);
  const watchLado = [watchA && "A", watchD && "D", watchE && "E"].filter(Boolean).join("/");
  const duplicateItem = sameNameItems.find((it) =>
    !!watchType && !!watchFeature && !!watchMf
    && normText(it.glassType) === normText(watchType)
    && normText(it.feature) === normText(watchFeature)
    && normText(it.manufacturer) === normText(watchMf)
    && it.lados.includes(watchLado)) ?? null;
  const openExisting = (it: ExistingItem, lado: string) => setSearchParams({ id: it.productId, mf: it.mfId, lado });

  useEffect(() => {
    if (!productId) {
      setCurrentProduct(null);
      setCompatibilities([]);
      form.reset(getEmptyFormValues());
      return;
    }

    async function fetchProduct() {
      if (supabase) {
        // Queries separadas, igual ao stock-page, para evitar falha de nested select
        const [{ data: pData, error: pError }, { data: mfData }, { data: invData }, { data: storesData }, { data: compatData }] =
          await Promise.all([
            supabase.from("products").select("*").eq("id", productId).single(),
            supabase.from("product_manufacturers").select("*").eq("product_id", productId),
            selectAll("product_store_inventory"),
            supabase.from("stores").select("*"),
            supabase.from("product_vehicle_compatibility").select("*, vehicles(*)").eq("product_id", productId),
          ]);

        if (pError || !pData) {
          setCurrentProduct(null);
          form.reset(getEmptyFormValues());
          return;
        }

        const storesList = storesData ?? [];
        const mfs = mfData ?? [];
        const mfIdToEdit = manufacturerId ?? mfs[0]?.id;
        const rawMfInvs = (invData ?? []).filter((inv: any) => inv.manufacturer_id === mfIdToEdit);
        const ladoToEdit: string | null = ladoParam !== null
          ? ladoParam || null
          : rawMfInvs.length > 0 ? rawMfInvs[0].lado ?? null : pData.lado ?? null;
        // No fabricante em edição entra só o estoque do lado escolhido, para não misturar D e E
        const allInvs = (invData ?? []).filter(
          (inv: any) => inv.manufacturer_id !== mfIdToEdit || (inv.lado ?? null) === ladoToEdit,
        );
        setEditingLado(ladoToEdit);

        const product: Product = {
          id: pData.id,
          supplierCode: pData.supplier_code ?? "",
          barcode: pData.barcode ?? "",
          name: (pData.name ?? "").trim(),
          glassType: pData.glass_type as Product["glassType"],
          feature: pData.feature as Product["feature"],
          lado: pData.lado ?? null,
          brand: pData.brand ?? "",
          description: pData.description ?? "",
          photos: [],
          status: pData.status as Product["status"] ?? "ativo",
          notes: pData.notes ?? "",
          manufacturers: mfs.map((mf: any) => {
            const mfInvs = allInvs.filter(
              (inv: any) => inv.manufacturer_id === mf.id,
            );
            return {
              id: mf.id,
              manufacturer: mf.manufacturer ?? "",
              cost: mf.cost ?? mf.current_cost ?? 0,
              price: mf.price ?? mf.sale_price ?? 0,
              lastPurchaseDate: mf.last_purchase_date ?? "",
              supplier: mf.supplier ?? "",
              inventories: mfInvs.map((inv: any) => {
                const store = storesList.find((s: any) => s.id === inv.store_id);
                return {
                  id: inv.id,
                  storeId: inv.store_id,
                  storeName: store?.name ?? "",
                  location: inv.location ?? "",
                  stock: inv.stock ?? inv.stock_quantity ?? 0,
                  minQuantity: inv.min_quantity ?? inv.minimum_quantity ?? 0,
                };
              }),
            };
          }),
          compatibilities: [],
        };

        setCompatibilities(dedupeCompatibilities(
          (compatData ?? []).map((c: any) => ({
            id: c.id,
            automaker: c.vehicles?.automaker ?? "",
            model: c.vehicles?.model ?? "",
            generation: c.vehicles?.generation ?? "",
            startYear: c.vehicles?.start_year ?? 0,
            endYear: c.vehicles?.end_year ?? 0,
            version: c.vehicles?.version ?? "",
            note: c.note ?? "",
          }))
        ));

        // Inicializa a loja selecionada com a primeira loja disponível
        const mfInvs = product.manufacturers.find((m) => m.id === manufacturerId)?.inventories
          ?? product.manufacturers[0]?.inventories ?? [];
        // Não-administrador abre já no estoque da própria loja
        const firstInv = ownStoreId ? mfInvs.find((i) => i.storeId === ownStoreId) : mfInvs[0];
        if (ownStoreId) setSelectedStoreId(ownStoreId);
        else if (firstInv?.storeId) setSelectedStoreId(firstInv.storeId);
        setInvLocation(firstInv?.location ?? "");
        setInvQuantity(Math.max(0, firstInv?.stock ?? 0));
        setInvMinimum(Math.max(0, firstInv?.minQuantity ?? 0));

        setCurrentProduct(product);
        // Lê special_condition do registro de inventário correspondente para pré-preencher B/R
        const activeMfIdForLoad = manufacturerId ?? product.manufacturers[0]?.id;
        const targetStoreForLoad = ownStoreId || firstInv?.storeId;
        const matchingRawInv =
          allInvs.find((inv: any) => inv.manufacturer_id === activeMfIdForLoad && inv.store_id === targetStoreForLoad && !inv.special_condition) ??
          allInvs.find((inv: any) => inv.manufacturer_id === activeMfIdForLoad && inv.store_id === targetStoreForLoad);
        form.reset(buildFormValues(product, manufacturerId, firstInv?.storeId ?? null, matchingRawInv?.special_condition ?? null, ladoToEdit));

        // Carrega fotos do produto
        const { data: photosData } = await supabase
          .from("product_photos")
          .select("url")
          .eq("product_id", productId);
        setPhotoUrls((photosData ?? []).map((p: any) => p.url));
      } else {
        const found = products.find((p) => p.id === productId) ?? null;
        setCurrentProduct(found);
        if (found) {
          const inv = found.manufacturers[0]?.inventories[0];
          setInvLocation(inv?.location ?? "");
          setInvQuantity(Math.max(0, inv?.stock ?? 0));
          setInvMinimum(Math.max(0, inv?.minQuantity ?? 0));
          form.reset(buildFormValues(found, manufacturerId));
        } else {
          form.reset(getEmptyFormValues());
        }
      }
    }

    fetchProduct();
  }, [productId, manufacturerId, ladoParam]);


  const fieldLabels: Partial<Record<keyof ProductFormValues, string>> = {
    name: "Nome do produto",
    brand: "Marca",
    glassType: "Tipo do item",
    feature: "Característica",
    ladoD: "Lado D",
    ladoE: "Lado E",
    ladoA: "Lado A",
    manufacturer: "Fabricante",
    cost: "Preço de custo",
    price: "Preço de venda",
    lastPurchaseDate: "Última compra (mês/ano)",
    lastSupplier: "Fornecedor",
  };

  async function handleAddVehicle() {
    if (!vehicleForm.automaker.trim() || !vehicleForm.model.trim()) return;
    setVehicleError(null);
    const newKey = compatKey({
      automaker: vehicleForm.automaker, model: vehicleForm.model, generation: "",
      startYear: Number(vehicleForm.startYear) || new Date().getFullYear(),
      endYear: Number(vehicleForm.endYear) || new Date().getFullYear(),
      version: vehicleForm.version,
    });
    if (compatibilities.some((c) => compatKey(c) === newKey)) {
      setVehicleError("Este veículo já está na lista de veículos compatíveis.");
      return;
    }
    if (!currentProduct || !supabase) {
      const newAutomaker = vehicleForm.automaker.trim();
      setKnownAutomakers((prev) => prev.includes(newAutomaker) ? prev : [...prev, newAutomaker]);
      setCompatibilities((prev) => [
        ...prev,
        {
          id: `${DRAFT_PREFIX}${Date.now()}`,
          automaker: newAutomaker,
          model: vehicleForm.model.trim(),
          generation: "",
          startYear: Number(vehicleForm.startYear) || new Date().getFullYear(),
          endYear: Number(vehicleForm.endYear) || new Date().getFullYear(),
          version: vehicleForm.version.trim(),
          note: "",
        },
      ]);
      setVehicleForm({ automaker: "", model: "", startYear: String(new Date().getFullYear()), endYear: String(new Date().getFullYear()), version: "" });
      setShowAddVehicle(false);
      return;
    }
    setAddingVehicle(true);
    try {
      const { data: newVehicle, error: vErr } = await supabase
        .from("vehicles")
        .insert({
          automaker: vehicleForm.automaker.trim(),
          model: vehicleForm.model.trim(),
          start_year: Number(vehicleForm.startYear) || new Date().getFullYear(),
          end_year: Number(vehicleForm.endYear) || new Date().getFullYear(),
          version: vehicleForm.version.trim(),
        })
        .select("id")
        .single();
      if (vErr) throw vErr;

      const { data: compRow, error: cErr } = await supabase
        .from("product_vehicle_compatibility")
        .insert({ product_id: currentProduct.id, vehicle_id: newVehicle.id })
        .select("id")
        .single();
      if (cErr) throw cErr;

      const newAutomaker = vehicleForm.automaker.trim();
      setKnownAutomakers((prev) => prev.includes(newAutomaker) ? prev : [...prev, newAutomaker]);
      setCompatibilities((prev) => [
        ...prev,
        {
          id: compRow.id,
          automaker: newAutomaker,
          model: vehicleForm.model.trim(),
          generation: "",
          startYear: Number(vehicleForm.startYear),
          endYear: Number(vehicleForm.endYear),
          version: vehicleForm.version.trim(),
          note: "",
        },
      ]);
      setVehicleForm({ automaker: "", model: "", startYear: String(new Date().getFullYear()), endYear: String(new Date().getFullYear()), version: "" });
      setShowAddVehicle(false);
    } catch (err) {
      console.error("Erro ao adicionar veículo:", err);
    } finally {
      setAddingVehicle(false);
    }
  }

  async function handleDeleteVehicle(compatId: string) {
    if (!compatId.startsWith(DRAFT_PREFIX)) {
      if (!supabase) return;
      await supabase.from("product_vehicle_compatibility").delete().eq("id", compatId);
    }
    setCompatibilities((prev) => prev.filter((c) => c.id !== compatId));
  }

  function startEditVehicle(item: VehicleCompatibility) {
    setEditingVehicleId(item.id);
    setEditVehicleForm({
      automaker: item.automaker,
      model: item.model,
      startYear: String(item.startYear),
      endYear: String(item.endYear),
      version: item.version,
    });
  }

  async function handleSaveVehicle() {
    if (!editingVehicleId) return;
    const isDraft = editingVehicleId.startsWith(DRAFT_PREFIX);
    if (!supabase && !isDraft) return;
    setVehicleError(null);
    const editKey = compatKey({
      automaker: editVehicleForm.automaker, model: editVehicleForm.model, generation: "",
      startYear: Number(editVehicleForm.startYear) || new Date().getFullYear(),
      endYear: Number(editVehicleForm.endYear) || new Date().getFullYear(),
      version: editVehicleForm.version,
    });
    if (compatibilities.some((c) => c.id !== editingVehicleId && compatKey(c) === editKey)) {
      setVehicleError("Já existe outro veículo igual na lista de veículos compatíveis.");
      return;
    }
    setSavingVehicle(true);
    try {
      // Busca o vehicle_id a partir da tabela de compatibilidade (rascunho ainda não está no banco)
      const { data: compatRow } = isDraft ? { data: null } : await supabase!
        .from("product_vehicle_compatibility")
        .select("vehicle_id")
        .eq("id", editingVehicleId)
        .single();

      if (compatRow?.vehicle_id) {
        const { error } = await supabase!
          .from("vehicles")
          .update({
            automaker: editVehicleForm.automaker.trim(),
            model: editVehicleForm.model.trim(),
            start_year: Number(editVehicleForm.startYear) || new Date().getFullYear(),
            end_year: Number(editVehicleForm.endYear) || new Date().getFullYear(),
            version: editVehicleForm.version.trim(),
          })
          .eq("id", compatRow.vehicle_id);
        if (error) throw error;
      }

      const updatedAutomaker = editVehicleForm.automaker.trim();
      setKnownAutomakers((prev) => prev.includes(updatedAutomaker) ? prev : [...prev, updatedAutomaker]);
      setCompatibilities((prev) =>
        prev.map((c) =>
          c.id === editingVehicleId
            ? {
                ...c,
                automaker: updatedAutomaker,
                model: editVehicleForm.model.trim(),
                generation: "",
                startYear: Number(editVehicleForm.startYear),
                endYear: Number(editVehicleForm.endYear),
                version: editVehicleForm.version.trim(),
                note: "",
              }
            : c
        )
      );
      setEditingVehicleId(null);
    } catch (err) {
      console.error("Erro ao salvar veículo:", err);
    } finally {
      setSavingVehicle(false);
    }
  }

  async function handlePhotoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !supabase || !currentProduct) return;
    setUploadingPhoto(true);
    try {
      const ext = file.name.split(".").pop() ?? "jpg";
      const path = `${currentProduct.id}/${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage.from("product-photos").upload(path, file, { upsert: true });
      if (upErr) throw upErr;
      const { data: { publicUrl } } = supabase.storage.from("product-photos").getPublicUrl(path);
      const { error: dbErr } = await supabase.from("product_photos").insert({ product_id: currentProduct.id, url: publicUrl });
      if (dbErr) throw dbErr;
      setPhotoUrls((prev) => [...prev, publicUrl]);
    } catch (err: any) {
      setSaveError(`Erro ao enviar foto: ${err.message}`);
    } finally {
      setUploadingPhoto(false);
      e.target.value = "";
    }
  }

  async function handleDeletePhoto(url: string) {
    if (!supabase || !currentProduct) return;
    await supabase.from("product_photos").delete().eq("url", url).eq("product_id", currentProduct.id);
    const storagePath = url.split("/product-photos/")[1];
    if (storagePath) await supabase.storage.from("product-photos").remove([storagePath]);
    setPhotoUrls((prev) => prev.filter((u) => u !== url));
  }

  function handleValidationError(errors: FieldErrors<ProductFormValues>) {
    const missing = (Object.keys(errors) as (keyof ProductFormValues)[])
      .map((key) => fieldLabels[key] ?? key)
      .join(" • ");
    setSaveError(`Campos obrigatórios não preenchidos: ${missing}`);
  }

  /** Atualiza o mínimo de todos os registros de estoque dos produtos com mesmo nome, tipo e característica. */
  async function syncMinimumToSameItems(
    values: ProductFormValues,
    storeId: string,
    specialCond: string | null,
    minimum: number,
  ): Promise<{ error: string | null }> {
    if (!supabase) return { error: null };
    // Ignora maiúsculas e espaços sobrando ("CELTA  01/12 " = "CELTA 01/12")
    const norm = (v?: string | null) => (v ?? "").trim().replace(/\s+/g, " ").toLocaleUpperCase("pt-BR");
    const { data: sameProducts, error: pErr } = await supabase
      .from("products")
      .select("id, name, glass_type, feature")
      // Busca ampla (espaços viram curinga) e filtra exatamente abaixo
      .ilike("name", `%${values.name.trim().replace(/[\\%_]/g, (c) => `\\${c}`).replace(/\s+/g, "%")}%`);
    if (pErr) return { error: pErr.message };
    const productIds = (sameProducts ?? [])
      .filter((p: any) => norm(p.name) === norm(values.name) && norm(p.glass_type) === norm(values.glassType) && norm(p.feature) === norm(values.feature))
      .map((p: any) => p.id);
    if (productIds.length === 0) return { error: null };
    const { data: mfs, error: mErr } = await supabase
      .from("product_manufacturers")
      .select("id")
      .in("product_id", productIds);
    if (mErr) return { error: mErr.message };
    const mfIds = (mfs ?? []).map((m: any) => m.id);
    if (mfIds.length === 0) return { error: null };
    let q = supabase
      .from("product_store_inventory")
      .update({ min_quantity: minimum })
      .in("manufacturer_id", mfIds)
      .eq("store_id", storeId);
    q = specialCond ? (q as any).eq("special_condition", specialCond) : (q as any).is("special_condition", null);
    const { error: uErr } = await q;
    return { error: uErr?.message ?? null };
  }

  // Clique duplo em Salvar gravava o mesmo item duas vezes
  const savingRef = useRef(false);
  async function handleSaveOnce(values: ProductFormValues) {
    if (savingRef.current) return;
    savingRef.current = true;
    try {
      await handleSave(values);
    } finally {
      savingRef.current = false;
    }
  }

  async function handleSave(values: ProductFormValues) {
    setSaveError(null);

    try {
      if (supabase) {
        if (isEditing) {
          const ladoValue = [values.ladoA && "A", values.ladoD && "D", values.ladoE && "E"].filter(Boolean).join("/") || null;
          const specialCond: string | null = values.isTypeB && values.isTypeR ? "BR" : values.isTypeB ? "B" : values.isTypeR ? "R" : null;
          const activeMfId = manufacturerId ?? currentProduct.manufacturers[0]?.id ?? null;

          // Lado trocado: só deixa se não juntar com o estoque que já existe no outro lado
          let ladoInvIds: string[] = [];
          if (ladoValue !== editingLado && activeMfId) {
            const { data: mfInvs, error: invErr } = await supabase
              .from("product_store_inventory")
              .select("id, lado")
              .eq("manufacturer_id", activeMfId);
            if (invErr) throw new Error(`Erro ao buscar estoque: ${invErr.message}`);
            if ((mfInvs ?? []).some((inv: any) => (inv.lado ?? null) === ladoValue)) {
              throw new Error(`Este item já tem estoque ${ladoValue ? `do lado ${ladoValue}` : "sem lado"}. Edite esse registro no Estoque em vez de trocar o lado deste.`);
            }
            ladoInvIds = (mfInvs ?? []).filter((inv: any) => (inv.lado ?? null) === editingLado).map((inv: any) => inv.id);
          }
          // Lado padrão do produto só muda quando o item editado é o único fabricante e usa esse lado
          const productLado = currentProduct.manufacturers.length <= 1 && (currentProduct.lado ?? null) === editingLado
            ? ladoValue
            : currentProduct.lado ?? null;

          const { error } = await supabase
            .from("products")
            .update({
              internal_code: "",
              barcode: values.barcode,
              name: values.name,
              glass_type: values.glassType,
              feature: values.feature,
              lado: productLado,
              brand: fixBrand(values.brand),
              description: values.description ?? "",
              status: values.status,
              notes: values.notes ?? "",
            })
            .eq("id", currentProduct.id);
          if (error) { console.error("Supabase update error:", error); throw error; }

          // Atualiza fabricante: nome, custo, preço, fornecedor e data de compra
          if (activeMfId) {
            const { error: mfError } = await supabase
              .from("product_manufacturers")
              .update({
                manufacturer: values.manufacturer?.trim() || undefined,
                cost: Number(values.cost),
                price: Number(values.price),
                last_purchase_date: monthToDate(values.lastPurchaseDate),
                supplier: values.lastSupplier,
              })
              .eq("id", activeMfId);
            if (mfError) console.error("Erro ao atualizar fabricante:", mfError);
          }

          if (ladoInvIds.length > 0) {
            const { error: ladoErr } = await supabase
              .from("product_store_inventory")
              .update({ lado: ladoValue })
              .in("id", ladoInvIds);
            if (ladoErr) throw new Error(`Erro ao salvar o lado: ${ladoErr.message}`);
          }

          // Atualiza estoque da loja selecionada usando manufacturer_id + store_id + lado como filtro
          const storeId = selectedStoreId || dbStores[0]?.id;
          if (storeId && activeMfId && canWriteStore(authUser, storeId)) {
            // Tenta UPDATE filtrando pela condição especial correta; se não afetar nenhuma linha, faz INSERT
            let invUpQ = supabase
              .from("product_store_inventory")
              .update({ stock: Math.max(0, invQuantity), min_quantity: Math.max(0, invMinimum), location: invLocation })
              .eq("manufacturer_id", activeMfId)
              .eq("store_id", storeId);
            invUpQ = specialCond
              ? (invUpQ as any).eq("special_condition", specialCond)
              : (invUpQ as any).is("special_condition", null);
            // Sem este filtro a edição de um lado sobrescreve o saldo do outro
            invUpQ = ladoValue
              ? (invUpQ as any).eq("lado", ladoValue)
              : (invUpQ as any).is("lado", null);
            const { data: updated, error: upErr } = await (invUpQ as any).select("id");

            if (upErr) throw new Error(`Erro ao salvar estoque: ${upErr.message}`);

            if (!updated || updated.length === 0) {
              const insertRow: Record<string, any> = {
                manufacturer_id: activeMfId,
                store_id: storeId,
                stock: Math.max(0, invQuantity),
                min_quantity: Math.max(0, invMinimum),
                location: invLocation,
              };
              if (specialCond) insertRow.special_condition = specialCond;
              if (ladoValue) insertRow.lado = ladoValue;
              const { error: insErr } = await supabase
                .from("product_store_inventory")
                .insert(insertRow);
              if (insErr) throw new Error(`Erro ao criar estoque: ${insErr.message}`);
            }

            // Mínimo alterado: aplica o mesmo mínimo nos itens iguais (mesmo produto, tipo e
            // característica, qualquer fabricante) da mesma loja e mesma condição especial
            const prevMin = currentProduct.manufacturers.find((m) => m.id === activeMfId)
              ?.inventories.find((i) => i.storeId === storeId)?.minQuantity ?? 0;
            if (Math.max(0, invMinimum) !== prevMin) {
              const { error: syncErr } = await syncMinimumToSameItems(values, storeId, specialCond, Math.max(0, invMinimum));
              if (syncErr) throw new Error(`Mínimo salvo neste item, mas falhou nos itens iguais: ${syncErr}`);
            }
          }
          setEditingLado(ladoValue);
          setCurrentProduct((prev) => (prev ? { ...prev, lado: productLado } : prev));
        } else {
          const ladoValue = [values.ladoA && "A", values.ladoD && "D", values.ladoE && "E"].filter(Boolean).join("/") || null;
          const specialCond: string | null = values.isTypeB && values.isTypeR ? "BR" : values.isTypeB ? "B" : values.isTypeR ? "R" : null;

          // Um item só pode ter um cadastro: mesmo produto, característica, tipo, fabricante e lado
          const { data: sameName, error: dupErr } = await supabase
            .from("products")
            .select("name, feature, glass_type, lado, product_manufacturers(manufacturer, product_store_inventory(lado))")
            .ilike("name", values.name.trim().replace(/\s+/g, " ").replace(/[%_\\]/g, "\\$&") + "%");
          if (dupErr) throw dupErr;
          const existing = (sameName ?? []).find((p: any) =>
            normText(p.name) === normText(values.name)
            && normText(p.feature) === normText(values.feature)
            && normText(p.glass_type) === normText(values.glassType)
            && (p.product_manufacturers ?? []).some((m: any) => {
              if (normText(m.manufacturer) !== normText(values.manufacturer)) return false;
              const lados = new Set<string>([p.lado ?? "", ...(m.product_store_inventory ?? []).map((i: any) => i.lado ?? "")]);
              return lados.has(ladoValue ?? "");
            }));
          if (existing) {
            throw new Error(
              `Este item já está cadastrado (${normText(values.name)} · ${normText(values.feature)} · ${normText(values.glassType)} · ${normText(values.manufacturer)}${ladoValue ? ` · lado ${ladoValue}` : ""}). Para somar ao estoque use a tela de Entrada.`,
            );
          }

          const { data: inserted, error: insertError } = await supabase
            .from("products")
            .insert({
              internal_code: "",
              barcode: values.barcode,
              name: values.name,
              glass_type: values.glassType,
              feature: values.feature,
              lado: ladoValue,
              brand: fixBrand(values.brand),
              description: values.description ?? "",
              status: values.status,
              notes: values.notes ?? "",
            })
            .select("id")
            .single();
          if (insertError) { console.error("Supabase insert error:", insertError); throw insertError; }

          const productDbId = inserted.id;
          const activeStores = dbStores.length > 0 ? dbStores : stores;
          // Estoque inicial vai para a loja do usuário (administrador escolhe)
          const targetStoreId = ownStoreId ?? (newProductStoreId || activeStores[0]?.id);

          try {
            const { data: mf, error: mfError } = await supabase
              .from("product_manufacturers")
              .insert({
                product_id: productDbId,
                manufacturer: values.manufacturer,
                cost: Number(values.cost),
                price: Number(values.price),
                last_purchase_date: monthToDate(values.lastPurchaseDate),
                supplier: values.lastSupplier,
              })
              .select("id")
              .single();
            if (mfError) throw mfError;

            const inventoryRows = activeStores.map((store: any) => {
              const row: Record<string, any> = {
                manufacturer_id: mf.id,
                store_id: store.id,
                location: invLocation,
                stock: store.id === targetStoreId ? Math.max(0, invQuantity) : 0,
                min_quantity: Math.max(0, invMinimum),
              };
              if (specialCond) row.special_condition = specialCond;
              if (ladoValue) row.lado = ladoValue;
              return row;
            });
            const { error: invError } = await supabase
              .from("product_store_inventory")
              .insert(inventoryRows);
            if (invError) throw invError;
          } catch (innerErr) {
            await supabase.from("products").delete().eq("id", productDbId);
            throw innerErr;
          }

          // Veículos compatíveis informados no cadastro
          const compatErrors: string[] = [];
          for (const c of dedupeCompatibilities(compatibilities)) {
            const { data: vehicle, error: vErr } = await supabase
              .from("vehicles")
              .insert({ automaker: c.automaker, model: c.model, start_year: c.startYear, end_year: c.endYear, version: c.version })
              .select("id")
              .single();
            if (vErr) { compatErrors.push(`${c.automaker} ${c.model}: ${vErr.message}`); continue; }
            const { error: cErr } = await supabase
              .from("product_vehicle_compatibility")
              .insert({ product_id: productDbId, vehicle_id: vehicle.id });
            if (cErr) compatErrors.push(`${c.automaker} ${c.model}: ${cErr.message}`);
          }
          setCompatibilities([]);
          if (compatErrors.length > 0) {
            setSaveError(`Item salvo, mas alguns veículos compatíveis não foram gravados (${compatErrors.join("; ")}). Adicione-os editando o item.`);
          }

          // Log de auditoria — cadastro de produto
          await supabase.from("stock_movements").insert({
            type: "Cadastro",
            product_name: values.name,
            store_name: "",
            manufacturer: values.manufacturer,
            user_name: authUser?.name ?? "",
            quantity: 0,
            note: ladoValue ? `Novo produto cadastrado | Lado: ${ladoValue}` : "Novo produto cadastrado",
          }).then(({ error }) => { if (error) console.warn("audit log:", error.message); });

          // Estoque inicial do cadastro conta como entrada no dashboard
          const initialQty = Math.max(0, invQuantity);
          if (initialQty > 0) {
            const targetStore = activeStores.find((store: any) => store.id === targetStoreId);
            const { error: mvErr } = await supabase.from("stock_movements").insert({
              type: "Entrada",
              product_name: values.name,
              store_name: targetStore?.name ?? "",
              manufacturer: values.manufacturer,
              user_name: authUser?.name ?? "",
              quantity: initialQty,
              note: ladoValue ? `Estoque inicial (cadastro de produto) | Lado: ${ladoValue}` : "Estoque inicial (cadastro de produto)",
            });
            if (mvErr) console.error("Erro ao registrar movimentação de entrada:", mvErr.message);
          }

          // Monta dados da etiqueta para oferecer impressão
          const dateLabel = values.lastPurchaseDate
            ? new Date(values.lastPurchaseDate + "T00:00:00").toLocaleDateString("pt-BR", { month: "numeric", year: "numeric" })
            : "";
          setPendingLabelData({
            productCode: values.barcode || values.name,
            vehicleLabel: values.name,
            yearRange: "",
            feature: values.feature,
            glassType: values.glassType,
            lado: ladoValue,
            manufacturer: values.manufacturer,
            specialCondition: specialCond,
            supplier: values.lastSupplier,
            location: invLocation,
            purchaseSummary: values.cost && dateLabel ? `${values.cost} - ${dateLabel}` : "",
          });
          setShowLabelDialog(true);
        }
      } else {
        // Sem Supabase: salva só em memória (dados perdidos ao recarregar)
        if (isEditing) {
          const index = products.findIndex((p) => p.id === currentProduct.id);
          if (index !== -1) {
            products[index] = {
              ...products[index],
              barcode: values.barcode,
              name: values.name,
              glassType: values.glassType as Product["glassType"],
              feature: values.feature as Product["feature"],
              lado: [values.ladoA && "A", values.ladoD && "D", values.ladoE && "E"].filter(Boolean).join("/") || null,
              brand: fixBrand(values.brand),
              description: values.description,
              status: values.status,
              notes: values.notes ?? "",
            };
          }
        } else {
          const newId = `prd-${Date.now()}`;
          products.push({
            id: newId,
            supplierCode: "",
            barcode: values.barcode,
            name: values.name,
            glassType: values.glassType as Product["glassType"],
            feature: values.feature as Product["feature"],
            lado: [values.ladoA && "A", values.ladoD && "D", values.ladoE && "E"].filter(Boolean).join("/") || null,
            brand: fixBrand(values.brand),
            description: values.description,
            photos: [],
            status: values.status,
            notes: values.notes ?? "",
            manufacturers: [{
              id: `mf-${Date.now()}`,
              manufacturer: values.manufacturer,
              cost: Number(values.cost),
              price: Number(values.price),
              lastPurchaseDate: values.lastPurchaseDate,
              supplier: values.lastSupplier,
              inventories: stores.map((store, i) => ({
                id: `inv-${Date.now()}-${i}`,
                storeId: store.id,
                storeName: store.name,
                location: values.location,
                stock: i === 0 ? Number(values.quantity) : 0,
                minQuantity: Number(values.minimum),
              })),
            }],
            compatibilities: [],
          });
          form.reset(getEmptyFormValues());
          setInvLocation("");
          setInvQuantity(0);
          setInvMinimum(0);
          setPhotoUrls([]);
          window.scrollTo({ top: 0, behavior: "smooth" });
        }
      }

      // Log de auditoria — edição de produto com diff dos campos alterados
      if (isEditing && supabase) {
        const diff: string[] = [];
        const chk = (label: string, oldVal: any, newVal: any) => {
          const o = String(oldVal ?? "").trim();
          const n = String(newVal ?? "").trim();
          if (o !== n) diff.push(`${label}: "${o}" → "${n}"`);
        };
        chk("Nome", currentProduct.name, values.name);
        chk("Tipo", currentProduct.glassType, values.glassType);
        chk("Característica", currentProduct.feature, values.feature);
        chk("Lado", editingLado, [values.ladoA && "A", values.ladoD && "D", values.ladoE && "E"].filter(Boolean).join("/"));
        chk("Marca", currentProduct.brand, values.brand);
        chk("Status", currentProduct.status, values.status);
        chk("Descrição", currentProduct.description, values.description);
        chk("Fabricante", activeMf?.manufacturer, values.manufacturer);
        chk("Custo", activeMf?.cost, values.cost);
        chk("Preço", activeMf?.price, values.price);
        chk("Fornecedor", activeMf?.supplier, values.lastSupplier);
        const prevInv = activeMf?.inventories.find((i) => i.storeId === (selectedStoreId || dbStores[0]?.id));
        chk("Localização", prevInv?.location, invLocation);
        chk("Estoque", prevInv?.stock, invQuantity);
        chk("Mínimo", prevInv?.minQuantity, invMinimum);
        await supabase.from("stock_movements").insert({
          type: "Edição",
          product_name: values.name,
          store_name: "",
          manufacturer: values.manufacturer,
          user_name: authUser?.name ?? "",
          quantity: 0,
          note: diff.length > 0 ? diff.join(" | ") : "Sem alterações detectadas",
        }).then(({ error }) => { if (error) console.warn("audit log:", error.message); });
      }

      setSavedMessage(true);
      setTimeout(() => setSavedMessage(false), 3000);
    } catch (err: any) {
      setSaveError(err.message ?? "Erro ao salvar produto.");
    }
  }

  function closeLabelDialog() {
    setShowLabelDialog(false);
    setPendingLabelData(null);
    form.reset(getEmptyFormValues());
    setInvLocation("");
    setInvQuantity(0);
    setInvMinimum(0);
    setPhotoUrls([]);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }


  return (
    <>
    <div className="space-y-6">
      {/* Dados do Produto */}
      <SectionCard
        title={isEditing ? (viewOnly ? "Visualizar Produto" : "Editar Produto") : "Novo Produto"}
        description={viewOnly ? "Modo somente leitura — nenhuma alteração será salva." : ""}
        action={
          <div className="flex items-center gap-3">
            {viewOnly && (
              <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-500">
                Somente leitura
              </span>
            )}
            {savedMessage && (
              <span className="text-sm font-medium text-emerald-600">Salvo com sucesso!</span>
            )}
            {saveError && (
              <span className="text-sm font-medium text-rose-600">{saveError}</span>
            )}
            {!isReadOnly && (
              <Button size="lg" disabled={form.formState.isSubmitting || !!duplicateItem} onClick={form.handleSubmit(handleSaveOnce as any, handleValidationError as any)}>
                Salvar produto
              </Button>
            )}
          </div>
        }
      >
        <fieldset disabled={viewOnly} className="contents">
        <form className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {/* Nome em linha completa no topo */}
          <FormField label="Nome do produto" error={form.formState.errors.name?.message} className="md:col-span-2 xl:col-span-4">
            <Input {...form.register("name")} placeholder="Ex: Parabrisa Gol G5 2008/2011" />
          </FormField>

          {sameNameItems.length > 0 && (
            <div className={`md:col-span-2 xl:col-span-4 rounded-xl border px-4 py-3 text-sm ${duplicateItem ? "border-red-300 bg-red-50" : "border-amber-200 bg-amber-50"}`}>
              <p className={`font-semibold ${duplicateItem ? "text-red-700" : "text-amber-800"}`}>
                {duplicateItem
                  ? "Este item já está cadastrado. Não é possível cadastrar de novo — para somar ao estoque use a tela de Entrada."
                  : `Já existe${sameNameItems.length > 1 ? "m" : ""} ${sameNameItems.length} cadastro${sameNameItems.length > 1 ? "s" : ""} com este nome. Confira antes de continuar:`}
              </p>
              <ul className="mt-2 space-y-1">
                {sameNameItems.flatMap((it) => it.lados.map((lado) => ({ it, lado }))).map(({ it, lado }) => {
                  const isDup = duplicateItem?.mfId === it.mfId && lado === watchLado;
                  return (
                    <li key={`${it.mfId}-${lado}`} className={`flex flex-wrap items-center gap-x-3 gap-y-1 ${isDup ? "font-semibold text-red-700" : "text-slate-700"}`}>
                      <span>{[it.glassType, it.feature, it.manufacturer, lado && `lado ${lado}`].filter(Boolean).join(" · ")}</span>
                      <button type="button" onClick={() => openExisting(it, lado)} className="text-xs font-semibold text-primary underline-offset-2 hover:underline">
                        Abrir cadastro
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {similarItems.length > 0 && (
            <div className="md:col-span-2 xl:col-span-4 rounded-xl border border-border bg-slate-50 px-4 py-3 text-sm">
              <p className="font-semibold text-slate-700">
                Cadastros parecidos{similarItems.length === 30 ? " (primeiros 30 — continue digitando para filtrar)" : ""}:
              </p>
              <p className="mt-0.5 text-xs text-slate-500">Clique em um nome para usar. Se nenhum servir, continue o cadastro como item novo.</p>
              <ul className="mt-2 max-h-64 space-y-0.5 overflow-auto">
                {similarItems.map((name) => (
                  <li key={name}>
                    <button type="button" onClick={() => form.setValue("name", name, { shouldDirty: true })}
                      className="w-full rounded-lg px-2 py-1 text-left font-semibold text-slate-900 hover:bg-white hover:text-primary">
                      {name}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Linha de códigos */}
          {/* Código de barras é gerado automaticamente: fica oculto, mas continua sendo gravado */}
          <input type="hidden" {...form.register("barcode")} />
          <FormField label="Marca" error={form.formState.errors.brand?.message}>
            {(() => {
              const fold = (v: string) => v.normalize("NFD").replace(/[̀-ͯ]/g, "").toLocaleUpperCase("pt-BR").trim();
              const typed = fold(form.watch("brand") ?? "");
              const matches = typed ? brandsList.filter((b) => fold(b).includes(typed) && fold(b) !== typed) : brandsList;
              const brandReg = form.register("brand");
              const pick = (b: string) => { form.setValue("brand", b, { shouldDirty: true }); setBrandOpen(false); };
              return (
                <div className="relative">
                  <Input
                    {...brandReg}
                    autoComplete="off"
                    onFocus={() => { setBrandOpen(true); setBrandHighlight(0); }}
                    onBlur={(e) => { brandReg.onBlur(e); setTimeout(() => setBrandOpen(false), 150); }}
                    onChange={(e) => { brandReg.onChange(e); setBrandOpen(true); setBrandHighlight(0); }}
                    onKeyDown={(e) => {
                      if (!brandOpen || matches.length === 0) return;
                      if (e.key === "ArrowDown") { e.preventDefault(); setBrandHighlight((h) => Math.min(h + 1, matches.length - 1)); }
                      else if (e.key === "ArrowUp") { e.preventDefault(); setBrandHighlight((h) => Math.max(h - 1, 0)); }
                      else if (e.key === "Enter") { e.preventDefault(); pick(matches[brandHighlight] ?? matches[0]); }
                      else if (e.key === "Escape") setBrandOpen(false);
                    }}
                  />
                  {brandOpen && matches.length > 0 && (
                    <div className="absolute z-20 mt-1 max-h-60 w-full overflow-auto rounded-xl border border-border bg-white shadow-lg">
                      {matches.map((b, i) => (
                        <button key={b} type="button"
                          onMouseDown={(e) => { e.preventDefault(); pick(b); }}
                          onMouseEnter={() => setBrandHighlight(i)}
                          className={`w-full px-4 py-2 text-left text-sm text-slate-900 ${i === brandHighlight ? "bg-slate-100" : ""}`}>
                          {b}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}
          </FormField>

          {/* Linha de classificação */}
          <FormField label="Tipo do item" error={form.formState.errors.glassType?.message}>
            <ContextMenuDropdown
              value={form.watch("glassType")}
              options={glassTypes}
              onChange={(v) => form.setValue("glassType", v as any)}
              onOptionsChange={setGlassTypes}
            />
          </FormField>
          <FormField label="Característica" error={form.formState.errors.feature?.message}>
            <ContextMenuDropdown
              searchable
              value={form.watch("feature")}
              options={features}
              onChange={(v) => form.setValue("feature", v as any)}
              onOptionsChange={setFeatures}
            />
          </FormField>
          <FormField label="Fabricante" error={form.formState.errors.manufacturer?.message}>
            {isEditing && manufacturerId ? (
              <Input
                {...form.register("manufacturer")}
                placeholder="Nome do fabricante"
                title="Edite o nome do fabricante diretamente"
              />
            ) : (
              <ContextMenuDropdown
                searchable
                value={form.watch("manufacturer")}
                options={manufacturers}
                onChange={(v) => form.setValue("manufacturer", v)}
                onOptionsChange={setManufacturers}
              />
            )}
          </FormField>
          <FormField label="Condição especial">
            <div className="flex flex-row items-center justify-center gap-4 rounded-xl border border-border bg-white px-4 py-2 shadow-sm">
              <label className="flex cursor-pointer items-center gap-2">
                <input type="checkbox" {...form.register("isTypeB")} className="size-4 accent-primary" />
                <span className="text-sm font-semibold text-slate-700">B</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2">
                <input type="checkbox" {...form.register("isTypeR")} className="size-4 accent-primary" />
                <span className="text-sm font-semibold text-slate-700">R</span>
              </label>
            </div>
          </FormField>
          <FormField label="Lado">
            <div className="flex flex-row items-center justify-center gap-4 rounded-xl border border-border bg-white px-4 py-2 shadow-sm">
              <label className="flex cursor-pointer items-center gap-2">
                <input type="checkbox" {...form.register("ladoD")} className="size-4 accent-primary" />
                <span className="text-sm font-semibold text-slate-700">D</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2">
                <input type="checkbox" {...form.register("ladoE")} className="size-4 accent-primary" />
                <span className="text-sm font-semibold text-slate-700">E</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2">
                <input type="checkbox" {...form.register("ladoA")} className="size-4 accent-primary" />
                <span className="text-sm font-semibold text-slate-700">A</span>
              </label>
            </div>
          </FormField>
        </form>
        </fieldset>
      </SectionCard>

      {/* Item repetido: o restante do cadastro fica travado */}
      <fieldset disabled={!!duplicateItem} className={`contents ${duplicateItem ? "[&>*]:pointer-events-none [&>*]:opacity-50" : ""}`}>

      {/* Estoque */}
      <SectionCard
        title="Estoque"
        description=""
      >
        {isEditing && (
          <div className="mb-6 grid gap-4 md:grid-cols-2">
            {(dbStores.length > 0 ? dbStores : stores).map((store) => {
              // Exibe apenas o estoque do fabricante ativo para consistência com o formulário
              const inv = activeMf?.inventories.find((i) => i.storeId === store.id);
              const isSelected = selectedStoreId === store.id;
              const canEditStore = canWriteStore(authUser, store.id);

              return (
                <button
                  type="button"
                  key={store.id}
                  disabled={!canEditStore}
                  title={canEditStore ? undefined : "Somente consulta — estoque de outra loja"}
                  onClick={() => {
                    setSelectedStoreId(store.id);
                    setInvLocation(inv?.location ?? "");
                    setInvQuantity(Math.max(0, inv?.stock ?? 0));
                    setInvMinimum(Math.max(0, inv?.minQuantity ?? 0));
                  }}
                  className={`rounded-2xl border p-4 text-left transition-all ${
                    isSelected
                      ? "border-primary bg-primary/5 shadow-sm ring-2 ring-primary/20"
                      : "border-border bg-slate-50 hover:border-slate-300 hover:bg-white"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <p className={`font-semibold ${isSelected ? "text-primary" : "text-slate-900"}`}>
                      {store.name}
                    </p>
                    {isSelected && (
                      <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
                        Editando
                      </span>
                    )}
                    {!canEditStore && (
                      <span className="rounded-full bg-slate-200 px-2 py-0.5 text-xs font-medium text-slate-500">
                        Somente consulta
                      </span>
                    )}
                  </div>
                  <p className="mt-2 text-sm text-slate-600">Saldo atual: {inv?.stock ?? 0} un.</p>
                  <p className="text-sm text-slate-600">Mínimo sugerido: {inv?.minQuantity ?? 0} un.</p>
                  {isSelected ? (
                    <div className="mt-1 flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                      <span className="shrink-0 text-sm text-slate-600">Localização:</span>
                      <input
                        type="text"
                        value={invLocation}
                        onChange={(e) => setInvLocation(e.target.value)}
                        placeholder="—"
                        className="h-6 min-w-0 flex-1 rounded border border-primary/40 bg-white px-1.5 text-sm text-slate-900 outline-none focus:border-primary focus:ring-1 focus:ring-primary/30"
                        onClick={(e) => e.stopPropagation()}
                      />
                    </div>
                  ) : (
                    <p className="text-sm text-slate-600">
                      Localização: {inv?.location || "—"}
                    </p>
                  )}
                </button>
              );
            })}
          </div>
        )}

        <fieldset disabled={viewOnly} className="contents">
        {!isEditing && (dbStores.length > 0 ? dbStores : stores).length > 1 && (
          <div className="mb-4">
            <FormField label="Adicionar estoque em">
              <Select
                value={ownStoreId ?? newProductStoreId}
                onChange={(e) => setNewProductStoreId(e.target.value)}
                disabled={!isAdmin}
              >
                {(dbStores.length > 0 ? dbStores : stores).map((store: any) => (
                  <option key={store.id} value={store.id}>{store.name}</option>
                ))}
              </Select>
            </FormField>
          </div>
        )}
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <FormField label="Localização">
            <Input value={invLocation} onChange={(e) => setInvLocation(e.target.value)} />
          </FormField>
          <FormField label="Quantidade atual">
            <Input type="number" min={0} value={invQuantity} onChange={(e) => setInvQuantity(Math.max(0, Number(e.target.value)))} />
          </FormField>
          <FormField label="Quantidade mínima">
            <Input type="number" min={0} value={invMinimum} onChange={(e) => setInvMinimum(Math.max(0, Number(e.target.value)))} />
          </FormField>
          <FormField label="Status" error={form.formState.errors.status?.message}>
            <Select {...form.register("status")}>
              <option value="ativo">Ativo</option>
              <option value="inativo">Inativo</option>
            </Select>
          </FormField>
        </div>
        </fieldset>
      </SectionCard>

      {/* Preço */}
      <SectionCard
        title="Preço"
        description="Custos, preço de venda e histórico de compra."
      >
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {showCostPrice && (
            <FormField label="Preço de custo" error={form.formState.errors.cost?.message}>
              <Input type="number" step="0.01" {...form.register("cost")} />
            </FormField>
          )}
          <FormField label="Preço de venda" error={form.formState.errors.price?.message}>
            <Input type="number" step="0.01" {...form.register("price")} />
          </FormField>
          <FormField label="Última compra (mês/ano)" error={form.formState.errors.lastPurchaseDate?.message}>
            <Input
              type="text"
              placeholder="MM/AA"
              maxLength={5}
              value={(() => {
                const v = form.watch("lastPurchaseDate") ?? "";
                const m = /^(\d{4})-(\d{2})/.exec(v);
                return m ? `${m[2]}/${m[1].slice(2)}` : v;
              })()}
              onChange={(e) => {
                const digits = e.target.value.replace(/\D/g, "").slice(0, 4);
                if (digits.length === 4) {
                  form.setValue("lastPurchaseDate", `20${digits.slice(2)}-${digits.slice(0, 2)}`, { shouldValidate: true });
                } else if (digits.length <= 2) {
                  form.setValue("lastPurchaseDate", digits, { shouldValidate: false });
                } else {
                  form.setValue("lastPurchaseDate", `${digits.slice(0, 2)}/${digits.slice(2)}`, { shouldValidate: false });
                }
              }}
            />
          </FormField>
          <FormField label="Fornecedor" error={form.formState.errors.lastSupplier?.message}>
            <ContextMenuDropdown
              value={form.watch("lastSupplier")}
              options={suppliersList}
              onChange={(v) => form.setValue("lastSupplier", v)}
              onOptionsChange={setSuppliersList}
              placeholder="Selecione o fornecedor"
            />
          </FormField>
        </div>
      </SectionCard>

          {/* Veículos Compatíveis (cadastro novo e edição) */}
          <SectionCard
            title="Veículos Compatíveis"
            description={isEditing
              ? "Lista de modelos e versões que utilizam este produto."
              : "Lista de modelos e versões que utilizam este produto. Os veículos são gravados ao salvar o item."}
          >
            <div className="space-y-3">
              {vehicleError && (
                <div className="flex items-start justify-between gap-2 rounded-2xl bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">
                  <span>{vehicleError}</span>
                  <button type="button" onClick={() => setVehicleError(null)} className="shrink-0">
                    <X className="size-4" />
                  </button>
                </div>
              )}
              {compatibilities.map((item) =>
                editingVehicleId === item.id ? (
                  <div key={item.id} className="rounded-2xl border border-primary/20 bg-primary/5 p-4 space-y-3">
                    <p className="font-semibold text-slate-800">Editar veículo compatível</p>
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      <FormField label="Fabricante">
                        <div className="relative">
                          <Input
                            value={editVehicleForm.automaker}
                            onChange={(e) => { setEditVehicleForm((f) => ({ ...f, automaker: e.target.value })); setEditAutomakerDropdownOpen(true); }}
                            onFocus={() => setEditAutomakerDropdownOpen(true)}
                            onBlur={() => setTimeout(() => setEditAutomakerDropdownOpen(false), 150)}
                            placeholder="Ex: Chevrolet"
                          />
                          {editAutomakerDropdownOpen && knownAutomakers.filter((a) => !editVehicleForm.automaker || a.toLowerCase().includes(editVehicleForm.automaker.toLowerCase())).length > 0 && (
                            <ul className="absolute z-50 mt-1 max-h-48 w-full overflow-y-auto rounded-xl border border-border bg-white shadow-lg">
                              {knownAutomakers
                                .filter((a) => !editVehicleForm.automaker || a.toLowerCase().includes(editVehicleForm.automaker.toLowerCase()))
                                .map((a) => (
                                  <li
                                    key={a}
                                    className="cursor-pointer px-3 py-2 text-sm hover:bg-slate-50"
                                    onMouseDown={() => { setEditVehicleForm((f) => ({ ...f, automaker: a })); setEditAutomakerDropdownOpen(false); }}
                                  >
                                    {a}
                                  </li>
                                ))}
                            </ul>
                          )}
                        </div>
                      </FormField>
                      <FormField label="Modelo">
                        <Input
                          value={editVehicleForm.model}
                          onChange={(e) => setEditVehicleForm((f) => ({ ...f, model: e.target.value }))}
                          placeholder="Ex: Celta"
                        />
                      </FormField>
                      <FormField label="Ano inicial">
                        <Input
                          type="number"
                          value={editVehicleForm.startYear}
                          onChange={(e) => setEditVehicleForm((f) => ({ ...f, startYear: e.target.value }))}
                        />
                      </FormField>
                      <FormField label="Ano final">
                        <Input
                          type="number"
                          value={editVehicleForm.endYear}
                          onChange={(e) => setEditVehicleForm((f) => ({ ...f, endYear: e.target.value }))}
                        />
                      </FormField>
                    </div>
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        onClick={handleSaveVehicle}
                        disabled={savingVehicle || !editVehicleForm.automaker.trim() || !editVehicleForm.model.trim()}
                      >
                        {savingVehicle ? "Salvando..." : "Salvar"}
                      </Button>
                      <Button type="button" variant="outline" onClick={() => setEditingVehicleId(null)}>
                        Cancelar
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div key={item.id} className="flex items-start justify-between gap-3 rounded-2xl border border-border bg-slate-50 p-4">
                    <div>
                      <p className="font-semibold text-slate-900">
                        {item.automaker} {item.model} {item.generation}
                      </p>
                      <p className="text-sm text-slate-600">
                        {item.startYear} a {item.endYear}{item.version ? ` • ${item.version}` : ""}
                      </p>
                      {item.note ? <p className="mt-1 text-sm text-slate-500">{item.note}</p> : null}
                    </div>
                    {!isReadOnly && (
                      <div className="flex shrink-0 gap-1">
                        <button
                          type="button"
                          onClick={() => startEditVehicle(item)}
                          className="rounded-lg p-1 text-slate-400 hover:bg-blue-50 hover:text-blue-500"
                          title="Editar"
                        >
                          <Pencil className="size-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteVehicle(item.id)}
                          className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-500"
                          title="Remover"
                        >
                          <X className="size-4" />
                        </button>
                      </div>
                    )}
                  </div>
                )
              )}

              {showAddVehicle && (
                <div className="rounded-2xl border border-primary/20 bg-primary/5 p-4 space-y-3">
                  <p className="font-semibold text-slate-800">Novo veículo compatível</p>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    <FormField label="Fabricante">
                      <div className="relative">
                        <Input
                          value={vehicleForm.automaker}
                          onChange={(e) => { setVehicleForm((f) => ({ ...f, automaker: e.target.value })); setAutomakerDropdownOpen(true); }}
                          onFocus={() => setAutomakerDropdownOpen(true)}
                          onBlur={() => setTimeout(() => setAutomakerDropdownOpen(false), 150)}
                          placeholder="Ex: Chevrolet"
                        />
                        {automakerDropdownOpen && knownAutomakers.filter((a) => !vehicleForm.automaker || a.toLowerCase().includes(vehicleForm.automaker.toLowerCase())).length > 0 && (
                          <ul className="absolute z-50 mt-1 max-h-48 w-full overflow-y-auto rounded-xl border border-border bg-white shadow-lg">
                            {knownAutomakers
                              .filter((a) => !vehicleForm.automaker || a.toLowerCase().includes(vehicleForm.automaker.toLowerCase()))
                              .map((a) => (
                                <li
                                  key={a}
                                  className="cursor-pointer px-3 py-2 text-sm hover:bg-slate-50"
                                  onMouseDown={() => { setVehicleForm((f) => ({ ...f, automaker: a })); setAutomakerDropdownOpen(false); }}
                                >
                                  {a}
                                </li>
                              ))}
                          </ul>
                        )}
                      </div>
                    </FormField>
                    <FormField label="Modelo">
                      <Input
                        value={vehicleForm.model}
                        onChange={(e) => setVehicleForm((f) => ({ ...f, model: e.target.value }))}
                        placeholder="Ex: Celta"
                      />
                    </FormField>
                    <FormField label="Ano inicial">
                      <Input
                        type="number"
                        value={vehicleForm.startYear}
                        onChange={(e) => setVehicleForm((f) => ({ ...f, startYear: e.target.value }))}
                      />
                    </FormField>
                    <FormField label="Ano final">
                      <Input
                        type="number"
                        value={vehicleForm.endYear}
                        onChange={(e) => setVehicleForm((f) => ({ ...f, endYear: e.target.value }))}
                      />
                    </FormField>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      onClick={handleAddVehicle}
                      disabled={addingVehicle || !vehicleForm.automaker.trim() || !vehicleForm.model.trim()}
                    >
                      {addingVehicle ? "Salvando..." : "Salvar"}
                    </Button>
                    <Button type="button" variant="outline" onClick={() => setShowAddVehicle(false)}>
                      Cancelar
                    </Button>
                  </div>
                </div>
              )}

              {!isReadOnly && !showAddVehicle && (
                <Button type="button" variant="outline" onClick={() => setShowAddVehicle(true)}>
                  Adicionar compatibilidade
                </Button>
              )}
            </div>
          </SectionCard>

      {/* Seções apenas para produtos existentes */}
      {isEditing && (
        <>
          {/* Histórico de Compras */}
          <SectionCard
            title="Histórico de Compras"
            description="Registro por fabricante com quantidades, custo e preço de venda."
          >
            <div className="space-y-3">
              {currentProduct.manufacturers.map((item) => (
                <div key={item.id} className="grid gap-3 rounded-2xl border border-border bg-white p-4 md:grid-cols-5">
                  <p className="font-semibold text-slate-900">{item.manufacturer}</p>
                  <p className="text-slate-600">
                    {item.inventories.reduce((sum, inventory) => sum + inventory.stock, 0)} un.
                  </p>
                  {showCostPrice ? <p className="text-slate-600">{formatCurrency(item.cost)}</p> : <span />}
                  <p className="text-slate-600">{formatCurrency(item.price)}</p>
                  <p className="text-slate-600">{formatMonthYear(item.lastPurchaseDate)}</p>
                </div>
              ))}
            </div>
          </SectionCard>

          {/* Fotos e Observações */}
          <div className="grid gap-6 xl:grid-cols-2">
            <SectionCard
              title="Fotos"
              description="Imagens do produto para referência visual."
            >
              <div className="grid gap-4 md:grid-cols-2">
                {photoUrls.map((url) => (
                  <div key={url} className="group relative overflow-hidden rounded-2xl border border-border">
                    <img src={url} alt="Foto do produto" className="h-40 w-full object-contain bg-slate-100" />
                    <button
                      type="button"
                      onClick={() => handleDeletePhoto(url)}
                      className="absolute right-2 top-2 hidden size-7 items-center justify-center rounded-full bg-rose-500 text-white group-hover:flex"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                ))}
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={handlePhotoUpload}
                />
                {!isReadOnly && (
                  <button
                    type="button"
                    onClick={() => photoInputRef.current?.click()}
                    disabled={uploadingPhoto}
                    className="flex h-full min-h-40 flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border text-sm text-slate-500 transition hover:bg-slate-50 disabled:opacity-50"
                  >
                    <ImagePlus className="size-6 text-slate-400" />
                    {uploadingPhoto ? "Enviando..." : "Adicionar foto"}
                  </button>
                )}
              </div>
            </SectionCard>

            <SectionCard
              title="Observações"
              description="Anotações e informações adicionais sobre o produto."
            >
              <FormField label="Observações">
                <Textarea {...form.register("notes")} className="min-h-40" />
              </FormField>
            </SectionCard>
          </div>
        </>
      )}

      {/* Observações para novo produto */}
      {!isEditing && (
        <div className="rounded-2xl border border-border bg-white p-6 shadow-sm">
          <FormField label="Observações">
            <Textarea {...form.register("notes")} className="min-h-40" />
          </FormField>
        </div>
      )}

      </fieldset>

      {/* Mensagem de erro visível */}
      {saveError && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-5 py-4">
          <p className="text-sm font-semibold text-rose-700">Erro ao salvar</p>
          <p className="mt-1 text-sm text-rose-600">{saveError}</p>
          <button
            type="button"
            onClick={() => setSaveError(null)}
            className="mt-2 text-xs text-rose-400 underline hover:text-rose-600"
          >
            Fechar
          </button>
        </div>
      )}

      {/* Botão de salvar no final da página */}
      <div className="rounded-2xl border border-border bg-white p-6 shadow-sm">
        <div className="flex flex-col items-center gap-3 sm:flex-row sm:justify-between">
          <div>
            {savedMessage && (
              <span className="text-sm font-medium text-emerald-600">✓ Salvo com sucesso!</span>
            )}
          </div>
          <Button
            size="lg"
            className="w-full sm:w-auto"
            disabled={form.formState.isSubmitting || !!duplicateItem}
            onClick={form.handleSubmit(handleSaveOnce as any, handleValidationError as any)}
          >
            {isEditing ? "Salvar alterações" : "Salvar item no estoque"}
          </Button>
        </div>
      </div>

    </div>

      {/* Dialog pós-cadastro: imprimir etiqueta */}
      <Dialog open={showLabelDialog} onOpenChange={(open) => { if (!open) closeLabelDialog(); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Item cadastrado!</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-slate-500">Deseja imprimir a etiqueta agora?</p>
          {pendingLabelData && (
            <div className="flex justify-center py-2">
              <LabelCard label={pendingLabelData} onPrint={closeLabelDialog} />
            </div>
          )}
          <Button variant="outline" className="w-full" onClick={closeLabelDialog}>
            Fechar sem imprimir
          </Button>
        </DialogContent>
      </Dialog>

    </>
  );
}
