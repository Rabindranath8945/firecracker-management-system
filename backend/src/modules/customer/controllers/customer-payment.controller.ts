import { Request, Response } from "express";

import { customerWorkspaceFor } from "../utils/customer-workspace.js";

import CustomerPaymentService from "../services/customer-payment.service.js";

class CustomerPaymentController {
  /* ------------------------------------------------------------------------ */
  /* Create Due Payment                                                       */
  /* ------------------------------------------------------------------------ */

  create = async (req: Request, res: Response) => {
    const workspace = customerWorkspaceFor(req, res);
    if (!workspace) return;

    const result = await CustomerPaymentService.create(
      {
        customerId: String(req.params.customerId),

        amount: req.body.amount,

        paymentMethod: req.body.paymentMethod,

        referenceSale: req.body.referenceSale ?? undefined,

        referenceInvoice: req.body.referenceInvoice ?? undefined,

        notes: req.body.notes ?? undefined,
      },

      workspace,
    );

    return res.status(201).json({
      success: true,
      message: "Customer due payment recorded successfully.",
      data: result,
    });
  };

  /* ------------------------------------------------------------------------ */
  /* Customer Payment History                                                 */
  /* ------------------------------------------------------------------------ */

  getCustomerPayments = async (req: Request, res: Response) => {
    const workspace = customerWorkspaceFor(req, res);
    if (!workspace) return;
    const payments = await CustomerPaymentService.getCustomerPayments(
      String(req.params.customerId),
      workspace,
    );

    return res.status(200).json({
      success: true,
      message: "Customer payments fetched successfully.",
      data: payments,
    });
  };

  /* ------------------------------------------------------------------------ */
  /* Customer Current Due                                                     */
  /* ------------------------------------------------------------------------ */

  getCustomerDue = async (req: Request, res: Response) => {
    const workspace = customerWorkspaceFor(req, res);
    if (!workspace) return;
    const due = await CustomerPaymentService.getCustomerDue(
      String(req.params.customerId),
      workspace,
    );

    return res.status(200).json({
      success: true,
      message: "Customer due fetched successfully.",
      data: due,
    });
  };
}

export default new CustomerPaymentController();
