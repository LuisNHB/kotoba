import { migrate } from "../src/server/db";
import { createInvite } from "../src/server/accounts";
migrate();
const url = new URL(process.env.APP_ORIGIN || "http://localhost:3000");
url.searchParams.set("register", "1");
url.hash = "invite=" + createInvite();
console.log(
  "One private invitation, valid for 24 hours. Open or share this link directly with the learner.\n" +
    url.href,
);
