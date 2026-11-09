/* Curated smartphone catalogue — India market.
   Stable specifications only (brand, model, display, RAM, storage, camera,
   battery, processor). Price is time-sensitive and stored separately with
   an observedAt timestamp; never presented as current without it.
   Null price means "Price not verified" — never fabricated.
*/

import type { CuratedProduct, BudgetTier, Priority, PriceSnapshot } from "@/lib/products/curated-types";
import type { ProductSpec } from "@/lib/products/schema";

const NOW = new Date().toISOString();

/** Build a PriceSnapshot for a curated (non-live) price observation. */
function curatedPrice(price: string | null, source: string, observedAt = NOW): PriceSnapshot {
  return {
    price,
    veracity: price ? "unverified" : "unavailable",
    source,
    observedAt,
    sourceType: "curated",
  };
}

/** Build a CuratedProduct with stable specs + curated price. */
function makeProduct(
  id: string,
  brand: string,
  model: string,
  tier: BudgetTier,
  specs: ProductSpec[],
  strengths: Priority[],
  curatedSource: string,
  price: string | null,
): CuratedProduct {
  return {
    id,
    brand,
    model,
    category: "smartphone",
    budgetTier: tier,
    specs,
    strengths,
    curatedSource,
    price: curatedPrice(price, curatedSource),
  };
}

