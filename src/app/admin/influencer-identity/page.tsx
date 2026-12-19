import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

/** Identity labels now live on Taxonomy & search. */
export default function AdminInfluencerIdentityPage() {
  redirect("/admin/taxonomy?tab=identity");
}
