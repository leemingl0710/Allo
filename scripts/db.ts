/**
 * Docker 없이 로컬 개발용 PostgreSQL을 띄운다. (데이터: ./.pgdata, 포트 5433)
 * 사용: npm run db:start  (종료: Ctrl+C)
 */
import EmbeddedPostgres from "embedded-postgres";
import { existsSync } from "node:fs";
import { join } from "node:path";

const dataDir = join(process.cwd(), ".pgdata");
const pg = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: "allo",
  password: "allo",
  port: 5433,
  persistent: true,
});

async function main() {
  if (!existsSync(join(dataDir, "PG_VERSION"))) await pg.initialise();
  await pg.start();
  try {
    await pg.createDatabase("allo");
  } catch {
    /* 이미 존재 */
  }
  console.log("PostgreSQL ready: postgresql://allo:allo@localhost:5433/allo");
  const stop = async () => {
    await pg.stop();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
