"use client";

import Link from "next/link";
import { startTransition, useActionState, useEffect, useMemo, useRef, useState } from "react";

import {
  actionDeleteCampaignImage,
  actionDraftCampaignCopy,
  actionRequestCampaignImage,
  actionSaveCampaignDraft,
  actionUploadCampaignImage,
  type CopyState,
  type DeleteImageState,
  type DraftState,
  type ImageRequestState,
  type UploadState,
} from "@/components/campaign-pages/actions";
import { CampaignPageView } from "@/components/campaign-pages/page-view";
import { CampaignPublicLayout } from "@/components/campaign-pages/public-layout";
import {
  CAMPAIGN_GOALS,
  CAMPAIGN_TEMPLATES,
  CONTENT_LIMITS,
  suggestPageCode,
  type CampaignContent,
} from "@/lib/campaign-pages/content";
import type { CampaignAudience } from "@/lib/campaign-pages/paths";
import { renderCampaignMessage, type CampaignMessages } from "@/lib/campaign-pages/messages";

type Props = {
  audience: CampaignAudience;
  basePath: string;
  pageId: string | null;
  code: string;
  codeLocked: boolean;
  timeZone: string;
  status: string;
  /** The page was approved (scheduled, live or paused): every change has to be approved again. */
  approved?: boolean;
  /** Where the approved page's changes stand: none, saved but not sent ("unsent"), or "in_review". */
  changes?: "none" | "unsent" | "in_review";
  ownerName: string;
  /** The owner's picture for the page header, as on the public page. Empty shows their initial. */
  ownerImageUrl?: string;
  /** The owner's Platform branding row, so the preview footer matches the live page. */
  branding?: "visible" | "reduced" | "minimal";
  initial: CampaignContent;
  /** ai: an AI image no page uses, so the owner may delete it. */
  recentImages: { id: string; url: string; ai?: boolean }[];
  retentionDays: number;
  readOnlyReason?: string;
  lastRejection?: string[];
  justSaved?: boolean;
  reviewTargetMinutes: number;
  /** Admin wording (Admin > Marketing > Campaign pages); the numbers are filled in here. */
  messages: CampaignMessages;
  submitError?: string;
  canSubmit: boolean;
  ai: { copyLeft: number; imageLeft: number; copyOn: boolean; imageOn: boolean };
};

const field = "w-full rounded-xl border border-[#DCE2EF] bg-white px-3 py-2.5 text-sm text-indigo outline-none focus:border-violet focus:ring-2 focus:ring-violet/20";
const label = "mb-1 block text-sm font-bold text-indigo";
const card = "rounded-2xl border border-[#E6ECF7] bg-white p-5 shadow-sm";

function imageUrl(id: string) {
  return id ? `/api/campaign-assets/${encodeURIComponent(id)}` : "";
}

