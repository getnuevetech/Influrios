"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdminAction } from "@/app/admin/guard";
import { parseDemoForm } from "@/lib/marketing/demo";
import { createDemoProfile, deleteDemoProfile, loadDemoSeedSet, setDemoStatus, updateDemoProfile } from "@/lib/marketing/demo-store";

const PATH = "/admin/marketing/demo-accounts";
const FIELDS = ["kind", "displayName", "handle", "title", "bio", "specialties", "city", "country", "languages", "socials", "offer", "need", "budgetMin", "budgetMax", "avatarSeed", "imageUrl"];

function back(params: Record<string, string>): never {
  revalidatePath(PATH);
  redirect(`${PATH}?${new URLSearchParams(params).toString()}`);
}

export async function actionLoadDemoSeed() {
  const session = await requireAdminAction("marketing.accounts");
  const report = await loadDemoSeedSet(session.email);
  back({ done: `Built-in set loaded: ${report.added} added, ${report.total - report.added} already here.` });
}

export async function actionSaveDemo(formData: FormData) {
  const session = await requireAdminAction("marketing.accounts");
  const id = String(formData.get("id") ?? "");
  const parsed = parseDemoForm(Object.fromEntries(FIELDS.map((key) => [key, formData.get(key)])));
  if (!parsed.ok) back({ error: parsed.problems.join(" "), ...(id ? { edit: id } : { add: "1" }) });
  if (id) await updateDemoProfile(id, parsed.values, session.email);
  else await createDemoProfile(parsed.values, session.email);
  back({ done: id ? "Demo account saved." : "Demo account added." });
}

export async function actionSetDemoStatus(formData: FormData) {
  const session = await requireAdminAction("marketing.accounts");
  const status = formData.get("status") === "active" ? "active" : "archived";
  await setDemoStatus(String(formData.get("id") ?? ""), status, session.email).catch(() => undefined);
  back({ done: status === "active" ? "Demo account active." : "Demo account archived." });
}

export async function actionDeleteDemo(formData: FormData) {
  const session = await requireAdminAction("marketing.accounts");
  if (String(formData.get("confirm") ?? "") !== "delete") back({ error: "Type delete to confirm." });
  await deleteDemoProfile(String(formData.get("id") ?? ""), session.email).catch(() => undefined);
  back({ done: "Demo account deleted." });
}
