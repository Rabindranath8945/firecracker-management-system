import type { Request, Response } from "express";
import Service from "../services/security.service.js";
import { ApiError } from "../../../common/errors/ApiErrors.js";
const user = (r: Request) => r.user!.userId;
const id = (r: Request) => String(r.params.id);
const ok = (r: Response, data: unknown) => r.json({ success: true, data });
const disabled = () => {
  throw new ApiError(
    403,
    "This operation must use verified login or local device security.",
  );
};
const controller = {
  get: async (r: Request, s: Response) => ok(s, await Service.get(user(r))),
  getById: async (r: Request, s: Response) =>
    ok(s, await Service.getById(id(r), user(r))),
  getByUser: async (r: Request, s: Response) => {
    if (String(r.params.userId) !== user(r))
      throw new ApiError(404, "Security settings not found.");
    return ok(s, await Service.get(user(r)));
  },
  update: async (r: Request, s: Response) =>
    ok(s, await Service.update(id(r), user(r), r.body)),
  updateLockType: async (r: Request, s: Response) =>
    ok(s, await Service.update(id(r), user(r), r.body)),
  setPin: async (r: Request, s: Response) =>
    ok(s, await Service.setPin(id(r), user(r), r.body)),
  verifyPin: async (r: Request, s: Response) =>
    ok(s, await Service.verifyPin(id(r), user(r), r.body)),
  registerDevice: async (r: Request, s: Response) =>
    ok(
      s,
      await Service.registerDevice(id(r), user(r), r.user!.deviceId, r.body),
    ),
  updateDevice: async (r: Request, s: Response) => {
    if (String(r.params.deviceId) !== r.user!.deviceId)
      throw new ApiError(403, "Not current device.");
    return ok(
      s,
      await Service.registerDevice(id(r), user(r), r.user!.deviceId, r.body),
    );
  },
  removeDevice: async (r: Request, s: Response) =>
    ok(
      s,
      await Service.removeDevice(id(r), user(r), String(r.params.deviceId)),
    ),
  clearDevices: async (r: Request, s: Response) =>
    ok(s, await Service.removeDevice(id(r), user(r))),
  getCurrentDevice: async (r: Request, s: Response) =>
    ok(
      s,
      (await Service.get(user(r), id(r))).devices.find(
        (d) => d.deviceId === r.user!.deviceId,
      ) ?? null,
    ),
  findDevice: async (r: Request, s: Response) =>
    ok(
      s,
      (await Service.get(user(r), id(r))).devices.find(
        (d) => d.deviceId === String(r.params.deviceId),
      ) ?? null,
    ),
  removeSession: async (r: Request, s: Response) =>
    ok(s, await Service.logoutAll(id(r), user(r), String(r.params.sessionId))),
  logoutAll: async (r: Request, s: Response) =>
    ok(s, await Service.logoutAll(id(r), user(r))),
  enableBiometric: disabled,
  createSession: disabled,
  login: disabled,
  updateLastLogin: disabled,
  updateLastActive: disabled,
};
export default controller;
