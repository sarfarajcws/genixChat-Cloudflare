import * as sessionService from "../services/session.service.js";
import { clearSessionCookie } from "../utils/cookies.js";

export async function list(req, res) {
  res.json({ sessions: await sessionService.listSessions(req.user.id, req.session.id) });
}

export async function revoke(req, res) {
  const { id } = req.valid.params;
  await sessionService.revokeSession(req.user.id, id);
  if (id === req.session.id) clearSessionCookie(res);
  res.status(204).end();
}

export async function revokeOthers(req, res) {
  const revoked = await sessionService.revokeOtherSessions(req.user.id, req.session.id);
  res.json({ revoked });
}
