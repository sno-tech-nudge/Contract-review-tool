import { randomBytes } from "node:crypto";
import { prisma } from "./db";
import { sha256 } from "./auth";

// One-time links people use to set their own password. Kept apart from
// users.ts (which needs Next's request context) so the command-line recovery
// script (scripts/setup-link.ts) makes links exactly as the Team page does.

export const SETUP_DAYS = 7;

// A new link replaces any earlier one; only its hash is stored.
export async function createSetupLink(userId: string, origin: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await prisma.user.update({
    where: { id: userId },
    data: { setupHash: await sha256(token), setupExpires: new Date(Date.now() + SETUP_DAYS * 24 * 60 * 60 * 1000) },
  });
  return `${origin}/setup?token=${token}`;
}
