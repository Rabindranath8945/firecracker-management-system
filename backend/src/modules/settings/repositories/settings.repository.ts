import { Types, type ClientSession } from "mongoose";
import Settings from "../models/settings.model.js";
import type { ISettings } from "../interfaces/settings.interface.js";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
import { settingsScopeForBusiness } from "../helpers/settings-scope.js";

type Section =
  | "business"
  | "users"
  | "payment"
  | "invoice"
  | "tax"
  | "numbering"
  | "dataManagement"
  | "notification"
  | "appearance"
  | "system"
  | "security"
  | "about";
class SettingsRepository {
  async findForBusiness(
    businessId: string,
    ownerId: string,
    session?: ClientSession,
  ) {
    return Settings.findOne(
      await settingsScopeForBusiness(businessId, ownerId, session),
    )
      .session(session ?? null)
      .exec();
  }

  // Old report caller is deliberately fail-closed until report scoping is
  // completed; it must never return the first active tenant's settings.
  async find(workspace?: BusinessWorkspace) {
    if (!workspace)
      throw new Error("Verified business workspace required for settings.");
    return this.findForBusiness(workspace.businessId, workspace.ownerId);
  }

  // Translate once through the actual Business record; the existing unique
  // public code index remains the canonical uniqueness constraint.
  async findProductSettingsByBusinessId(businessId: string, ownerId: string) {
    return Settings.findOne(await settingsScopeForBusiness(businessId, ownerId))
      .select("tax numbering dataManagement")
      .lean()
      .exec();
  }

  async getNumberingPrefixByBusinessId(
    businessId: string,
    ownerId: string,
    type: keyof ISettings["numbering"],
  ): Promise<string> {
    const settings = await this.findProductSettingsByBusinessId(
      businessId,
      ownerId,
    );
    const prefix = settings?.numbering?.[type];
    if (typeof prefix !== "string" || !prefix.trim())
      throw new Error(
        "Number series prefix is not configured for this business: " + type,
      );
    return prefix.trim().toUpperCase();
  }

  // Settings identity, audit metadata and invoice allocation are server-owned.
  // Update only validated individual fields, not an entire nested subdocument.
  async updateSection(
    workspace: BusinessWorkspace,
    section: Section,
    fields: Record<string, unknown>,
  ) {
    const scope = await settingsScopeForBusiness(
      workspace.businessId,
      workspace.ownerId,
    );
    const set: Record<string, unknown> = {
      updatedBy: new Types.ObjectId(workspace.userId),
    };
    for (const [field, value] of Object.entries(fields)) {
      if (
        !/^[a-zA-Z][a-zA-Z0-9]*$/.test(field) ||
        ["__proto__", "constructor", "prototype"].includes(field)
      )
        throw new Error("Invalid settings field.");
      if (
        section === "users" &&
        (field === "businessId" || field === "businessQr")
      )
        throw new Error("Business identity cannot be changed.");
      if (section === "invoice" && field === "nextNumber")
        throw new Error("Invoice sequence is managed by the server.");
      if (value !== undefined) set[section + "." + field] = value;
    }
    return Settings.findOneAndUpdate(
      scope,
      { $set: set },
      { new: true, runValidators: true },
    ).exec();
  }
}
export default new SettingsRepository();
