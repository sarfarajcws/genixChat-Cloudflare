import http from "node:http";
import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { prisma } from "./lib/prisma.js";
import { initSocket } from "./realtime/socket.js";
import { purgeEndedSessions } from "./services/session.service.js";
import { logError } from "./utils/securityLog.js";

const app = createApp();
const server = http.createServer(app);
const io = initSocket(server);

server.listen(env.port, () => {
  console.log(`Genix Chat server listening on http://localhost:${env.port} (${env.nodeEnv})`);
});

// Housekeeping: remove session rows that ended over a day ago (hourly).
const purge = setInterval(() => purgeEndedSessions().catch((err) => logError("session purge", err)), 60 * 60_000);
purge.unref();

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received, shutting down…`);
  // In-memory chats are destroyed with the process, by design (io.close disposes every runtime).
  io.close(); // also closes the HTTP server
  await prisma.$disconnect().catch(() => {});
  setTimeout(() => process.exit(0), 500).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("unhandledRejection", (err) => logError("unhandledRejection", err));
