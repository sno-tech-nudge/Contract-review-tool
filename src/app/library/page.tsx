import { ClauseLibrary } from "@/components/library/ClauseLibrary";
import { blobEnabled } from "@/lib/storage";
import { loadLibrary } from "@/lib/library/load";
import { currentUser } from "@/lib/users";

export const dynamic = "force-dynamic";
export const metadata = { title: "Clause library · Contract review" };

export default async function LibraryPage() {
  const [{ clauses, standards, customs, starters }, me] = await Promise.all([loadLibrary(), currentUser()]);
  return <ClauseLibrary clauses={clauses} standards={standards} customs={customs} starters={starters} canEdit={me?.role !== "member"} directUpload={blobEnabled()} />;
}
