import { NextResponse } from "next/server";
import { visitorCountry } from "@/lib/visitor-country";
import { renderWording } from "@/lib/wording/render";
import { getWording } from "@/lib/wording/store";

export const dynamic = "force-dynamic";

/** For the public banner: whether to show "not in your country yet", and its wording. No personal data. */
export async function GET() {
  const visitor = await visitorCountry().catch(() => null);
  if (!visitor?.code || visitor.status !== "off") {
    return NextResponse.json({ show: false, text: "", link: "" }, { headers: { "Cache-Control": "no-store" } });
  }
  const wording = await getWording();
  return NextResponse.json(
    {
      show: true,
      text: renderWording(wording["availability.banner"], { country: visitor.name }),
      link: renderWording(wording["availability.bannerLink"], {}),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
