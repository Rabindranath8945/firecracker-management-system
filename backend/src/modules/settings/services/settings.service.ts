import { Types } from "mongoose";
import SettingsRepository from "../repositories/settings.repository.js";
import {
  resolveBusinessWorkspace,
  type BusinessWorkspace,
} from "../../business/utils/resolve-business-workspace.js";
import { ensureOwnedBusinessSettings } from "../helpers/settings-initialization.js";
import { findSettingsBusiness } from "../helpers/settings-scope.js";
import { generatePaymentSessionId } from "../helpers/payment-session.js";
import { generateUpiQr } from "../helpers/upi-qr.js";
import {
  PAYMENT_CONFIRMATION,
  PAYMENT_STATUS,
} from "../constants/payment.constants.js";
import {
  businessSchema,
  usersSchema,
  paymentSchema,
  invoiceSchema,
  taxSchema,
  numberingSchema,
  dataManagementSchema,
  notificationSchema,
  appearanceSchema,
  systemSchema,
  securitySchema,
  aboutSchema,
} from "../validators/settings.validator.js";

export type SettingsSection =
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
const schemas = {
  business: businessSchema.partial(),
  users: usersSchema.partial(),
  payment: paymentSchema.partial(),
  invoice: invoiceSchema.partial(),
  tax: taxSchema.partial(),
  numbering: numberingSchema.partial(),
  dataManagement: dataManagementSchema.partial(),
  notification: notificationSchema.partial(),
  appearance: appearanceSchema.partial(),
  system: systemSchema.partial(),
  security: securitySchema.partial(),
  about: aboutSchema.partial(),
};
function assertWorkspace(workspace: BusinessWorkspace) {
  if (
    !workspace ||
    !Types.ObjectId.isValid(workspace.userId) ||
    !Types.ObjectId.isValid(workspace.businessId) ||
    !Types.ObjectId.isValid(workspace.ownerId)
  )
    throw new Error("Verified business workspace required.");
  return workspace;
}
function required<T>(value: T | null | undefined): T {
  if (value === null || value === undefined)
    throw new Error("Settings not found for the selected business.");
  return value;
}
function qrAmount(value: number) {
  const cents = Math.round(value * 100);
  if (
    !Number.isFinite(value) ||
    value <= 0 ||
    !Number.isSafeInteger(cents) ||
    cents <= 0 ||
    Math.abs(value * 100 - cents) > 0.000001
  ) {
    throw new Error("Invalid payment amount.");
  }
  return cents / 100;
}
class SettingsService {
  async get(workspace: BusinessWorkspace) {
    const { businessId, ownerId } = assertWorkspace(workspace);
    return required(
      await SettingsRepository.findForBusiness(businessId, ownerId),
    );
  }

