import { main } from "../src/cli.ts";

const code = await main(["hivespeak", "bench"]);
process.exit(code);
