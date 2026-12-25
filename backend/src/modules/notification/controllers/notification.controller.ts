import type { Request, Response } from "express";
import Service from "../services/notification.service.js";
import { ApiError } from "../../../common/errors/ApiErrors.js";
import { z } from "zod";
const actor = (r: Request) => r.user!.userId;
const id = (r: Request) => String(r.params.id);
const ok = (r: Response, data: unknown) => r.json({ success: true, data });
export default {
  get: async (r: Request, s: Response) => ok(s, await Service.get(actor(r))),
  getById: async (r: Request, s: Response) =>
    ok(s, await Service.getById(id(r), actor(r))),
  latest: async (r: Request, s: Response) =>
    ok(s, await Service.latest(actor(r), Number(r.query.limit ?? 20))),
  unread: async (r: Request, s: Response) =>
    ok(s, await Service.unread(actor(r))),
  unreadCount: async (r: Request, s: Response) =>
    ok(s, { unread: await Service.unreadCount(actor(r)) }),
  markRead: async (r: Request, s: Response) =>
    ok(s, await Service.markRead(id(r), actor(r))),
  markAllRead: async (r: Request, s: Response) =>
    ok(s, await Service.markAllRead(actor(r))),
  update: async (r: Request, s: Response) =>
    ok(
      s,
      await Service.update(
        id(r),
        actor(r),
        z.object({ read: z.boolean() }).strict().parse(r.body),
      ),
    ),
  clear: async (r: Request, s: Response) =>
    ok(s, await Service.clear(actor(r))),
  create: () => {
    throw new ApiError(403, "Notifications are server generated.");
  },
};
