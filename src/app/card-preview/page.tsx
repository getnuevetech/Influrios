import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { TemporaryCard } from "@/components/marketing/temporary-card";
import { publicCardState } from "@/lib/marketing/store";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Influrios Card",
  robots: { index: false, follow: false },
};

/** A temporary Card made on /get-your-card. Shared as inflr.me/{name}. */
export default async function CardPreviewPage({ searchParams }: { searchParams: Promise<{ name?: string | string[] }> }) {
  const raw = (await searchParams).name;
  const name = (Array.isArray(raw) ? raw[0] : raw) ?? "";
  const state = await publicCardState(name);
  if (state.state === "moved") redirect(`/c/${encodeURIComponent(state.slug)}`);
  if (state.state === "missing") notFound();
  const { primaryShortHost } = await import("@/lib/short-link");
  const shortHost = await primaryShortHost().catch(() => "inflr.me");
  if (state.state === "unavailable") {
    return (
      <section className="mx-auto max-w-xl px-4 py-20 text-center sm:px-6">
        <h1 className="font-display text-3xl font-bold text-indigo">Card unavailable</h1>
        <p className="mt-3 text-muted">This Influrios Card is not available right now.</p>
        <Link href="/get-your-card" className="btn-primary mt-6 inline-flex">Get your own Card</Link>
      </section>
    );
  }
  return (
    <section className="mx-auto flex max-w-xl flex-col items-center gap-6 px-4 py-14 sm:px-6">
      <TemporaryCard card={state.card} shortHost={shortHost} />
      <Link href="/get-your-card" className="text-sm font-semibold text-violet underline">Get your own Influrios Card</Link>
    </section>
  );
}
