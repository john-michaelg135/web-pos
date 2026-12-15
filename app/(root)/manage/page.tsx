import { redirect } from "next/navigation";
import { MANAGE_PATH } from "@/lib/portal/modules";

// Manage has one page so far: Settings (issue #164).
export default function ManagePage() {
  redirect(MANAGE_PATH);
}
