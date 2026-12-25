import { Router } from "express";

import CustomerPaymentController from "../controllers/customer-payment.controller.js";
import { authenticate } from "../../auth/middleware/auth.middleware.js";
import { requireBusinessWorkspace } from "../../business/middleware/business-workspace.middleware.js";
import { asyncHandler } from "../../../common/utils/async-handler.js";

const router = Router();
router.use(authenticate, requireBusinessWorkspace("CUSTOMERS"));

/* -------------------------------------------------------------------------- */
/* Create Due Payment                                                        */
/* -------------------------------------------------------------------------- */

router.post(
  "/:customerId/due-payment",
  asyncHandler(CustomerPaymentController.create),
);

/* -------------------------------------------------------------------------- */
/* Payment History                                                            */
/* -------------------------------------------------------------------------- */

router.get(
  "/:customerId/payments",
  asyncHandler(CustomerPaymentController.getCustomerPayments),
);

/* -------------------------------------------------------------------------- */
/* Current Customer Due                                                       */
/* -------------------------------------------------------------------------- */

router.get(
  "/:customerId/due",
  asyncHandler(CustomerPaymentController.getCustomerDue),
);

export default router;
