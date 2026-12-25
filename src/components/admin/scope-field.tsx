"use client";

import { useState } from "react";
import { ChecklistField } from "@/components/admin/lists";
import type { ListItem, Package, SubPackage, Worker } from "@/lib/database.types";
import { NO_SITE, workerSites, workTree } from "@/lib/work-scope";

export type ScopePackage = Pick<Package, "id" | "code" | "name" | "site" | "is_active">;
export type ScopeSubPackage = Pick<SubPackage, "id" | "code" | "name" | "package_id" | "is_active">;

const TICK = "size-4 shrink-0 accent-primary";

/**
 * Tick boxes for Site > Package > Sub-package. Submits "packages" (codes) and
 * "sub_packages" (IDs). A site label is asked for only while no ticked package gives one.
 */
export function ScopeField({
  packages,
  subPackages,
  sites,
  worker,
}: {
  packages: ScopePackage[];
  subPackages: ScopeSubPackage[];
  sites: ListItem[];
  worker?: Pick<Worker, "packages" | "sub_packages" | "sites">;
}) {
  const [held, setHeld] = useState(worker?.packages ?? []);
  const [areas, setAreas] = useState(worker?.sub_packages ?? []);
  const label = worker?.sites ?? [];
  // Something switched off stays available to the workers who already have it.
  const tree = workTree(
    packages.filter((p) => p.is_active || worker?.packages.includes(p.code)),
    subPackages.filter((s) => s.is_active || worker?.sub_packages.includes(s.id)),
  );
  const siteKnown = workerSites({ packages: held, sites: [] }, packages).length > 0;

  return (
    <>
      <fieldset className="rounded-lg border p-3 sm:col-span-2">
        <legend className="px-1 text-sm font-medium">Site, package and sub-package</legend>
        {tree.length === 0 && <p className="text-sm text-muted-foreground">No packages yet. Add them on the Packages page.</p>}
        <div className="max-h-64 space-y-3 overflow-y-auto">
          {tree.map(({ site, packages: inSite }) => (
            <div key={site ?? ""}>
              <p className="text-sm font-semibold">{site ?? NO_SITE}</p>
              {inSite.map((p) => (
                <div key={p.id} className="pl-3">
                  <label className="flex min-h-10 items-center gap-2.5 text-sm font-medium">
                    <input
                      type="checkbox"
                      name="packages"
                      value={p.code}
                      className={TICK}
                      checked={held.includes(p.code)}
                      onChange={(e) => {
                        setHeld(e.target.checked ? [...held, p.code] : held.filter((code) => code !== p.code));
                        if (!e.target.checked) setAreas(areas.filter((id) => !p.subPackages.some((s) => s.id === id)));
                      }}
                    />
                    {p.name}
                  </label>
                  <div className="grid gap-x-4 pl-7 sm:grid-cols-2">
                    {p.subPackages.map((s) => (
                      <label key={s.id} className="flex min-h-9 items-center gap-2.5 text-sm">
                        <input
                          type="checkbox"
                          name="sub_packages"
                          value={s.id}
                          className={TICK}
                          checked={areas.includes(s.id)}
                          onChange={(e) => {
                            setAreas(e.target.checked ? [...areas, s.id] : areas.filter((id) => id !== s.id));
                            if (e.target.checked && !held.includes(p.code)) setHeld([...held, p.code]);
                          }}
                        />
                        {s.name}
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
      </fieldset>
      {siteKnown ? (
        label.map((name) => <input key={name} type="hidden" name="sites" value={name} />)
      ) : (
        <ChecklistField label="Site, until a package gives one" name="sites" items={sites} current={label} />
      )}
    </>
  );
}
