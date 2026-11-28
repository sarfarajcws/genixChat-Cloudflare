import * as inviteService from "../services/invite.service.js";
import * as runtime from "../realtime/roomRuntime.js";

/*
 * Invite tokens travel only in JSON bodies (never in request paths or query strings), so
 * they don't appear in infrastructure access logs. The raw token is returned once, at creation.
 */

export async function create(req, res) {
  const { room, invite, token } = await inviteService.createInvite(req.valid.params.code, req.user.id, req.valid.body);
  runtime.onInvitesChanged(room);
  res.status(201).json({ invite, token });
}

export async function list(req, res) {
  res.json({ invites: await inviteService.listInvites(req.valid.params.code, req.user.id) });
}

export async function revoke(req, res) {
  const { code, inviteId } = req.valid.params;
  const room = await inviteService.revokeInvite(code, req.user.id, inviteId);
  runtime.onInvitesChanged(room);
  res.status(204).end();
}

export async function preview(req, res) {
  res.json(await inviteService.previewInvite(req.user.id, req.valid.body.token));
}

export async function accept(req, res) {
  const { room, joined, raw } = await inviteService.acceptInvite(req.user.id, req.valid.body.token);
  if (joined) {
    await runtime.onMemberJoined(raw, req.user);
    runtime.onInvitesChanged(raw);
  }
  res.status(joined ? 201 : 200).json({ room, alreadyMember: !joined });
}
