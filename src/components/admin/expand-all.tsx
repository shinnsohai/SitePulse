import { ChevronsDownUp, ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";

type Props = {
  /** The groups on the page, and which of them are closed. */
  keys: string[];
  closed: string[];
  onChange: (closed: string[]) => void;
};

/** Opens or closes every group at once. */
export function ExpandAll({ keys, closed, onChange }: Props) {
  if (keys.length === 0) return null;
  const shut = keys.filter((key) => closed.includes(key)).length;
  return (
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" size="sm" disabled={shut === 0} onClick={() => onChange(closed.filter((key) => !keys.includes(key)))}>
        <ChevronsUpDown aria-hidden /> Expand all
      </Button>
      <Button variant="outline" size="sm" disabled={shut === keys.length} onClick={() => onChange([...new Set([...closed, ...keys])])}>
        <ChevronsDownUp aria-hidden /> Collapse all
      </Button>
    </div>
  );
}
