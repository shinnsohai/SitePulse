"use client";

import { Pencil, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { deleteItem, saveTrade, setItemActive } from "@/app/admin/actions";
import { Field } from "@/components/admin/form-dialog";
import { NativeSelect } from "@/components/admin/native-select";
import { useAction } from "@/components/admin/use-action";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { Trade } from "@/lib/database.types";

const NEW = "\0new";

/** A trade dropdown that can also add one. Submits "trade", plus "new_trade" when adding. */
export function TradeField({ trades, current = "" }: { trades: Trade[]; current?: string }) {
  const id = useId();
  const [value, setValue] = useState(current);
  // A switched-off trade stays available to the workers who already have it.
  const options = trades.filter((t) => t.is_active || t.name === current);
  return (
    <>
      <div className="space-y-1.5">
        <Label htmlFor={id}>Trade</Label>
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

/** Adds, renames, switches off and deletes trades. */
export function TradesDialog({ trades, onClose }: { trades: Trade[]; onClose: () => void }) {
  const { pending, run } = useAction();
  const [editing, setEditing] = useState<Trade | null>(null);
  const [name, setName] = useState("");
  const edit = (trade: Trade | null) => {
    setEditing(trade);
    setName(trade?.name ?? "");
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-xl font-semibold">Trades</DialogTitle>
          <DialogDescription>
            Renaming a trade also updates past records. Switch off a trade to hide it from the dropdown.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => saveTrade(editing?.id ?? null, name), editing ? "Trade renamed" : "Trade added", () => edit(null));
          }}
        >
          <Input
            aria-label={editing ? `New name for ${editing.name}` : "New trade"}
            placeholder="New trade, such as Pipe Fitter"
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
        {trades.length === 0 && <p className="py-6 text-center text-muted-foreground">No trades yet.</p>}
        <ul className="divide-y">
          {trades.map((t) => (
            <li key={t.id} className="flex items-center gap-2 py-2">
              <span className={t.is_active ? "min-w-0 flex-1" : "min-w-0 flex-1 text-muted-foreground"}>{t.name}</span>
              <Switch
                aria-label={`${t.name} is active`}
                className="mr-2"
                checked={t.is_active}
                disabled={pending}
                onCheckedChange={(on) => run(() => setItemActive("trades", t.id, on), `${t.name} is ${on ? "on" : "off"}`)}
              />
              <Button variant="outline" size="icon" aria-label={`Rename ${t.name}`} onClick={() => edit(t)}>
                <Pencil aria-hidden />
              </Button>
              <Button
                variant="outline"
                size="icon"
                aria-label={`Delete ${t.name}`}
                disabled={pending}
                onClick={() => run(() => deleteItem("trades", t.id), `${t.name} deleted`, () => edit(null))}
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
