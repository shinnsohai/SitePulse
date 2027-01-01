import { redirect } from "next/navigation";

/** A short address to type on the phone. */
export default function KioskAddress() {
  redirect("/worker/kiosk");
}
