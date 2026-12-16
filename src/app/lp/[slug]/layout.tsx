import { FocusedLandingLayout } from "@/components/marketing/focused-layout";

/** Admin-made landing pages use the same logo header and slim footer as the four built-in pages. */
export default function Layout({ children }: { children: React.ReactNode }) {
  return <FocusedLandingLayout>{children}</FocusedLandingLayout>;
}
