import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setImmediate as nextTurn } from "node:timers/promises";
import type { PracticeView } from "../src/shared/types";
import { gradingPrefix, starterDeck, type Grade } from "../src/content";
import { generateBatch, type ModelJob } from "../src/shared/generation";

let database: typeof import("../src/server/db"), accounts: typeof import("../src/server/accounts");
let decks: typeof import("../src/server/decks"), practice: typeof import("../src/server/practice");
let id: string;
before(async () => {
  process.env.KOTOBA_DB = ":memory:";
  database = await import("../src/server/db");
  assert.deepEqual(database.sqlite.prepare("SELECT id FROM users").all(), []);
  assert.deepEqual(database.sqlite.pragma("foreign_key_check"), []);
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
      assert.equal(miss.grade.verdict, "retry");
      assert.deepEqual(miss.grade.feedback, []);
      assert.equal("references" in miss, false);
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
test("continuing advances one sentence at a time until the end of the deck", async () => {
  const owner = "learner";
  const cards = starterDeck.cards.slice(0, 4);
  const deckId = decks.importDeck(owner, { ...starterDeck, cards });
  let view = practice.openPractice(owner, deckId);

  function move(direction: "next" | "previous" | "continue") {
    view = practice.openPractice(owner, deckId, "resume", { cursor: view.card!.cursor, direction });
  }
  async function answer() {
    const card = cards[view.card!.position - 1];
    const result = await practice.submitAnswer(owner, submission(view, card.answers[0].text), noModel);
    assert.equal(result.grade.verdict, "correct");
  }

  move("next");
  move("next");
  await answer();
  move("previous");
  await answer();
  move("continue");
  assert.equal(view.card?.position, 3);
  assert.equal(view.card?.passed, true);

  move("next");
  await answer();
  move("continue");
  assert.equal(view.card?.position, 1);
  await answer();
  move("continue");
  assert.equal(view.card, null);
  assert.equal(view.completed, 4);
});
test("regrading a completed sentence keeps its first completion in progress history", async () => {
  const owner = "learner";
  const first = practice.openPractice(owner, id);
  const answer = starterDeck.cards[0].answers[0].text;
  await practice.submitAnswer(owner, submission(first, answer), noModel);
  const progress = summary();
  const days = decks.history(owner);

  const second = practice.openPractice(owner, id);
  const previous = practice.openPractice(owner, id, "resume", {
    cursor: second.card!.cursor,
    direction: "previous",
  });
  assert.equal(previous.card?.position, 1);
  assert.equal(previous.card?.english, first.card?.english);
  await practice.submitAnswer(owner, submission(previous, answer), noModel);
  assert.deepEqual(summary(), progress);
  assert.deepEqual(decks.history(owner), days);
});
test("No AI accepts listed answers only, and external grading short-circuits authored references", async () => {
  let view = practice.openPractice("learner", id);
  await assert.rejects(practice.submitAnswer("learner", submission(view, "  "), noModel));
  assert.equal(summary().attempted, 0);
  const staticReply = await practice.submitAnswer(
    "learner",
    submission(view, "朝ごとに水を飲んでいます。"),
    noModel,
  );
  assert.equal(staticReply.grade.verdict, "retry");
  assert.deepEqual(staticReply.grade.feedback, []);
  assert.equal("references" in staticReply, false);
  database.sqlite.prepare("UPDATE users SET mode='external' WHERE id=?").run("learner");
  view = practice.openPractice("learner", id);
  const plain = starterDeck.cards[0].answers.find((a) => a.register === "plain")!;
  const reply = await practice.submitAnswer("learner", submission(view, plain.text), noModel);
  assert.equal(reply.grade.verdict, "correct");
  assert.equal(reply.grade.feedback[0].type, "tip");
  assert.equal("references" in reply, false);
});

test("bathroom question retries the misspellings and accepts the corrected answer without a final stop", async () => {
  const owner = "learner";
  const deckId = decks.importDeck(owner, {
    ...starterDeck,
    cards: [{
      english: "Where is the bathroom?",
      answers: [
        { text: "トイレはどこですか。", register: "polite", tip: null },
        { text: "お手洗いはどこですか。", register: "polite", tip: null },
      ],
    }],
  });
  database.sqlite.prepare("UPDATE users SET mode='external' WHERE id=?").run(owner);
  const spelling = {
    type: "correction" as const,
    quote: "トレル",
    occurrence: 1,
    replacement: "トイレ",
    explanation: "The loanword uses イレ after ト for the sounds in ‘toilet.’",
  };
  const particle = {
    type: "correction" as const,
    quote: "で",
    occurrence: 1,
    replacement: "は",
    explanation: "The particle は marks the bathroom as the topic of the question.",
  };
  let view = practice.openPractice(owner, deckId);
  for (const [original, feedback] of [
    ["トレルでどこですか", [spelling, particle]],
    ["トレルはどこですか", [spelling]],
  ] as const) {
    const retry: Grade = { verdict: "retry", feedback: [...feedback] };
    const result = await practice.submitAnswer(owner, submission(view, original), async (_owner, job) => {
      assert.equal(JSON.parse(job.input).original, original);
      assert.equal(job.system, gradingPrefix);
      return { value: job.validate(retry) };
    });
    assert.deepEqual(result.grade, retry);
    view = practice.openPractice(owner, deckId, "resume", { cursor: view.card!.cursor, direction: "retry" });
  }
  const result = await practice.submitAnswer(owner, submission(view, "トイレはどこですか"), noModel);
  assert.deepEqual(result.grade, correct);
  assert.equal(practice.openPractice(owner, deckId).card, null);
});

test("replayed results from before localized feedback preserve the verdict without revealing answers", async () => {
  const input = submission(practice.openPractice("learner", id), "毎朝に水を飲みます。");
  const result = await practice.submitAnswer("learner", input, noModel);
  const references = starterDeck.cards[0].answers;
  database.sqlite.prepare("UPDATE attempts SET result=? WHERE id=?").run(JSON.stringify({
    ...result,
    kind: "result",
    references,
    grade: {
      verdict: "retry",
      feedback: [{
        type: "correction",
        quote: input.answer,
        occurrence: 1,
        replacement: references[0].text,
        explanation: "Use " + references[0].text,
      }],
    },
  }), "learner:" + input.id);
  assert.deepEqual(await practice.submitAnswer("learner", input, noModel), result);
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
  assert.deepEqual(await practice.submitAnswer("learner", input, noModel), r[0]);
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
  const saved = decks.updateDeck(uid, id, file, [...revised.cards.slice(0, -1).map((c) => c.id!), null], revised.version!);
  assert.equal(saved.version, revised.version! + 1);
  assert.deepEqual(saved, decks.readDeck(uid, id));
  assert.equal(summary().completed, 0);
  assert.equal(summary().total, 10);
  assert.throws(() => decks.importDeck(uid, { ...file, schemaVersion: 2 }));
  assert.equal(decks.catalogue(uid).length, 1);
  const copy = decks.importDeck(uid, decks.exportDeck(uid, id));
  assert.notEqual(copy, id);
  assert.deepEqual(decks.exportDeck(uid, copy), file);
});
test("registration enforces unique usernames and keeps salts, sessions and starter copies private", async () => {
  const uid = await accounts.register("ReaderOne", "an-example-passphrase");
  await assert.rejects(accounts.register("readerone", "an-example-passphrase"), /username is already in use/);
  const other = await accounts.register("ReaderTwo", "an-example-passphrase");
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
    return validate({
      reviews: [{ card: 1, issue: passes === 1 ? "The Japanese says that someone sleeps at night." : null }],
    });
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
    return validate({ reviews: [{ card: 1, issue: null }] });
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
