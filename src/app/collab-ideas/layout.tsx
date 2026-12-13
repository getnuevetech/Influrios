import { TrafficBeacon } from "@/components/marketing/traffic-beacon";

/** Counts visits by channel for Marketing > Traffic. The page itself is unchanged. */
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <>
      {children}
      <TrafficBeacon page="influencer" />
    </>
  );
}
