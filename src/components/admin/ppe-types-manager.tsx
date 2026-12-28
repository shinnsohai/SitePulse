"use client";

import { ChevronLeft, Pencil, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { deleteItem, saveListItem, savePpeSubItem, setItemActive } from "@/app/admin/actions";
import { SharedListNote, useAccess } from "@/components/admin/access";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { useAction } from "@/components/admin/use-action";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import type { ListItem, PpeSubItem } from "@/lib/database.types";

type Table = "ppe_items" | "ppe_sub_items";
type DialogState =
  | { name: "item"; item: ListItem | null }
  | { name: "sub"; item: ListItem; sub: PpeSubItem | null }
  | { name: "delete"; table: Table; row: ListItem }
  | null;

export function PpeTypesManager({ items, subItems }: { items: ListItem[]; subItems: PpeSubItem[] }) {
  const { pending, run } = useAction();
  const canEdit = useAccess().allCompanies;
  const [open, setOpen] = useState<DialogState>(null);
  const close = () => setOpen(null);

  const controls = (table: Table, row: ListItem, onEdit: () => void) => canEdit && (
    <div className="flex items-center gap-2">
      <Switch
        aria-label={`${row.name} is active`}
        className="mr-2"
        checked={row.is_active}
        disabled={pending}
        onCheckedChange={(on) => run(() => setItemActive(table, row.id, on), `${row.name} is ${on ? "on" : "off"}`)}
      />
      <Button variant="outline" size="icon" aria-label={`Rename ${row.name}`} onClick={onEdit}>
        <Pencil aria-hidden />
      </Button>
      <Button
        variant="outline"
        size="icon"
        aria-label={`Delete ${row.name}`}
        onClick={() => setOpen({ name: "delete", table, row })}
      >
        <Trash2 aria-hidden />
      </Button>
    </div>
  );

  return (
    <>
      <div>
        <Link href="/admin/ppe" className="inline-flex h-10 items-center gap-1 text-muted-foreground hover:text-foreground">
          <ChevronLeft aria-hidden className="size-4" /> PPE records
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-heading text-3xl font-semibold">PPE types</h1>
          {canEdit && (
            <Button onClick={() => setOpen({ name: "item", item: null })}>
              <Plus aria-hidden /> Add PPE type
            </Button>
          )}
        </div>
      </div>
      <SharedListNote />
      {items.length === 0 && <p className="py-16 text-center text-muted-foreground">No PPE types yet. Add one to start issuing.</p>}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        {items.map((item) => (
          <Card key={item.id}>
            <CardContent className="space-y-4">
              <div className="flex items-start justify-between gap-3">
                <h2 className={`font-heading text-xl font-semibold ${item.is_active ? "" : "text-muted-foreground"}`}>{item.name}</h2>
                {controls("ppe_items", item, () => setOpen({ name: "item", item }))}
              </div>
              <ul className="divide-y border-y empty:hidden">
                {subItems
                  .filter((s) => s.ppe_item_id === item.id)
                  .map((sub) => (
                    <li key={sub.id} className="flex items-center justify-between gap-3 py-2">
                      <span className={sub.is_active ? "min-w-0" : "min-w-0 text-muted-foreground"}>{sub.name}</span>
                      {controls("ppe_sub_items", sub, () => setOpen({ name: "sub", item, sub }))}
                    </li>
                  ))}
              </ul>
              {canEdit && (
                <Button variant="outline" onClick={() => setOpen({ name: "sub", item, sub: null })}>
                  <Plus aria-hidden /> Add sub-category
                </Button>
              )}
            </CardContent>
          </Card>
        ))}
      </div>

      {open?.name === "item" && (
        <FormDialog
          title={open.item ? `Rename ${open.item.name}` : "Add PPE type"}
          submitLabel="Save"
          pending={pending}
          onClose={close}
          onSubmit={(v) => run(() => saveListItem("ppe_items", open.item?.id ?? null, v.name), "PPE type saved", close)}
        >
          <Field label="Name" name="name" required maxLength={80} defaultValue={open.item?.name} hint="Such as Safety Shoes" />
        </FormDialog>
      )}
      {open?.name === "sub" && (
        <FormDialog
          title={open.sub ? `Rename ${open.sub.name}` : `Add sub-category to ${open.item.name}`}
          submitLabel="Save"
          pending={pending}
          onClose={close}
          onSubmit={(v) => run(() => savePpeSubItem(open.sub?.id ?? null, open.item.id, v.name), "Sub-category saved", close)}
        >
          <Field label="Name" name="name" required maxLength={80} defaultValue={open.sub?.name} hint="A kind or size, such as Size 9" />
        </FormDialog>
      )}
      {open?.name === "delete" && (
        <FormDialog
          title={`Delete ${open.row.name}?`}
          description={
            open.table === "ppe_items"
              ? "Its sub-categories will be deleted too. This cannot be undone."
              : "This cannot be undone."
          }
          submitLabel="Delete"
          destructive
          pending={pending}
          onClose={close}
          onSubmit={() => run(() => deleteItem(open.table, open.row.id), `${open.row.name} deleted`, close)}
        />
      )}
    </>
  );
}
