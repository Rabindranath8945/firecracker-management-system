import { Request, Response } from "express";

import JoinRequestService from "../services/join-request.service.js";

import { ApiError } from "../../../common/errors/ApiErrors.js";

class JoinRequestController {
  /* ---------------------------------------------------------------------- */
  /* Create Request                                                         */
  /* ---------------------------------------------------------------------- */

  create = async (req: Request, res: Response) => {
    const userId = req.user?.userId;

    if (!userId) {
      throw new ApiError(401, "Unauthorized.");
    }

    const request = await JoinRequestService.create(userId, req.body);

    return res.status(201).json({
      success: true,
      message: "Join request submitted successfully.",
      data: request,
    });
  };

  /* ---------------------------------------------------------------------- */
  /* Approve Request                                                        */
  /* ---------------------------------------------------------------------- */

  approve = async (req: Request, res: Response) => {
    const ownerId = req.user?.userId;
    const id = req.params.id;

    if (!ownerId) {
      throw new ApiError(401, "Unauthorized.");
    }

    if (typeof id !== "string") {
      throw new ApiError(400, "Invalid request ID.");
    }

    const request = await JoinRequestService.approve(id, ownerId);

    return res.status(200).json({
      success: true,
      message: "Employee approved successfully.",
      data: request,
    });
  };

  /* ---------------------------------------------------------------------- */
  /* Reject Request                                                         */
  /* ---------------------------------------------------------------------- */

  reject = async (req: Request, res: Response) => {
    const ownerId = req.user?.userId;
    const id = req.params.id;

    if (!ownerId) {
      throw new ApiError(401, "Unauthorized.");
    }

    if (typeof id !== "string") {
      throw new ApiError(400, "Invalid request ID.");
    }

    const request = await JoinRequestService.reject(id, ownerId);

    return res.status(200).json({
      success: true,
      message: "Employee request rejected.",
      data: request,
    });
  };

  /* ---------------------------------------------------------------------- */
  /* Pending Requests                                                       */
  /* ---------------------------------------------------------------------- */

  pending = async (req: Request, res: Response) => {
    const ownerId = req.user?.userId;

    if (!ownerId) {
      throw new ApiError(401, "Unauthorized.");
    }

    const requests = await JoinRequestService.getPending(ownerId);

    return res.status(200).json({
      success: true,
      data: requests,
    });
  };
}

export default new JoinRequestController();
