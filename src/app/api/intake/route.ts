import { NextResponse } from "next/server";
import { handleError, jsonError, readContractUpload } from "@/lib/api";
import { placeFile } from "@/lib/intake/place";
import { currentUser } from "@/lib/users";

export const runtime = "nodejs";
export const maxDuration = 300; // long or scanned contracts and a cold start can take minutes

// One file from a folder, .zip or Google Drive download: the tool decides
// whether it is a contract (repository), a clause list (clause library) or
// neither. The browser sends the files a few at a time, each with its path.
export async function POST(request: Request) {
  try {
    const me = await currentUser();
    if (!me) return jsonError("Your sign-in has ended. Sign in again.", 401);
    return NextResponse.json(await placeFile(await readContractUpload(request), me));
  } catch (err) {
    return handleError(err);
  }
}
