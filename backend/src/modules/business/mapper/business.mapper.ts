import { IBusiness } from "../interfaces/business.interface.js";

function objectIdToString(value: unknown): string | undefined {
  if (!value) {
    return undefined;
  }

  return value.toString();
}

export interface BusinessDto {
  id: string;
  businessId: string;
  name: string;
  type: string;
  owner: string;
  logo: string;
  phone?: string;
  email?: string;
  address?: string;
  status: string;
  isActive: boolean;
  createdBy?: string;
  updatedBy?: string;
  createdAt: string;
  updatedAt: string;
}

export function toBusinessDto(business: IBusiness): BusinessDto {
  return {
    id: business._id.toString(),

    businessId: business.businessId,

    name: business.name,

    type: business.type,

    owner: business.owner.toString(),

    logo: business.logo ?? "",

    phone: business.phone,

    email: business.email,

    address: business.address,

    status: business.status,

    isActive: business.isActive,

    createdBy: objectIdToString(business.createdBy),

    updatedBy: objectIdToString(business.updatedBy),

    createdAt: business.createdAt.toISOString(),

    updatedAt: business.updatedAt.toISOString(),
  };
}
