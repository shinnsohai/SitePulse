import type { Package, SubPackage, Worker } from "@/lib/database.types";

export const NO_SITE = "No site yet";
export const NOT_ASSIGNED = "Not assigned";

type ScopePackage = Pick<Package, "id" | "code" | "name" | "site">;
type ScopeSub = Pick<SubPackage, "id" | "name" | "package_id">;
export type WorkSite<P, S> = { site: string | null; packages: (P & { subPackages: S[] })[] };

const byText = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

/** Site > Package > Sub-package, in name order. Packages without a site come last. */
export function workTree<P extends ScopePackage, S extends ScopeSub>(packages: P[], subPackages: S[]): WorkSite<P, S>[] {
  const sites = [...new Set(packages.map((p) => p.site))].sort((a, b) =>
    a === null ? 1 : b === null ? -1 : byText(a, b),
  );
  return sites.map((site) => ({
    site,
    packages: packages
      .filter((p) => p.site === site)
      .sort((a, b) => byText(a.name, b.name))
      .map((p) => ({
        ...p,
        subPackages: subPackages.filter((s) => s.package_id === p.id).sort((a, b) => byText(a.name, b.name)),
      })),
  }));
}

/** The sites of the worker's packages. The site label on the worker counts only when those have none. */
export function workerSites(
  worker: Pick<Worker, "packages" | "sites">,
  packages: Pick<Package, "code" | "site">[],
): string[] {
  const sites = packages.flatMap((p) => (p.site && worker.packages.includes(p.code) ? [p.site] : []));
  return sites.length > 0 ? [...new Set(sites)].sort(byText) : worker.sites;
}

export type WorkerGroup<W> = { path: string[]; workers: W[] };

/**
 * Workers under each scope they are assigned to, so someone with two packages
 * is listed twice. Without a sub-package they sit directly under the package.
 */
export function groupWorkers<W extends Pick<Worker, "packages" | "sub_packages">, P extends ScopePackage, S extends ScopeSub>(
  workers: W[],
  tree: WorkSite<P, S>[],
): WorkerGroup<W>[] {
  const groups: WorkerGroup<W>[] = [];
  const add = (path: string[], found: W[]) => found.length > 0 && groups.push({ path, workers: found });
  const known = new Set<string>();
  for (const { site, packages } of tree) {
    for (const p of packages) {
      known.add(p.code);
      const path = [site ?? NO_SITE, p.name];
      const held = workers.filter((w) => w.packages.includes(p.code));
      add(path, held.filter((w) => !p.subPackages.some((s) => w.sub_packages.includes(s.id))));
      for (const s of p.subPackages) add([...path, s.name], held.filter((w) => w.sub_packages.includes(s.id)));
    }
  }
  add([NOT_ASSIGNED], workers.filter((w) => !w.packages.some((code) => known.has(code))));
  return groups;
}

export type ScopeChoice = { sites: string[]; packages: string[]; subs: string[] };

/** What the site, package and sub-package filters offer, and which choices still fit. */
export function scopeOptions(
  lists: { packages: Pick<Package, "id" | "name" | "site">[]; subPackages: ScopeSub[] },
  chosen: ScopeChoice,
) {
  const packages = lists.packages.filter((p) => chosen.sites.length === 0 || chosen.sites.includes(p.site ?? ""));
  const held = packages.filter((p) => chosen.packages.includes(p.id));
  const subPackages = lists.subPackages.filter((s) => held.some((p) => p.id === s.package_id));
  // A site is named only where it helps to tell two packages apart.
  const severalSites = new Set(packages.map((p) => p.site)).size > 1;
  const label = (p: (typeof packages)[number]) => (severalSites ? `${p.site ?? NO_SITE} > ${p.name}` : p.name);
  return {
    sites: [...new Set(lists.packages.flatMap((p) => p.site ?? []))].sort(byText),
    packages: packages.map((p) => ({ value: p.id, label: label(p) })).sort((a, b) => byText(a.label, b.label)),
    subPackages: subPackages
      .map((s) => ({
        value: s.id,
        label: held.length > 1 ? `${held.find((p) => p.id === s.package_id)?.name} > ${s.name}` : s.name,
      }))
      .sort((a, b) => byText(a.label, b.label)),
    keep: {
      packages: held.map((p) => p.id),
      subs: chosen.subs.filter((id) => subPackages.some((s) => s.id === id)),
    },
  };
}

/** What a worker can choose from, with their own packages and areas marked and first. */
export type ClockScope = {
  packages: (Pick<Package, "id" | "name" | "site"> & { assigned: boolean })[];
  subPackages: (Pick<SubPackage, "id" | "name" | "package_id"> & { assigned: boolean })[];
};
export function clockScope(
  worker: Pick<Worker, "packages" | "sub_packages">,
  packages: Package[],
  subPackages: SubPackage[],
): ClockScope {
  const ownFirst = (a: { assigned: boolean }, b: { assigned: boolean }) => Number(b.assigned) - Number(a.assigned);
  return {
    packages: packages
      .filter((p) => p.is_active)
      .map(({ id, name, site, code }) => ({ id, name, site, assigned: worker.packages.includes(code) }))
      .sort(ownFirst),
    subPackages: subPackages
      .filter((s) => s.is_active)
      .map(({ id, name, package_id }) => ({ id, name, package_id, assigned: worker.sub_packages.includes(id) }))
      .sort(ownFirst),
  };
}
