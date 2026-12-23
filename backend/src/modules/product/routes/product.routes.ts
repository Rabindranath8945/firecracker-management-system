import { Router } from "express";

import ProductController from "../controllers/product.controller.js";

import { authenticate } from "../../auth/middleware/auth.middleware.js";

import { requireBusinessWorkspace } from "../../business/middleware/business-workspace.middleware.js";

import { productUpload } from "../../../common/uploads/index.js";

import { excelUploadMiddleware } from "../../../common/excel/index.js";

/* ========================================================================== */
/* ROUTER                                                                     */
/* ========================================================================== */

const router = Router();

/* ========================================================================== */
/* AUTHENTICATION                                                             */
/* ========================================================================== */

router.use(authenticate);

/* ========================================================================== */
/* BUSINESS ACCESS MIDDLEWARE                                                 */
/* ========================================================================== */

const requireProductReadAccess = requireBusinessWorkspace();

const requireProductWriteAccess = requireBusinessWorkspace("PRODUCTS");

/* ========================================================================== */
/* CREATE PRODUCT                                                             */
/* ========================================================================== */

router.post(
  "/",

  requireProductWriteAccess,

  ProductController.create,
);

/* ========================================================================== */
/* GET ALL PRODUCTS                                                           */
/* ========================================================================== */

router.get(
  "/",

  requireProductReadAccess,

  ProductController.getAll,
);

/* ========================================================================== */
/* EXPORT PRODUCTS                                                            */
/* ========================================================================== */

router.get(
  "/export",

  requireProductWriteAccess,

  ProductController.exportExcel,
);

/* ========================================================================== */
/* IMPORT PRODUCTS                                                            */
/* ========================================================================== */

router.post(
  "/import",

  requireProductWriteAccess,

  excelUploadMiddleware.single("file"),

  ProductController.importExcel,
);

/* ========================================================================== */
/* UPLOAD PRODUCT IMAGE                                                       */
/* ========================================================================== */

router.post(
  "/upload",

  requireProductWriteAccess,

  productUpload.single("image"),

  ProductController.uploadImage,
);

/* ========================================================================== */
/* GET NEXT PRODUCT CODE                                                      */
/* ========================================================================== */

router.get(
  "/next-code",

  requireProductWriteAccess,

  ProductController.getNextCode,
);

/* ========================================================================== */
/* GET PRODUCT BY ID                                                          */
/* ========================================================================== */

router.get(
  "/:id",

  requireProductReadAccess,

  ProductController.getById,
);

/* ========================================================================== */
/* UPDATE PRODUCT                                                             */
/* ========================================================================== */

router.put(
  "/:id",

  requireProductWriteAccess,

  ProductController.update,
);

/* ========================================================================== */
/* DELETE PRODUCT                                                             */
/* ========================================================================== */

router.delete(
  "/:id",

  requireProductWriteAccess,

  ProductController.delete,
);

/* ========================================================================== */
/* EXPORT                                                                     */
/* ========================================================================== */

export default router;
