import { Request, Response } from "express";

import BusinessService from "../services/business.service.js";

import { toDto, toDtoArray } from "../../../common/mappers/mongoose.mapper.js";

class BusinessController {
  /* ------------------------------------------------------------------------ */
  /* Create Business                                                          */
  /* ------------------------------------------------------------------------ */

  create = async (req: Request, res: Response) => {
    const ownerId = req.user?.userId;

    if (!ownerId) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized.",
      });
    }

    const business = await BusinessService.create(req.body, ownerId);

    return res.status(201).json({
      success: true,
      message: "Business created successfully.",
      data: toDto(business),
    });
  };

  /* ------------------------------------------------------------------------ */
  /* Get My Businesses                                                        */
  /* ------------------------------------------------------------------------ */

  getMine = async (req: Request, res: Response) => {
    const ownerId = req.user?.userId;

    if (!ownerId) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized.",
      });
    }

    const businesses = await BusinessService.getMyBusinesses(ownerId);

    return res.status(200).json({
      success: true,
      data: toDtoArray(businesses),
    });
  };

  /* ------------------------------------------------------------------------ */
  /* Get Current Business                                                     */
  /* ------------------------------------------------------------------------ */

  getCurrent = async (req: Request, res: Response) => {
    const userId = req.user?.userId;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized.",
      });
    }

    const business = await BusinessService.getCurrentBusiness(userId);

    return res.status(200).json({
      success: true,
      data: business ? toDto(business) : null,
    });
  };

  /* ------------------------------------------------------------------------ */
  /* Search Business                                                          */
  /* ------------------------------------------------------------------------ */

  search = async (req: Request, res: Response) => {
    const query = req.query.query;

    if (typeof query !== "string") {
      return res.status(400).json({
        success: false,
        message: "Search query is required.",
      });
    }

    const businesses = await BusinessService.search(query);

    const results = businesses.map((business) => ({
      id: business._id.toString(),
      businessId: business.businessId,
      name: business.name,
      type: business.type,
      phone: business.phone ?? "",
      address: business.address ?? "",
    }));

    return res.status(200).json({
      success: true,
      message: "Business search completed.",
      data: results,
    });
  };

  /* ------------------------------------------------------------------------ */
  /* Update Business                                                          */
  /* ------------------------------------------------------------------------ */

  update = async (req: Request, res: Response) => {
    const updatedBy = req.user?.userId;

    if (!updatedBy) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized.",
      });
    }

    const id = req.params.id;

    if (typeof id !== "string" || id.trim().length === 0) {
      return res.status(400).json({
        success: false,
        message: "Valid business ID is required.",
      });
    }

    const business = await BusinessService.update(id, req.body, updatedBy);

    return res.status(200).json({
      success: true,
      message: "Business updated successfully.",
      data: toDto(business),
    });
  };

  /* ------------------------------------------------------------------------ */
  /* Switch Business                                                          */
  /* ------------------------------------------------------------------------ */

  switchBusiness = async (req: Request, res: Response) => {
    const ownerId = req.user?.userId;

    if (!ownerId) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized.",
      });
    }

    const id = req.params.id;

    if (typeof id !== "string" || id.trim().length === 0) {
      return res.status(400).json({
        success: false,
        message: "Valid business ID is required.",
      });
    }

    const business = await BusinessService.switchBusiness(ownerId, id);

    return res.status(200).json({
      success: true,
      message: "Business switched successfully.",
      data: toDto(business),
    });
  };
}

export default new BusinessController();
