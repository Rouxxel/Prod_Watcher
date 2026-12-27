import { baseQuantity, formatQuantity, pieceUnits } from "./stock-quantity";
import { useI18n } from "@/hooks/use-i18n";
import { useCurrencies, useSettingsContext } from "@/hooks/use-settings";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Camera, Check, ChevronDown, Plus, Upload, X } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type {
  Product,
  ProductInput,
  ProductTax,
  ProductUnits,
  SupplierPartInput,
  Warehouse,
} from "@/types";
import { isAdminRole } from "@/lib/role-access";
import { currencySearchFilter } from "@/lib/country-currencies";
import { taxScheduleQuery } from "@/services/settings.service";
import { ProductImageCarousel } from "./ProductImageCarousel";
import { useBusinessMode } from "@/hooks/use-business-mode";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useBarcodeCamera } from "./use-barcode-camera";
import { useProductCategories, useProductDetails } from "@/hooks/queries";
import {
  buildProductImagePath,
  isProductImageUploadEnabled,
  uploadProductImage,
} from "@/lib/storage";
import { notify } from "@/lib/notify";

const barcodeFields = ["baseBarcode", "caseBarcode"] as const;
const barcodeMaxLength = 128;

const uploadErrors = new Map<
  string,
  "stock.photos.invalidType" | "stock.photos.tooLarge" | "stock.photos.signIn"
>([
  ["Use JPEG, PNG, WebP, or GIF images only.", "stock.photos.invalidType"],
  ["Image must be 5 MB or smaller.", "stock.photos.tooLarge"],
  ["You must be logged in to upload images.", "stock.photos.signIn"],
] as const);

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initial?: Product | null;
  warehouses: Warehouse[];
  onSubmit: (input: ProductInput) => void;
  pending?: boolean;
}

const empty: ProductInput = {
  name: "",
  category: "",
  price: 0,
  stock: 0,
  warehouseId: "",
  lowStockThreshold: 5,
  images: [],
};

const skuMaxLength = 64;
const categoryMaxLength = 128;
const supplierPartMaxLength = 128;

type SupplierRow = SupplierPartInput & { key: string };

function cleanCategory(value: string): string {
  return value.replace(/\p{White_Space}+/gu, " ").trim();
}

