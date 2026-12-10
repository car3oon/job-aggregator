import { redirect } from "next/navigation";
import { isAuthenticated } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getCleanupCountMatrix } from "@/lib/job-cleanup";
import { CleanupManager } from "@/components/CleanupManager";

export default async function CleanupSettingsPage() {
  if (!(await isAuthenticated())) {
    redirect("/login");
  }

  const initialMatrix = await getCleanupCountMatrix(prisma.job);

  return (
    <div className="bg-card text-card-foreground rounded-xl border shadow-sm p-6">
      <div className="mb-6">
        <h2 className="text-xl font-semibold">Database Cleanup</h2>
        <p className="text-xs text-muted-foreground mt-1">
          Review and remove old Expired or Rejected job offers. Inbox, Saved,
          and Applied offers are never deleted here.
        </p>
      </div>
      <CleanupManager initialMatrix={initialMatrix} />
    </div>
  );
}
