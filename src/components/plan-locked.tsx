import Link from "next/link";

/** Shown in place of a feature the member's plan does not include. Limits come from Admin > Plans. */
export function PlanLockedPanel({
  title,
  body,
  href,
  cta = "See plans",
}: {
  title: string;
  body: string;
  href: string;
  cta?: string;
}) {
  return (
    <div className="card-surface p-8 text-center" data-plan-locked="true">
      <h2 className="font-display text-2xl font-bold text-indigo">{title}</h2>
      <p className="mx-auto mt-2 max-w-lg text-sm text-muted">{body}</p>
      <Link href={href} className="btn-primary mt-6 inline-flex">
        {cta} →
      </Link>
    </div>
  );
}
