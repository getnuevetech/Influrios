import Image from "next/image";
import Link from "next/link";
import { CategoryGlyph, IconArrowRight, IconSearch } from "@/components/icons";
import { getCms } from "@/lib/cms";
import { getDirectory } from "@/lib/directory";
import { arrangeCategories, orderSpecialties, type CategoryNode } from "@/lib/category-layout";
import { publicCategoryImage } from "@/lib/seed-data";

export const dynamic = "force-dynamic";
export const metadata = { title: "Categories · Influrios" };

type Props = { searchParams: Promise<{ c?: string; q?: string }> };

const discoverHref = (slug: string) => `/discover?specialty=${encodeURIComponent(slug)}`;

function Tile({
  category,
  image,
  large = false,
  className = "",
}: {
  category: CategoryNode;
  image: string;
  large?: boolean;
  className?: string;
}) {
  const subtitle = category.children
    .slice(0, 2)
    .map((child) => child.name)
    .join(" · ");
  return (
    <Link
      href={`/categories?c=${encodeURIComponent(category.slug)}#specialties`}
      aria-label={`${category.name} specialties`}
      className={`group relative block overflow-hidden rounded-2xl bg-gradient-to-br from-[#111A5A] to-[#633CFF] ${className}`}
    >
      {image ? (
        <Image
          src={image}
          alt=""
          fill
          className="object-cover transition duration-500 group-hover:scale-[1.03]"
          sizes={large ? "(min-width: 1024px) 45vw, 100vw" : "(min-width: 1024px) 25vw, 50vw"}
          priority={large}
        />
      ) : (
        <span className="absolute inset-0 flex items-center justify-center text-white/80">
          <CategoryGlyph slug={category.slug} size={large ? 40 : 28} />
        </span>
      )}
      <span className="absolute inset-0 bg-gradient-to-t from-black/60 via-black/10 to-transparent" />
      <span className="absolute inset-x-0 bottom-0 p-3 sm:p-5">
        <span
          className={`block font-display font-bold leading-tight text-white drop-shadow ${
            large ? "text-2xl sm:text-3xl" : "text-lg sm:text-[1.75rem]"
          }`}
        >
          {category.name}
        </span>
        {large && subtitle ? (
          <span className="mt-0.5 block text-xs text-white/90 sm:text-lg">{subtitle}</span>
        ) : null}
      </span>
    </Link>
  );
}

