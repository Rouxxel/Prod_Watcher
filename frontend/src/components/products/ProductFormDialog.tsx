import { baseQuantity, formatQuantity, pieceUnits } from "./stock-quantity";
import { useI18n } from "@/hooks/use-i18n";
import { useCurrencies, useSettingsContext } from "@/hooks/use-settings";
import { useRef, useState } from "react";
import { Plus, Upload, X } from "lucide-react";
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { Product, ProductInput, ProductUnits, Warehouse } from "@/types";
import { ProductImageCarousel } from "./ProductImageCarousel";
import { useBusinessMode } from "@/hooks/use-business-mode";
import { useCurrentUser } from "@/hooks/use-current-user";
import {
  buildProductImagePath,
  isProductImageUploadEnabled,
  uploadProductImage,
} from "@/lib/storage";
import { notify } from "@/lib/notify";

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
  sku: "",
  category: "",
  price: 0,
  stock: 0,
  warehouseId: "",
  lowStockThreshold: 5,
  images: [],
};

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
  const [units, setUnits] = useState<ProductUnits>(initial?.units ?? pieceUnits);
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
  const warehouseId = form.warehouseId || warehouses[0]?.id || "";
  const [imageUrl, setImageUrl] = useState("");
  const [uploadingImage, setUploadingImage] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadEnabled = isProductImageUploadEnabled();
  const { isSingleLocation } = useBusinessMode();
  const { user } = useCurrentUser();

  const set = <K extends keyof ProductInput>(key: K, value: ProductInput[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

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
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{initial ? t("stock.products.edit") : t("stock.products.add")}</DialogTitle>
        </DialogHeader>
        <form
          className="relative z-[1] space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (minorUnits === undefined || invalidUnits) return;
            onSubmit({
              ...form,
              units: { ...units, unitsPerCase: perCase },
              price: Number(price),
              warehouseId,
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
                value={form.sku}
                onChange={(e) => set("sku", e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="category">{t("stock.category")}</Label>
              <Input
                id="category"
                value={form.category}
                onChange={(e) => set("category", e.target.value)}
                required
              />
            </div>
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
            {(["baseBarcode", "caseBarcode"] as const).map((key) => (
              <div key={key}>
                <Label htmlFor={key}>{t(`stock.units.${key}`)}</Label>
                <Input
                  id={key}
                  maxLength={128}
                  pattern="[!-~]+"
                  value={units[key] ?? ""}
                  onChange={(e) => setUnits({ ...units, [key]: e.target.value || null })}
                />
              </div>
            ))}
            {invalidUnits && (
              <p role="alert" className="text-sm text-destructive sm:col-span-2">
                {t("stock.units.invalidPackage")}
              </p>
            )}
          </fieldset>
          <div className="space-y-1.5">
            <Label htmlFor="price-currency">{t("money.currency")}</Label>
            <select
              id="price-currency"
              className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={form.priceCurrency}
              onChange={(e) => {
                set("priceCurrency", e.target.value);
                setPrice("");
              }}
            >
              {(registry.data ?? [{ code: form.priceCurrency }]).map(({ code }) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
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
                value={form.stock}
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
              disabled={pending || uploadingImage || minorUnits === undefined || invalidUnits}
            >
              {initial ? t("stock.save") : t("stock.products.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
