import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { RepositoryDocument } from "@/components/repository/RepositoryDocument";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const doc = await prisma.document.findUnique({ where: { id }, select: { title: true } });
  return { title: doc ? `${doc.title} · Repository` : "Not found" };
}

export default async function RepositoryDocumentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const doc = await prisma.document.findFirst({
    where: { id, kind: "REPOSITORY" },
    include: { clauses: { orderBy: { position: "asc" }, select: { id: true, heading: true, text: true, clauseType: true, page: true } } },
  });
  if (!doc) notFound();

  return (
    <RepositoryDocument
      doc={{
        id: doc.id,
        title: doc.title,
        fileName: doc.fileName,
        mimeType: doc.mimeType,
        contractType: doc.contractType,
        entity: doc.entity,
        counterparty: doc.counterparty,
        tags: doc.tags.split(";").filter(Boolean).join(", "),
        isTemplate: doc.isTemplate,
        notes: doc.notes,
        status: doc.status,
        expiresOn: doc.expiresOn,
        expirySource: doc.expirySource,
        expiryQuote: doc.expiryQuote,
        expiryPage: doc.expiryPage,
        pageCount: doc.pageCount,
        scanned: doc.textSource === "ocr",
        size: doc.size,
        createdAt: doc.createdAt.toISOString(),
        text: doc.mimeType === "text/plain" ? doc.text : "",
      }}
      clauses={doc.clauses}
    />
  );
}
