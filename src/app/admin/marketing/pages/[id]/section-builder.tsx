"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { actionSaveSectionWork, actionSectionPhotos, actionSectionPhotoStatus, actionSectionsAi, actionUploadSectionImage } from "@/app/admin/marketing/pages/section-actions";
import {
  hasForm,
  item as blankItem,
  MAX_SECTIONS,
  newSection,
  SECTION_KINDS,
  SECTION_META,
  THEMES,
  type LandingSection,
  type SectionItem,
  type SectionKind,
  type ThemeKey,
} from "@/lib/marketing/sections";

const input = "mt-1 w-full rounded-lg border border-border bg-white px-3 py-2 text-sm font-normal text-indigo";
const label = "block text-sm font-semibold text-indigo";

const FIELD_LABELS: Partial<Record<keyof LandingSection, string>> = {
  eyebrow: "Small label above the title (optional)",
  title: "Title",
  accent: "Second line, in colour (optional)",
  line: "Text",
  ctaLabel: "Button label (empty hides the button)",
  ctaLink: "Button goes to (empty: the page's sign-up form)",
  secondaryLabel: "\u201cOpen a saved one\u201d link (empty hides it)",
  image: "Photo",
  url: "YouTube or Vimeo link",
  intervalSeconds: "Seconds per photo",
};

const ITEM_LABELS: Record<SectionKind, Partial<Record<keyof SectionItem, string>>> = {
  hero: { image: "Photo", title: "Description for screen readers" },
  stats: { value: "Number", line: "Label" },
  steps: { title: "Step", line: "Text" },
  examples: { image: "Photo", title: "Name or title", line: "Text" },
  text: {},
  form: {},
  faq: { title: "Question", line: "Answer" },
  video: {},
  cta: {},
};

/** The swatch drawn on a design tile: a rough picture of the design. */
const DESIGN_SWATCH: Record<string, string> = {
  split: "linear-gradient(90deg,var(--d) 50%,#9AA4B2 50%)",
  splitLeft: "linear-gradient(90deg,#9AA4B2 50%,var(--d) 50%)",
  full: "linear-gradient(90deg,var(--d) 30%,#9AA4B2)",
  centered: "linear-gradient(var(--d) 55%,#9AA4B2 55%)",
  trio: "repeating-linear-gradient(90deg,#9AA4B2 0 31%,var(--d) 31% 34%)",
  withForm: "linear-gradient(90deg,var(--d) 55%,#E9E5F5 55% 95%,var(--d) 95%)",
};

type SaveState = "idle" | "saving" | "saved" | "draft" | "error";

