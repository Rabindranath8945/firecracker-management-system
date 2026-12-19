import { userRepository } from "../repositories/user.repository.js";

import type { IUser } from "../models/user.model.js";
import { Types } from "mongoose";

import BusinessRepository from "../../business/repositories/business.repository.js";

import { ApiError } from "../../../common/errors/ApiErrors.js";

import {
  USER_PERMISSIONS,
  type UserRole,
} from "../constants/user.constants.js";

class UserService {
  /* ------------------------------------------------------------------------ */
  /* Authentication                                                            */
  /* ------------------------------------------------------------------------ */

  async createUser(userData: Partial<IUser>): Promise<IUser> {
    return userRepository.create(userData);
  }

  async getUserById(userId: string): Promise<IUser | null> {
    const user = await userRepository.findById(userId);

    if (!user) {
      return null;
    }

    return this.ensureCurrentUserAccess(user);
  }

  async getUserByGoogleId(googleId: string): Promise<IUser | null> {
    return userRepository.findByGoogleId(googleId);
  }

  async getUserByEmail(email: string): Promise<IUser | null> {
    return userRepository.findByEmail(email);
  }

  async getUserByDeviceId(deviceId: string): Promise<IUser | null> {
    return userRepository.findByDeviceId(deviceId);
  }

  async getUserByMobile(mobile: string): Promise<IUser | null> {
    return userRepository.findByMobile(mobile);
  }

  /* ------------------------------------------------------------------------ */
  /* Owner Access                                                             */
  /* ------------------------------------------------------------------------ */

  private async ensureCurrentUserAccess(user: IUser): Promise<IUser> {
    if (user.role !== "OWNER") {
      return user;
    }

    const hasAllPermissions = USER_PERMISSIONS.every((permission) =>
      user.permissions.includes(permission),
    );

    if (hasAllPermissions) {
      return user;
    }

    const updatedUser = await userRepository.ensureOwnerPermissions(
      user._id.toString(),
      [...USER_PERMISSIONS] as IUser["permissions"],
    );

    return updatedUser ?? user;
  }

  /* ------------------------------------------------------------------------ */
  /* Current User                                                             */
  /* ------------------------------------------------------------------------ */

  async getCurrentUser(userId: string): Promise<IUser> {
    const user = await userRepository.findById(userId);

    if (!user) {
      throw new Error("User not found.");
    }

    return this.ensureCurrentUserAccess(user);
  }

  /* ------------------------------------------------------------------------ */
  /* Business Authorization                                                   */
  /* ------------------------------------------------------------------------ */

  private async getActiveUser(userId: string): Promise<IUser> {
    if (!Types.ObjectId.isValid(userId)) {
      throw new ApiError(401, "Invalid user identity.");
    }

    const user = await userRepository.findById(userId);

    if (!user) {
      throw new ApiError(401, "User not found.");
    }

    if (!user.isActive || user.status !== "ACTIVE") {
      throw new ApiError(403, "Your account is inactive.");
    }

    return user;
  }

  /* ------------------------------------------------------------------------ */
  /* Verify Business Access                                                   */
  /* ------------------------------------------------------------------------ */

  private async verifyBusinessAccess(user: IUser, businessId: string) {
    if (!Types.ObjectId.isValid(businessId)) {
      throw new ApiError(400, "Invalid business ID.");
    }

    const business = await BusinessRepository.findById(businessId);

    if (!business || !business.isActive || business.status !== "ACTIVE") {
      throw new ApiError(404, "Active business not found.");
    }

    const userId = user._id.toString();

    const businessOwnerId = business.owner.toString();

    /* Business owner */

    const isBusinessOwner = businessOwnerId === userId;

    /* Authorized employee */

    const isAuthorizedEmployee =
      user.role !== "OWNER" &&
      user.isOwner === false &&
      user.owner?.toString() === businessOwnerId;

    if (!isBusinessOwner && !isAuthorizedEmployee) {
      throw new ApiError(
        403,
        "You are not authorized to access this business.",
      );
    }

    return business;
  }

  /* ------------------------------------------------------------------------ */
  /* Select Business                                                          */
  /* ------------------------------------------------------------------------ */

  async selectBusiness(userId: string, businessId: string) {
    const user = await this.getActiveUser(userId);

    const business = await this.verifyBusinessAccess(user, businessId);

    const updatedUser = await userRepository.setCurrentBusiness(
      userId,
      business._id.toString(),
    );

    if (!updatedUser) {
      throw new ApiError(403, "Unable to select business.");
    }

    return {
      user: updatedUser,
      business,
    };
  }

  /* ------------------------------------------------------------------------ */
  /* Set Current Business                                                     */
  /* ------------------------------------------------------------------------ */

  async setCurrentBusiness(
    userId: string,
    businessId: string,
  ): Promise<IUser | null> {
    const result = await this.selectBusiness(userId, businessId);

    return result.user;
  }

  /* ------------------------------------------------------------------------ */
  /* Get Authorized Current Business                                          */
  /* ------------------------------------------------------------------------ */

