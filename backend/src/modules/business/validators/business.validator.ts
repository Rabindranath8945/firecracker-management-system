import { z } from "zod";

import {
  BUSINESS_TYPES,
  BUSINESS_STATUS,
} from "../constants/business.constants.js";

export const createBusinessSchema = z.object({
  name: z.string().trim().min(2).max(100),

  type: z.enum(BUSINESS_TYPES),

  logo: z.string().trim().optional(),

  phone: z.string().trim().optional(),

  email: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().email().optional(),
  ),

  address: z.string().trim().optional(),
});

export const updateBusinessSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),

  type: z.enum(BUSINESS_TYPES).optional(),

  logo: z.string().trim().optional(),

  phone: z.string().trim().optional(),

  email: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().email().optional(),
  ),

  address: z.string().trim().optional(),

  status: z.enum(BUSINESS_STATUS).optional(),

  isActive: z.boolean().optional(),
});
