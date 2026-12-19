import { liveCountryOptions } from "@/lib/launch-countries";
import Link from "next/link";
import { redirect } from "next/navigation";
import { BusinessMarketingPage } from "@/components/business-marketing";
import { getAccountSession } from "@/lib/accounts";
import { getDirectory, profilePlace } from "@/lib/directory";
import { getBusinessLanding } from "@/lib/landing-pages";
import { loadPlanMatrix } from "@/lib/plan-matrix";
import { currentLegalDocument } from "@/lib/legal";
import { demoCreators, publicPagesUseLive } from "@/lib/presentation-demo";
import { formatFollowers, publicStoredImage, specialtyLabel } from "@/lib/seed-data";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "For Businesses · Influrios",
  description:
    "Find the right influencers, get AI-powered suggestions, and run protected collaborations on Influrios.",
};

type Props = { searchParams: Promise<{ error?: string; plan?: string }> };

export default async function BusinessPage({ searchParams }: Props) {
  const params = await searchParams;
  const [account, directory, landing, livePages, terms, electronicConsent, businessTerms, privacy, matrix] =
    await Promise.all([
      getAccountSession().catch(() => null),
      getDirectory().catch(() => null),
      getBusinessLanding(),
      publicPagesUseLive().catch(() => false),
      currentLegalDocument("terms-of-service").catch(() => null),
      currentLegalDocument("electronic-consent").catch(() => null),
      currentLegalDocument("business-terms").catch(() => null),
      currentLegalDocument("privacy-policy").catch(() => null),
      loadPlanMatrix("business").catch(() => null),
    ]);
  const source = livePages ? (directory?.creators ?? []) : demoCreators();
  const recommended = source.slice(0, 4).map((creator) => {
    const specialtySlug = creator.specialties[0]?.trim() ?? "";
    const followers = creator.socials.reduce((sum, social) => sum + social.followers, 0);
    const engagement = creator.stats?.engagementRate?.trim() ?? "";
    return {
      slug: creator.slug,
      displayName: creator.displayName,
      title: creator.title.trim(),
      image: livePages ? publicStoredImage(creator.image) : creator.image,
      place: profilePlace(creator.locationCity, creator.locationCountry),
      specialty: specialtySlug ? specialtyLabel(specialtySlug) : "",
      followers: followers > 0 ? formatFollowers(followers) : "",
      engagement: engagement && engagement !== "—" ? engagement : "",
      platforms: creator.socials.map((social) => social.platform),
    };
  });
  // Signed-in business accounts stay in MemberFrame chrome, not the marketing landing.
  // Influencer accounts never enter the business product from this page.
  if (account?.role === "AGENCY") {
    redirect("/agency");
  }
  if (account?.role === "BUSINESS") {
    redirect("/business/home");
  }
  if (account?.role === "CREATOR") {
    redirect("/creator");
  }

  // Plan cards show the real business plans (Admin → Plans & features), not placeholder copy.
  const realPlans = (matrix?.plans ?? []).map((plan) => ({
    code: plan.code,
    name: plan.name,
    price:
      plan.amountCents > 0
        ? `$${(plan.amountCents / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}`
        : plan.priceLabel || "Free",
    detail: plan.amountCents > 0 ? "/month" : "",
    points: plan.highlights.slice(0, 5),
    ctaLabel: plan.amountCents > 0 ? `Choose ${plan.name}` : "Start free",
    href: plan.amountCents > 0 ? "/business/plans" : `/business?plan=${encodeURIComponent(plan.code)}#create-profile`,
    popular: plan.recommended,
  }));
  const withPlans = realPlans.length > 0 ? { ...landing, plans: { ...landing.plans, items: realPlans } } : landing;
  const landingView =
    livePages || withPlans.hero.images.length > 0
      ? withPlans
      : {
          ...withPlans,
          hero: {
            ...withPlans.hero,
            images: demoCreators().slice(0, 4).map((creator) => creator.image),
          },
        };

  return (
    <>
      {account ? (
        <div className="border-b border-[#E4EBFF] bg-[#EAE4FF]">
          <div className="mx-auto flex w-full max-w-[90rem] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-10">
            <p className="text-sm font-medium text-indigo">
              You are signed in — open your account home to continue.
            </p>
            <Link href="/creator" className="btn-primary !px-4 !py-2 text-sm">
              Open account →
            </Link>
          </div>
        </div>
      ) : null}
      <BusinessMarketingPage
        landing={landingView}
        recommended={recommended}
        error={params.error}
        sampleProfiles={!livePages}
        plan={params.plan}
        countryOptions={await liveCountryOptions()}
        legalTitles={{
          terms: terms?.title,
          electronicConsent: electronicConsent?.title,
          businessTerms: businessTerms?.title,
          privacy: privacy?.title,
        }}
      />
    </>
  );
}
