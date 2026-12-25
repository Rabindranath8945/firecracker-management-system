import type { Request, Response } from "express";
import sharp from "sharp";
import { readFile } from "node:fs/promises";
import { extname, isAbsolute, relative, resolve, sep } from "node:path";
import SettingsService, {
  type SettingsSection,
} from "../services/settings.service.js";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";

function workspaceFor(req: Request, res: Response): BusinessWorkspace | null {
  if (!req.user?.userId) {
    res.status(401).json({ success: false, message: "Unauthorized" });
    return null;
  }
  const workspace = res.locals.businessWorkspace as
    | BusinessWorkspace
    | undefined;
  if (!workspace || workspace.userId !== req.user.userId) {
    res
      .status(403)
      .json({ success: false, message: "Business access denied." });
    return null;
  }
  return workspace;
}

async function imageData(file: Express.Multer.File): Promise<string> {
  const input =
    file.buffer ?? (file.path ? await readFile(file.path) : undefined);
  if (!input || input.length === 0 || input.length > 5 * 1024 * 1024)
    throw new Error("Please upload an image no larger than 5 MB.");
  // Decode only raster inputs and re-encode to a safe PNG; do not store an
  // untrusted original URL or markup. Handle both memory and disk uploads.
  const image = sharp(input, { limitInputPixels: 16_000_000 });
  const metadata = await image.metadata();
  if (!metadata.format || !["png", "jpeg", "webp"].includes(metadata.format))
    throw new Error("Use a PNG, JPEG or WebP image.");
  const result = await image
    .resize({
      width: 1024,
      height: 1024,
      fit: "inside",
      withoutEnlargement: true,
    })
    .png()
    .toBuffer();
  if (result.length > 2 * 1024 * 1024)
    throw new Error("Processed image exceeds 2 MB.");
  return "data:image/png;base64," + result.toString("base64");
}
class SettingsController {
  get = async (req: Request, res: Response) => {
    const workspace = workspaceFor(req, res);
    if (!workspace) return;
    return res.json({
      success: true,
      data: await SettingsService.get(workspace),
    });
  };
  private update =
    (section: SettingsSection, message: string) =>
    async (req: Request, res: Response) => {
      const workspace = workspaceFor(req, res);
      if (!workspace) return;
      const data = await SettingsService.updateSection(
        section,
        req.body,
        workspace,
      );
      return res.json({ success: true, message, data });
    };
  updateBusiness = this.update(
    "business",
    "Business settings updated successfully.",
  );
  updateUsers = this.update("users", "User settings updated.");
  updatePayment = this.update("payment", "Payment settings updated.");
  updateInvoice = this.update(
    "invoice",
    "Invoice settings updated successfully.",
  );
  updateTax = this.update("tax", "Tax settings updated successfully.");
  updateNumbering = this.update(
    "numbering",
    "Numbering settings updated successfully.",
  );
  updateDataManagement = this.update(
    "dataManagement",
    "Data management settings updated.",
  );
  updateNotification = this.update(
    "notification",
    "Notification settings updated.",
  );
  updateAppearance = this.update("appearance", "Appearance settings updated.");
  updateSystem = this.update("system", "System settings updated.");
  updateSecurity = this.update("security", "Security settings updated.");
  updateAbout = this.update("about", "About settings updated.");

  updateLogo = async (req: Request, res: Response) => {
    const workspace = workspaceFor(req, res);
    if (!workspace) return;
    if (!req.file)
      return res
        .status(400)
        .json({ success: false, message: "Please upload a logo." });
    const verifiedImage = await imageData(req.file);
    // Preserve the existing upload URL contract when the shared storage
    // produces a disk file under the public uploads directory.
    let logo = verifiedImage;
    if (req.file.path) {
      const relativePath = relative(resolve("uploads"), resolve(req.file.path));
      if (
        relativePath &&
        !relativePath.startsWith("..") &&
        !isAbsolute(relativePath) &&
        [".png", ".jpg", ".jpeg", ".webp"].includes(
          extname(relativePath).toLowerCase(),
        )
      ) {
        logo =
          "/uploads/" +
          relativePath.split(sep).map(encodeURIComponent).join("/");
      }
    }
    const data = await SettingsService.updateLogo(logo, workspace);
    return res.json({
      success: true,
      message: "Business logo updated successfully.",
      data,
    });
  };
  updatePaymentQr = async (req: Request, res: Response) => {
    const workspace = workspaceFor(req, res);
    if (!workspace) return;
    if (!req.file)
      return res
        .status(400)
        .json({ success: false, message: "Please upload a payment QR." });
    const data = await SettingsService.updatePaymentQr(
      await imageData(req.file),
      workspace,
    );
    return res.json({
      success: true,
      message: "Payment QR uploaded successfully.",
      data,
    });
  };
  paymentQr = async (req: Request, res: Response) => {
    const workspace = workspaceFor(req, res);
    if (!workspace) return;
    if (
      typeof req.query.amount !== "string" ||
      !/^\d+(?:\.\d{1,2})?$/.test(req.query.amount)
    )
      return res
        .status(400)
        .json({ success: false, message: "Invalid payment amount." });
    const amount = Number(req.query.amount);
    if (!Number.isFinite(amount) || amount <= 0)
      return res
        .status(400)
        .json({ success: false, message: "Invalid payment amount." });
    return res.json({
      success: true,
      data: await SettingsService.generatePaymentQr(amount, workspace),
    });
  };
  paymentStatus = async (req: Request, res: Response) => {
    const workspace = workspaceFor(req, res);
    if (!workspace) return;
    return res.json({
      success: true,
      data: await SettingsService.getPaymentStatus(workspace),
    });
  };
  initializeFromUser = async (req: Request, res: Response) => {
    const workspace = workspaceFor(req, res);
    if (!workspace) return;
    const data = await SettingsService.initializeForWorkspace(workspace);
    return res
      .status(200)
      .json({
        success: true,
        message: "Settings initialized successfully.",
        data,
      });
  };
}
export default new SettingsController();