  async updateSection(
    section: SettingsSection,
    data: unknown,
    workspace: BusinessWorkspace,
  ) {
    assertWorkspace(workspace);
    const fields: Record<string, unknown> = { ...schemas[section].parse(data) };
    if (section === "users") {
      // Full forms may send the existing identity/QR. Verify it, then strip
      // those immutable server-generated fields from the update.
      const current = await this.get(workspace);
      if (
        fields.businessId !== undefined &&
        fields.businessId !== current.users.businessId
      )
        throw new Error("Business ID cannot be changed.");
      if (
        fields.businessQr !== undefined &&
        fields.businessQr !== (current.users.businessQr ?? "")
      )
        throw new Error("Business QR cannot be changed.");
      if (
        fields.defaultRole === "OWNER" &&
        current.users.defaultRole !== "OWNER"
      )
        throw new Error(
          "Owner access cannot be granted through default role settings.",
        );
      delete fields.businessId;
      delete fields.businessQr;
    }
    if (section === "invoice") {
      // Preserve the atomic sale allocator. Old forms can submit nextNumber,
      // but general settings edits cannot rewind or overwrite the counter.
      delete fields.nextNumber;
      if (typeof fields.prefix === "string")
        fields.prefix = fields.prefix.trim().toUpperCase();
    }
    if (section === "numbering") {
      for (const key of Object.keys(fields))
        if (typeof fields[key] === "string")
          fields[key] = String(fields[key]).trim().toUpperCase();
    }
    if (Object.keys(fields).length === 0) return this.get(workspace);
    return required(
      await SettingsRepository.updateSection(workspace, section, fields),
    );
  }
  async updateLogo(logo: string, workspace: BusinessWorkspace) {
    assertWorkspace(workspace);
    return required(
      await SettingsRepository.updateSection(workspace, "business", { logo }),
    );
  }
  async updatePaymentQr(qr: string, workspace: BusinessWorkspace) {
    assertWorkspace(workspace);
    return required(
      await SettingsRepository.updateSection(workspace, "payment", {
        staticQr: qr,
      }),
    );
  }
  async generatePaymentQr(amount: number, workspace: BusinessWorkspace) {
    amount = qrAmount(amount);
    const settings = await this.get(workspace);
    const payment = settings.payment;
    const merchantName = payment.merchantName.trim() || settings.business.name;
    const upiId = payment.upiId.trim();
    const staticQr = payment.staticQr.trim();
    const sessionId = generatePaymentSessionId();
    const expiresIn = payment.qrExpirySeconds;
    const generatedAt = new Date();
    const expiresAt = new Date(generatedAt.getTime() + expiresIn * 1000);
    let qr = "";
    if (payment.mode === "DYNAMIC_QR" && upiId)
      qr = await generateUpiQr({ upiId, merchantName, amount });
    else if (payment.mode === "STATIC_QR" && staticQr) qr = staticQr;
    else throw new Error("Payment QR is not configured.");
    return {
      sessionId,
      mode: payment.mode,
      status: PAYMENT_STATUS[0],
      amount,
      currency: settings.tax.currency,
      merchant: {
        name: merchantName,
        upiId: payment.showUpiId ? upiId : "",
        showName: payment.showMerchantName,
        showUpiId: payment.showUpiId,
      },
      voice: {
        enabled: payment.voiceAnnouncement,
        style: payment.announcementStyle,
        volume: payment.volume,
      },
      confirmation: { required: true, method: PAYMENT_CONFIRMATION[0] },
      generatedAt,
      expiresAt,
      expiresIn,
      qr,
    };
  }
  async getPaymentStatus(workspace: BusinessWorkspace) {
    const settings = await this.get(workspace);
    const payment = settings.payment;
    const merchantName = payment.merchantName.trim() || settings.business.name;
    const upiId = payment.upiId.trim();
    const staticQr = payment.staticQr.trim();
    return {
      configured:
        (payment.mode === "DYNAMIC_QR" && !!upiId) ||
        (payment.mode === "STATIC_QR" && !!staticQr),
      mode: payment.mode,
      merchantName,
      upiId: payment.showUpiId ? upiId : "",
      voiceAnnouncement: payment.voiceAnnouncement,
      qrExpirySeconds: payment.qrExpirySeconds,
    };
  }
  private async getOrInitialize(workspace: BusinessWorkspace) {
    const { businessId, ownerId, userId } = assertWorkspace(workspace);
    const existing = await SettingsRepository.findForBusiness(
      businessId,
      ownerId,
    );
    if (existing) return existing;
    if (userId !== ownerId)
      throw new Error("The business owner must initialize settings.");
    return required(await ensureOwnedBusinessSettings(businessId, ownerId));
  }

  // Legacy app-setup entry point retains response shape. It now requires an
  // actual authorized current business; it never generates a detached code.
  async initialize(data: {
    businessName: string;
    ownerName: string;
    phone: string;
    userId: string;
  }) {
    const workspace = await resolveBusinessWorkspace(data.userId);
    if (!workspace)
      throw new Error("Select an authorized business before setup.");
    const settings = await this.getOrInitialize(workspace);
    return { settings, businessId: settings.users.businessId };
  }
  async initializeForWorkspace(workspace: BusinessWorkspace) {
    return this.getOrInitialize(assertWorkspace(workspace));
  }
  async initializeForUser(userId: string) {
    const workspace = await resolveBusinessWorkspace(userId, "SETTINGS");
    if (!workspace) throw new Error("Settings access denied.");
    return this.getOrInitialize(workspace);
  }
  async initializeFromBusiness(publicBusinessId: string, userId: string) {
    const workspace = await resolveBusinessWorkspace(userId, "SETTINGS");
    if (!workspace) throw new Error("Settings access denied.");
    const business = await findSettingsBusiness(
      workspace.businessId,
      workspace.ownerId,
    );
    if (business.businessId !== publicBusinessId)
      throw new Error("Select this business before initializing settings.");
    const settings = await this.getOrInitialize(workspace);
    return { settings, businessId: settings.users.businessId };
  }
}
export default new SettingsService();