  async getAuthorizedCurrentBusiness(userId: string) {
    const user = await this.getActiveUser(userId);

    if (!user.currentBusiness) {
      return null;
    }

    return this.verifyBusinessAccess(user, user.currentBusiness.toString());
  }

  /* ------------------------------------------------------------------------ */
  /* Get Current Business ID                                                  */
  /* ------------------------------------------------------------------------ */

  async getCurrentBusiness(userId: string): Promise<string | null> {
    const business = await this.getAuthorizedCurrentBusiness(userId);

    return business?._id.toString() ?? null;
  }

  /* ------------------------------------------------------------------------ */
  /* Get Accessible Businesses                                                */
  /* ------------------------------------------------------------------------ */

  async getAccessibleBusinesses(userId: string) {
    const user = await this.getActiveUser(userId);

    const businesses = await BusinessRepository.findByOwner(
      user._id.toString(),
    );

    if (user.role !== "OWNER" && user.isOwner === false && user.owner) {
      const employeeBusinesses = await BusinessRepository.findByOwner(
        user.owner.toString(),
      );

      businesses.push(...employeeBusinesses);
    }

    const uniqueBusinesses = new Map(
      businesses
        .filter((business) => business.isActive && business.status === "ACTIVE")
        .map((business) => [business._id.toString(), business]),
    );

    return Array.from(uniqueBusinesses.values()).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
  }

  /* ------------------------------------------------------------------------ */
  /* User Activity                                                            */
  /* ------------------------------------------------------------------------ */

  async updateMe(userId: string, data: Partial<IUser>): Promise<IUser> {
    const allowed: Partial<IUser> = {};

    if (typeof data.firstName === "string") {
      allowed.firstName = data.firstName.trim();
    }

    if (typeof data.lastName === "string") {
      allowed.lastName = data.lastName.trim();
    }

    if (typeof data.mobile === "string") {
      allowed.mobile = data.mobile.trim();
    }

    if (typeof data.profilePicture === "string") {
      allowed.profilePicture = data.profilePicture;
    }

    const user = await userRepository.updateMe(userId, allowed);

    if (!user) {
      throw new ApiError(404, "User not found.");
    }

    return this.ensureCurrentUserAccess(user);
  }

  async updateLastLogin(userId: string): Promise<IUser | null> {
    return userRepository.updateLastLogin(userId);
  }

  async updateLastSeen(userId: string): Promise<IUser | null> {
    return userRepository.updateLastSeen(userId);
  }

  /* ------------------------------------------------------------------------ */
  /* App Security                                                             */
  /* ------------------------------------------------------------------------ */

  async updateAppLock(userId: string, enabled: boolean): Promise<IUser | null> {
    return userRepository.updateAppLock(userId, enabled);
  }

  /* ------------------------------------------------------------------------ */
  /* ERP User Management                                                      */
  /* ------------------------------------------------------------------------ */

  async createEmployee(employeeData: Partial<IUser>): Promise<IUser> {
    if (employeeData.role === "OWNER") {
      throw new Error("OWNER role cannot be assigned to an employee.");
    }

    return userRepository.create({
      ...employeeData,

      isOwner: false,

      permissions: employeeData.permissions ?? [],

      status: employeeData.status ?? "ACTIVE",

      isActive: employeeData.isActive ?? true,
    });
  }

  async getEmployees(ownerId: string): Promise<IUser[]> {
    return userRepository.findAllEmployees(ownerId);
  }

  async getEmployeeById(id: string): Promise<IUser | null> {
    return userRepository.findEmployeeById(id);
  }

  async getEmployeesByOwner(ownerId: string): Promise<IUser[]> {
    return userRepository.findByOwner(ownerId);
  }

  async getEmployeeByMobile(mobile: string): Promise<IUser | null> {
    return userRepository.findByMobile(mobile);
  }

  async updateEmployee(
    id: string,
    data: Partial<IUser>,
  ): Promise<IUser | null> {
    if (data.role === "OWNER") {
      throw new Error("OWNER role cannot be assigned to an employee.");
    }

    return userRepository.updateEmployee(id, data);
  }

  async deleteEmployee(id: string): Promise<IUser | null> {
    return userRepository.deleteEmployee(id);
  }

  async toggleEmployeeStatus(id: string): Promise<IUser | null> {
    return userRepository.toggleEmployeeStatus(id);
  }

  /* ------------------------------------------------------------------------ */
  /* Complete Onboarding                                                      */
  /* ------------------------------------------------------------------------ */

  async completeOnboarding(userId: string): Promise<IUser | null> {
    return userRepository.update(userId, {
      onboardingCompleted: true,
    });
  }

  /* ------------------------------------------------------------------------ */
  /* Activate Employee                                                        */
  /* ------------------------------------------------------------------------ */

  async activateEmployee(
    userId: string,
    businessId: string,
    role: UserRole,
  ): Promise<IUser | null> {
    if (role === "OWNER") {
      throw new Error("OWNER role cannot be assigned to an employee.");
    }

    return userRepository.activateEmployee(userId, businessId, role);
  }
}

export default new UserService();