function suggestedSku(name: string, category: string): string {
  if (!name.trim()) return "";
  const part = (text: string) =>
    text
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .replace(/[^a-zA-Z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .toUpperCase();
  const prefix = part(category).slice(0, 20).replace(/-$/, "");
  return [prefix, part(name) || "ITEM"]
    .filter(Boolean)
    .join("-")
    .slice(0, skuMaxLength)
    .replace(/-$/, "");
}

export function ProductFormDialog({
  open,
  onOpenChange,
  initial,
  warehouses,
  onSubmit,
  pending,
}: Props) {
  const { t, language } = useI18n();
  const { baseCurrency } = useSettingsContext();
  const registry = useCurrencies();
  const categoryQuery = useProductCategories(open);
  const details = useProductDetails(open ? initial?.id : undefined);
  const supplierFieldsId = useId();
  const nextSupplierKey = useRef(0);
  const [supplierDraft, setSupplierDraft] = useState<SupplierRow[]>();
  const savedReferences = details.data?.supplierReferences ?? [];
  const supplierRows =
    supplierDraft ??
    savedReferences.map(({ supplierName, partNumber }, index) => ({
      key: `saved-${index}`,
      supplierName,
      partNumber,
    }));
  const supplierChanged =
    supplierDraft !== undefined &&
    (supplierDraft.length !== savedReferences.length ||
      supplierDraft.some(
        ({ supplierName, partNumber }, index) =>
          supplierName !== savedReferences[index].supplierName ||
          partNumber !== savedReferences[index].partNumber,
      ));
  const invalidSupplierReferences = supplierRows.some(
    ({ supplierName, partNumber }) => !supplierName.trim() || !partNumber.trim(),
  );
  const [form, setForm] = useState<ProductInput>(() =>
    initial
      ? {
          name: initial.name,
          sku: initial.sku,
          category: initial.category,
          stock: initial.stock,
          warehouseId: initial.warehouseId ?? "",
          lowStockThreshold: initial.lowStockThreshold,
          price: initial.price,
          images: [...initial.images],
          priceCurrency: initial.priceCurrency ?? "USD",
        }
      : { ...empty, priceCurrency: baseCurrency },
  );
  const categoryListId = useId();
  const categoryInput = useRef<HTMLInputElement>(null);
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [filterCategories, setFilterCategories] = useState(false);
  const [activeCategory, setActiveCategory] = useState<string | null>(null);
  const categories = categoryQuery.data ?? [];
  const categoryLabel = cleanCategory(form.category);
  const categoryKey = categoryLabel.toLowerCase();
  const canonicalCategory = categories.find((label) => label.toLowerCase() === categoryKey);
  const category = canonicalCategory ?? categoryLabel;
  const matches = filterCategories
    ? categories.filter((label) => label.toLowerCase().includes(categoryKey))
    : categories;
  const offerNewCategory = !!categoryLabel && filterCategories && !matches.length;
  const options = offerNewCategory ? [...matches, categoryLabel] : matches;
  const activeCategoryIndex = activeCategory === null ? -1 : options.indexOf(activeCategory);
  const activeCategoryId =
    categoryOpen && activeCategoryIndex >= 0
      ? `${categoryListId}-${activeCategoryIndex}`
      : undefined;
  useEffect(() => {
    if (activeCategoryId) {
      document.getElementById(activeCategoryId)?.scrollIntoView({ block: "nearest" });
    }
  }, [activeCategoryId]);
  const [units, setUnits] = useState<ProductUnits>(initial?.units ?? pieceUnits);
  const [barcodeTarget, setBarcodeTarget] = useState<(typeof barcodeFields)[number]>();
  const [invalidScan, setInvalidScan] = useState(false);
  const {
    preview,
    scanning,
    requestingCamera,
    cameraError,
    setCameraError,
    startCamera,
    stopCamera,
  } = useBarcodeCamera();

  function scanBarcode(key: (typeof barcodeFields)[number]) {
    if (scanning) stopCamera();
    if (scanning && barcodeTarget === key) return;
    setBarcodeTarget(key);
    setInvalidScan(false);
    void startCamera((rawValue) => {
      if (rawValue.length > barcodeMaxLength || /[^!-~]/.test(rawValue)) {
        setInvalidScan(true);
        return;
      }
      setUnits((current) => ({ ...current, [key]: rawValue }));
    });
  }
  const automaticSku = !initial && form.sku === undefined;
  const [conversion, setConversion] = useState(() =>
    initial?.units?.unitsPerCase ? formatQuantity(initial.units.unitsPerCase, language) : "",
  );
  const perCase = conversion === "" ? null : baseQuantity(conversion, units, "BASE", language);
  const invalidUnits =
    (!!conversion && (!perCase || perCase >= 1_000_000_000)) ||
    (!!units.caseBarcode && !perCase) ||
    (!!units.baseBarcode && units.baseBarcode === units.caseBarcode);
  const [price, setPrice] = useState(initial ? String(initial.price) : "0");
  const minorUnits = registry.data?.find((c) => c.code === form.priceCurrency)?.minorUnits;
  const [currencyOpen, setCurrencyOpen] = useState(false);
  const [currencyQuery, setCurrencyQuery] = useState("");
  const currencyInput = useRef<HTMLInputElement>(null);
  const currencyNames = useMemo(
    () => new Intl.DisplayNames(language, { type: "currency" }),
    [language],
  );
  const { codes: currencyCodes, filter: filterCurrencies } = useMemo(() => {
    const codes = [...new Set(registry.data?.map(({ code }) => code))];
    return { codes, filter: currencySearchFilter(codes) };
  }, [registry.data]);
  const warehouseId = form.warehouseId || warehouses[0]?.id || "";
  const stock = initial?.stockByWarehouse
    ? (initial.stockByWarehouse[warehouseId] ?? 0)
    : warehouseId === initial?.warehouseId
      ? initial.stock
      : 0;
  const [imageUrl, setImageUrl] = useState("");
  const [uploadingImage, setUploadingImage] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadEnabled = isProductImageUploadEnabled();
  const { isSingleLocation } = useBusinessMode();
  const { user } = useCurrentUser();
  const canEditTax = !!user && isAdminRole(user.role);
  const taxSchedule = useQuery({ ...taxScheduleQuery, enabled: open && canEditTax });
  const [taxCategory, setTaxCategory] = useState(initial?.tax?.categoryCode ?? "");
  const [priceConvention, setPriceConvention] = useState<ProductTax["priceConvention"]>(
    initial?.tax?.priceConvention ?? "GROSS",
  );
  const taxCategories = [
    ...new Set([
      ...(initial?.tax ? [initial.tax.categoryCode] : []),
      ...(taxSchedule.data?.map(({ categoryCode }) => categoryCode) ?? []),
    ]),
  ].sort();
  const taxChanged =
    canEditTax &&
    taxCategory &&
    (taxCategory !== initial?.tax?.categoryCode || priceConvention !== initial.tax.priceConvention);

  const set = <K extends keyof ProductInput>(key: K, value: ProductInput[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const closeCategories = () => {
    setCategoryOpen(false);
    setActiveCategory(null);
  };

  const selectCategory = (value: string) => {
    set("category", value);
    setFilterCategories(false);
    closeCategories();
  };

  const addImage = () => {
    const url = imageUrl.trim();
    if (!url) return;
    set("images", [...form.images, url]);
    setImageUrl("");
  };

  const removeImage = (idx: number) =>
    set(
      "images",
      form.images.filter((_, i) => i !== idx),
    );

  const handleFileUpload = async (file: File) => {
    if (!user?.ecosystemId) {
      notify.error(t("stock.photos.uploadFailed"), t("stock.photos.noWorkspace"));
      return;
    }

    setUploadingImage(true);
    try {
      const path = buildProductImagePath(file, {
        ecosystemId: user.ecosystemId,
        productId: initial?.id,
        sku: form.sku || undefined,
      });
      const url = await uploadProductImage(file, path);
      set("images", [...form.images, url]);
      notify.success(t("stock.photos.uploaded"));
    } catch (err) {
      notify.error(
        t("stock.photos.uploadFailed"),
        t(uploadErrors.get(err instanceof Error ? err.message : "") ?? "stock.photos.uploadError"),
      );
    } finally {
      setUploadingImage(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-lg"
        onEscapeKeyDown={(event) => {
          if (categoryOpen) {
            event.preventDefault();
            closeCategories();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{initial ? t("stock.products.edit") : t("stock.products.add")}</DialogTitle>
        </DialogHeader>
        <form
          className="relative z-[1] space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (
              scanning ||
              !category ||
              minorUnits === undefined ||
              invalidUnits ||
              invalidSupplierReferences
            ) {
              return;
            }
            onSubmit({
              ...form,
              category,
              sku: form.sku === initial?.sku ? undefined : form.sku,
              units: { ...units, unitsPerCase: perCase },
              price: Number(price),
              warehouseId,
              ...(supplierChanged
                ? {
                    supplierReferences: supplierRows.map(({ supplierName, partNumber }) => ({
                      supplierName,
                      partNumber,
                    })),
                  }
                : {}),
              ...(taxChanged ? { tax: { categoryCode: taxCategory, priceConvention } } : {}),
            });
          }}
        >
          <div className="space-y-2 pb-6">
            <Label>{t("stock.photos")}</Label>
            <ProductImageCarousel
              images={form.images}
              alt={form.name || t("stock.product")}
              aspect="aspect-[4/3]"
              className="w-full"
            />
            {uploadEnabled && (
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleFileUpload(file);
                }}
              />
            )}
            <div className="flex w-full flex-nowrap items-center gap-2">
              <Input
                placeholder={t("stock.photos.paste")}
                value={imageUrl}
                onChange={(e) => setImageUrl(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addImage();
                  }
                }}
                className="min-w-0 flex-1"
              />
              <Button type="button" variant="secondary" className="shrink-0" onClick={addImage}>
                <Plus className="mr-1 h-4 w-4" /> {t("stock.photos.addUrl")}
              </Button>
              {uploadEnabled && (
                <Button
                  type="button"
                  variant="outline"
                  className="min-w-0"
                  disabled={uploadingImage || pending}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload className="mr-1 h-4 w-4" />
                  {uploadingImage ? t("stock.photos.uploading") : t("stock.photos.upload")}
                </Button>
              )}
            </div>
            {!uploadEnabled && (
              <p className="text-xs text-muted-foreground">{t("stock.photos.config")}</p>
            )}
            {form.images.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {form.images.map((src, idx) => (
                  <div
                    key={idx}
                    className="relative h-12 w-12 overflow-hidden rounded-md border border-border"
                  >
                    <img src={src} alt="" className="h-full w-full object-cover" />
                    <button
                      type="button"
                      onClick={() => removeImage(idx)}
                      aria-label={t("stock.photos.remove")}
                      className="absolute right-0 top-0 grid h-4 w-4 place-items-center rounded-bl-md bg-background/80 text-foreground hover:bg-destructive hover:text-destructive-foreground"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="name">{t("stock.name")}</Label>
            <Input
              id="name"
              value={form.name}
              onChange={(e) => set("name", e.target.value)}
              required
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="sku">{t("stock.sku")}</Label>
              <Input
                id="sku"
                value={automaticSku ? suggestedSku(form.name, category) : (form.sku ?? "")}
                onChange={(e) => {
                  const value = e.target.value;
                  set("sku", initial || value.trim() ? value : undefined);
                }}
                maxLength={skuMaxLength}
                required={!!initial}
                aria-describedby={initial ? undefined : "product-sku-hint"}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="category">{t("stock.category")}</Label>
              <div className="relative">
                <Input
                  ref={categoryInput}
                  id="category"
                  role="combobox"
                  aria-autocomplete="list"
                  aria-expanded={categoryOpen}
                  aria-controls={categoryOpen ? categoryListId : undefined}
                  aria-activedescendant={activeCategoryId}
                  className="pr-9"
                  autoComplete="off"
                  maxLength={categoryMaxLength}
                  value={form.category}
                  onFocus={() => setCategoryOpen(true)}
                  onBlur={closeCategories}
                  onChange={(event) => {
                    set("category", event.target.value);
                    setFilterCategories(true);
                    setActiveCategory(null);
                    setCategoryOpen(true);
                  }}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing) return;
                    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                      event.preventDefault();
                      setCategoryOpen(true);
                      const index =
                        event.key === "ArrowDown"
                          ? Math.min(activeCategoryIndex + 1, options.length - 1)
                          : activeCategoryIndex < 0
                            ? options.length - 1
                            : Math.max(0, activeCategoryIndex - 1);
                      setActiveCategory(options[index] ?? null);
                    }
                    if (event.key === "Enter" && categoryOpen) {
                      event.preventDefault();
                      if (activeCategoryIndex >= 0) selectCategory(options[activeCategoryIndex]);
                      else if (category) selectCategory(category);
                    }
                  }}
                  required
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  tabIndex={-1}
                  aria-label={t("stock.products.showCategories")}
                  className="absolute inset-y-0 right-0"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    if (categoryOpen) {
                      closeCategories();
                    } else {
                      categoryInput.current?.focus();
                      setFilterCategories(false);
                      setCategoryOpen(true);
                    }
                  }}
                >
                  <ChevronDown aria-hidden="true" className="text-muted-foreground" />
                </Button>
                {categoryOpen && (
                  <div className="absolute inset-x-0 top-full z-30 mt-1 overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-md">
                    <ul
                      id={categoryListId}
                      role="listbox"
                      aria-label={t("stock.category")}
                      className="max-h-48 overflow-y-auto"
                    >
                      {options.map((label, index) => (
                        <li
                          key={label}
                          id={`${categoryListId}-${index}`}
                          role="option"
                          aria-selected={index === activeCategoryIndex}
                          className="cursor-pointer px-3 py-2 text-sm wrap-break-word hover:bg-accent hover:text-accent-foreground aria-selected:bg-accent aria-selected:text-accent-foreground"
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => selectCategory(label)}
                        >
                          {offerNewCategory && index === matches.length
                            ? t("stock.products.useNewCategory", { category: label })
                            : label}
                        </li>
                      ))}
                    </ul>
                    {categoryQuery.isError && (
                      <p role="status" className="px-3 py-2 text-sm">
                        {t("stock.products.categoriesUnavailable")}
                      </p>
                    )}
                    {!options.length && !categoryQuery.isError && (
                      <p role="status" className="px-3 py-2 text-sm">
                        {t(
                          categoryQuery.isPending
                            ? "stock.products.categoriesLoading"
                            : "stock.products.noCategories",
                        )}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>
            {!initial && (
              <p id="product-sku-hint" className="col-span-2 text-xs text-muted-foreground">
                {t(automaticSku ? "stock.products.skuAutomatic" : "stock.products.skuManual")}
              </p>
            )}
          </div>
          <fieldset className="grid gap-3 sm:grid-cols-2">
            <legend className="mb-2 text-sm font-medium">{t("stock.units.title")}</legend>
            <div>
              <Label htmlFor="base-unit">{t("stock.units.base")}</Label>
              <select
                id="base-unit"
                disabled={!!initial}
                value={units.baseUnit}
                className="h-9 w-full rounded-md border border-input bg-background px-2"
                onChange={(e) => {
                  const baseUnit = e.target.value as ProductUnits["baseUnit"];
                  setUnits({ ...units, baseUnit, quantityPrecision: baseUnit === "PIECE" ? 0 : 3 });
                }}
              >
                {(["PIECE", "KG", "L"] as const).map((u) => (
                  <option key={u} value={u}>
                    {t(`stock.units.${u}`)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label htmlFor="quantity-precision">{t("stock.units.precision")}</Label>
              <select
                id="quantity-precision"
                disabled={units.baseUnit === "PIECE"}
                value={units.quantityPrecision}
                className="h-9 w-full rounded-md border border-input bg-background px-2"
                onChange={(e) => setUnits({ ...units, quantityPrecision: Number(e.target.value) })}
              >
                {[0, 1, 2, 3].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label htmlFor="case-size">{t("stock.units.caseSize")}</Label>
              <Input
                id="case-size"
                inputMode="decimal"
                value={conversion}
                onChange={(e) => setConversion(e.target.value)}
              />
            </div>
            {barcodeFields.map((key) => {
              const active = scanning && barcodeTarget === key;
              const cameraLabel = t(
                active
                  ? "stock.units.cameraCancel"
                  : key === "baseBarcode"
                    ? "stock.units.cameraUnit"
                    : "stock.units.cameraCase",
              );
              return (
                <div key={key}>
                  <Label htmlFor={key}>{t(`stock.units.${key}`)}</Label>
                  <div className="flex gap-2">
                    <Input
                      id={key}
                      maxLength={barcodeMaxLength}
                      pattern="[!-~]+"
                      value={units[key] ?? ""}
                      onChange={(e) => {
                        if (scanning) stopCamera();
                        setCameraError(null);
                        setInvalidScan(false);
                        setUnits({ ...units, [key]: e.target.value || null });
                      }}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      aria-label={cameraLabel}
                      title={cameraLabel}
                      disabled={requestingCamera && !active}
                      onClick={() => scanBarcode(key)}
                    >
                      {active ? <X aria-hidden="true" /> : <Camera aria-hidden="true" />}
                    </Button>
                  </div>
                </div>
              );
            })}
            <div hidden={!scanning} className="space-y-1.5 sm:col-span-2">
              {scanning && (
                <p role="status" className="text-sm text-muted-foreground">
                  {t("stock.units.cameraHint")}
                </p>
              )}
              <video
                ref={preview}
                muted
                playsInline
                className="max-h-40 w-full rounded-md bg-muted object-contain"
              />
            </div>
            {(cameraError || invalidScan) && (
              <p role="alert" className="text-sm text-destructive sm:col-span-2">
                {t(
                  cameraError === "stock.units.cameraUnavailable"
                    ? "stock.units.cameraCatalogUnavailable"
                    : (cameraError ?? "stock.units.cameraInvalidCode"),
                )}
              </p>
            )}
            {invalidUnits && (
              <p role="alert" className="text-sm text-destructive sm:col-span-2">
                {t("stock.units.invalidPackage")}
              </p>
            )}
          </fieldset>
          <fieldset className="space-y-3">
            <legend className="mb-2 text-sm font-medium">{t("stock.supplierParts.title")}</legend>
            {initial && !details.data ? (
              details.isError || details.data === null ? (
                <div className="flex flex-wrap items-center gap-2">
                  <p role="status" className="text-sm text-muted-foreground">
                    {t("stock.supplierParts.unavailable")}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => details.refetch()}
                  >
                    {t("stock.catalog.retry")}
                  </Button>
                </div>
              ) : (
                <p role="status" className="text-sm text-muted-foreground">
                  {t("stock.supplierParts.loading")}
                </p>
              )
            ) : (
              <>
                {supplierRows.map((row, index) => {
                  const rowId = `${supplierFieldsId}-${row.key}`;
                  return (
                    <div key={row.key} className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_auto]">
                      {(["supplierName", "partNumber"] as const).map((field) => (
                        <div key={field} className="space-y-1">
                          <Label htmlFor={`${rowId}-${field}`}>
                            {t(`stock.supplierParts.${field}`)}
                          </Label>
                          <Input
                            id={`${rowId}-${field}`}
                            value={row[field]}
                            required
                            maxLength={supplierPartMaxLength}
                            autoComplete="off"
                            onChange={(event) =>
                              setSupplierDraft(
                                supplierRows.map((current) =>
                                  current.key === row.key
                                    ? { ...current, [field]: event.target.value }
                                    : current,
                                ),
                              )
                            }
                          />
                        </div>
                      ))}
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={t("stock.supplierParts.remove", { row: index + 1 })}
                        onClick={() =>
                          setSupplierDraft(
                            supplierRows.filter((current) => current.key !== row.key),
                          )
                        }
                      >
                        <X aria-hidden="true" />
                      </Button>
                    </div>
                  );
                })}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setSupplierDraft([
                      ...supplierRows,
                      { key: `new-${nextSupplierKey.current++}`, supplierName: "", partNumber: "" },
                    ])
                  }
                >
                  <Plus aria-hidden="true" /> {t("stock.supplierParts.add")}
                </Button>
              </>
            )}
          </fieldset>
          <div className="space-y-1.5">
            <Label htmlFor="price-currency">{t("money.currency")}</Label>
            <Popover
              open={currencyOpen}
              onOpenChange={(open) => {
                setCurrencyOpen(open);
                if (!open) setCurrencyQuery("");
              }}
            >
              <PopoverTrigger asChild>
                <Button
                  id="price-currency"
                  type="button"
                  variant="outline"
                  className="w-full justify-between gap-2"
                  disabled={!currencyCodes.length}
                >
                  <span className="truncate">
                    {form.priceCurrency} · {currencyNames.of(form.priceCurrency ?? "USD")}
                  </span>
                  <ChevronDown aria-hidden="true" className="text-muted-foreground" />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-(--radix-popover-trigger-width) p-0">
                <Command label={t("money.searchCurrency")} filter={filterCurrencies}>
                  <div className="relative [&_[cmdk-input-wrapper]]:pr-12">
                    <CommandInput
                      ref={currencyInput}
                      placeholder={t("money.searchCurrency")}
                      value={currencyQuery}
                      onValueChange={setCurrencyQuery}
                    />
                    {currencyQuery && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="absolute top-0.5 right-1"
                        aria-label={t("money.clearCurrencySearch")}
                        onKeyDown={(event) => event.stopPropagation()}
                        onClick={() => {
                          setCurrencyQuery("");
                          currencyInput.current?.focus();
                        }}
                      >
                        <X aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                  <CommandList
                    label={t("money.currency")}
                    className="max-h-[min(16rem,calc(var(--radix-popover-content-available-height)-3rem))]"
                  >
                    <CommandEmpty>
                      <span role="status">{t("regional.noCurrencies")}</span>
                    </CommandEmpty>
                    {currencyCodes.map((code) => (
                      <CommandItem
                        key={code}
                        value={code}
                        onSelect={() => {
                          if (code !== form.priceCurrency) {
                            set("priceCurrency", code);
                            setPrice("");
                          }
                          setCurrencyQuery("");
                          setCurrencyOpen(false);
                        }}
                      >
                        <span className="font-mono">{code}</span>
                        {currencyNames.of(code)}
                        {code === form.priceCurrency && (
                          <Check aria-hidden="true" className="ml-auto" />
                        )}
                      </CommandItem>
                    ))}
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
            {registry.isError && (
              <p role="alert" className="text-sm text-destructive">
                {t("money.currencyUnavailable")}
              </p>
            )}
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="price">{t("stock.price")}</Label>
              <Input
                id="price"
                type="number"
                required
                min="0"
                step={minorUnits === undefined ? "any" : 1 / 10 ** minorUnits}
                value={price}
                onChange={(e) => setPrice(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="stock">{t("stock.stock")}</Label>
              <Input
                id="stock"
                type="number"
                value={stock}
                disabled
                readOnly
                className="bg-muted/50"
              />
              <p className="text-xs text-muted-foreground">{t("stock.products.stockHint")}</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="low">{t("stock.level.threshold")}</Label>
              <Input
                id="low"
                type="number"
                value={form.lowStockThreshold}
                onChange={(e) => set("lowStockThreshold", parseInt(e.target.value, 10) || 0)}
              />
            </div>
          </div>
          <fieldset className="grid gap-3 sm:grid-cols-2" disabled={!canEditTax || pending}>
            <legend className="mb-2 text-sm font-medium">{t("stock.pricing.title")}</legend>
            <div className="space-y-1.5">
              <Label htmlFor="tax-category">{t("stock.pricing.category")}</Label>
              <select
                id="tax-category"
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={taxCategory}
                onChange={(e) => setTaxCategory(e.target.value)}
                disabled={!taxSchedule.isSuccess}
              >
                <option value="" disabled={!!initial?.tax}>
                  {t("stock.pricing.unclassified")}
                </option>
                {taxCategories.map((category) => (
                  <option key={category} value={category}>
                    {category}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="price-convention">{t("stock.pricing.convention")}</Label>
              <select
                id="price-convention"
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={taxCategory ? priceConvention : ""}
                onChange={(e) => setPriceConvention(e.target.value === "NET" ? "NET" : "GROSS")}
                disabled={!taxCategory}
              >
                <option value="" disabled>
                  {t("stock.pricing.chooseCategory")}
                </option>
                <option value="GROSS">{t("stock.pricing.gross")}</option>
                <option value="NET">{t("stock.pricing.net")}</option>
              </select>
            </div>
            {!canEditTax && (
              <p className="text-xs text-muted-foreground sm:col-span-2">
                {t("management.adminRequired")}
              </p>
            )}
            {canEditTax && taxSchedule.isError && (
              <Button
                type="button"
                variant="link"
                className="h-auto justify-start p-0 sm:col-span-2"
                onClick={() => taxSchedule.refetch()}
              >
                {t("management.taxSchedule.retry")}
              </Button>
            )}
            {canEditTax && taxSchedule.isSuccess && !taxCategories.length && (
              <p className="text-xs text-muted-foreground sm:col-span-2">
                {t("stock.pricing.noCategories")}
              </p>
            )}
          </fieldset>
          {!isSingleLocation && (
            <div className="space-y-1.5">
              <Label>{t("stock.warehouse")}</Label>
              <Select value={warehouseId} onValueChange={(v) => set("warehouseId", v)}>
                <SelectTrigger aria-label={t("stock.warehouse")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {warehouses.map((w) => (
                    <SelectItem key={w.id} value={w.id}>
                      {w.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <DialogFooter className="pt-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t("stock.cancel")}
            </Button>
            <Button
              type="submit"
              disabled={
                pending ||
                uploadingImage ||
                scanning ||
                !category ||
                minorUnits === undefined ||
                invalidUnits ||
                invalidSupplierReferences
              }
            >
              {initial ? t("stock.save") : t("stock.products.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
