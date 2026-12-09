import { prisma } from "../src/lib/db";
import { createSetupLink, SETUP_DAYS } from "../src/lib/setup-link";

// Account recovery when no admin can make a link from the Team page:
//   npm run setup-link -- <email> <site address>
// e.g. npm run setup-link -- person@example.org https://your-site.vercel.app
// Makes a new one-time setup link for that account, the same kind the Team
// page's "New link" button makes. The person opens it and sets a new password;
// the old one keeps working until then. Anyone who can run this already holds
// the database address, so it opens nothing new. It uses DATABASE_URL from
// .env; to reach the live database, set the live address in this terminal
// first (see README "Locked out"). Recorded on the Learning page.
const [emailArg, siteArg] = process.argv.slice(2).filter((a) => !a.startsWith("--"));

async function main() {
  const email = String(emailArg ?? "").trim().toLowerCase();
  if (!email || !siteArg) throw new Error("Usage: npm run setup-link -- <email> <site address, e.g. https://your-site.vercel.app>");
  let site: URL;
  try {
    site = new URL(siteArg);
  } catch {
    throw new Error(`"${siteArg}" is not a web address. Give the site's address, starting with https://`);
  }
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    const count = await prisma.user.count();
    throw new Error(`No account uses ${email}. This database has ${count} account${count === 1 ? "" : "s"}; check the email, and that DATABASE_URL points at the right database.`);
  }
  if (!user.active) throw new Error(`${user.name}'s account is switched off, so a setup link would not work. An admin can switch it back on from the Team page.`);
  const link = await createSetupLink(user.id, site.origin);
  await prisma.learningEvent.create({ data: { kind: "team", summary: `A new setup link for ${user.name} was made from the command line.`, userName: "" } });
  console.log(`New setup link for ${user.name} (${user.role}), valid for ${SETUP_DAYS} days and only once:\n\n${link}\n\nOpen it to set a new password. Any earlier setup link for this account no longer works.`);
}

main()
  .catch((err) => {
    console.error("✖", err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
