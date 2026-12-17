import { prisma } from "@/lib/db";
import { RepositoryBrowser } from "@/components/repository/RepositoryBrowser";
import { blobEnabled } from "@/lib/storage";
import { detectEntity } from "@/lib/contracts/entities";
import { fillMissingExpiry } from "@/lib/contracts/ingest";

export const dynamic = "force-dynamic";
export const metadata = { title: "Repository · Contract review" };

export default async function RepositoryPage() {
  await fillMissingExpiry();
  const docs = await prisma.document.findMany({
    where: { kind: "REPOSITORY" },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      title: true,
      fileName: true,
      contractType: true,
      entity: true,
      counterparty: true,
      tags: true,
      isTemplate: true,
      status: true,
      expiresOn: true,
      expirySource: true,
      textSource: true,
      pageCount: true,
      size: true,
      createdAt: true,
      text: true,
      _count: { select: { clauses: true } },
    },
  });

  // contracts added before entities existed: detect theirs once
  for (const d of docs.filter((x) => !x.entity)) {
    const entity = detectEntity(d.text);
    if (entity) {
      d.entity = entity;
      await prisma.document.update({ where: { id: d.id }, data: { entity } });
    }
  }

  return (
    <RepositoryBrowser
      directUpload={blobEnabled()}
      docs={docs.map((d) => ({
        id: d.id,
        title: d.title,
        fileName: d.fileName,
        contractType: d.contractType,
        entity: d.entity,
        counterparty: d.counterparty,
        tags: d.tags.split(";").filter(Boolean),
        isTemplate: d.isTemplate,
        status: d.status,
        expiresOn: d.expiresOn,
        expirySource: d.expirySource,
        scanned: d.textSource === "ocr",
        pageCount: d.pageCount,
        size: d.size,
        createdAt: d.createdAt.toISOString(),
        clauses: d._count.clauses,
        // a lower-cased slice of the text so search covers contents, not just titles
        search: `${d.title} ${d.counterparty} ${d.tags} ${d.fileName} ${d.text.slice(0, 12000)}`.toLowerCase(),
      }))}
    />
  );
}
