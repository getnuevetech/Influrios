/**
 * One device at a time (person's rule, 16 Dec): when an account signs in on a new device, every earlier
 * session of that account ends, and open pages on the earlier device notice within SESSION_CHECK_SECONDS
 * and go to the sign-in page. An admin switch (Admin users > Sign-in security) allows several devices
 * instead. Not chosen yet means one device at a time. Applies to member accounts and to admins.
 */
import { prisma } from "@/lib/db";

export const MULTI_DEVICE_KEY = "auth.multi_device";
export type MultiDeviceMode = "deny" | "allow";
export const MULTI_DEVICE_MODE_LABEL: Record<MultiDeviceMode, string> = {
  deny: "One device at a time (a new sign-in signs out the other device)",
  allow: "Allow sign-in on several devices",
};
/** How often an open page asks whether its session is still live, while one device at a time is on. */
export const SESSION_CHECK_SECONDS = 5;
export const ENDED_ELSEWHERE_MESSAGE = "You were signed out because this account signed in on another device.";

export function readMultiDeviceMode(value: unknown): MultiDeviceMode {
  const mode = value && typeof value === "object" ? (value as { mode?: unknown }).mode : null;
  return mode === "allow" ? "allow" : "deny";
}

export async function getMultiDeviceMode(): Promise<MultiDeviceMode> {
  const row = await prisma.platformSetting.findUnique({ where: { key: MULTI_DEVICE_KEY } }).catch(() => null);
  return readMultiDeviceMode(row?.value);
}

export async function saveMultiDeviceMode(mode: MultiDeviceMode) {
  const value = { mode };
  await prisma.platformSetting.upsert({ where: { key: MULTI_DEVICE_KEY }, create: { key: MULTI_DEVICE_KEY, value }, update: { value } });
}

/** True when a new sign-in must end the account's other sessions. */
export async function oneDeviceAtATime() {
  return (await getMultiDeviceMode()) === "deny";
}
