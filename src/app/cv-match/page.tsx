import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { isAuthenticated } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { CvMatchForm } from "@/components/CvMatchForm";

export default async function CvMatchPage() {
  if (!(await isAuthenticated())) {
    redirect("/login");
  }

  const cvCount = await prisma.cvVersion.count();

  return (
    <div className="max-w-6xl mx-auto space-y-6 animate-in fade-in duration-300">
      <div>
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors mb-3"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Back to Dashboard</span>
        </Link>
        <h1 className="text-3xl font-bold tracking-tight">CV Match</h1>
        <p className="text-muted-foreground mt-1">
          Paste any job description to find which of your saved CVs fits best —
          without adding the offer to your Inbox.
        </p>
      </div>

      <CvMatchForm cvCount={cvCount} />
    </div>
  );
}
