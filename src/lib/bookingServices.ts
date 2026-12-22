import { queryFirestoreCollectionByStoreId } from "@/lib/firebase";
import type { Product } from "@/lib/crm";

export const BOOKING_BRANCHES = [
  { name: "Glittering Med Spa Main", storeId: "37mJqg20MjOriggaIaOOuahDsgj1" },
  { name: "Glittering Spa Annex", storeId: "2EeDEIDS1FO814KVfaaUVdv66bM2" },
  { name: "Glittering Spa Spintex", storeId: "kT9QTWUkACMby6OwI2RO1bxG0WL2" },
] as const;

export async function getBookingServices(storeId: string, displayOnly = false): Promise<Product[]> {
  if (!BOOKING_BRANCHES.some(branch => branch.storeId === storeId)) {
    throw new Error("Choose a valid booking branch.");
  }

  const matches = (item: Product) =>
    item?.storeId === storeId && String(item.itemType).trim().toLowerCase() === "service";

  // Preserve the original per-store Firestore read. An empty result is valid.
  try {
    const items = await queryFirestoreCollectionByStoreId<Product>("products", storeId);
    return items.filter(matches);
  } catch (error) {
    const status = error instanceof Error ? error.message.match(/: (\d{3})$/)?.[1] : undefined;
    console.warn("Booking catalogue Firestore read failed", { storeId, status });
  }

  // A published listing is suitable for display only. Checkout rechecks the source price.
  if (displayOnly) {
    try {
      const listings = await queryFirestoreCollectionByStoreId<Product & { sourceProductId?: string }>("publicServices", storeId);
      const services = listings.filter(matches).map(item => ({
        ...item, id: item.sourceProductId?.trim() || item.id,
      }));
      if (services.length) return services;
    } catch {
      console.warn("Published services unavailable", { storeId });
    }
  }

  const key = (process.env.SEDIFEX_BOOKING_API_KEY || process.env.SEDIFEX_CHECKOUT_API_KEY ||
    process.env.SEDIFEX_INTEGRATION_API_KEY)?.trim();
  const base = process.env.SEDIFEX_INTEGRATION_BASE_URL || process.env.SEDIFEX_INTEGRATION_API_BASE_URL ||
    "https://us-central1-sedifex-web.cloudfunctions.net";
  const unavailable = "Unable to load services for this branch. Please try again.";
  if (!key) throw new Error(unavailable);
  try {
    const url = new URL(base.replace(/\/$/, "") + "/v1IntegrationProducts");
    url.searchParams.set("storeId", storeId);
    const response = await fetch(url, {
      cache: "no-store",
      redirect: "error",
      headers: {
        "x-api-key": key,
        "X-Sedifex-Contract-Version": process.env.SEDIFEX_CONTRACT_VERSION ?? "2026-04-13",
      },
    });
    if (!response.ok) {
      console.error("Sedifex service lookup failed", { storeId, status: response.status });
      throw new Error(unavailable);
    }
    const result = await response.json();
    if (result?.ok !== true || result.storeId !== storeId || !Array.isArray(result.publicServices)) {
      throw new Error(unavailable);
    }
    return result.publicServices.filter(matches);
  } catch {
    throw new Error(unavailable);
  }
}
