import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditPobBuild, auditPobBuildWithEngine } from "./audit.js";
import { parsePobBuild } from "./parser.js";

const xml = `<PathOfBuilding2><Build className="Duelist" level="90"/>
  <PlayerStat stat="CombinedDPS" value="400000"/><PlayerStat stat="TotalEHP" value="20000"/>
  <Config><ConfigSet id="1"><Input name="enemyIsBoss" string="Pinnacle"/>
  <Input name="useFrenzyCharges" boolean="true"/></ConfigSet></Config></PathOfBuilding2>`;

let server: http.Server;
let url = "";

beforeAll(async () => {
  server = http.createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify({ ok: true, result: { before: { stats: { FullDPS: 400000 } }, after: { stats: { FullDPS: 80000 } } } }),
      );
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(() => server.close());

describe("poe2_pob_audit assumed charges", () => {
  it("flags a single assumed charge type without the engine", () => {
    const flags = auditPobBuild(parsePobBuild(xml)).inflation_flags;
    expect(flags.find((f) => f.flag === "charges_assumed")?.reason).toContain("Frenzy");
  });

  it("measures how much assumed charges inflate DPS with the engine", async () => {
    const a = await auditPobBuildWithEngine(xml, { env: { POB_ENGINE_URL: url } });
    expect(a.inflation_flags.find((f) => f.flag === "charges_assumed")?.dps_discount_pct).toBe(80);
    expect(a.stats.dewatered_dps).toBe(80000);
    expect(a.summary_table?.sustainable.dps).toBe(80000);
  });
});
