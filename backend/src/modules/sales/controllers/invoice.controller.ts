import { Request, Response } from "express";

import InvoiceService from "../pdf/invoice.service.js";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";

class InvoiceController {
  async download(req: Request, res: Response) {
    try {
      const saleId = String(req.params.id);

      const workspace = res.locals.businessWorkspace as
        | BusinessWorkspace
        | undefined;
      if (!workspace || workspace.userId !== req.user?.userId)
        return res
          .status(403)
          .json({ success: false, message: "Business access denied." });
      const pdf = await InvoiceService.generatePdf(saleId, workspace);

      res.setHeader("Content-Type", "application/pdf");

      res.setHeader(
        "Content-Disposition",
        `inline; filename="invoice-${saleId}.pdf`,
      );

      res.setHeader("Cache-Control", "no-store");

      return res.send(pdf);
    } catch (error) {
      return res.status(500).json({
        success: false,
        message:
          error instanceof Error
            ? error.message
            : "Failed to generate invoice.",
      });
    }
  }
}

export default new InvoiceController();