export const SMARTPHONE_CATALOGUE: CuratedProduct[] = [
  // ── Under ₹10K ──
  makeProduct(
    "redmi-13c-128gb-4gb",
    "Xiaomi",
    "Redmi 13C 128GB 4GB",
    "under-10k",
    [
      { key: "Display", value: "6.74\" HD+" },
      { key: "RAM", value: "4 GB" },
      { key: "Storage", value: "128 GB" },
      { key: "Processor", value: "MediaTek Helio G85" },
      { key: "Rear Camera", value: "50 MP + 0.08 MP depth" },
      { key: "Front Camera", value: "5 MP" },
      { key: "Battery", value: "5000 mAh" },
      { key: "OS", value: "Android 13" },
    ],
    ["value", "battery"],
    "Manufacturer page / retailer listing",
    "₹9,245",
  ),
  makeProduct(
    "realme-c61-128gb-4gb",
    "realme",
    "realme C61 128GB 4GB",
    "under-10k",
    [
      { key: "Display", value: "6.74\" HD+" },
      { key: "RAM", value: "4 GB" },
      { key: "Storage", value: "128 GB" },
      { key: "Processor", value: "Unisoc T612" },
      { key: "Rear Camera", value: "8 MP" },
      { key: "Front Camera", value: "5 MP" },
      { key: "Battery", value: "5000 mAh" },
      { key: "OS", value: "Android 14" },
    ],
    ["value", "battery"],
    "Manufacturer page / retailer listing",
    "₹8,999",
  ),
  makeProduct(
    "samsung-galaxy-m14-128gb-4gb",
    "Samsung",
    "Galaxy M14 5G 128GB 4GB",
    "under-10k",
    [
      { key: "Display", value: "6.5\" FHD+ 90Hz" },
      { key: "RAM", value: "4 GB" },
      { key: "Storage", value: "128 GB" },
      { key: "Processor", value: "Exynos 1330" },
      { key: "Rear Camera", value: "50 MP + 2 MP macro + 2 MP depth" },
      { key: "Front Camera", value: "13 MP" },
      { key: "Battery", value: "6000 mAh" },
      { key: "OS", value: "Android 13" },
    ],
    ["battery", "value"],
    "Manufacturer page / retailer listing",
    "₹9,490",
  ),
  makeProduct(
    "nokia-c32-64gb-3gb",
    "Nokia",
    "C32 64GB 3GB",
    "under-10k",
    [
      { key: "Display", value: "6.5\" HD+" },
      { key: "RAM", value: "3 GB" },
      { key: "Storage", value: "64 GB" },
      { key: "Processor", value: "Unisoc SC9863A" },
      { key: "Rear Camera", value: "8 MP" },
      { key: "Front Camera", value: "5 MP" },
      { key: "Battery", value: "5000 mAh" },
      { key: "OS", value: "Android 12 (Go)" },
    ],
    ["value"],
    "Manufacturer page / retailer listing",
    "₹7,499",
  ),

  // ── Under ₹15K ──
  makeProduct(
    "redmi-14c-128gb-4gb",
    "Xiaomi",
    "Redmi 14C 128GB 4GB",
    "under-15k",
    [
      { key: "Display", value: "6.71\" HD+ 90Hz" },
      { key: "RAM", value: "4 GB" },
      { key: "Storage", value: "128 GB" },
      { key: "Processor", value: "MediaTek Helio G85" },
      { key: "Rear Camera", value: "50 MP + 2 MP macro" },
      { key: "Front Camera", value: "5 MP" },
      { key: "Battery", value: "5000 mAh" },
      { key: "OS", value: "Android 14" },
    ],
    ["value"],
    "Manufacturer page / retailer listing",
    "₹9,999",
  ),
  makeProduct(
    "realme-c65-128gb-6gb",
    "realme",
    "C65 4G 128GB 6GB",
    "under-15k",
    [
      { key: "Display", value: "6.67\" HD+ 90Hz" },
      { key: "RAM", value: "6 GB" },
      { key: "Storage", value: "128 GB" },
      { key: "Processor", value: "MediaTek Helio G85" },
      { key: "Rear Camera", value: "13 MP + 2 MP depth" },
      { key: "Front Camera", value: "8 MP" },
      { key: "Battery", value: "5000 mAh" },
      { key: "OS", value: "Android 14" },
    ],
    ["value", "camera"],
    "Manufacturer page / retailer listing",
    "₹10,999",
  ),
  makeProduct(
    "samsung-galaxy-f14-128gb-4gb",
    "Samsung",
    "Galaxy F14 5G 128GB 4GB",
    "under-15k",
    [
      { key: "Display", value: "6.6\" FHD+ 90Hz" },
      { key: "RAM", value: "4 GB" },
      { key: "Storage", value: "128 GB" },
      { key: "Processor", value: "Exynos 1330" },
      { key: "Rear Camera", value: "50 MP + 2 MP macro" },
      { key: "Front Camera", value: "13 MP" },
      { key: "Battery", value: "6000 mAh" },
      { key: "OS", value: "Android 13" },
    ],
    ["battery"],
    "Manufacturer page / retailer listing",
    "₹11,990",
  ),
  makeProduct(
    "moto-e14-128gb-4gb",
    "Motorola",
    "moto e14 128GB 4GB",
    "under-15k",
    [
      { key: "Display", value: "6.56\" HD+ 90Hz" },
      { key: "RAM", value: "4 GB" },
      { key: "Storage", value: "128 GB" },
      { key: "Processor", value: "Unisoc T606" },
      { key: "Rear Camera", value: "13 MP" },
      { key: "Front Camera", value: "5 MP" },
      { key: "Battery", value: "5000 mAh" },
      { key: "OS", value: "Android 14 (Go)" },
    ],
    ["value"],
    "Manufacturer page / retailer listing",
    "₹9,499",
  ),

  // ── Under ₹20K ──
  makeProduct(
    "moto-g45-128gb-8gb",
    "Motorola",
    "moto g45 5G 128GB 8GB",
    "under-20k",
    [
      { key: "Display", value: "6.5\" HD+ 120Hz" },
      { key: "RAM", value: "8 GB" },
      { key: "Storage", value: "128 GB" },
      { key: "Processor", value: "Snapdragon 6s Gen 1" },
      { key: "Rear Camera", value: "50 MP + 2 MP macro" },
      { key: "Front Camera", value: "16 MP" },
      { key: "Battery", value: "5000 mAh" },
      { key: "OS", value: "Android 14" },
    ],
    ["performance", "gaming", "value"],
    "Manufacturer page / retailer listing",
    "₹12,999",
  ),
  makeProduct(
    "samsung-galaxy-m15-128gb-4gb",
    "Samsung",
    "Galaxy M15 5G 128GB 4GB",
    "under-20k",
    [
      { key: "Display", value: "6.5\" FHD+ AMOLED 90Hz" },
      { key: "RAM", value: "4 GB" },
      { key: "Storage", value: "128 GB" },
      { key: "Processor", value: "MediaTek Dimensity 6100+" },
      { key: "Rear Camera", value: "50 MP + 5 MP ultra-wide + 2 MP macro" },
      { key: "Front Camera", value: "13 MP" },
      { key: "Battery", value: "6000 mAh" },
      { key: "OS", value: "Android 14" },
    ],
    ["camera", "battery"],
    "Manufacturer page / retailer listing",
    "₹14,499",
  ),
  makeProduct(
    "realme-narzo-60x-128gb-6gb",
    "realme",
    "Narzo 60x 5G 128GB 6GB",
    "under-20k",
    [
      { key: "Display", value: "6.56\" HD+ 90Hz" },
      { key: "RAM", value: "6 GB" },
      { key: "Storage", value: "128 GB" },
      { key: "Processor", value: "MediaTek Dimensity 6100+" },
      { key: "Rear Camera", value: "50 MP + 2 MP depth" },
      { key: "Front Camera", value: "8 MP" },
      { key: "Battery", value: "5000 mAh" },
      { key: "OS", value: "Android 13" },
    ],
    ["camera", "value"],
    "Manufacturer page / retailer listing",
    "₹12,999",
  ),

  // ── Under ₹30K ──
  makeProduct(
    "samsung-galaxy-a25-128gb-6gb",
    "Samsung",
    "Galaxy A25 5G 128GB 6GB",
    "under-30k",
    [
      { key: "Display", value: "6.5\" Super AMOLED 120Hz" },
      { key: "RAM", value: "6 GB" },
      { key: "Storage", value: "128 GB" },
      { key: "Processor", value: "Exynos 1280" },
      { key: "Rear Camera", value: "50 MP OIS + 8 MP ultra-wide + 2 MP macro" },
      { key: "Front Camera", value: "13 MP" },
      { key: "Battery", value: "5000 mAh" },
      { key: "OS", value: "Android 14" },
    ],
    ["camera", "performance"],
    "Manufacturer page / retailer listing",
    "₹19,499",
  ),
  makeProduct(
    "oneplus-nord-ce3-128gb-8gb",
    "OnePlus",
    "Nord CE 3 Lite 128GB 8GB",
    "under-30k",
    [
      { key: "Display", value: "6.72\" FHD+ LCD 120Hz" },
      { key: "RAM", value: "8 GB" },
      { key: "Storage", value: "128 GB" },
      { key: "Processor", value: "Snapdragon 695" },
      { key: "Rear Camera", value: "108 MP + 2 MP macro + 2 MP depth" },
      { key: "Front Camera", value: "16 MP" },
      { key: "Battery", value: "5000 mAh" },
      { key: "OS", value: "Android 13" },
    ],
    ["camera", "performance"],
    "Manufacturer page / retailer listing",
    "₹19,999",
  ),
  makeProduct(
    "nothing-phone-2a-128gb-8gb",
    "Nothing",
    "Phone (2a) 128GB 8GB",
    "under-30k",
    [
      { key: "Display", value: "6.7\" FHD+ AMOLED 120Hz" },
      { key: "RAM", value: "8 GB" },
      { key: "Storage", value: "128 GB" },
      { key: "Processor", value: "MediaTek Dimensity 7200 Pro" },
      { key: "Rear Camera", value: "50 MP OIS + 50 MP ultra-wide" },
      { key: "Front Camera", value: "32 MP" },
      { key: "Battery", value: "5000 mAh" },
      { key: "OS", value: "Android 13" },
    ],
    ["camera", "performance", "value"],
    "Manufacturer page / retailer listing",
    "₹23,999",
  ),

  // ── Under ₹50K ──
  makeProduct(
    "samsung-galaxy-a35-128gb-8gb",
    "Samsung",
    "Galaxy A35 5G 128GB 8GB",
    "under-50k",
    [
      { key: "Display", value: "6.6\" Super AMOLED 120Hz" },
      { key: "RAM", value: "8 GB" },
      { key: "Storage", value: "128 GB" },
      { key: "Processor", value: "Exynos 1380" },
      { key: "Rear Camera", value: "50 MP OIS + 8 MP ultra-wide + 5 MP macro" },
      { key: "Front Camera", value: "13 MP" },
      { key: "Battery", value: "5000 mAh" },
      { key: "OS", value: "Android 14" },
    ],
    ["camera", "performance"],
    "Manufacturer page / retailer listing",
    "₹28,999",
  ),
  makeProduct(
    "nothing-phone-2a-plus-256gb-8gb",
    "Nothing",
    "Phone (2a) Plus 256GB 8GB",
    "under-50k",
    [
      { key: "Display", value: "6.7\" FHD+ AMOLED 120Hz" },
      { key: "RAM", value: "8 GB" },
      { key: "Storage", value: "256 GB" },
      { key: "Processor", value: "MediaTek Dimensity 7350 Pro" },
      { key: "Rear Camera", value: "50 MP OIS + 50 MP ultra-wide" },
      { key: "Front Camera", value: "32 MP" },
      { key: "Battery", value: "5000 mAh" },
      { key: "OS", value: "Android 14" },
    ],
    ["camera", "performance", "value"],
    "Manufacturer page / retailer listing",
    "₹29,999",
  ),
  makeProduct(
    "iphone-se-2022-64gb",
    "Apple",
    "iPhone SE (2022) 64GB",
    "under-50k",
    [
      { key: "Display", value: "4.7\" Retina HD" },
      { key: "RAM", value: "4 GB" },
      { key: "Storage", value: "64 GB" },
      { key: "Processor", value: "Apple A15 Bionic" },
      { key: "Rear Camera", value: "12 MP" },
      { key: "Front Camera", value: "7 MP" },
      { key: "Battery", value: "2018 mAh" },
      { key: "OS", value: "iOS 16" },
    ],
    ["performance"],
    "Manufacturer page / retailer listing",
    "₹27,999",
  ),

  // ── Above ₹50K ──
  makeProduct(
    "nothing-phone-3a-256gb-8gb",
    "Nothing",
    "Phone (3a) 256GB 8GB",
    "above-50k",
    [
      { key: "Display", value: "6.8\" FHD+ AMOLED 120Hz" },
      { key: "RAM", value: "8 GB" },
      { key: "Storage", value: "256 GB" },
      { key: "Processor", value: "Snapdragon 7s Gen 3" },
      { key: "Rear Camera", value: "50 MP OIS + 50 MP ultra-wide" },
      { key: "Front Camera", value: "32 MP" },
      { key: "Battery", value: "5000 mAh" },
      { key: "OS", value: "Android 14" },
    ],
    ["camera", "performance"],
    "Manufacturer page / retailer listing",
    "₹52,999",
  ),
  makeProduct(
    "samsung-galaxy-a55-128gb-8gb",
    "Samsung",
    "Galaxy A55 5G 128GB 8GB",
    "above-50k",
    [
      { key: "Display", value: "6.6\" Super AMOLED 120Hz" },
      { key: "RAM", value: "8 GB" },
      { key: "Storage", value: "128 GB" },
      { key: "Processor", value: "Exynos 1480" },
      { key: "Rear Camera", value: "50 MP OIS + 12 MP ultra-wide + 5 MP macro" },
      { key: "Front Camera", value: "32 MP" },
      { key: "Battery", value: "5000 mAh" },
      { key: "OS", value: "Android 14" },
    ],
    ["camera", "performance"],
    "Manufacturer page / retailer listing",
    "₹44,999",
  ),
];

/** Look up a curated product by ID. */
export function findCuratedProduct(id: string): CuratedProduct | undefined {
  return SMARTPHONE_CATALOGUE.find((p) => p.id === id);
}

/** List all catalogue IDs for diagnostics. */
export function listCatalogueIds(): string[] {
  return SMARTPHONE_CATALOGUE.map((p) => p.id);
}

/** Filter catalogue to smartphones within a budget tier. */
export function catalogueByTier(tier: BudgetTier): CuratedProduct[] {
  return SMARTPHONE_CATALOGUE.filter((p) => p.budgetTier === tier);
}

/** Filter catalogue to products strong in a given priority. */
export function catalogueByPriority(priority: Priority): CuratedProduct[] {
  return SMARTPHONE_CATALOGUE.filter((p) => p.strengths.includes(priority));
}