export function SectionBuilder({
  pageId,
  path,
  live,
  initialSections,
  initialTheme,
  hasDraft,
  canEdit,
  audience,
  photosSince,
}: {
  /** The admin's note on who the page is for; the AI writes for them. */
  audience: string;
  /** Set while AI photos are being made for the page: when the oldest one was asked for. */
  photosSince: string;
  pageId: string;
  path: string;
  live: boolean;
  initialSections: LandingSection[];
  initialTheme: ThemeKey;
  hasDraft: boolean;
  canEdit: boolean;
}) {
  const [sections, setSections] = useState(initialSections);
  const [theme, setTheme] = useState<ThemeKey>(initialTheme);
  const [selected, setSelected] = useState(initialSections[0]?.id ?? "");
  const [state, setState] = useState<SaveState>(hasDraft ? "draft" : "idle");
  const [message, setMessage] = useState("");
  const [version, setVersion] = useState(0);
  const [mode, setMode] = useState<"desktop" | "mobile">("desktop");
  const [adding, setAdding] = useState<SectionKind>("stats");
  const [dragging, setDragging] = useState("");
  const dirty = useRef(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const [note, setNote] = useState(audience);
  const [withPhotos, setWithPhotos] = useState(true);
  const [busy, setBusy] = useState("");
  const [aiMessage, setAiMessage] = useState("");
  const [confirmDesign, setConfirmDesign] = useState(false);
  const [since, setSince] = useState(photosSince);
  const [photosLeft, setPhotosLeft] = useState(photosSince ? 1 : 0);
  const applied = useRef(new Set<string>());

  // While AI photos are being made, each one is put into its section as soon as it is ready.
  useEffect(() => {
    if (!since) return;
    let stopped = false;
    const tick = async () => {
      const status = await actionSectionPhotoStatus({ id: pageId, since }).catch(() => null);
      if (stopped || !status) return;
      const fresh = status.ready.filter((photo) => !applied.current.has(photo.id));
      if (fresh.length) {
        fresh.forEach((photo) => applied.current.add(photo.id));
        // The photos are already saved with the page; putting them in here keeps the next save from undoing them.
        setSections((current) =>
          current.map((section) => {
            const mine = fresh.filter((photo) => photo.sectionId === section.id);
            if (!mine.length) return section;
            const next = { ...section, items: [...section.items] };
            for (const photo of mine) {
              if (photo.slot < 0) next.image = photo.path;
              else if (next.items[photo.slot]) next.items[photo.slot] = { ...next.items[photo.slot], image: photo.path };
            }
            return next;
          }),
        );
        setVersion((value) => value + 1);
      }
      if (status.failed.length) setAiMessage(`A photo could not be made: ${status.failed[0]}`);
      setPhotosLeft(status.pending);
      if (!status.pending) setSince("");
    };
    void tick();
    const timer = setInterval(tick, 4000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [since, pageId]);

  const runAi = async (mode: "design" | "rewrite" | "section", sectionId?: string) => {
    setBusy(mode === "section" ? `section:${sectionId}` : mode);
    setAiMessage("");
    setConfirmDesign(false);
    const result = await actionSectionsAi({ id: pageId, sections, theme, mode, sectionId, audience: note, photos: withPhotos }).catch(() => ({ ok: false as const, message: "The AI couldn't answer. Check your connection." }));
    setBusy("");
    if (!result.ok) {
      setAiMessage(result.message);
      return;
    }
    dirty.current = false;
    setSections(result.sections);
    setTheme(result.theme);
    setState(result.state);
    setVersion((value) => value + 1);
    if (mode === "design") setSelected(result.sections[0]?.id ?? "");
    if (result.photos) {
      setSince(result.since);
      setPhotosLeft(result.photos);
    }
    setAiMessage(`The AI ${mode === "design" ? "designed the page" : mode === "rewrite" ? "rewrote the words" : "rewrote this section"}. Check every line before you publish.`);
  };

  const newPhotos = async (sectionId: string) => {
    setBusy(`photos:${sectionId}`);
    setAiMessage("");
    const result = await actionSectionPhotos({ id: pageId, sections, theme, sectionId }).catch(() => ({ ok: false as const, message: "Could not ask for photos. Check your connection." }));
    setBusy("");
    if (!result.ok) return setAiMessage(result.message);
    dirty.current = false;
    setSince(result.since);
    setPhotosLeft(result.photos);
  };

  // Saves a moment after the last change; the preview reloads once it is saved.
  useEffect(() => {
    if (!dirty.current || !canEdit) return;
    setState("saving");
    const timer = setTimeout(async () => {
      const result = await actionSaveSectionWork({ id: pageId, sections, theme }).catch(() => ({ ok: false as const, message: "Could not save. Check your connection." }));
      if (result.ok) {
        setState(result.state);
        setMessage("");
        setVersion((value) => value + 1);
      } else {
        setState("error");
        setMessage(result.message);
      }
    }, 900);
    return () => clearTimeout(timer);
  }, [sections, theme, pageId, canEdit]);

  const change = useCallback((next: LandingSection[] | ((current: LandingSection[]) => LandingSection[])) => {
    dirty.current = true;
    setSections(next);
  }, []);

  const update = (id: string, patch: Partial<LandingSection>) => change((current) => current.map((section) => (section.id === id ? { ...section, ...patch } : section)));
  const move = (id: string, by: number) =>
    change((current) => {
      const from = current.findIndex((section) => section.id === id);
      const to = from + by;
      if (from < 0 || to < 0 || to >= current.length) return current;
      const next = [...current];
      const [row] = next.splice(from, 1);
      next.splice(to, 0, row);
      return next;
    });
  const moveTo = (id: string, beforeId: string) =>
    change((current) => {
      if (id === beforeId) return current;
      const row = current.find((section) => section.id === id);
      if (!row) return current;
      const rest = current.filter((section) => section.id !== id);
      const at = rest.findIndex((section) => section.id === beforeId);
      rest.splice(at < 0 ? rest.length : at, 0, row);
      return rest;
    });
  const remove = (id: string) => {
    change((current) => current.filter((section) => section.id !== id));
    if (selected === id) setSelected(sections.find((section) => section.id !== id)?.id ?? "");
  };
  const add = () => {
    if (sections.length >= MAX_SECTIONS) return;
    const section = newSection(adding);
    change((current) => {
      const at = current.findIndex((row) => row.id === selected);
      const next = [...current];
      next.splice(at < 0 ? next.length : at + 1, 0, section);
      return next;
    });
    setSelected(section.id);
  };

  // Clicking a section in the preview selects it here; selecting one here scrolls the preview to it.
  const wirePreview = useCallback(() => {
    const doc = frame.current?.contentDocument;
    if (!doc) return;
    doc.querySelectorAll<HTMLElement>("[data-section-id]").forEach((element) => {
      element.style.cursor = "pointer";
      element.addEventListener("click", (event) => {
        if ((event.target as HTMLElement).closest("a, button, input, select, textarea, summary")) return;
        setSelected(element.dataset.sectionId ?? "");
      });
    });
  }, []);
  useEffect(() => {
    const doc = frame.current?.contentDocument;
    doc?.querySelectorAll<HTMLElement>("[data-section-id]").forEach((element) => {
      element.style.outline = element.dataset.sectionId === selected ? "3px solid #6D28D9" : "";
      element.style.outlineOffset = "-3px";
      if (element.dataset.sectionId === selected) element.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
  }, [selected, version]);

  const current = sections.find((section) => section.id === selected) ?? null;
  const src = `${path}?admin_preview=1${live ? "&draft=1" : ""}`;
  const status =
    state === "saving" ? "Saving…" : state === "draft" ? "Changes saved as a draft. Visitors see them once you publish the changes." : state === "saved" ? "Saved." : state === "error" ? message : "";

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[17rem_minmax(0,26rem)_minmax(0,1fr)]">
      {/* Sections and page style */}
      <div className="card-surface space-y-4 p-4">
        <div>
          <h2 className="text-xs font-bold uppercase tracking-wider text-muted">Page sections</h2>
          <ol className="mt-2 space-y-1.5">
            {sections.map((section, index) => (
              <li
                key={section.id}
                draggable={canEdit}
                onDragStart={() => setDragging(section.id)}
                onDragOver={(event) => event.preventDefault()}
                onDrop={() => {
                  if (dragging) moveTo(dragging, section.id);
                  setDragging("");
                }}
                className={`flex items-center gap-2 rounded-xl border px-2 py-2 text-sm ${section.id === selected ? "border-2 border-[#6D28D9] bg-[#F5F0FF]" : "border-border bg-white"} ${section.hidden ? "opacity-60" : ""}`}
              >
                <span className="cursor-grab select-none text-[#B5B1CC]" aria-hidden>
                  ⋮⋮
                </span>
                <button type="button" onClick={() => setSelected(section.id)} className="min-w-0 flex-1 text-left">
                  <span className="block truncate font-semibold text-indigo">{SECTION_META[section.kind].label}</span>
                  <span className="block truncate text-xs text-muted">
                    {section.hidden ? "Hidden" : SECTION_META[section.kind].designs.find((design) => design.key === section.design)?.label}
                  </span>
                </button>
                {canEdit ? (
                  <span className="flex shrink-0 items-center gap-0.5 text-xs">
                    <button type="button" aria-label="Move up" disabled={index === 0} onClick={() => move(section.id, -1)} className="rounded px-1 text-muted hover:bg-[#EEE] disabled:opacity-30">
                      ↑
                    </button>
                    <button type="button" aria-label="Move down" disabled={index === sections.length - 1} onClick={() => move(section.id, 1)} className="rounded px-1 text-muted hover:bg-[#EEE] disabled:opacity-30">
                      ↓
                    </button>
                    <button type="button" onClick={() => update(section.id, { hidden: !section.hidden })} className="rounded px-1 text-muted hover:bg-[#EEE]">
                      {section.hidden ? "Show" : "Hide"}
                    </button>
                  </span>
                ) : null}
              </li>
            ))}
          </ol>
          {canEdit ? (
            <div className="mt-2 flex gap-2">
              <select value={adding} onChange={(event) => setAdding(event.target.value as SectionKind)} className="min-w-0 flex-1 rounded-lg border border-border px-2 py-1.5 text-sm text-indigo" aria-label="Section to add">
                {SECTION_KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {SECTION_META[kind].label}
                  </option>
                ))}
              </select>
              <button type="button" onClick={add} disabled={sections.length >= MAX_SECTIONS} className="rounded-lg bg-[#6D28D9] px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50">
                + Add
              </button>
            </div>
          ) : null}
          <p className="mt-1 text-xs text-muted">{SECTION_META[adding].help} It goes below the selected section. Drag or use the arrows to reorder.</p>
        </div>
        <div>
          <h2 className="text-xs font-bold uppercase tracking-wider text-muted">Colour theme</h2>
          <div className="mt-2 flex flex-wrap gap-2">
            {(Object.keys(THEMES) as ThemeKey[]).map((key) => (
              <button
                key={key}
                type="button"
                disabled={!canEdit}
                onClick={() => {
                  dirty.current = true;
                  setTheme(key);
                }}
                title={THEMES[key].label}
                aria-label={`${THEMES[key].label} theme`}
                aria-pressed={theme === key}
                className={`h-9 w-9 rounded-full border-[3px] border-white ${theme === key ? "ring-2 ring-[#6D28D9]" : "ring-1 ring-border"}`}
                style={{ background: `linear-gradient(135deg, ${THEMES[key].dark} 60%, ${THEMES[key].accent} 60%)` }}
              />
            ))}
          </div>
        </div>
        {canEdit ? (
          <div className="space-y-2 rounded-xl border border-[#E9D5FF] bg-[#FAF5FF] p-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-[#6D28D9]">AI</h2>
            <label className="block text-xs font-semibold text-indigo">
              Who is this page for
              <textarea value={note} onChange={(event) => setNote(event.target.value)} rows={3} maxLength={600} placeholder="Fitness creators in Lagos who want local gym deals" className={`${input} text-xs`} />
            </label>
            <label className="flex items-center gap-2 text-xs text-indigo">
              <input type="checkbox" checked={withPhotos} onChange={(event) => setWithPhotos(event.target.checked)} />
              Make new photos too
            </label>
            {confirmDesign ? (
              <div className="space-y-1 rounded-lg bg-white p-2 text-xs text-indigo">
                <p>This replaces every section with a new design. Your current sections are lost.</p>
                <span className="flex gap-3">
                  <button type="button" onClick={() => runAi("design")} className="font-semibold text-[#6D28D9] underline">
                    Design it
                  </button>
                  <button type="button" onClick={() => setConfirmDesign(false)} className="text-muted underline">
                    Cancel
                  </button>
                </span>
              </div>
            ) : (
              <button type="button" disabled={Boolean(busy)} onClick={() => setConfirmDesign(true)} className="w-full rounded-lg bg-[#7C3AED] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">
                {busy === "design" ? "Designing…" : "Design the whole page with AI"}
              </button>
            )}
            <button type="button" disabled={Boolean(busy)} onClick={() => runAi("rewrite")} className="w-full rounded-lg border border-[#C4B5FD] bg-white px-3 py-2 text-xs font-semibold text-[#6D28D9] disabled:opacity-50">
              {busy === "rewrite" ? "Writing…" : "Rewrite every section's words"}
            </button>
            {photosLeft ? <p className="text-xs text-[#6D28D9]">Making AI photos… they appear as each one is ready; keep editing.</p> : null}
            {aiMessage ? <p className="text-xs text-indigo">{aiMessage}</p> : null}
          </div>
        ) : null}
        {hasForm(sections) ? null : (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">This page has no sign-up form. Add a Sign-up form section, or pick the &quot;With form&quot; hero design, so visitors can sign up.</p>
        )}
        <p className={`text-xs ${state === "error" ? "font-semibold text-[#B42318]" : "text-muted"}`} role="status" aria-live="polite">
          {status}
        </p>
      </div>

      {/* The selected section */}
      <div className="card-surface space-y-4 p-4">
        {current ? (
          <SectionEditor
            key={current.id}
            section={current}
            canEdit={canEdit}
            busy={busy}
            onRewrite={() => runAi("section", current.id)}
            onPhotos={() => newPhotos(current.id)}
            onChange={(patch) => update(current.id, patch)}
            onRemove={() => remove(current.id)}
            themeDark={THEMES[theme].dark}
          />
        ) : (
          <p className="text-sm text-muted">Pick a section to edit it, or add one.</p>
        )}
      </div>

      {/* Preview */}
      <div className="space-y-2 xl:sticky xl:top-4">
        <div className="flex flex-wrap items-center gap-2">
          {(["desktop", "mobile"] as const).map((value) => (
            <button key={value} type="button" onClick={() => setMode(value)} className={`rounded-full px-3 py-1 text-xs font-semibold ${mode === value ? "bg-[#EDE9FE] text-[#5B21B6]" : "bg-[#F1F1F5] text-[#555]"}`}>
              {value === "desktop" ? "Desktop" : "Mobile"}
            </button>
          ))}
          <span className="text-xs text-muted">Click a section in the preview to edit it.</span>
          <a href={`${path}${live ? "?draft=1" : ""}`} target="_blank" rel="noreferrer" className="ml-auto text-xs font-semibold text-violet underline">
            Open in a new tab
          </a>
        </div>
        <div className="overflow-hidden rounded-xl border border-border bg-white">
          {mode === "desktop" ? (
            <div className="relative h-[42rem] w-full overflow-hidden">
              <iframe ref={frame} key={`d${version}`} src={src} onLoad={wirePreview} title="Desktop preview" className="absolute left-0 top-0 h-[1680px] w-[1440px] origin-top-left scale-[0.4] border-0" />
            </div>
          ) : (
            <div className="flex justify-center bg-[#F4F1FB] py-4">
              <iframe ref={frame} key={`m${version}`} src={src} onLoad={wirePreview} title="Mobile preview" className="h-[40rem] w-[360px] rounded-2xl border border-border bg-white" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function SectionEditor({
  section,
  canEdit,
  busy,
  onRewrite,
  onPhotos,
  onChange,
  onRemove,
  themeDark,
}: {
  section: LandingSection;
  canEdit: boolean;
  busy: string;
  onRewrite: () => void;
  onPhotos: () => void;
  onChange: (patch: Partial<LandingSection>) => void;
  onRemove: () => void;
  themeDark: string;
}) {
  const meta = SECTION_META[section.kind];
  const [confirm, setConfirm] = useState(false);
  const setItem = (index: number, patch: Partial<SectionItem>) => onChange({ items: section.items.map((row, at) => (at === index ? { ...row, ...patch } : row)) });
  const moveItem = (index: number, by: number) => {
    const to = index + by;
    if (to < 0 || to >= section.items.length) return;
    const items = [...section.items];
    const [row] = items.splice(index, 1);
    items.splice(to, 0, row);
    onChange({ items });
  };
  return (
    <fieldset disabled={!canEdit} className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-xs font-bold uppercase tracking-wider text-muted">{meta.label}</h2>
          <p className="text-xs text-muted">{meta.help}</p>
        </div>
        {confirm ? (
          <span className="flex shrink-0 gap-2 text-xs">
            <button type="button" onClick={onRemove} className="font-semibold text-[#B42318] underline">
              Remove it
            </button>
            <button type="button" onClick={() => setConfirm(false)} className="text-muted underline">
              Keep
            </button>
          </span>
        ) : (
          <button type="button" onClick={() => setConfirm(true)} className="shrink-0 text-xs text-[#B42318] underline">
            Remove section
          </button>
        )}
      </div>

      <div>
        <p className={label}>Design</p>
        <div className="mt-1 grid grid-cols-3 gap-2" style={{ ["--d" as string]: themeDark }}>
          {meta.designs.map((design) => (
            <button
              key={design.key}
              type="button"
              onClick={() => onChange({ design: design.key })}
              aria-pressed={section.design === design.key}
              className={`rounded-lg border bg-white p-1.5 text-center text-[11px] font-semibold text-indigo ${section.design === design.key ? "border-2 border-[#6D28D9]" : "border-border"}`}
            >
              <span className="mb-1 block h-10 rounded" style={{ background: DESIGN_SWATCH[design.key] ?? "linear-gradient(var(--d) 35%, #EEF0F4 35%)" }} />
              {design.label}
            </button>
          ))}
        </div>
      </div>

      {section.kind !== "stats" && section.kind !== "video" ? (
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={Boolean(busy)} onClick={onRewrite} className="rounded-lg border border-[#C4B5FD] bg-[#FAF5FF] px-3 py-1.5 text-xs font-semibold text-[#6D28D9] disabled:opacity-50">
            {busy === `section:${section.id}` ? "Writing…" : "✦ Rewrite this section with AI"}
          </button>
          {section.kind === "text" || SECTION_META[section.kind].items?.fields.includes("image") ? (
            <button type="button" disabled={Boolean(busy)} onClick={onPhotos} className="rounded-lg border border-[#C4B5FD] bg-[#FAF5FF] px-3 py-1.5 text-xs font-semibold text-[#6D28D9] disabled:opacity-50">
              {busy === `photos:${section.id}` ? "Asking…" : "✦ New AI photos"}
            </button>
          ) : null}
        </div>
      ) : null}

      {section.kind === "form" ? (
        <p className="rounded-lg bg-[#F4F1FB] px-3 py-2 text-xs text-indigo">The form itself is the page&apos;s sign-up form (Page settings). Leave the button label empty to keep the form&apos;s own.</p>
      ) : null}

      {meta.fields.map((field) =>
        field === "image" ? (
          <ImageField key={field} labelText={FIELD_LABELS.image!} value={section.image} onChange={(image) => onChange({ image })} />
        ) : field === "intervalSeconds" ? (
          <label key={field} className={label}>
            {FIELD_LABELS.intervalSeconds}
            <input type="number" min={3} max={20} value={section.intervalSeconds} onChange={(event) => onChange({ intervalSeconds: Number(event.target.value) || 6 })} className={`${input} w-24`} />
          </label>
        ) : field === "line" ? (
          <label key={field} className={label}>
            {FIELD_LABELS.line}
            <textarea rows={3} maxLength={600} value={section.line} onChange={(event) => onChange({ line: event.target.value })} className={input} />
          </label>
        ) : (
          <label key={field} className={label}>
            {field === "title" && section.kind === "hero" ? "Headline" : FIELD_LABELS[field]}
            <input
              value={String(section[field] ?? "")}
              maxLength={field === "url" || field === "ctaLink" ? 300 : 100}
              placeholder={field === "ctaLink" ? "#form, /pricing or https://…" : field === "url" ? "https://www.youtube.com/watch?v=…" : ""}
              onChange={(event) => onChange({ [field]: event.target.value } as Partial<LandingSection>)}
              className={input}
            />
          </label>
        ),
      )}

      {meta.items ? (
        <div className="space-y-2">
          <p className={label}>
            {meta.items.label}s ({section.items.length} of {meta.items.max})
          </p>
          <ol className="space-y-2">
            {section.items.map((row, index) => (
              <li key={index} className="space-y-2 rounded-xl border border-border bg-[#FAFAFD] p-3">
                <div className="flex items-center justify-between text-xs font-semibold text-muted">
                  <span>
                    {meta.items!.label} {index + 1}
                  </span>
                  <span className="flex gap-1">
                    <button type="button" aria-label="Move up" onClick={() => moveItem(index, -1)} disabled={index === 0} className="px-1 disabled:opacity-30">
                      ↑
                    </button>
                    <button type="button" aria-label="Move down" onClick={() => moveItem(index, 1)} disabled={index === section.items.length - 1} className="px-1 disabled:opacity-30">
                      ↓
                    </button>
                    <button type="button" onClick={() => onChange({ items: section.items.filter((_, at) => at !== index) })} className="px-1 text-[#B42318]">
                      Remove
                    </button>
                  </span>
                </div>
                {meta.items!.fields.map((field) =>
                  field === "image" ? (
                    <ImageField key={field} labelText={ITEM_LABELS[section.kind].image ?? "Photo"} value={row.image} onChange={(image) => setItem(index, { image })} />
                  ) : field === "line" && (section.kind === "faq" || section.kind === "steps" || section.kind === "examples") ? (
                    <label key={field} className={label}>
                      {ITEM_LABELS[section.kind].line}
                      <textarea rows={2} maxLength={400} value={row.line} onChange={(event) => setItem(index, { line: event.target.value })} className={input} />
                    </label>
                  ) : (
                    <label key={field} className={label}>
                      {ITEM_LABELS[section.kind][field]}
                      <input value={row[field]} maxLength={field === "value" ? 20 : 120} onChange={(event) => setItem(index, { [field]: event.target.value })} className={input} />
                    </label>
                  ),
                )}
              </li>
            ))}
          </ol>
          {section.items.length < meta.items.max ? (
            <button type="button" onClick={() => onChange({ items: [...section.items, blankItem({})] })} className="w-full rounded-xl border-2 border-dashed border-[#C9C3E6] py-2 text-sm font-semibold text-[#6D28D9]">
              + Add {meta.items.label.toLowerCase()}
            </button>
          ) : null}
        </div>
      ) : null}
    </fieldset>
  );
}

function ImageField({ labelText, value, onChange }: { labelText: string; value: string; onChange: (value: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  return (
    <div className="space-y-1">
      <p className={label}>{labelText}</p>
      <div className="flex items-center gap-2">
        {value ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={value} alt="" className="h-14 w-20 shrink-0 rounded-lg object-cover" />
        ) : (
          <span className="h-14 w-20 shrink-0 rounded-lg bg-[#EEF0F4]" />
        )}
        <div className="min-w-0 flex-1 space-y-1">
          <input value={value} onChange={(event) => onChange(event.target.value)} placeholder="/uploads/… or https://…" className={`${input} mt-0`} />
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-violet">
            <input
              type="file"
              accept="image/*"
              className="sr-only"
              onChange={async (event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (!file) return;
                setBusy(true);
                setProblem("");
                const data = new FormData();
                data.set("file", file);
                const result = await actionUploadSectionImage(data).catch(() => ({ ok: false as const, message: "Could not upload that image." }));
                setBusy(false);
                if (result.ok) onChange(result.path);
                else setProblem(result.message);
              }}
            />
            {busy ? "Uploading…" : "Upload a photo"}
          </label>
          {problem ? <p className="text-xs text-[#B42318]">{problem}</p> : null}
        </div>
      </div>
    </div>
  );
}
