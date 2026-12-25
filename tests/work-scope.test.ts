import { expect, it } from "vitest";
import { groupWorkers, scopeOptions, workerSites, workTree } from "@/lib/work-scope";

const pkg = (code: string, site: string | null) => ({ id: `id-${code}`, code, name: `${code} name`, site, is_active: true });
const sub = (id: string, code: string) => ({ id, code, name: id.toUpperCase(), package_id: `id-${code}`, is_active: true });
const packages = [pkg("CSA", "North"), pkg("LIFT", "North"), pkg("MECH", null), pkg("PIPE", "East")];
const subPackages = [sub("l2", "LIFT"), sub("l10", "LIFT"), sub("b1", "CSA")];
const worker = (id: string, held: string[] = [], subs: string[] = [], sites: string[] = []) => ({ id, packages: held, sub_packages: subs, sites });

it("orders sites by name and keeps packages without a site at the end", () => {
  const tree = workTree(packages, subPackages);
  expect(tree.map((s) => [s.site, s.packages.map((p) => p.code)])).toEqual([
    ["East", ["PIPE"]],
    ["North", ["CSA", "LIFT"]],
    [null, ["MECH"]],
  ]);
  expect(tree[1].packages[1].subPackages.map((s) => s.id)).toEqual(["l2", "l10"]); // L2 before L10
});

it("takes a worker's site from their packages, and the old label only without one", () => {
  expect(workerSites(worker("a", ["LIFT", "PIPE", "CSA"], [], ["Old"]), packages)).toEqual(["East", "North"]);
  expect(workerSites(worker("a", ["MECH"], [], ["Old"]), packages)).toEqual(["Old"]);
  expect(workerSites(worker("a", [], [], ["Old"]), packages)).toEqual(["Old"]);
});

it("lists each worker under every scope they are assigned to, and the rest as not assigned", () => {
  const rows = groupWorkers(
    [worker("a", ["LIFT"], ["l2", "l10"]), worker("b", ["LIFT", "MECH"]), worker("c"), worker("d", ["GONE"])],
    workTree(packages, subPackages),
  );
  expect(rows.map((g) => [g.path.join(" > "), g.workers.map((w) => w.id)])).toEqual([
    ["North > LIFT name", ["b"]],
    ["North > LIFT name > L2", ["a"]],
    ["North > LIFT name > L10", ["a"]],
    ["No site yet > MECH name", ["b"]],
    ["Not assigned", ["c", "d"]],
  ]);
});

it("offers only the packages and sub-packages inside what is already chosen", () => {
  const lists = { packages, subPackages };
  expect(scopeOptions(lists, { sites: ["North"], packages: [], subs: [] }).packages.map((p) => p.label)).toEqual(["CSA name", "LIFT name"]);
  expect(scopeOptions(lists, { sites: [], packages: ["id-LIFT"], subs: [] }).subPackages.map((s) => s.value)).toEqual(["l2", "l10"]);
  // Leaving a site also leaves what was chosen inside it.
  expect(scopeOptions(lists, { sites: ["East"], packages: ["id-LIFT", "id-PIPE"], subs: ["l2"] }).keep).toEqual({ packages: ["id-PIPE"], subs: [] });
});