export function CampaignEditor(props: Props) {
  const [content, setContent] = useState<CampaignContent>(props.initial);
  const [code, setCode] = useState(props.code);
  const [codeTouched, setCodeTouched] = useState(Boolean(props.pageId));
  const [timeZone, setTimeZone] = useState(props.timeZone);
  const [device, setDevice] = useState<"mobile" | "desktop">("mobile");
  const [zones, setZones] = useState<string[]>([props.timeZone || "UTC"]);
  const [saveState, saveAction, saving] = useActionState<DraftState, FormData>(actionSaveCampaignDraft, null);
  const [uploadState, uploadAction, uploading] = useActionState<UploadState, FormData>(actionUploadCampaignImage, null);
  const errorRef = useRef<HTMLDivElement>(null);
  const [copyState, copyAction, drafting] = useActionState<CopyState, FormData>(actionDraftCampaignCopy, null);
  const [imageReq, imageAction, requesting] = useActionState<ImageRequestState, FormData>(actionRequestCampaignImage, null);
  const [imageTab, setImageTab] = useState<"ai" | "upload">(props.ai.imageOn ? "ai" : "upload");
  const [candidate, setCandidate] = useState<{ id: string; status: string; error: string } | null>(null);
  const [copyNote, setCopyNote] = useState("");
  const [copyLeft, setCopyLeft] = useState(props.ai.copyLeft);
  const [imageLeft, setImageLeft] = useState(props.ai.imageLeft);
  const [hasDrafted, setHasDrafted] = useState(false);
  const [deleteState, deleteAction, deleting] = useActionState<DeleteImageState, FormData>(actionDeleteCampaignImage, null);
  const [removed, setRemoved] = useState<string[]>([]);
  const briefAtRequest = useRef("");
  const appliedCopy = useRef(0);
  const readOnly = Boolean(props.readOnlyReason);
  // What was last saved, so an approved page can warn as soon as it is edited.
  const [baseline, setBaseline] = useState(() => JSON.stringify(props.initial) + "|" + props.timeZone);

  // A new page takes the browser's time zone; the owner can change it.
  useEffect(() => {
    const list = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
    const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!props.pageId && browserZone) setTimeZone(browserZone);
    setZones(Array.from(new Set([props.timeZone, browserZone, ...list].filter(Boolean))));
  }, [props.pageId, props.timeZone]);

  useEffect(() => {
    if (uploadState?.ok && uploadState.assetId) setContent((c) => ({ ...c, assetId: uploadState.assetId!, focusX: 50, focusY: 50 }));
  }, [uploadState]);

  useEffect(() => {
    if (saveState && !saveState.ok) errorRef.current?.focus();
  }, [saveState]);

  // Apply an AI copy draft once, unless the brief changed while it was being written.
  useEffect(() => {
    if (!copyState || !copyState.at || copyState.at === appliedCopy.current) return;
    appliedCopy.current = copyState.at;
    if (!copyState.ok || !copyState.draft) {
      setCopyNote(copyState.error ?? "");
      return;
    }
    setCopyLeft((n) => Math.max(0, n - 1));
    if (briefAtRequest.current !== content.brief) {
      setCopyNote("Your brief changed while the AI was writing. Draft again to use the new brief.");
      return;
    }
    const d = copyState.draft;
    setContent((c) => ({ ...c, headline: d.headline, summary: d.summary, details: d.details, ctaLabel: d.ctaLabel }));
    setHasDrafted(true);
    setCopyNote("AI draft added. Check it and edit anything before you save.");
  }, [copyState, content.brief]);

  // A new AI image becomes the candidate. Older requests are ignored.
  useEffect(() => {
    if (imageReq?.ok && imageReq.assetId) {
      setCandidate({ id: imageReq.assetId, status: "pending", error: "" });
      setImageLeft((n) => Math.max(0, n - 1));
      setImageTab("ai");
    }
  }, [imageReq]);

  useEffect(() => {
    if (!candidate || candidate.status !== "pending") return;
    const id = candidate.id;
    const timer = setInterval(async () => {
      const res = await fetch(`/api/campaign-ai-image/${encodeURIComponent(id)}`, { cache: "no-store" }).catch(() => null);
      if (!res || !res.ok) return;
      const progress = (await res.json()) as { status: string; error: string };
      if (progress.status !== "pending") {
        setCandidate((c) => (c && c.id === id ? { id, status: progress.status, error: progress.error } : c));
        if (progress.status === "failed") setImageLeft((n) => n + 1);
      }
    }, 2500);
    return () => clearInterval(timer);
  }, [candidate]);

  // A deleted AI image leaves the editor: the preview and the earlier-images row.
  useEffect(() => {
    if (!deleteState?.ok || !deleteState.assetId) return;
    const id = deleteState.assetId;
    setRemoved((list) => (list.includes(id) ? list : [...list, id]));
    setCandidate((c) => (c && c.id === id ? null : c));
  }, [deleteState]);

  const deleteImage = (assetId: string) => {
    const data = new FormData();
    data.set("audience", props.audience);
    data.set("assetId", assetId);
    data.set("chosenAssetId", content.assetId);
    startTransition(() => deleteAction(data));
  };
  const recentImages = props.recentImages.filter((img) => !removed.includes(img.id));

  const runAi = (what: "both" | "copy" | "image", secondOption: boolean) => {
    const data = new FormData();
    data.set("audience", props.audience);
    data.set("pageId", props.pageId ?? "");
    data.set("content", JSON.stringify(content));
    if (secondOption) data.set("secondOption", "1");
    briefAtRequest.current = content.brief;
    setCopyNote("");
    startTransition(() => {
      if (what !== "image" && props.ai.copyOn) copyAction(data);
      if (what !== "copy" && props.ai.imageOn) imageAction(data);
    });
  };
  const aiAvailable = props.ai.copyOn || props.ai.imageOn;

  const set = <K extends keyof CampaignContent>(key: K, value: CampaignContent[K]) => setContent((c) => ({ ...c, [key]: value }));
  const onName = (value: string) => {
    set("name", value);
    if (!codeTouched && !props.codeLocked) setCode(suggestPageCode(value));
  };
  const errorField = saveState && !saveState.ok ? saveState.field : undefined;
  const payload = useMemo(() => JSON.stringify(content), [content]);
  const edited = payload + "|" + timeZone !== baseline;
  useEffect(() => {
    if (saveState?.ok) setBaseline(payload + "|" + timeZone);
    // Only when a save finishes: later edits must count as unsaved.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saveState]);
  const changesState = saveState?.ok && saveState.needsReview ? "unsent" : props.changes;
  const template = CAMPAIGN_TEMPLATES.find((t) => t.id === content.template) ?? CAMPAIGN_TEMPLATES[0];

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_24rem]">
      <form action={saveAction} className="space-y-5" aria-describedby="campaign-save-status">
        <input type="hidden" name="audience" value={props.audience} />
        <input type="hidden" name="pageId" value={props.pageId ?? ""} />
        <input type="hidden" name="content" value={payload} />
        <input type="hidden" name="timeZone" value={timeZone} />

        {props.approved && !readOnly ? (
          <div className="rounded-xl border border-[#F3D9A4] bg-[#FFF8E8] px-4 py-3 text-sm text-[#7A4B00]" role="note" data-testid="campaign-approval-warning">
            <p className="font-bold">Any change needs approval again</p>
            <p className="mt-1">
              This page is approved{props.status === "live" ? " and live" : props.status === "scheduled" ? " and scheduled" : ""}. If you change anything, your
              changes have to be reviewed and approved again before visitors see them. Until then, visitors keep seeing the approved version.
            </p>
            {changesState === "in_review" ? (
              <p className="mt-2 font-semibold">Your latest changes are in review now. Sending changes again replaces them in the review.</p>
            ) : changesState === "unsent" ? (
              <p className="mt-2 font-semibold">You have saved changes that aren&apos;t live. Send them for review when you&apos;re ready.</p>
            ) : null}
          </div>
        ) : null}
        {props.readOnlyReason ? (
          <p className="rounded-xl border border-[#F3D9A4] bg-[#FFF8E8] px-4 py-3 text-sm text-[#7A4B00]">{props.readOnlyReason}</p>
        ) : null}
        {props.lastRejection?.length ? (
          <div className="rounded-xl border border-[#F5C2C7] bg-[#FFF5F6] px-4 py-3 text-sm text-[#8A1C2B]">
            <p className="font-bold">The last review asked for changes:</p>
            <ul className="mt-1 list-disc pl-5">
              {props.lastRejection.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          </div>
        ) : null}

        <fieldset disabled={readOnly} className={card}>
          <h2 className="mb-4 text-xl font-extrabold text-indigo">Campaign details</h2>
          <div className="space-y-4">
            <div>
              <label htmlFor="cp-name" className={label}>
                Campaign name
              </label>
              <input id="cp-name" className={field} value={content.name} maxLength={CONTENT_LIMITS.name} onChange={(e) => onName(e.target.value)} placeholder="Studio open day" />
            </div>
            <div>
              <label htmlFor="cp-goal" className={label}>
                Goal
              </label>
              <select id="cp-goal" className={field} value={content.goal} onChange={(e) => set("goal", e.target.value as CampaignContent["goal"])}>
                {CAMPAIGN_GOALS.map((goal) => (
                  <option key={goal.id} value={goal.id}>
                    {goal.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="cp-brief" className={label}>
                What&apos;s this page about?
              </label>
              <p id="cp-brief-help" className="mb-2 text-sm text-[#8A93A8]">
                Your own product, offer, event or service, in your words. The AI writes only about this.
              </p>
              <textarea
                id="cp-brief"
                aria-describedby="cp-brief-help"
                className={`${field} min-h-[4.5rem]`}
                value={content.brief}
                maxLength={CONTENT_LIMITS.brief}
                onChange={(e) => set("brief", e.target.value)}
                placeholder="Our pottery studio open day on Saturday: free taster classes for beginners."
              />
              {aiAvailable ? (
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => runAi("both", false)}
                    disabled={drafting || requesting || readOnly}
                    className="inline-flex items-center gap-2 rounded-xl border border-violet px-4 py-2.5 text-sm font-bold text-violet hover:bg-[#F1ECFF] disabled:opacity-50"
                  >
                    <span aria-hidden>✦</span> {drafting ? "Drafting…" : "Draft copy and image"}
                  </button>
                  {hasDrafted && props.ai.copyOn ? (
                    <button type="button" onClick={() => runAi("copy", true)} disabled={drafting || readOnly} className="text-sm font-semibold text-violet underline disabled:opacity-50">
                      Try another version
                    </button>
                  ) : null}
                  <span className="text-xs text-[#8A93A8]">
                    {renderCampaignMessage(props.messages.aiLeft, { drafts: props.ai.copyOn ? copyLeft : 0, images: props.ai.imageOn ? imageLeft : 0 })}
                  </span>
                </div>
              ) : null}
              {copyNote ? (
                <p className={`mt-2 text-sm ${copyState?.ok ? "text-[#027A48]" : "text-[#B42318]"}`} role="status">
                  {copyNote}
                </p>
              ) : null}
            </div>
            <div>
              <span className={label}>Template</span>
              <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Template">
                {CAMPAIGN_TEMPLATES.map((t) => {
                  const on = t.id === content.template;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => set("template", t.id)}
                      className={`rounded-xl border px-3 py-2.5 text-left text-sm ${on ? "border-violet bg-[#F1ECFF] text-violet" : "border-[#DCE2EF] text-indigo hover:bg-[#F7F8FC]"}`}
                    >
                      <span className="block font-bold">{t.label}</span>
                      <span className="block text-xs text-[#4E5872]">{t.hint}</span>
                    </button>
                  );
                })}
              </div>
            </div>
            <div>
              <label htmlFor="cp-code" className={label}>
                Page link
              </label>
              <div className="flex items-center rounded-xl border border-[#DCE2EF] bg-[#F7F8FC] pl-3 text-sm text-[#4E5872]">
                <span className="shrink-0">INFLR.me/p/</span>
                <input
                  id="cp-code"
                  name="code"
                  className="w-full rounded-r-xl bg-white px-2 py-2.5 text-indigo outline-none disabled:bg-[#F7F8FC]"
                  value={code}
                  disabled={props.codeLocked}
                  aria-invalid={errorField === "code"}
                  onChange={(e) => {
                    setCodeTouched(true);
                    setCode(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""));
                  }}
                />
              </div>
              {props.codeLocked ? <input type="hidden" name="code" value={code} /> : null}
              <p className="mt-1 text-xs text-[#8A93A8]">{props.codeLocked ? "The link stays the same once a page has been sent for review." : "Letters, numbers and dashes."}</p>
            </div>
          </div>
        </fieldset>

        <fieldset disabled={readOnly} className={card}>
          <h2 className="mb-4 text-xl font-extrabold text-indigo">Page copy</h2>
          <div className="space-y-4">
            <TextField id="cp-headline" text="Headline" value={content.headline} max={CONTENT_LIMITS.headline} invalid={errorField === "headline"} onChange={(v) => set("headline", v)} placeholder="Come see our studio" />
            <TextArea id="cp-summary" text="Description" value={content.summary} max={CONTENT_LIMITS.summary} onChange={(v) => set("summary", v)} placeholder="One or two sentences visitors see first." />
            <TextArea id="cp-details" text="More details (optional)" value={content.details} max={CONTENT_LIMITS.details} onChange={(v) => set("details", v)} placeholder="Times, what to bring, what's included." />
            <div className="grid gap-4 sm:grid-cols-[12rem_minmax(0,1fr)]">
              <TextField id="cp-cta" text="Button label" value={content.ctaLabel} max={CONTENT_LIMITS.ctaLabel} onChange={(v) => set("ctaLabel", v)} placeholder={template.ctaLabel} />
              <TextField id="cp-url" text="Button link" value={content.ctaUrl} max={CONTENT_LIMITS.ctaUrl} invalid={errorField === "ctaUrl"} onChange={(v) => set("ctaUrl", v)} placeholder="https://" type="url" />
            </div>
            <TextField id="cp-disclosure" text="Sponsorship disclosure (if paid or gifted)" value={content.disclosure} max={CONTENT_LIMITS.disclosure} onChange={(v) => set("disclosure", v)} placeholder="Paid partnership with Glow Co" />
          </div>
        </fieldset>

        <fieldset disabled={readOnly} className={card}>
          <h2 className="mb-1 text-xl font-extrabold text-indigo">Campaign image</h2>
          <p className="mb-4 text-xs text-[#8A93A8]">{renderCampaignMessage(props.messages.imageRetention, { days: props.retentionDays })}</p>
          <div className="grid gap-4 sm:grid-cols-[14rem_minmax(0,1fr)]">
            <div className="overflow-hidden rounded-xl border border-[#E6ECF7] bg-[#F7F8FC]">
              {content.assetId ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={imageUrl(content.assetId)} alt={content.altText || "Chosen campaign image"} className="aspect-[4/3] w-full object-cover" style={{ objectPosition: `${content.focusX}% ${content.focusY}%` }} />
              ) : (
                <div className="flex aspect-[4/3] items-center justify-center text-sm text-[#8A93A8]">No image yet</div>
              )}
            </div>
            <div className="space-y-3">
              {props.ai.imageOn ? (
                <div className="grid grid-cols-2 rounded-xl border border-[#DCE2EF] p-1 text-sm font-bold" role="tablist" aria-label="Image source">
                  <button type="button" role="tab" aria-selected={imageTab === "ai"} onClick={() => setImageTab("ai")} className={`rounded-lg px-3 py-2 ${imageTab === "ai" ? "bg-[#F1ECFF] text-violet" : "text-indigo"}`}>
                    ✦ AI-generated image
                  </button>
                  <button type="button" role="tab" aria-selected={imageTab === "upload"} onClick={() => setImageTab("upload")} className={`rounded-lg px-3 py-2 ${imageTab === "upload" ? "bg-[#F1ECFF] text-violet" : "text-indigo"}`}>
                    Upload my image
                  </button>
                </div>
              ) : null}
              {imageTab === "ai" && props.ai.imageOn ? (
                <div className="space-y-3">
                  <div>
                    <label htmlFor="cp-image-idea" className={label}>
                      Describe the image you want (optional)
                    </label>
                    <textarea
                      id="cp-image-idea"
                      aria-describedby="cp-image-idea-help"
                      className={`${field} min-h-[4rem]`}
                      value={content.imageIdea}
                      maxLength={CONTENT_LIMITS.imageIdea}
                      onChange={(e) => set("imageIdea", e.target.value)}
                      placeholder="A red food truck at sunset, people queuing, tacos on the counter."
                    />
                    <p id="cp-image-idea-help" className="mt-1 text-xs text-[#8A93A8]">
                      A few lines on the scene, mood or colours. Used for Make an image and Regenerate. Images never include words, logos or real people.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="relative h-24 w-36 overflow-hidden rounded-lg bg-[#F7F8FC]">
                      {candidate?.status === "ready" ? (
                        <>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={imageUrl(candidate.id)} alt="AI image preview" className="h-full w-full object-cover" />
                          {content.assetId !== candidate.id && !readOnly ? (
                            <DeleteImageButton onClick={() => deleteImage(candidate.id)} disabled={deleting} />
                          ) : null}
                        </>
                      ) : (
                        <div className="flex h-full items-center justify-center px-2 text-center text-xs text-[#8A93A8]">
                          {candidate?.status === "pending" || requesting ? "Making your image…" : "No AI image yet"}
                        </div>
                      )}
                    </div>
                    <div className="flex flex-col gap-2">
                      <p className="text-sm font-bold text-indigo">AI image preview</p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => runAi("image", Boolean(candidate))}
                          disabled={requesting || candidate?.status === "pending" || readOnly}
                          className="rounded-xl border border-[#C9CFE0] px-3 py-2 text-sm font-semibold text-indigo hover:bg-[#F7F8FC] disabled:opacity-50"
                        >
                          {candidate ? "Regenerate image" : "Make an image"}
                        </button>
                        <button
                          type="button"
                          onClick={() => candidate && set("assetId", candidate.id)}
                          disabled={candidate?.status !== "ready" || content.assetId === candidate?.id || readOnly}
                          className="rounded-xl bg-violet px-3 py-2 text-sm font-bold text-white disabled:opacity-50"
                        >
                          {candidate && content.assetId === candidate.id ? "Using this image" : "Use this image"}
                        </button>
                      </div>
                    </div>
                  </div>
                  {candidate?.status === "failed" ? <p className="text-sm text-[#B42318]" role="alert">{candidate.error || "The image couldn't be made."} Your chosen image is unchanged.</p> : null}
                  {imageReq && !imageReq.ok ? <p className="text-sm text-[#B42318]" role="alert">{imageReq.error}</p> : null}
                </div>
              ) : null}
              {imageTab === "upload" || !props.ai.imageOn ? (
              <UploadButton audience={props.audience} pageId={props.pageId} action={uploadAction} busy={uploading} disabled={readOnly} />
              ) : null}
              {uploadState && !uploadState.ok ? <p className="text-sm font-semibold text-[#B42318]" role="alert">{uploadState.error}</p> : null}
              {recentImages.length ? (
                <div>
                  <p className="mb-1 text-xs font-bold text-[#4E5872]">Or choose an earlier image</p>
                  <div className="flex flex-wrap gap-2">
                    {recentImages.map((img) => (
                      <div key={img.id} className="relative">
                        <button
                          type="button"
                          onClick={() => set("assetId", img.id)}
                          aria-label="Use this image"
                          aria-pressed={content.assetId === img.id}
                          className={`block h-12 w-16 overflow-hidden rounded-lg border-2 ${content.assetId === img.id ? "border-violet" : "border-transparent"}`}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={img.url} alt="" className="h-full w-full object-cover" />
                        </button>
                        {img.ai && content.assetId !== img.id && !readOnly ? <DeleteImageButton small onClick={() => deleteImage(img.id)} disabled={deleting} /> : null}
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
              {deleteState && !deleteState.ok ? <p className="text-sm text-[#B42318]" role="alert">{deleteState.error}</p> : null}
            </div>
          </div>
          {content.assetId ? (
            <div className="mt-4 grid gap-4 sm:grid-cols-3">
              <div className="sm:col-span-3">
                <TextField id="cp-alt" text="Image description (alt text)" value={content.altText} max={CONTENT_LIMITS.altText} invalid={errorField === "altText"} onChange={(v) => set("altText", v)} placeholder="Bright studio with plants and a sofa" />
              </div>
              <Range id="cp-fx" text="Crop left to right" value={content.focusX} onChange={(v) => set("focusX", v)} />
              <Range id="cp-fy" text="Crop top to bottom" value={content.focusY} onChange={(v) => set("focusY", v)} />
            </div>
          ) : null}
        </fieldset>

        <fieldset disabled={readOnly} className={card}>
          <h2 className="mb-4 text-xl font-extrabold text-indigo">Schedule</h2>
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor="cp-start" className={label}>
                Start date
              </label>
              <input id="cp-start" type="date" className={field} value={content.startDate} onChange={(e) => set("startDate", e.target.value)} />
            </div>
            <div>
              <label htmlFor="cp-end" className={label}>
                End date
              </label>
              <input id="cp-end" type="date" className={field} value={content.endDate} min={content.startDate || undefined} aria-invalid={errorField === "endDate"} onChange={(e) => set("endDate", e.target.value)} />
            </div>
            <div>
              <label htmlFor="cp-tz" className={label}>
                Time zone
              </label>
              <select id="cp-tz" className={field} value={timeZone} aria-invalid={errorField === "timeZone"} onChange={(e) => setTimeZone(e.target.value)}>
                {zones.map((zone) => (
                  <option key={zone} value={zone}>
                    {zone}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <p className="mt-2 text-xs text-[#8A93A8]">Pages start at midnight on the start date and end at the end of the end date, in this time zone.</p>
        </fieldset>

        <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-end gap-3 rounded-2xl border border-[#E6ECF7] bg-white/95 p-4 backdrop-blur">
          <div id="campaign-save-status" ref={errorRef} tabIndex={-1} className="mr-auto text-sm outline-none" role="status">
            {saveState && !saveState.ok ? <p className="font-semibold text-[#B42318]">{saveState.error}</p> : null}
            {!saveState && props.submitError ? <p className="font-semibold text-[#B42318]">{props.submitError}</p> : null}
            {saveState?.issues?.length ? (
              <ul className="mt-1 list-disc pl-5 text-[#B42318]">
                {saveState.issues.map((issue) => (
                  <li key={issue.field + issue.message}>{issue.message}</li>
                ))}
              </ul>
            ) : null}
            {saveState?.action === "buy_extra" ? (
              <Link href={props.basePath} className="font-semibold text-violet underline">
                {renderCampaignMessage(props.messages.editorBuyLink, {})}
              </Link>
            ) : saveState?.action === "upgrade" ? (
              <a href={props.audience === "business" ? "/business/plans" : "/billing"} className="font-semibold text-violet underline">
                See plans
              </a>
            ) : null}
            {props.approved && edited && !readOnly ? (
              <p className="font-semibold text-[#7A4B00]" data-testid="campaign-edit-warning">
                You&apos;ve changed an approved page. These changes won&apos;t be live until they&apos;re approved again.
              </p>
            ) : saveState?.ok && saveState.needsReview ? (
              <p className="font-semibold text-[#7A4B00]">Changes saved, not live yet. Send them for review to get them approved.</p>
            ) : saveState?.ok || (props.justSaved && !saveState && !props.submitError) ? (
              <p className="font-semibold text-[#027A48]">Draft saved.</p>
            ) : null}
            {props.canSubmit ? (
              <p className="text-xs text-[#8A93A8]">
                {renderCampaignMessage(props.approved ? props.messages.reviewHintChanges : props.messages.reviewHintNew, { minutes: props.reviewTargetMinutes })}
              </p>
            ) : null}
          </div>
          <Link href={props.basePath} className="rounded-xl px-4 py-2.5 text-sm font-semibold text-[#4E5872] hover:bg-[#F7F8FC]">
            Back to list
          </Link>
          <button type="submit" disabled={saving || readOnly} className="rounded-xl border border-[#C9CFE0] bg-white px-5 py-2.5 text-sm font-bold text-indigo hover:bg-[#F7F8FC] disabled:opacity-50">
            {saving ? "Saving…" : props.approved ? "Save changes" : "Save draft"}
          </button>
          {props.canSubmit ? (
            <button
              type="submit"
              name="intent"
              value="submit"
              disabled={saving || readOnly}
              className="rounded-xl bg-violet px-5 py-2.5 text-sm font-bold text-white hover:opacity-95 disabled:opacity-50"
            >
              {props.status === "draft" ? "Schedule page" : "Send changes for approval"}
            </button>
          ) : null}
        </div>
      </form>

      <aside className={`${card} h-fit xl:sticky xl:top-6`} aria-label="Preview">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-xl font-extrabold text-indigo">Preview</h2>
          <div className="flex rounded-xl bg-[#F1F3F9] p-1 text-xs font-bold" role="group" aria-label="Preview size">
            {(["mobile", "desktop"] as const).map((d) => (
              <button key={d} type="button" aria-pressed={device === d} onClick={() => setDevice(d)} className={`rounded-lg px-3 py-1.5 ${device === d ? "bg-white text-violet shadow-sm" : "text-[#4E5872]"}`}>
                {d === "mobile" ? "Mobile" : "Desktop"}
              </button>
            ))}
          </div>
        </div>
        {device === "mobile" ? (
          <div className="mx-auto w-full max-w-[19rem] rounded-[2.5rem] border-[10px] border-[#1B1F2E] bg-white shadow-lg">
            <div className="max-h-[34rem] overflow-y-auto rounded-[1.8rem]">
              <CampaignPublicLayout ownerName={props.ownerName} pageName={content.name} ownerImageUrl={props.ownerImageUrl} code={code} branding={props.branding} preview>
                <CampaignPageView content={content} ownerName={props.ownerName} imageUrl={imageUrl(content.assetId)} device="mobile" />
              </CampaignPublicLayout>
            </div>
          </div>
        ) : (
          <div className="overflow-hidden rounded-xl border border-[#E6ECF7]">
            {/* Half size: zoom shrinks the layout box too (unlike transform: scale), so no empty space is left under it. */}
            <div style={{ width: "100%", zoom: 0.5 }}>
              <CampaignPublicLayout ownerName={props.ownerName} pageName={content.name} ownerImageUrl={props.ownerImageUrl} code={code} branding={props.branding} preview>
                <div className="py-6">
                  <CampaignPageView content={content} ownerName={props.ownerName} imageUrl={imageUrl(content.assetId)} device="desktop" />
                </div>
              </CampaignPublicLayout>
            </div>
          </div>
        )}
        <p className="mt-3 text-center text-xs text-[#8A93A8]">INFLR.me/p/{code || "your-page"}</p>
      </aside>
    </div>
  );
}

function TextField(props: { id: string; text: string; value: string; max: number; onChange: (v: string) => void; placeholder?: string; invalid?: boolean; type?: string }) {
  return (
    <div>
      <label htmlFor={props.id} className={label}>
        {props.text}
      </label>
      <input
        id={props.id}
        type={props.type ?? "text"}
        className={field}
        value={props.value}
        maxLength={props.max}
        placeholder={props.placeholder}
        aria-invalid={props.invalid || undefined}
        onChange={(e) => props.onChange(e.target.value)}
      />
    </div>
  );
}

function TextArea(props: { id: string; text: string; value: string; max: number; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <div>
      <label htmlFor={props.id} className={label}>
        {props.text}
      </label>
      <textarea id={props.id} className={`${field} min-h-[5rem]`} value={props.value} maxLength={props.max} placeholder={props.placeholder} onChange={(e) => props.onChange(e.target.value)} />
      <p className="mt-1 text-right text-xs text-[#8A93A8]">
        {props.value.length}/{props.max}
      </p>
    </div>
  );
}

function Range(props: { id: string; text: string; value: number; onChange: (v: number) => void }) {
  return (
    <div>
      <label htmlFor={props.id} className="mb-1 block text-xs font-bold text-[#4E5872]">
        {props.text}
      </label>
      <input id={props.id} type="range" min={0} max={100} value={props.value} onChange={(e) => props.onChange(Number(e.target.value))} className="w-full accent-[#6D4AFF]" />
    </div>
  );
}

/** Upload sits outside the main form (nested forms aren't allowed), posted with its own small form. */
function UploadButton(props: { audience: string; pageId: string | null; action: (formData: FormData) => void; busy: boolean; disabled: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div>
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="sr-only"
        id="cp-upload"
        disabled={props.disabled}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          const data = new FormData();
          data.set("audience", props.audience);
          data.set("pageId", props.pageId ?? "");
          data.set("image", file);
          startTransition(() => props.action(data));
          e.target.value = "";
        }}
      />
      <label
        htmlFor="cp-upload"
        className={`inline-flex cursor-pointer items-center gap-2 rounded-xl border border-violet px-4 py-2.5 text-sm font-bold text-violet hover:bg-[#F1ECFF] ${props.disabled ? "pointer-events-none opacity-50" : ""}`}
      >
        {props.busy ? "Uploading…" : "Upload my image"}
      </label>
      <p className="mt-1 text-xs text-[#8A93A8]">JPG, PNG or WEBP, up to 5 MB.</p>
    </div>
  );
}

/** The X on an AI image the owner doesn't want. Deleting is permanent, so it asks first. */
function DeleteImageButton({ onClick, disabled, small }: { onClick: () => void; disabled?: boolean; small?: boolean }) {
  return (
    <button
      type="button"
      aria-label="Delete this AI image"
      title="Delete this AI image"
      disabled={disabled}
      onClick={() => {
        if (window.confirm("Delete this AI image? This can't be undone.")) onClick();
      }}
      className={`absolute flex items-center justify-center rounded-full bg-indigo/80 font-bold leading-none text-white shadow hover:bg-[#B42318] disabled:opacity-50 ${
        small ? "-right-1.5 -top-1.5 h-5 w-5 text-xs" : "right-1 top-1 h-6 w-6 text-sm"
      }`}
    >
      ×
    </button>
  );
}
