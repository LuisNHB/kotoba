import { z } from "zod";
import { checkOrigin, clearCookie, getSession, signIn } from "@/src/server/session";
import {
  authenticate,
  changePreferences,
  register,
  revokeSession,
  saveTeaching,
  settings,
  throttle,
} from "@/src/server/accounts";
import { deleteDeck, importDeck, updateDeck, readDeck } from "@/src/server/decks";
import { finishLocal, openPractice, submitAnswer } from "@/src/server/practice";
import { errorResponse, providerCall, readBody } from "@/src/server/http";
import { AppError, insist } from "@/src/shared/errors";
import { deckDifficulties, validateGeneratedDeck } from "@/src/content";
import { generateBatch, batchSize } from "@/src/shared/generation";
import { sqlite } from "@/src/server/db";
import * as provider from "@/src/providers";
import { apiKeyProviders } from "@/src/providers/types";

export const runtime = "nodejs";
const key = z.string().min(1).max(160),
  name = z.string().trim().min(1).max(80);
const level = z.enum(deckDifficulties);
const cursor = z.object({
  cardId: key,
  revision: z.int(),
  epoch: z.int(),
  seq: z.int().nonnegative(),
  round: z.string().max(100),
});
const credentials = z.object({ username: z.string().min(1).max(40), password: z.string().min(1).max(256) });
const batch = z.object({
  topic: z.string().trim().min(1).max(400),
  count: z.int().min(1).max(batchSize),
  difficulty: level,
  previous: z.array(z.string().max(1000)).max(100),
  connectionId: key,
  model: key,
});
async function dispatch(request: Request) {
  checkOrigin(request);
  const { action, data } = z
    .object({ action: z.string(), data: z.record(z.string(), z.unknown()).default({}) })
    .parse(await readBody(request));
  if (action === "login" || action === "register") {
    const { username, password } = credentials.parse(data);
    const ip =
      process.env.KOTOBA_TRUST_PROXY === "true" ? request.headers.get("x-real-ip") || "site" : "site";
    throttle("auth:" + ip, 100);
    const id =
      action === "login"
        ? await authenticate(username, password)
        : await register(username, password, z.string().min(1).max(150).parse(data.invite));
    await signIn(id);
    return {};
  }
  const session = await getSession();
  insist(session, "Sign in to continue.", 401);
  const uid = session.user.id;
  switch (action) {
    case "logout":
      revokeSession(session.sessionHash, uid);
      await clearCookie();
      return {};
    case "preferences": {
      const patch = z
        .object({
          mode: z.enum(["none", "external", "local"]).optional(),
          theme: z.enum(["light", "dark"]).optional(),
          selectedConnection: key.nullable().optional(),
        })
        .strict()
        .parse(data);
      insist(Object.keys(patch).length, "Choose a preference.");
      changePreferences(uid, patch);
      return settings(uid);
    }
    case "teaching":
      saveTeaching(uid, z.string().nullable().parse(data.text));
      return settings(uid);
    case "deck.read":
      return readDeck(uid, key.parse(data.id));
    case "deck.import":
      return { id: importDeck(uid, data.deck) };
    case "deck.save": {
      const { id, ids, version } = z
        .object({ id: key, ids: z.array(key.nullable()).max(500), version: z.int().positive() })
        .parse(data);
      updateDeck(uid, id, data.deck, ids, version);
      return { id };
    }
    case "deck.delete":
      deleteDeck(uid, key.parse(data.id));
      return {};
    case "practice.open":
      return openPractice(
        uid,
        key.parse(data.id),
        z.enum(["start", "resume", "original"]).default("resume").parse(data.review),
      );
    case "practice.submit":
      return submitAnswer(
        uid,
        z
          .object({
            deckId: key,
            cursor,
            id: z.uuid(),
            answer: z.string().max(2000),
            timeZone: z.string().max(100),
            skipLocal: z.boolean().optional(),
          })
          .parse(data),
        (owner, job) =>
          providerCall(() => provider.requestExternal(owner, { ...job, signal: request.signal })),
        request.signal,
      );
    case "practice.local":
      return finishLocal(uid, z.uuid().parse(data.id), data.grade);
    case "provider.add": {
      const args = z
        .object({
          kind: z.enum(apiKeyProviders),
          name,
          key: z.string().trim().min(1).max(2000),
          model: key.optional(),
        })
        .parse(data);
      await providerCall(() => provider.addKey(uid, args));
      break;
    }
    case "provider.update": {
      const { id, ...opts } = z
        .object({
          id: key,
          name: name.optional(),
          enabled: z.boolean().optional(),
          model: key.optional(),
          key: z.string().min(1).max(2000).optional(),
        })
        .strict()
        .parse(data);
      await providerCall(() => provider.updateConnection(uid, id, opts));
      break;
    }
    case "provider.refresh":
      await providerCall(() => provider.refreshModels(uid, key.parse(data.id)));
      break;
    case "provider.order": {
      const ids = z.array(key).max(100).parse(data.ids);
      await providerCall(async () => provider.reorderConnections(uid, ids));
      break;
    }
    case "provider.disconnect":
    case "provider.remove": {
      const id = key.parse(data.id);
      const outcome = await providerCall(() =>
        action === "provider.remove"
          ? provider.removeConnection(uid, id)
          : provider.disconnectConnection(uid, id),
      );
      return { connections: provider.listConnections(uid), ...outcome };
    }
    case "generate.batch": {
      const spec = batch.parse(data);
      let switchedTo: string | undefined;
      const deck = await generateBatch(spec, async (job, validate) => {
        const reply = await providerCall(() =>
          provider.requestExternal(uid, {
            ...job,
            validate,
            connectionId: spec.connectionId,
            model: spec.model,
            signal: request.signal,
          }),
        );
        if (reply.switchedTo) switchedTo = reply.switchedTo;
        return reply.value;
      });
      return { deck, switchedTo };
    }
    case "generate.finish": {
      const spec = z.object({ id: z.uuid(), difficulty: level, count: z.int().min(1).max(100) }).parse(data);
      const deck = validateGeneratedDeck(data.deck, spec);
      return sqlite
        .transaction(() => {
          const prior = sqlite
            .prepare("SELECT deck_id FROM generated_jobs WHERE user_id=? AND id=?")
            .get(uid, spec.id) as { deck_id: string | null } | undefined;
          if (prior) {
            insist(prior.deck_id, "The generated deck was deleted.", 409);
            return { id: prior.deck_id };
          }
          const id = importDeck(uid, deck);
          sqlite
            .prepare("INSERT INTO generated_jobs (id,user_id,deck_id) VALUES (?,?,?)")
            .run(spec.id, uid, id);
          return { id };
        })
        .immediate();
    }
    default:
      throw new AppError("Unknown action.", 404);
  }
  return { connections: provider.listConnections(uid) };
}
export async function POST(request: Request) {
  try {
    return Response.json(await dispatch(request), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}
