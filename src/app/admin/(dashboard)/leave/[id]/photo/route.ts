import { z } from "zod";
import { requireAdmin } from "@/lib/admin-auth";
import { leavePhotoResponse } from "@/lib/leave-photos";

/** The database gives the path only after writing down which admin asked. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { supabase } = await requireAdmin();
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return leavePhotoResponse(null);
  const { data, error } = await supabase.rpc("open_leave_photo", { p_id: id.data });
  if (error) throw new Error(`Could not open the leave photo: ${error.message}`);
  return leavePhotoResponse(data);
}
