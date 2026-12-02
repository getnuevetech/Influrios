import { MemberFrame } from "@/components/account-shell";
import { requireCreatorSession } from "@/lib/account-audience";

export default async function PairingsLayout({ children }: { children: React.ReactNode }) {
  await requireCreatorSession("/collaboration/pairings");
  return <MemberFrame audience="creator">{children}</MemberFrame>;
}
