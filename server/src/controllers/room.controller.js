import * as roomService from "../services/room.service.js";
import * as runtime from "../realtime/roomRuntime.js";
import { securityEvent } from "../utils/securityLog.js";

/*
 * Controllers apply the persistent change through the service layer first (which performs
 * all authorization), and only then fan out realtime effects.
 */

export async function listMyRooms(req, res) {
  res.json({ rooms: await roomService.listRoomsForUser(req.user.id) });
}

export async function createRoom(req, res) {
  const room = await roomService.createRoom(req.user.id, req.valid.body);
  runtime.markRecentJoin(room.id, req.user.id);
  runtime.notifyRoomsChanged(req.user.id);
  res.status(201).json({ room });
}

export async function joinRoom(req, res) {
  const { room, joined, raw } = await roomService.joinRoom(req.user.id, req.valid.body);
  if (joined) await runtime.onMemberJoined(raw, req.user);
  res.status(joined ? 201 : 200).json({ room, alreadyMember: !joined });
}

export async function getRoom(req, res) {
  res.json(await roomService.getRoomDetails(req.valid.params.code, req.user.id));
}

export async function updateSettings(req, res) {
  const { code } = req.valid.params;
  const { room, changes } = await roomService.updateSettings(code, req.user.id, req.valid.body);
  if (changes.length) {
    runtime.onRoomSettingsChanged(room, changes, req.user);
    securityEvent("admin_action", { action: `settings:${changes.join(",")}`, userId: req.user.id, roomId: room.id });
  }
  res.json(await roomService.getRoomDetails(code, req.user.id));
}

export async function leaveRoom(req, res) {
  const room = await roomService.leaveRoom(req.valid.params.code, req.user.id);
  await runtime.onMemberLeft(room, req.user);
  res.status(204).end();
}

export async function kickMember(req, res) {
  const { code, userId } = req.valid.params;
  const { room, target } = await roomService.kickMember(code, req.user.id, userId);
  await runtime.onMemberKicked(room, target);
  securityEvent("admin_action", { action: "kick", userId: req.user.id, roomId: room.id, targetId: target.id });
  res.status(204).end();
}

export async function banMember(req, res) {
  const { code, userId } = req.valid.params;
  const { room, target } = await roomService.banMember(code, req.user.id, userId);
  await runtime.onMemberBanned(room, target);
  securityEvent("admin_action", { action: "ban", userId: req.user.id, roomId: room.id, targetId: target.id });
  res.status(204).end();
}

export async function unbanMember(req, res) {
  const { code, userId } = req.valid.params;
  const { room, target } = await roomService.unbanMember(code, req.user.id, userId);
  runtime.onMemberUnbanned(room, target);
  securityEvent("admin_action", { action: "unban", userId: req.user.id, roomId: room.id, targetId: target.id });
  res.status(204).end();
}

export async function listBans(req, res) {
  res.json({ bans: await roomService.listBans(req.valid.params.code, req.user.id) });
}

export async function deleteRoom(req, res) {
  const { room, memberIds } = await roomService.deleteRoom(req.valid.params.code, req.user.id);
  runtime.onRoomDeleted(room, memberIds);
  securityEvent("admin_action", { action: "delete_room", userId: req.user.id, roomId: room.id });
  res.status(204).end();
}