export default async function CategoriesPage({ searchParams }: Props) {
  const params = await searchParams;
  const [directory, cms] = await Promise.all([getDirectory(), getCms()]);
  // How many directory influencers list each specialty, to lead with the busiest ones.
  const counts = new Map<string, number>();
  for (const creator of directory.creators) {
    for (const slug of creator.specialties) counts.set(slug, (counts.get(slug) ?? 0) + 1);
  }
  const categories: CategoryNode[] = directory.taxonomy
    .filter((node) => node.active)
    .map((node) => ({
      slug: node.slug,
      name: node.name,
      children: orderSpecialties(
        node.children.filter((child) => child.active).map((child) => ({ slug: child.slug, name: child.name })),
        counts,
      ),
    }));
  const imageFor = (slug: string) =>
    publicCategoryImage(slug, cms.categories.items.find((item) => item.slug === slug)?.image);
  const { featured, tiles, rest } = arrangeCategories(categories, params.c);

  const query = (params.q ?? "").trim().toLowerCase();
  const matches = query
    ? categories.flatMap((category) => {
        const own = category.name.toLowerCase().includes(query) ? [{ slug: category.slug, name: category.name, parent: "" }] : [];
        const children = category.children
          .filter((child) => child.name.toLowerCase().includes(query))
          .map((child) => ({ slug: child.slug, name: child.name, parent: category.name }));
        return [...own, ...children];
      })
    : [];

  return (
    <div className="bg-white">
      <div className="mx-auto max-w-[80rem] px-4 pb-14 pt-8 sm:px-6 lg:px-8 lg:pt-10">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between lg:gap-10">
          <h1 className="font-display text-[1.75rem] font-bold leading-tight tracking-tight text-[#1B1464] sm:text-5xl">
            Explore by category
          </h1>
          <form action="/categories" className="relative w-full lg:max-w-[41rem]">
            <IconSearch size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted" />
            <label htmlFor="category-search" className="sr-only">
              Search categories or specialities
            </label>
            <input
              id="category-search"
              name="q"
              type="search"
              defaultValue={params.q ?? ""}
              placeholder="Search categories or specialities"
              className="h-12 w-full rounded-xl border border-[#D5DAE6] bg-white pl-11 pr-4 text-base text-indigo placeholder:text-muted focus:border-violet focus:outline-none focus:ring-2 focus:ring-violet/20"
            />
          </form>
        </div>

        {query ? (
          <section className="mt-6 rounded-2xl border border-[#E4EBFF] p-5" aria-live="polite">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-display text-lg font-bold text-[#1B1464]">
                {matches.length ? `Matches for “${params.q?.trim()}”` : `Nothing matches “${params.q?.trim()}”`}
              </h2>
              <Link href="/categories" className="text-sm font-semibold text-violet hover:underline">
                Clear search
              </Link>
            </div>
            {matches.length ? (
              <ul className="mt-3 flex flex-wrap gap-2">
                {matches.map((match) => (
                  <li key={match.slug}>
                    <Link
                      href={discoverHref(match.slug)}
                      className="inline-flex rounded-xl border border-[#D5DAE6] px-4 py-2 text-sm font-semibold text-indigo hover:border-violet hover:text-violet"
                    >
                      {match.name}
                      {match.parent ? <span className="ml-1.5 font-normal text-muted">· {match.parent}</span> : null}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-sm text-muted">Try a broader word, or browse the categories below.</p>
            )}
          </section>
        ) : null}

        {featured ? (
          <section aria-label="Categories" className="mt-6 grid gap-2 sm:gap-1.5 lg:mt-8 lg:grid-cols-[minmax(0,1.8fr)_minmax(0,1fr)_minmax(0,1fr)] lg:grid-rows-2">
            <Tile
              category={featured}
              image={imageFor(featured.slug)}
              large
              className="aspect-[16/9] sm:aspect-[2/1] lg:row-span-2 lg:aspect-auto lg:min-h-[28rem]"
            />
            <div className="grid grid-cols-2 gap-2 sm:gap-1.5 lg:contents">
              {tiles.map((tile) => (
                <Tile key={tile.slug} category={tile} image={imageFor(tile.slug)} className="aspect-[4/3] lg:aspect-auto" />
              ))}
            </div>
          </section>
        ) : null}

        {featured ? (
          <section id="specialties" className="mt-8 scroll-mt-24 lg:mt-10">
            <h2 className="font-display text-xl font-bold text-[#1B1464] sm:text-3xl">Explore {featured.name} specialties</h2>
            <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              {featured.children.length ? (
                <ul className="flex flex-wrap items-start gap-2.5 sm:gap-4">
                  {featured.children.slice(0, 3).map((child, index) => (
                    <li key={child.slug}>
                      <Link
                        href={discoverHref(child.slug)}
                        className={`inline-flex min-w-[6rem] justify-center rounded-xl border px-5 py-2 text-sm sm:min-w-[9rem] sm:py-2.5 sm:text-base ${
                          index === 0
                            ? "border-violet font-semibold text-violet ring-1 ring-violet"
                            : "border-[#D5DAE6] text-indigo hover:border-violet hover:text-violet"
                        }`}
                      >
                        {child.name}
                      </Link>
                    </li>
                  ))}
                  {featured.children.length > 3 ? (
                    <li>
                      <details className="group">
                        <summary className="inline-flex min-w-[6rem] cursor-pointer list-none justify-center rounded-xl border border-dashed border-[#D5DAE6] px-5 py-2 text-sm text-muted hover:border-violet hover:text-violet sm:py-2.5 sm:text-base [&::-webkit-details-marker]:hidden">
                          <span className="group-open:hidden">+{featured.children.length - 3} more</span>
                          <span className="hidden group-open:inline">Fewer</span>
                        </summary>
                        <ul className="mt-2.5 flex flex-wrap gap-2.5 sm:gap-4">
                          {featured.children.slice(3).map((child) => (
                            <li key={child.slug}>
                              <Link
                                href={discoverHref(child.slug)}
                                className="inline-flex min-w-[6rem] justify-center rounded-xl border border-[#D5DAE6] px-5 py-2 text-sm text-indigo hover:border-violet hover:text-violet sm:min-w-[9rem] sm:py-2.5 sm:text-base"
                              >
                                {child.name}
                              </Link>
                            </li>
                          ))}
                        </ul>
                      </details>
                    </li>
                  ) : null}
                </ul>
              ) : (
                <p className="text-sm text-muted">No specialties listed yet.</p>
              )}
              <Link
                href={discoverHref(featured.slug)}
                className="inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold text-violet hover:underline sm:text-lg"
              >
                View {featured.name} influencers <IconArrowRight size={16} />
              </Link>
            </div>
          </section>
        ) : null}

        {rest.length ? (
          <section className="mt-8 border-t border-[#E4EBFF] pt-6 lg:mt-10 lg:flex lg:items-baseline lg:gap-12 lg:pt-8">
            <h2 className="shrink-0 font-display text-xl font-bold text-[#1B1464] sm:text-3xl">All categories</h2>
            <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-2 lg:mt-0 lg:gap-x-9">
              {rest.map((category) => (
                <li key={category.slug}>
                  <Link
                    href={`/categories?c=${encodeURIComponent(category.slug)}#specialties`}
                    className="text-sm font-medium text-violet hover:underline sm:text-lg"
                  >
                    {category.name}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </div>
  );
}
