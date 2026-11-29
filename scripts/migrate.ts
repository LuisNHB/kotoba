import { migrate } from "../src/server/db";
migrate();
console.log("SQLite migrations are up to date.");
