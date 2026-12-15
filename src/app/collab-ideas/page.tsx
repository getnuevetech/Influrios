import type { Metadata } from "next";
import { builtInLanding } from "@/lib/marketing/landing-pages";
import { CollabIdeasView } from "./view";

export const dynamic = "force-dynamic";

type Params = Record<string, string | string[] | undefined>;

function one(params: Params, key: string) {
  const value = params[key];
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

export async function generateMetadata({ searchParams }: { searchParams: Promise<Params> }): Promise<Metadata> {
  const params = await searchParams;
  const base = {
    title: "Find your next collaborator · Influrios",
    description: "Get campaign ideas built around what you do: brand deals and creator collaborations matched to your specialty.",
  };
  // Results and sign-in steps are private to the visitor.
  return one(params, "r") || one(params, "step") ? { ...base, robots: { index: false, follow: false } } : base;
}

export default async function CollabIdeasPage({ searchParams }: { searchParams: Promise<Params> }) {
  return <CollabIdeasView searchParams={searchParams} landing={await builtInLanding("collab")} />;
}
