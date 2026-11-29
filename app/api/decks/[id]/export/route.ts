import { getSession } from "@/src/server/session";
import { exportDeck } from "@/src/server/decks";
import { errorResponse } from "@/src/server/http";
import { insist } from "@/src/shared/errors";
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getSession();
    insist(session, "Sign in to download a deck.", 401);
    const deck = exportDeck(session.user.id, (await params).id);
    const filename = (deck.name.replace(/[^\p{L}\p{N}_-]+/gu, "-").slice(0, 80) || "deck") + ".json";
    return new Response(JSON.stringify(deck, null, 2) + "\n", {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "private, no-store",
        "Content-Disposition":
          "attachment; filename=\"kotoba-deck.json\"; filename*=UTF-8''" + encodeURIComponent(filename),
      },
    });
  } catch (e) {
    return errorResponse(e);
  }
}
