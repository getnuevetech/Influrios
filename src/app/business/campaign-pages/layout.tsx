import { MemberFrame } from "@/components/account-shell";
import { requireBusinessSession } from "@/lib/account-audience";

export default async function BusinessCampaignPagesLayout({ children }: { children: React.ReactNode }) {
  await requireBusinessSession("/business/campaign-pages");
  return <MemberFrame audience="business">{children}</MemberFrame>;
}
