import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setImmediate as nextTurn } from "node:timers/promises";
import type { PracticeView } from "../src/shared/types";
import { defaultTeaching, starterDeck, type Grade } from "../src/content";
import { generateBatch, type ModelJob } from "../src/shared/generation";

let database: typeof import("../src/server/db"), accounts: typeof import("../src/server/accounts");
let decks: typeof import("../src/server/decks"), practice: typeof import("../src/server/practice");
let id: string;
before(async () => {
  process.env.KOTOBA_DB = ":memory:";
  database = await import("../src/server/db");
  database.migrate();
  database.migrate();
  accounts = await import("../src/server/accounts");
  decks = await import("../src/server/decks");
  practice = await import("../src/server/practice");
});
beforeEach(() => {
  database.sqlite.exec("DELETE FROM users");
  database.sqlite
    .prepare("INSERT INTO users(id, username, password_hash) VALUES (?,?,?)")
    .run("learner", "learner", "fixture");
  id = decks.importDeck("learner", starterDeck);
});
function submission(view: PracticeView, answer: string) {
  return { id: randomUUID(), deckId: view.deckId, cursor: view.card!.cursor, answer, timeZone: "Asia/Tokyo" };
}
const noModel = async (): Promise<never> => {
  throw new Error("Unexpected model call.");
};
const correct: Grade = { verdict: "correct", feedback: [] };
function summary() {
  return decks.catalogue("learner").find((d) => d.id === id)!;
}
test("an original pass with six first-time successes resumes immediately and reviews four misses separately", async () => {
  const owner = "learner";
  let view = practice.openPractice(owner, id);
  for (const [i, card] of starterDeck.cards.entries()) {
    assert.equal(view.card?.english, card.english);
    if (i % 3 === 0) {
      const wrong = submission(view, "わかりません。");
      const miss = await practice.submitAnswer(owner, wrong, noModel);
      assert.equal(miss.kind, "result");
      if (miss.kind === "result") {
        assert.equal(miss.grade.verdict, "retry");
        assert.deepEqual(miss.references, card.answers);
      }
      assert.deepEqual(await practice.submitAnswer(owner, wrong, noModel), miss);
      view = practice.openPractice(owner, id);
      assert.equal(view.card?.english, card.english);
    }
    const hit = submission(view, card.answers[0].text);
    await practice.submitAnswer(owner, hit, noModel);
    assert.equal(summary().completed, i + 1);
    view = practice.openPractice(owner, id);
  }
  assert.equal(view.card, null);
  assert.equal(view.missed, 4);
  const before = summary();
  assert.equal(before.firstCorrect, 6);
  assert.equal(before.attempted, 10);
  assert.equal(before.completed, 10);
  const days = decks.history(owner);
  assert.equal(
    days.reduce((sum, d) => sum + d.count, 0),
    10,
  );
  assert.match(days[0].day, /^\d{4}-\d{2}-\d{2}$/);
  view = practice.openPractice(owner, id, "start");
  for (const i of [0, 3, 6, 9]) {
    assert.equal(view.card?.english, starterDeck.cards[i].english);
    await practice.submitAnswer(owner, submission(view, starterDeck.cards[i].answers[0].text), noModel);
    if (i === 0) {
      const another = decks.importDeck(owner, starterDeck);
      practice.openPractice(owner, another);
      assert.notEqual(id, another);
    }
    view = practice.openPractice(owner, id);
  }
  assert.equal(view.card, null);
  assert.deepEqual(summary(), before);
  assert.deepEqual(decks.history(owner), days);
});
test("No AI accepts listed answers only, and both AI modes short-circuit their authored references", async () => {
  let view = practice.openPractice("learner", id);
  await assert.rejects(practice.submitAnswer("learner", submission(view, "  "), noModel));
  assert.equal(summary().attempted, 0);
  const staticReply = await practice.submitAnswer(
    "learner",
    submission(view, "朝ごとに水を飲んでいます。"),
    noModel,
  );
  assert.equal(staticReply.kind, "result");
  for (const mode of ["external", "local"]) {
    database.sqlite.prepare("UPDATE users SET mode=? WHERE id=?").run(mode, "learner");
    view = practice.openPractice("learner", id);
    const card = starterDeck.cards.find((c) => c.english === view.card?.english)!;
    const plain = card.answers.find((a) => a.register === "plain")!;
    const reply = await practice.submitAnswer("learner", submission(view, plain.text), noModel);
    assert.equal(reply.kind, "result");
    if (reply.kind === "result") {
      assert.equal(reply.grade.verdict, "correct");
      assert.equal(reply.grade.feedback[0].type, "tip");
      assert.equal(reply.references, undefined);
    }
  }
});
test("a failed grader has no verdict and retrying an unlisted answer can earn full credit", async () => {
  database.sqlite.prepare("UPDATE users SET mode='external' WHERE id='learner'").run();
  const input = submission(practice.openPractice("learner", id), "朝ごとに水を飲んでいます。");
  await assert.rejects(
    practice.submitAnswer("learner", input, async () => {
      throw new Error("Model unavailable");
    }),
  );
  assert.equal(summary().attempted, 0);
  const invalid: Grade = {
    verdict: "retry",
    feedback: [
      {
        type: "correction",
        quote: "ぬ",
        occurrence: 1,
        replacement: "に",
        explanation: "Bad anchor fixture.",
      },
    ],
  };
  await assert.rejects(practice.submitAnswer("learner", input, async () => ({ value: invalid })));
  assert.equal(summary().attempted, 0);
  let calls = 0;
  const grader = async () => {
    calls++;
    await nextTurn();
    return { value: correct, switchedTo: "Fallback" };
  };
  const r = await Promise.all([
    practice.submitAnswer("learner", input, grader),
    practice.submitAnswer("learner", input, grader),
  ]);
  assert.deepEqual(r[0], r[1]);
  assert.equal(calls, 1);
  assert.equal(summary().firstCorrect, 1);
  assert.equal((await practice.submitAnswer("learner", input, noModel)).kind, "result");
});
test("a browser can finish a pending local turn with No AI while the account stays on Local AI", async () => {
  const uid = "learner";
  accounts.changePreferences(uid, { mode: "local" });
  const view = practice.openPractice(uid, id);
  const answer = submission(view, "わかりません。");
  assert.equal((await practice.submitAnswer(uid, answer, noModel)).kind, "local");

  const fallback = await practice.submitAnswer(uid, { ...answer, skipLocal: true }, noModel);
  assert.deepEqual(fallback, {
    kind: "result", mode: "none", grade: { verdict: "retry", feedback: [] },
    references: starterDeck.cards[0].answers,
  });
  assert.deepEqual(practice.finishLocal(uid, answer.id, correct), fallback);
  assert.equal(accounts.settings(uid).mode, "local");
  const next = practice.openPractice(uid, id);
  assert.equal(next.mode, "local");
  assert.equal(next.card?.cursor.seq, 1);
  assert.equal((await practice.submitAnswer(uid, submission(next, "水を飲みます。"), noModel)).kind, "local");
});
test("local responses require an owner-bound pending request; edits, mode changes and other tabs invalidate stale work", async () => {
  const uid = "learner";
  accounts.changePreferences(uid, { mode: "local" });
  let view = practice.openPractice(uid, id);
  let input = submission(view, "私は毎朝お水を飲みます。");
  assert.equal((await practice.submitAnswer(uid, input, noModel)).kind, "local");
  assert.throws(() => practice.finishLocal("other", input.id, correct));
  assert.equal(summary().attempted, 0);
  const edit = decks.readDeck(uid, id),
    file = decks.exportDeck(uid, id);
  file.cards[0].english = "Every morning, I drink water.";
  decks.updateDeck(
    uid,
    id,
    file,
    edit.cards.map((c) => c.id!),
    edit.version!,
  );
  assert.throws(() => practice.finishLocal(uid, input.id, correct), /changed/);
  view = practice.openPractice(uid, id);
  input = submission(view, "私は毎朝お水を飲みます。");
  await practice.submitAnswer(uid, input, noModel);
  accounts.saveTeaching(uid, "Accept natural Japanese.");
  assert.throws(() => practice.finishLocal(uid, input.id, correct), /changed/);
  view = practice.openPractice(uid, id);
  const a = submission(view, "朝ごとに水を飲みます。"),
    b = submission(view, "毎朝お水を飲みます。");
  await practice.submitAnswer(uid, a, noModel);
  await practice.submitAnswer(uid, b, noModel);
  practice.finishLocal(uid, a.id, correct);
  assert.throws(() => practice.finishLocal(uid, b.id, correct), /already graded/);
  assert.equal(summary().completed, 1);
});
test("deck switch or card removal during a slow external response cannot record a verdict", async () => {
  const uid = "learner";
  database.sqlite.prepare("UPDATE users SET mode='external' WHERE id=?").run(uid);
  const second = decks.importDeck(uid, starterDeck);
  for (const reason of ["switch", "remove"]) {
    const view = practice.openPractice(uid, id);
    let resolve!: () => void;
    const pause = new Promise<void>((r) => {
      resolve = r;
    });
    const pending = practice.submitAnswer(uid, submission(view, "朝ごとに飲んでいます。"), async () => {
      await pause;
      return { value: correct };
    });
    if (reason === "switch") practice.openPractice(uid, second);
    else {
      const draft = decks.readDeck(uid, id),
        file = decks.exportDeck(uid, id);
      file.cards.shift();
      decks.updateDeck(
        uid,
        id,
        file,
        draft.cards.slice(1).map((c) => c.id!),
        draft.version!,
      );
    }
    resolve();
    await assert.rejects(pending);
    assert.equal(summary().attempted, 0);
  }
});
test("stable card IDs keep completion through editing and reordering, removal changes totals, invalid imports are atomic", async () => {
  const uid = "learner";
  await practice.submitAnswer(
    uid,
    submission(practice.openPractice(uid, id), starterDeck.cards[0].answers[0].text),
    noModel,
  );
  const draft = decks.readDeck(uid, id),
    file = decks.exportDeck(uid, id);
  file.cards.reverse();
  decks.updateDeck(uid, id, file, draft.cards.map((c) => c.id!).reverse(), draft.version!);
  assert.equal(summary().completed, 1);
  assert.equal(practice.openPractice(uid, id).card?.english, file.cards[0].english);
  const revised = decks.readDeck(uid, id);
  file.cards.pop();
  file.cards.push({
    english: "I drink tea.",
    answers: [{ text: "お茶を飲みます。", register: "polite", tip: null }],
  });
  decks.updateDeck(uid, id, file, [...revised.cards.slice(0, -1).map((c) => c.id!), null], revised.version!);
  assert.equal(summary().completed, 0);
  assert.equal(summary().total, 10);
  assert.throws(() => decks.importDeck(uid, { ...file, schemaVersion: 2 }));
  assert.equal(decks.catalogue(uid).length, 1);
  const copy = decks.importDeck(uid, decks.exportDeck(uid, id));
  assert.notEqual(copy, id);
  assert.deepEqual(decks.exportDeck(uid, copy), file);
});
test("invitations are single-use; salts, sessions, teaching and starter copies remain private", async () => {
  const invite = accounts.createInvite();
  const uid = await accounts.register("ReaderOne", "an-example-passphrase", invite);
  await assert.rejects(accounts.register("ReaderTwo", "an-example-passphrase", invite));
  const other = await accounts.register("ReaderTwo", "an-example-passphrase", accounts.createInvite());
  const { sqlite } = database;
  const hashes = sqlite.prepare("SELECT password_hash h FROM users WHERE id IN (?,?)").all(uid, other) as {
    h: string;
  }[];
  assert.notEqual(hashes[0].h, hashes[1].h);
  assert.match(hashes[0].h, /^\$argon2id\$.*m=65536,t=3/);
  const [first] = decks.catalogue(uid);
  assert.equal(decks.catalogue(other).length, 1);
  const content = decks.exportDeck(uid, first.id);
  assert.throws(() => decks.exportDeck(other, first.id));
  assert.throws(() => decks.deleteDeck(other, first.id));
  assert.throws(() => practice.openPractice(other, first.id));
  assert.throws(() => decks.updateDeck(other, first.id, content, [], 1));
  assert.deepEqual(content, starterDeck);
  accounts.saveTeaching(uid, "Practise Japanese.");
  assert.equal(accounts.settings(other).teaching, defaultTeaching);
  accounts.saveTeaching(uid, null);
  assert.equal(accounts.settings(uid).teaching, defaultTeaching);
  decks.deleteDeck(uid, first.id);
  assert.equal(await accounts.authenticate("readerone", "an-example-passphrase"), uid);
  assert.equal(decks.catalogue(uid).length, 0);
  const { token } = accounts.newSession(uid),
    session = accounts.lookupSession(token)!;
  assert.equal(session.user.id, uid);
  assert.equal(sqlite.prepare("SELECT 1 FROM sessions WHERE digest=?").get(token), undefined);
  accounts.revokeSession(session.sessionHash, uid);
  assert.equal(accounts.lookupSession(token), null);
  assert.equal(decks.catalogue(other)[0].completed, 0);
});
test("semantic review repairs a schema-valid mistranslation and rejects unresolved or repeated content", async () => {
  const sample = { ...starterDeck, cards: [starterDeck.cards[0]] },
    spec = { topic: "Morning", difficulty: "N5" as const, count: 1, previous: [] };
  const wrong = {
    ...sample,
    cards: [{ ...sample.cards[0], answers: [{ text: "夜に寝ます。", register: "polite", tip: null }] }],
  };
  const tasks: ModelJob[] = [];
  let passes = 0;
  const result = await generateBatch(spec, async (job, validate) => {
    tasks.push(job);
    if (job.task === "generate") return validate(passes++ === 0 ? wrong : sample);
    return {
      reviews: [{ card: 1, issue: passes === 1 ? "The Japanese says that someone sleeps at night." : null }],
    };
  });
  assert.deepEqual(result, sample);
  assert.deepEqual(
    tasks.map((t) => t.task),
    ["generate", "review", "generate", "review"],
  );
  assert.match(tasks[2].input, /sleeps at night/);
  await assert.rejects(
    generateBatch({ ...spec, previous: [sample.cards[0].english] }, async (_job, validate) =>
      validate(sample),
    ),
    /repeats/,
  );
  let failures = 0;
  await assert.rejects(
    generateBatch(spec, async () => {
      failures++;
      throw new Error("No connection available.");
    }),
    /No connection/,
  );
  assert.equal(failures, 1);
});

