import NotificationService from "../../notification/services/notification.service.js";
import mongoose, { Types } from "mongoose";
import { createHash, randomBytes } from "node:crypto";
import Invitation from "../models/invitation.model.js";
import Business from "../../business/models/business.model.js";
import { User } from "../../user/models/user.model.js";
import { ApiError } from "../../../common/errors/ApiErrors.js";
import { requireOwnedWorkspace } from "../../business/utils/require-owned-workspace.js";
import {
  USER_ROLES,
  USER_PERMISSIONS,
} from "../../user/constants/user.constants.js";
import {
  createInvitationSchema,
  type CreateInvitationInput,
} from "../validators/invitation.validator.js";
const hash = (token: string) => {
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/i.test(token))
    throw new ApiError(400, "Valid invitation token required.");
  return createHash("sha256").update(token).digest("hex");
};
const validId = (id: string) => {
  if (!Types.ObjectId.isValid(id))
    throw new ApiError(404, "Invitation not found.");
  return id;
};
const available = () => ({
  status: "PENDING" as const,
  expiresAt: { $gt: new Date() },
  $expr: { $lt: ["$usedCount", "$maxUses"] },
});
const projection = "-tokenHash -requestedGoogleId";
const member = {
  isActive: true,
  status: "ACTIVE" as const,
  owner: null,
  isOwner: false,
};
class InvitationService {
  private async scope(ownerId: string) {
    const ws = await requireOwnedWorkspace(ownerId);
    return { ownerId, businessId: ws.businessId };
  }
  async createInvitation(ownerId: string, input: CreateInvitationInput) {
    const scope = await this.scope(ownerId),
      data = createInvitationSchema.parse(input);
    if (data.role === "OWNER")
      throw new ApiError(403, "Cannot invite another owner.");
    const token = randomBytes(32).toString("hex");
    const invitation = await Invitation.create({
      ...scope,
      ...data,
      tokenHash: hash(token),
      expiresAt: new Date(Date.now() + 600000),
      createdBy: ownerId,
      maxUses: 1,
      usedCount: 0,
    });
    return { invitation, token };
  }
  async getInvitationById(id: string, ownerId: string) {
    const n = await Invitation.findOne({
      _id: validId(id),
      ...(await this.scope(ownerId)),
    }).select(projection);
    if (!n) throw new ApiError(404, "Invitation not found.");
    return n;
  }
  async getOwnerInvitations(ownerId: string) {
    return Invitation.find(await this.scope(ownerId))
      .select(projection)
      .sort({ createdAt: -1 })
      .limit(100);
  }
  async getPendingInvitations(ownerId: string) {
    return Invitation.find({ ...(await this.scope(ownerId)), ...available() })
      .select(projection)
      .sort({ createdAt: -1 })
      .limit(100);
  }
  async scanInvitation(token: string) {
    const n = await Invitation.findOne({
      tokenHash: hash(token),
      ...available(),
      role: { $ne: "OWNER" },
    }).select(projection);
    if (
      !n ||
      !(await Business.exists({
        _id: n.businessId,
        owner: n.ownerId,
        isActive: true,
        status: "ACTIVE",
      }))
    )
      throw new ApiError(404, "Invitation not found.");
    return n;
  }
  async attachJoinRequest(id: string, userId: string, token: string) {
    const tokenHash = hash(token);
    return mongoose.connection.transaction(async (s) => {
      const user = await User.findOneAndUpdate(
        { _id: userId, ...member },
        { $inc: { tokenVersion: 1 } },
        { session: s, returnDocument: "after" },
      );
      if (!user || (await Business.exists({ owner: userId }).session(s)))
        throw new ApiError(403, "Account already affiliated or inactive.");
      const invite = await Invitation.findOneAndUpdate(
        {
          _id: validId(id),
          tokenHash,
          ...available(),
          role: { $ne: "OWNER" },
          ownerId: { $ne: userId },
          $or: [{ requestedBy: null }, { requestedBy: userId }],
        },
        {
          $set: {
            requestedBy: userId,
            requestedEmail: user.email,
            requestedName: [user.firstName, user.lastName]
              .filter(Boolean)
              .join(" "),
            requestedProfilePicture: user.profilePicture,
          },
        },
        { session: s, returnDocument: "after" },
      ).select(projection);
      if (
        !invite ||
        !(await Business.exists({
          _id: invite.businessId,
          owner: invite.ownerId,
          isActive: true,
          status: "ACTIVE",
        }).session(s))
      )
        throw new ApiError(404, "Invitation not available.");
      await NotificationService.create(
        String(invite.ownerId),
        {
          type: "SYSTEM",
          title: "Join request",
          message: "An invitation join request is awaiting approval.",
          data: { invitationId: String(invite._id) },
        },
        String(invite.businessId),
        "join:" + String(invite._id),
        s,
      );
      return invite;
    });
  }
  async approveInvitation(id: string, ownerId: string) {
    const scope = await this.scope(ownerId);
    return mongoose.connection.transaction(async (s) => {
      const owner = await User.findOneAndUpdate(
        {
          _id: ownerId,
          currentBusiness: scope.businessId,
          isActive: true,
          status: "ACTIVE",
        },
        { $inc: { tokenVersion: 1 } },
        { session: s },
      );
      if (
        !owner ||
        !(await Business.exists({
          _id: scope.businessId,
          owner: ownerId,
          isActive: true,
          status: "ACTIVE",
        }).session(s))
      )
        throw new ApiError(403, "Owner workspace changed.");
      const invite = await Invitation.findOne({
        _id: validId(id),
        ...scope,
        ...available(),
      }).session(s);
      if (
        !invite ||
        !invite.requestedBy ||
        String(invite.requestedBy) === ownerId ||
        invite.role === "OWNER" ||
        !USER_ROLES.includes(invite.role) ||
        !invite.permissions.every((p) => USER_PERMISSIONS.includes(p))
      )
        throw new ApiError(409, "Invalid pending invitation.");
      if (await Business.exists({ owner: invite.requestedBy }).session(s))
        throw new ApiError(403, "Applicant already owns a business.");
      const employee = await User.findOneAndUpdate(
        { _id: invite.requestedBy, ...member },
        {
          $set: {
            owner: ownerId,
            currentBusiness: scope.businessId,
            role: invite.role,
            permissions: invite.permissions,
            isOwner: false,
          },
          $inc: { tokenVersion: 1 },
        },
        { session: s, returnDocument: "after", runValidators: true },
      ).select("-googleId -deviceId -tokenVersion");
      if (!employee)
        throw new ApiError(409, "Applicant already affiliated or inactive.");
      const invitation = await Invitation.findOneAndUpdate(
        { _id: invite._id, ...scope, ...available() },
        {
          $set: {
            status: "ACCEPTED",
            approvedBy: ownerId,
            approvedAt: new Date(),
            acceptedAt: new Date(),
          },
          $inc: { usedCount: 1 },
        },
        { session: s, returnDocument: "after" },
      ).select(projection);
      if (!invitation) throw new ApiError(409, "Invitation already processed.");
      await NotificationService.create(
        String(employee._id),
        {
          type: "SYSTEM",
          title: "Invitation approved",
          message: "Your business invitation has been approved.",
        },
        undefined,
        "approved:" + String(invitation._id),
        s,
      );
      return { invitation, employee };
    });
  }
  private async finish(
    id: string,
    ownerId: string,
    status: "REJECTED" | "REVOKED",
  ) {
    const n = await Invitation.findOneAndUpdate(
      { _id: validId(id), ...(await this.scope(ownerId)), status: "PENDING" },
      {
        $set: {
          status,
          updatedBy: ownerId,
          ...(status === "REJECTED"
            ? { rejectedBy: ownerId, rejectedAt: new Date() }
            : { revokedAt: new Date() }),
        },
      },
      { returnDocument: "after" },
    ).select(projection);
    if (!n) throw new ApiError(404, "Pending invitation not found.");
    return n;
  }
  async rejectInvitation(id: string, ownerId: string) {
    return this.finish(id, ownerId, "REJECTED");
  }
  async revokeInvitation(id: string, ownerId: string) {
    return this.finish(id, ownerId, "REVOKED");
  }
  async deleteInvitation(id: string, ownerId: string) {
    return this.finish(id, ownerId, "REVOKED");
  }
}
export default new InvitationService();
