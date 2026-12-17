import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { currentUser } from "@/lib/users";
import { documentMatches, hasContractOnFile } from "@/lib/register";
import { RegisterManager, type RegisterItem } from "@/components/register/RegisterManager";
import { fillMissingExpiry } from "@/lib/contracts/ingest";

export const dynamic = "force-dynamic";
export const metadata = { title: "Contract register · Contract review" };

// The team's contract register, with each row linked to the contract stored
// in the repository or under review, where there is one.
export default async function RegisterPage() {
  const me = await currentUser();
  if (!me) redirect("/login");
  await fillMissingExpiry();
  const [rows, docs] = await Promise.all([
    prisma.registerEntry.findMany({ orderBy: [{ programme: "asc" }, { counterparty: "asc" }, { entity: "asc" }] }),
    prisma.document.findMany({
      orderBy: { createdAt: "desc" },
      select: { id: true, kind: true, title: true, fileName: true, counterparty: true, entity: true, text: true, expiresOn: true, expirySource: true, reviews: { select: { id: true }, orderBy: { createdAt: "desc" }, take: 1 } },
    }),
  ]);
  const heads = docs.map((d) => ({ ...d, text: d.text.slice(0, 8000) }));

  const items: RegisterItem[] = rows.map(({ createdAt, updatedAt, ...r }) => {
    // a contract filed under the other entity belongs to that entity's row
    const linked = heads.filter((d) => (!r.entity || !d.entity || d.entity === r.entity) && documentMatches(r, d));
    const repo = linked.find((d) => d.kind === "REPOSITORY");
    const reviewed = linked.find((d) => d.kind === "REVIEW" && d.reviews[0]);
    return {
      ...r,
      onFile: hasContractOnFile(r),
      repository: repo ? { id: repo.id, title: repo.title } : null,
      // the register's own date wins; otherwise the stored contract's
      expiry: r.expiresOn ? { date: r.expiresOn, from: "register" } : repo?.expiresOn ? { date: repo.expiresOn, from: repo.expirySource } : null,
      review: reviewed ? { id: reviewed.reviews[0].id, title: reviewed.title } : null,
      updatedAt: updatedAt.toISOString(),
    };
  });

  return <RegisterManager items={items} canEdit={me.role !== "member"} />;
}
