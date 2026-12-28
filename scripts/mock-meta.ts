import { DEMO, startMock } from "./mock-server";

const { url } = await startMock(Number(process.env.MOCK_PORT ?? 4010), { webhookDelay: 1500 });
console.log(`Demo services: ${url}`);
console.log("Connect a number in Settings with:", DEMO);
