import { redirect } from "next/navigation";
import { requireAdminPage } from "@/app/admin/guard";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** Marketplace settings now lives on Payment settings → Deal rules. Old links land there. */
export default async function AdminMarketplaceSettingsPage({ searchParams }: Props) {
  await requireAdminPage("marketplace");
  const params = await searchParams;
  const keep = new URLSearchParams({ section: "deal-rules" });
  for (const key of ["code", "mktSaved", "mktError"]) {
    const value = params[key];
    if (typeof value === "string" && value) keep.set(key, value);
  }
  redirect(`/admin/payment-settings?${keep.toString()}`);
}
