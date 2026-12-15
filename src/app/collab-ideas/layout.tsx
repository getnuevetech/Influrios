import { FocusedLandingLayout } from "@/components/marketing/focused-layout";
import { TrafficBeacon } from "@/components/marketing/traffic-beacon";

/** Logo header and slim footer, no site menu; counts visits by channel for Marketing > Traffic. */
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <FocusedLandingLayout>
      {children}
      <TrafficBeacon page="influencer" />
    </FocusedLandingLayout>
  );
}
