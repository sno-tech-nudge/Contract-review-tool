-- The team's contract register (see RegisterEntry in schema.prisma).
CREATE TABLE "RegisterEntry" (
    "id" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT '',
    "asOf" TEXT NOT NULL DEFAULT '',
    "programme" TEXT NOT NULL DEFAULT '',
    "counterparty" TEXT NOT NULL,
    "aliases" TEXT NOT NULL DEFAULT '',
    "purpose" TEXT NOT NULL DEFAULT '',
    "nature" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT '',
    "entity" TEXT NOT NULL DEFAULT '',
    "donor" TEXT NOT NULL DEFAULT '',
    "contractFile" TEXT NOT NULL DEFAULT '',
    "remarks" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RegisterEntry_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "RegisterEntry_source_idx" ON "RegisterEntry"("source");
