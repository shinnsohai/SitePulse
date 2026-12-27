"use client";

import { Pencil, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { deleteItem, saveListItem, setItemActive } from "@/app/admin/actions";
import { Field } from "@/components/admin/form-dialog";
import { NativeSelect } from "@/components/admin/native-select";
import { useAction } from "@/components/admin/use-action";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { NO_EXPIRY } from "@/lib/certificates";
import type { ListTable } from "@/lib/reference-data";
import type { ListItem } from "@/lib/database.types";

/** PPE types have a page of their own, since they hold sub-categories. */
type Tab = Exclude<ListTable, "ppe_items">;
export type Lists = Record<Tab, ListItem[]>;

const TABS: Record<Tab, { title: string; one: string; example: string; note: string }> = {
  trades: {
    title: "Trades / designations",
    one: "trade",
    example: "Pipe Fitter",
    note: "Renaming a trade also updates past attendance records.",
  },
  permits: { title: "Certificates", one: "certificate", example: "Work at Height", note: "Renaming a certificate updates every worker who holds it." },
  sites: { title: "Sites", one: "site", example: "North Yard", note: "Renaming a site updates every worker assigned to it." },
};

const NEW = "\0new";

/** A trade dropdown that can also add one. Submits "trade", plus "new_trade" when adding. */
export function TradeField({ trades, current = "" }: { trades: ListItem[]; current?: string }) {
  const id = useId();
  const [value, setValue] = useState(current);
  // A switched-off trade stays available to the workers who already have it.
  const options = trades.filter((t) => t.is_active || t.name === current);
  return (
    <>
      <div className="space-y-1.5">
        <Label htmlFor={id}>Trade / designation</Label>
        <NativeSelect id={id} name="trade" required value={value} onChange={(e) => setValue(e.target.value)}>
          <option value="">Choose trade</option>
          {options.map((t) => (
            <option key={t.id}>{t.name}</option>
          ))}
          <option value={NEW}>+ Add new trade</option>
        </NativeSelect>
      </div>
      {value === NEW && <Field label="New trade" name="new_trade" required maxLength={80} autoFocus />}
    </>
  );
}

/** Tick boxes for something a worker can have several of. Submits one value for each ticked item. */
export function ChecklistField({
  label,
  name,
  items,
  current = [],
}: {
  label: string;
  name: string;
  /** `value` is what the worker holds, if that is not the name. */
  items: { id: string; name: string; is_active: boolean; value?: string }[];
  current?: string[];
}) {
  const options = items
    .map((i) => ({ ...i, value: i.value ?? i.name }))
    .filter((i) => i.is_active || current.includes(i.value));
  return (
    <fieldset className="rounded-lg border p-3">
      <legend className="px-1 text-sm font-medium">{label}</legend>
      {options.length === 0 && (
        <p className="text-sm text-muted-foreground">Nothing in this list yet. An admin can add it first.</p>
      )}
      <div className="grid max-h-40 gap-x-4 overflow-y-auto sm:grid-cols-2">
        {options.map((i) => (
          <label key={i.id} className="flex min-h-10 items-center gap-2.5 text-sm">
            <input
              type="checkbox"
              name={name}
              value={i.value}
              defaultChecked={current.includes(i.value)}
              className="size-4 shrink-0 accent-primary"
            />
            {i.name}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Certificates as tick boxes, each with its expiry once ticked. Submits "permits", and "expiry:" with the name, which holds a date or NO_EXPIRY. */
export function PermitsField({ permits, current = [], expiry = {} }: { permits: ListItem[]; current?: string[]; expiry?: Record<string, string> }) {
  const [held, setHeld] = useState(current);
  const [lasting, setLasting] = useState(current.filter((name) => expiry[name] === NO_EXPIRY));
  const options = permits.filter((p) => p.is_active || current.includes(p.name));
  return (
    <fieldset className="rounded-lg border p-3 sm:col-span-2">
      <legend className="px-1 text-sm font-medium">Certificates and expiry dates</legend>
      {options.length === 0 && (
        <p className="text-sm text-muted-foreground">Nothing in this list yet. An admin can add it first.</p>
      )}
      <div className="max-h-56 overflow-y-auto">
        {options.map(({ id, name }) => (
          <div key={id} className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <label className="flex min-h-10 items-center gap-2.5 text-sm">
              <input
                type="checkbox"
                name="permits"
                value={name}
                checked={held.includes(name)}
                onChange={(e) => setHeld(e.target.checked ? [...held, name] : held.filter((n) => n !== name))}
                className="size-4 shrink-0 accent-primary"
              />
              {name}
            </label>
            {held.includes(name) && (
              <div className="flex items-center gap-3">
                <label className="flex min-h-10 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    aria-label={`${name} has no expiry`}
                    checked={lasting.includes(name)}
                    onChange={(e) => setLasting(e.target.checked ? [...lasting, name] : lasting.filter((n) => n !== name))}
                    className="size-4 shrink-0 accent-primary"
                  />
                  No expiry
                </label>
                {lasting.includes(name) ? (
                  <input type="hidden" name={`expiry:${name}`} value={NO_EXPIRY} />
                ) : (
                  <Input
                    type="date" name={`expiry:${name}`} aria-label={`Expiry date of ${name}`} className="w-40"
                    defaultValue={expiry[name] === NO_EXPIRY ? "" : expiry[name]}
                  />
                )}
              </div>
            )}
          </div>
        ))}
      </div>
      <p className="mt-1 text-xs text-muted-foreground">Leave a date empty if you do not know it. Files are added on the Certificates page.</p>
    </fieldset>
  );
}

/** Adds, renames, switches off and deletes trades, certificates and sites. */
export function ListsDialog({ lists, onClose }: { lists: Lists; onClose: () => void }) {
  const [table, setTable] = useState<Tab>("trades");
  const tab = TABS[table];
  const items = lists[table];
  const { pending, run } = useAction();
  const [editing, setEditing] = useState<ListItem | null>(null);
  const [name, setName] = useState("");
  const edit = (item: ListItem | null) => {
    setEditing(item);
    setName(item?.name ?? "");
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-xl font-semibold">Lists</DialogTitle>
          <DialogDescription>{tab.note} Switch an item off to hide it from the worker form.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(TABS) as Tab[]).map((key) => (
            <Button
              key={key}
              size="sm"
              variant={key === table ? "default" : "outline"}
              aria-pressed={key === table}
              onClick={() => {
                setTable(key);
                edit(null);
              }}
            >
              {TABS[key].title}
            </Button>
          ))}
        </div>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => saveListItem(table, editing?.id ?? null, name), editing ? "Name changed" : `${name.trim()} added`, () => edit(null));
          }}
        >
          <Input
            aria-label={editing ? `New name for ${editing.name}` : `New ${tab.one}`}
            placeholder={`New ${tab.one}, such as ${tab.example}`}
            required
            maxLength={80}
            autoComplete="off"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          {editing && (
            <Button type="button" variant="outline" onClick={() => edit(null)}>
              Cancel
            </Button>
          )}
          <Button type="submit" disabled={pending}>
            {editing ? "Rename" : "Add"}
          </Button>
        </form>
        {items.length === 0 && <p className="py-6 text-center text-muted-foreground">Nothing here yet.</p>}
        <ul className="divide-y">
          {items.map((t) => (
            <li key={t.id} className="flex items-center gap-2 py-2">
              <span className={t.is_active ? "min-w-0 flex-1" : "min-w-0 flex-1 text-muted-foreground"}>{t.name}</span>
              <Switch
                aria-label={`${t.name} is active`}
                className="mr-2"
                checked={t.is_active}
                disabled={pending}
                onCheckedChange={(on) => run(() => setItemActive(table, t.id, on), `${t.name} is ${on ? "on" : "off"}`)}
              />
              <Button variant="outline" size="icon" aria-label={`Rename ${t.name}`} onClick={() => edit(t)}>
                <Pencil aria-hidden />
              </Button>
              <Button
                variant="outline"
                size="icon"
                aria-label={`Delete ${t.name}`}
                disabled={pending}
                onClick={() => run(() => deleteItem(table, t.id), `${t.name} deleted`, () => edit(null))}
              >
                <Trash2 aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