test("deck generation fixes a mislabeled polite ending before review without rewriting the Japanese", async () => {
  const spec = { topic: "Colors", difficulty: "N5" as const, count: 1, previous: [] };
  const answer = { text: "これは赤です。", register: "neutral", tip: null } as const;
  const raw = {
    ...starterDeck, cards: [{ english: "This is red.", answers: [answer] }],
  };
  let revisions = 0;
  const deck = await generateBatch(spec, async (job, validate) => {
    if (job.task === "generate") {
      revisions++;
      return validate(raw);
    }
    assert.deepEqual(JSON.parse(job.input).cards[0].answers[0], { ...answer, register: "polite" });
    return { reviews: [{ card: 1, issue: null }] };
  });
  assert.deepEqual(deck.cards[0].answers[0], { ...answer, register: "polite" });
  assert.equal(raw.cards[0].answers[0].register, "neutral");
  assert.equal(revisions, 1);
});

test("two learners can independently reuse the same client idempotency key", async () => {
  const other = "another-learner";
  database.sqlite
    .prepare("INSERT INTO users(id, username, password_hash) VALUES (?, ?, ?)")
    .run(other, other, "fixture");
  const anotherDeck = decks.importDeck(other, starterDeck);
  const answer = starterDeck.cards[0].answers[0].text;
  const first = submission(practice.openPractice("learner", id), answer);
  const second = { ...submission(practice.openPractice(other, anotherDeck), answer), id: first.id };
  await practice.submitAnswer("learner", first, noModel);
  await practice.submitAnswer(other, second, noModel);
  assert.equal(decks.catalogue("learner")[0].completed, 1);
  assert.equal(decks.catalogue(other)[0].completed, 1);
});
