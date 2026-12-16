import type { Metadata } from "next";
import { builtInLanding } from "@/lib/marketing/landing-pages";
import { GetYourCardView } from "./view";

export const dynamic = "force-dynamic";

type Params = Record<string, string | string[] | undefined>;

export const metadata: Metadata = {
  title: "Get your free Influrios Card",
  description: "Create your Influencer Card in a minute: one link, a QR code and your socials in one place.",
};

export default async function GetYourCardPage({ searchParams }: { searchParams: Promise<Params> }) {
  return <GetYourCardView searchParams={searchParams} landing={await builtInLanding("card")} />;
}
