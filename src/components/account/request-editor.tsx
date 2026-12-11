"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { actionWorkspaceRequest } from "@/app/collaboration/business/actions";

export type EditorCreator = {
  slug: string;
  name: string;
  handle: string;
  country: string;
  specialties: string;
};

const STEPS = ["Brief", "Audience", "Terms", "Review"] as const;

export function RequestEditor(props: {
  briefId: string;
  locked: boolean;
  error?: string;
  saved?: string;
  title: string;
  goal: string;
  deliverables: string;
  budget: string;
  currency: string;
  currencies: string[];
  deadline: string;
  locationCountry: string;
  /** Markets enabled in the system (admin Country list). */
  markets: { code: string; name: string }[];
  specialties: { slug: string; name: string }[];
  specialty: string;
  platforms: string[];
  platform: string;
  creators: EditorCreator[];
  initialSlugs: string[];
  initialStep: 0 | 1 | 2 | 3;
  initialVisibility: "private" | "public";
}) {
  const [step, setStep] = useState<number>(props.initialStep);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>(props.initialSlugs);
  const [mode, setMode] = useState<"private" | "public">(props.initialVisibility);
  const [title, setTitle] = useState(props.title);
  const [goal, setGoal] = useState(props.goal);
  const [deliverables, setDeliverables] = useState(props.deliverables);
  const [specialty, setSpecialty] = useState(props.specialty);
  const [budget, setBudget] = useState(props.budget);
  const [budgetCurrency, setBudgetCurrency] = useState(props.currency);
  const [deadline, setDeadline] = useState(props.deadline);
  const [block, setBlock] = useState("");
  const chosen = props.creators.filter((creator) => selected.includes(creator.slug));
  const savedMarket = props.locationCountry.trim();
  const knownMarket = props.markets.find((market) => market.name.toLowerCase() === savedMarket.toLowerCase());
  // A free-text market saved before the picker existed stays selectable so it isn't silently lost.
  const legacyMarket = savedMarket && !knownMarket ? savedMarket : "";
  const marketDefault = knownMarket?.name ?? legacyMarket;
  const lastStep = STEPS.length - 1;
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    return props.creators
      .filter((creator) => !selected.includes(creator.slug))
      .filter((creator) => {
        if (!q) return true;
        return `${creator.name} ${creator.handle} ${creator.specialties} ${creator.country}`.toLowerCase().includes(q);
      })
      .slice(0, 6);
  }, [props.creators, query, selected]);

  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set("step", String(step));
    window.history.replaceState(null, "", `${url.pathname}${url.search}`);
  }, [step]);

  function next() {
    if (step === 0 && (!title.trim() || !goal.trim() || !deliverables.trim())) {
      setBlock("Add a title, objective, and deliverables before continuing.");
      return;
    }
    if (step === 1 && mode === "private" && selected.length === 0) {
      setBlock("Choose at least one influencer for a private invitation.");
      return;
    }
    if (step === 2 && (!budget.trim() || !deadline)) {
      setBlock("Add the proposed gross and a response deadline.");
      return;
    }
    if (step === 2 && !/^\$?\d[\d,]*(\.\d{1,2})?\s?[kK]?(\s*[-–]\s*\$?\d[\d,]*(\.\d{1,2})?\s?[kK]?)?$/.test(budget.trim())) {
      setBlock("Enter the budget as a number, for example 1,000.");
      return;
    }
    setBlock("");
    setStep((current) => Math.min(STEPS.length - 1, current + 1));
  }

  if (props.locked) {
    return (
      <div className="rounded-2xl border border-[#E6ECF7] bg-white p-6">
        <p className="text-sm font-semibold text-indigo">This request is locked by an agreement.</p>
        <Link href="/collaboration/contracts" className="mt-3 inline-block text-sm font-bold text-violet">
          Open agreements
        </Link>
      </div>
    );
  }

  return (
    <form
      action={actionWorkspaceRequest}
      onSubmit={(event) => {
        // Only the draft button, or the final button on Review, may submit (AUD-WIZ-01).
        const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
        const intent = submitter?.value ?? "";
        if (intent !== "draft" && step !== lastStep) event.preventDefault();
      }}
      onKeyDown={(event) => {
        // Enter in a single-line field moves nothing and submits nothing; use the buttons.
        const target = event.target as HTMLElement;
        if (event.key === "Enter" && target.tagName === "INPUT") event.preventDefault();
      }}
      className="rounded-[28px] border border-[#E6ECF7] bg-white p-5 shadow-sm sm:p-6">
      {props.briefId ? <input type="hidden" name="briefId" value={props.briefId} /> : null}
      {selected.map((slug) => (
        <input key={slug} type="hidden" name="creatorSlug" value={slug} />
      ))}
      <input type="hidden" name="distribution" value={mode} />
      <input type="hidden" name="composerStep" value={step} />
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="request-composer-title" className="font-display text-2xl font-bold text-[#1B1464]">Create request</h2>
          <p className="mt-1 text-sm text-[#667085]">One brief. Private invitations or a public opportunity. Saving a draft does not send anything.</p>
        </div>
      </div>
      <ol className="mt-4 flex flex-wrap gap-2 text-xs font-semibold">
        {STEPS.map((label, index) => (
          <li key={label}>
            <button
              type="button"
              onClick={() => setStep(index)}
              className={`rounded-full px-3 py-1 ${index === step ? "bg-[#F3EEFF] text-[#6D4AFF]" : "text-[#98A2B3]"}`}
            >
              {index + 1} {label}
            </button>
          </li>
        ))}
      </ol>
      {props.error ? <p className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-800">{props.error}</p> : null}
      {props.saved === "draft" ? <p className="mt-3 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Draft saved. Nothing was sent.</p> : null}
      {block ? <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">{block}</p> : null}

      <div hidden={step !== 0} className="mt-4 grid gap-4">
        <label className="text-sm font-semibold text-indigo">
          Campaign title
          <input name="title" required value={title} onChange={(event) => setTitle(event.target.value)} className="mt-1 w-full rounded-xl border border-[#E4E9F5] px-3 py-2 font-normal" />
        </label>
        <label className="text-sm font-semibold text-indigo">
          Objective
          <textarea name="goal" required rows={3} value={goal} onChange={(event) => setGoal(event.target.value)} className="mt-1 w-full rounded-xl border border-[#E4E9F5] px-3 py-2 font-normal" />
        </label>
        <label className="text-sm font-semibold text-indigo">
          Deliverables
          <textarea name="deliverables" required rows={3} value={deliverables} onChange={(event) => setDeliverables(event.target.value)} className="mt-1 w-full rounded-xl border border-[#E4E9F5] px-3 py-2 font-normal" />
        </label>
        <label className="text-sm font-semibold text-indigo">
          Specialty
          <select name="specialty" value={specialty} onChange={(event) => setSpecialty(event.target.value)} className="mt-1 w-full rounded-xl border border-[#E4E9F5] px-3 py-2 font-normal">
            <option value="">Any specialty</option>
            {props.specialties.map((item) => (
              <option key={item.slug} value={item.slug}>{item.name}</option>
            ))}
          </select>
        </label>
      </div>

      <div hidden={step !== 1} className="mt-4 space-y-4">
        <fieldset className="grid gap-3 sm:grid-cols-2">
          <label className={`rounded-2xl border p-4 text-sm ${mode === "private" ? "border-[#6D4AFF] bg-[#F8F6FF]" : "border-[#E4E9F5]"}`}>
            <input type="radio" checked={mode === "private"} onChange={() => setMode("private")} className="accent-[#6D4AFF]" />
            <span className="ml-2 font-semibold text-indigo">Private invitations</span>
            <span className="mt-1 block text-xs text-[#667085]">Invite specific influencers only. Each person sees only their invitation.</span>
          </label>
          <label className={`rounded-2xl border p-4 text-sm ${mode === "public" ? "border-[#6D4AFF] bg-[#F8F6FF]" : "border-[#E4E9F5]"}`}>
            <input type="radio" checked={mode === "public"} onChange={() => setMode("public")} className="accent-[#6D4AFF]" />
            <span className="ml-2 font-semibold text-indigo">Public opportunity</span>
            <span className="mt-1 block text-xs text-[#667085]">Open it so eligible influencers can apply. The final quote follows selection.</span>
          </label>
        </fieldset>
        <div>
          <p className="text-sm font-semibold text-indigo">{mode === "public" ? `Also invite directly (${chosen.length})` : `Selected (${chosen.length})`}</p>
          {mode === "public" ? (
            <p className="mt-1 text-xs text-[#667085]">Optional. These influencers get a private invitation as well as seeing the public listing.</p>
          ) : null}
          <div className="mt-2 flex flex-wrap gap-2">
            {chosen.map((creator) => (
              <button
                key={creator.slug}
                type="button"
                onClick={() => setSelected((current) => current.filter((slug) => slug !== creator.slug))}
                className="rounded-full bg-[#F1ECFF] px-3 py-1 text-xs font-semibold text-violet"
              >
                {creator.name} ×
              </button>
            ))}
          </div>
          <input
            id="recipients"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search influencers by name, handle, or niche"
            className="mt-3 w-full rounded-xl border border-[#E4E9F5] px-3 py-2 text-sm"
          />
          <ul className="mt-2 divide-y divide-[#F0F3FA]">
            {results.map((creator) => (
              <li key={creator.slug} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span>
                  <span className="font-semibold text-indigo">{creator.name}</span>
                  <span className="text-[#667085]"> @{creator.handle.replace(/^@+/, "")} · {creator.country}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setSelected((current) => [...current, creator.slug])}
                  className="rounded-full border border-violet px-3 py-1 text-xs font-bold text-violet"
                >
                  Add
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div hidden={step !== 2} className="mt-4 grid gap-4 sm:grid-cols-2">
        <label className="text-sm font-semibold text-indigo sm:col-span-2">
          {mode === "public" ? "Public budget (estimate)" : "Proposed gross per influencer"}
          <span className="mt-1 flex gap-2">
            <input name="budget" required inputMode="decimal" value={budget} onChange={(event) => setBudget(event.target.value)} placeholder="1,000" className="w-full rounded-xl border border-[#E4E9F5] px-3 py-2 font-normal" />
            <select name="budgetCurrency" value={budgetCurrency} onChange={(event) => setBudgetCurrency(event.target.value)} className="rounded-xl border border-[#E4E9F5] px-2 py-2 font-normal">
              {props.currencies.map((code) => (
                <option key={code}>{code}</option>
              ))}
            </select>
          </span>
        </label>
        <label className="text-sm font-semibold text-indigo">
          Platform
          <select name="platform" defaultValue={props.platform} className="mt-1 w-full rounded-xl border border-[#E4E9F5] px-3 py-2 font-normal">
            <option value="">Any platform</option>
            {props.platforms.map((item) => (
              <option key={item} value={item}>{item}</option>
            ))}
          </select>
        </label>
        <label className="text-sm font-semibold text-indigo">
          Market
          <select name="locationCountry" defaultValue={marketDefault} className="mt-1 w-full rounded-xl border border-[#E4E9F5] px-3 py-2 font-normal">
            <option value="">Choose a market</option>
            {legacyMarket ? <option value={legacyMarket}>{legacyMarket} (saved earlier)</option> : null}
            {props.markets.map((market) => (
              <option key={market.code} value={market.name}>{market.name}</option>
            ))}
          </select>
        </label>
        <label className="text-sm font-semibold text-indigo">
          Respond by
          <input name="responseDeadline" required type="date" min={new Date().toISOString().slice(0, 10)} value={deadline} onChange={(event) => setDeadline(event.target.value)} className="mt-1 w-full rounded-xl border border-[#E4E9F5] px-3 py-2 font-normal" />
        </label>
      </div>

      <div hidden={step !== 3} className="mt-4 space-y-3 text-sm">
        <dl className="divide-y divide-[#EEF2F7] rounded-2xl border border-[#E7ECF5]">
          <div className="flex justify-between gap-3 px-4 py-3"><dt className="text-[#667085]">Brief</dt><dd className="font-semibold text-[#1B1464]">{title || "Untitled"}</dd></div>
          <div className="flex justify-between gap-3 px-4 py-3"><dt className="text-[#667085]">Visibility</dt><dd className="font-semibold text-[#1B1464]">{mode === "private" ? "Private invitations" : "Public opportunity"}</dd></div>
          <div className="flex justify-between gap-3 px-4 py-3"><dt className="text-[#667085]">{mode === "public" ? "Invited directly" : "Recipients"}</dt><dd className="text-right font-semibold text-[#1B1464]">{chosen.length ? chosen.map((creator) => creator.name).join(", ") : mode === "public" ? "No one (open applications only)" : "None yet"}</dd></div>
          <div className="flex justify-between gap-3 px-4 py-3"><dt className="text-[#667085]">Estimate</dt><dd className="font-semibold text-[#1B1464]">{budget ? `${budgetCurrency} ${budget}` : "Not set"}</dd></div>
          <div className="flex justify-between gap-3 px-4 py-3"><dt className="text-[#667085]">Respond by</dt><dd className="font-semibold text-[#1B1464]">{deadline || "Not set"}</dd></div>
        </dl>
        <p className="text-xs text-[#98A2B3]">
          {mode === "public"
            ? "Publishing lists this request in Opportunities for every eligible influencer. Anyone you chose above also gets a direct, private invitation. Nothing is signed or charged."
            : "Costs shown here are estimates. Sending creates one invitation per recipient and does not sign a contract."}
        </p>
      </div>

      <div className="sticky bottom-0 mt-6 flex flex-wrap justify-end gap-2 border-t border-[#E6ECF7] bg-white py-3">
        {step > 0 ? (
          <button type="button" onClick={() => setStep((current) => current - 1)} className="rounded-full border border-[#E4E9F5] px-4 py-2 text-sm font-bold text-indigo">
            Back
          </button>
        ) : null}
        {/* formNoValidate: a draft needs only a title (checked on the server); empty fields on later steps must not block it. */}
        <button type="submit" name="submitIntent" value="draft" formNoValidate className="rounded-full border border-[#E4E9F5] px-4 py-2 text-sm font-bold text-indigo">
          Save draft
        </button>
        {step < STEPS.length - 1 ? (
          // Distinct keys: React must not reuse this button as the submit button on Review,
          // or the click that advances the step also submits the form (AUD-WIZ-01).
          <button key="next" type="button" onClick={next} className="rounded-full bg-[#6D4AFF] px-4 py-2 text-sm font-bold text-white">
            Next
          </button>
        ) : mode === "private" ? (
          <button
            key="invite"
            type="submit"
            name="submitIntent"
            value="invite"
            disabled={selected.length === 0}
            className="rounded-full bg-[#6D4AFF] px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
          >
            Send invitations
          </button>
        ) : (
          <button key="publish" type="submit" name="submitIntent" value="publish" className="rounded-full bg-[#6D4AFF] px-4 py-2 text-sm font-bold text-white">
            Publish request
          </button>
        )}
      </div>
    </form>
  );
}
