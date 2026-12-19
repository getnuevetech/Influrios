import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { actionAddDraftSocial, actionPublishDraft } from "@/app/claim/actions";
import { ContactAddressFields } from "@/components/contact-address-fields";
import { PlaceFields } from "@/components/place-fields";
import { PublicInfluencerCard } from "@/components/public-influencer-card";
import { canReadPrivateDraft, claimPublishBlockers, draftToSeedCreator, getDraft } from "@/lib/claim";
import { BIO_MIN_CHARS } from "@/lib/onboarding";
import { getSpecialtyCatalog } from "@/lib/specialty-catalog";

export const dynamic = "force-dynamic";
export const metadata = { title: "Publish your Influencer Card" };

type Props = {
  params: Promise<{ draftId: string }>;
  searchParams: Promise<{ error?: string }>;
};

export default async function ClaimPublishPage({ params, searchParams }: Props) {
  const specialtyCatalog = await getSpecialtyCatalog();
  const { draftId } = await params;
  const q = await searchParams;
  const draft = await getDraft(draftId);
  if (!draft || !(await canReadPrivateDraft(draft.id))) notFound();
  if (draft.stage === "draft") redirect(`/claim/preview/${draft.id}`);
  if (draft.stage === "claimed") redirect(`/claim/verify/${draft.id}`);

  const creator = draftToSeedCreator(draft);
  const alreadyLive = draft.stage === "published";
  const blockers = alreadyLive ? [] : claimPublishBlockers(draft);

  return (
    <div className="min-h-[80vh] bg-[radial-gradient(ellipse_at_top,_#EAE4FF,_#F7FAFF_55%,_#D9E8FF)] px-4 py-10">
      <div className="mx-auto mb-8 max-w-xl text-center">
        <p className="text-xs font-bold uppercase tracking-[0.2em] text-violet">Step 4 · Publish</p>
        <h1 className="mt-2 font-display text-3xl font-bold text-indigo">
          {alreadyLive ? "Your Starter card is live" : "Publish your Starter card"}
        </h1>
        <p className="mt-2 text-sm text-muted">
          Short link after upgrade:{" "}
          <span className="font-semibold text-blue">INFLR.me/{draft.slug.split("-")[0]}</span>
          {" · "}
          Starter URL:{" "}
          <span className="font-semibold text-blue">influrios.com/c/{draft.slug}</span>
        </p>
      </div>

      {q.error ? (
        <div className="mx-auto mb-6 max-w-sm rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {q.error}
        </div>
      ) : null}

      <PublicInfluencerCard creator={creator} qrDisplay="default" hideCta />

      <div className="mx-auto mt-8 max-w-sm space-y-3">
        {alreadyLive ? (
          <>
            <Link href={`/c/${draft.slug}`} className="btn-primary flex w-full">
              Open live card →
            </Link>
            <Link href="/creator" className="btn-secondary flex w-full">
              Influencer dashboard
            </Link>
          </>
        ) : (
          <form action={actionPublishDraft} className="space-y-3 rounded-2xl border border-border bg-white p-4">
            <input type="hidden" name="draftId" value={draft.id} />
            <label className="block text-left text-sm font-semibold text-indigo">
              Bio
              <textarea
                name="bio"
                required
                rows={4}
                minLength={BIO_MIN_CHARS}
                defaultValue={draft.bio.includes("Draft Influencer") ? "" : draft.bio}
                placeholder="What you actually make"
                className="mt-1 w-full rounded-xl border border-border px-3 py-2 font-normal"
              />
              <span className="mt-1 block text-xs font-normal text-muted">
                At least {BIO_MIN_CHARS} characters. A brief sentence is enough.
              </span>
            </label>
            <div>
              <p className="text-sm font-semibold text-indigo">Contact address</p>
              <div className="mt-2">
                <ContactAddressFields
                  defaultLine1={draft.addressLine1 ?? ""}
                  defaultLine2={draft.addressLine2 ?? ""}
                  defaultPostal={draft.postalCode ?? ""}
                />
              </div>
            </div>
            <PlaceFields
              cityName="locationCity"
              stateName="locationState"
              countryName="locationCountry"
              defaultCity={draft.locationCity}
              defaultState={draft.locationState ?? ""}
              defaultCountry={draft.locationCountry}
            />
            <label className="block text-left text-sm font-semibold text-indigo">
              Specialty
              <select
                name="specialty"
                required
                defaultValue={draft.specialties[0] ?? ""}
                className="mt-1 w-full rounded-xl border border-border px-3 py-2 font-normal"
              >
                <option value="">Choose a specialty</option>
                {specialtyCatalog.map((group) => (
                  <optgroup key={group.slug} label={group.name}>
                    <option value={group.slug}>{group.name}</option>
                    {group.children?.map((child) => (
                      <option key={child.slug} value={child.slug}>
                        {child.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
            {blockers.length > 0 ? (
              <p className="text-left text-xs text-muted">
                Add a short bio (at least {BIO_MIN_CHARS} characters), a city and country, and a specialty before this card
                can publish.
              </p>
            ) : null}
            <label className="flex items-start gap-2 text-left text-xs text-indigo">
              <input type="checkbox" name="creatorTerms" required className="mt-0.5 accent-violet" />
              <span>
                By joining as an Influencer, I agree to the{" "}
                <Link href="/legal/terms-of-service" className="font-semibold underline" target="_blank">
                  Terms of Service
                </Link>
                ,{" "}
                <Link href="/legal/creator-terms" className="font-semibold underline" target="_blank">
                  Influencer Terms
                </Link>
                , and{" "}
                <Link href="/legal/social-platform-integration-terms" className="font-semibold underline" target="_blank">
                  Social Platform Integration & Connected Accounts Terms
                </Link>
                , and I acknowledge the{" "}
                <Link href="/legal/privacy-policy" className="font-semibold underline" target="_blank">
                  Privacy Policy
                </Link>
                . This does not connect a social account.
              </span>
            </label>
            <button type="submit" className="btn-primary w-full">
              Publish Starter card →
            </button>
          </form>
        )}
        <form action={actionAddDraftSocial} className="space-y-2 rounded-2xl border border-border bg-white p-4">
          <p className="text-sm font-semibold text-indigo">Add another social</p>
          <p className="text-xs text-muted">
            Starter includes one social link. A second link returns the upgrade path.
          </p>
          <input type="hidden" name="draftId" value={draft.id} />
          <input
            name="handle"
            required
            placeholder="@anotherhandle"
            className="w-full rounded-xl border border-border px-3 py-2 text-sm" aria-label="@anotherhandle"
          />
          <button type="submit" className="btn-secondary w-full !py-2 text-sm">
            Add social
          </button>
        </form>
        <p className="text-center text-xs text-muted">
          Starter cards use a shareable link. Upgrade later for shortlink + QR.
        </p>
      </div>
    </div>
  );
}
