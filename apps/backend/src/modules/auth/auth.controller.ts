import { Request, Response } from "express";
import mongoose from "mongoose";

import {
  BadRequestError,
  InternalServerError,
  UnAuthorizedError,
} from "../../config/errors";
import { env } from "../../config/env";

import { successResponse } from "../../utils/response";
import { generateAuthToken } from "../../utils/token";
import { JWT_COOKIE_NAME } from "../../utils/cookie-names";
import { getAdminFromReq } from "../../utils/request-helpers";
import {
  careRoleLabel,
  hasCareAccess,
  requiresTwoStepLogin,
} from "../../utils/care-access";

import authService from "./auth.service";
import LoginChallenge from "./auth.model";
import adminService from "../admins/admins.service";
import { IAdmin, IAdminLogin } from "../admins/admins.types";
import sessionService from "../sessions/sessions.service";
import activityTrackingService from "../activity-tracking/activity-tracking.service";
import { ActivityTypes } from "../activity-tracking/activity-tracking.types";
import messagingService, {
  generateCode,
  hashCode,
} from "../../services/messaging.service";
import { loginCodeEmail } from "../../services/email-templates";

const CODE_LIFETIME_MS = 10 * 60 * 1000;
const MAX_CODE_ATTEMPTS = 5;
const MAX_CODE_RESENDS = 3;

type AdminDoc = mongoose.Document & IAdmin;

async function sendLoginCode(admin: IAdmin, challengeId: string, code: string) {
  const delivery = await messagingService.sendCode({
    code,
    phone: admin.phone,
    email: admin.email,
    sms: `Your sign-in code is ${code}. It expires in 10 minutes.`,
    emailContent: loginCodeEmail(admin.name, code),
  });

  if (!delivery.delivered && !delivery.demoCode) {
    throw new InternalServerError(
      "We could not send your sign-in code. Please contact your manager."
    );
  }

  return { twoStepRequired: true, challengeId, ...delivery };
}

async function startSession(req: Request, res: Response, admin: AdminDoc) {
  const session = await sessionService.start(admin._id, req);
  const jwt = generateAuthToken(admin, String(session._id));

  await activityTrackingService.trackActivity({
    type: ActivityTypes.SIGN_IN,
    // Care staff sign-ins belong in the home care activity log.
    module: hasCareAccess(admin) ? "care" : "auth",
    entities: [{ id: admin._id, name: "admin" }],
    performerId: admin._id,
    performerName: admin.name,
    description: "Signed in",
    metadata: {
      action: "sign_in",
      sessionId: String(session._id),
      ip: session.ip,
      ...(hasCareAccess(admin) && { performerRole: careRoleLabel(admin) }),
    },
  });

  const { passwordHash, __v, ...safeAdmin } = admin.toObject();

  res.cookie(JWT_COOKIE_NAME, jwt, env.COOKIE_CONFIG);
  res.send(successResponse("Admin login successful", safeAdmin));
}

class AuthController {
  async login(req: Request, res: Response) {
    const credentials = req.body as IAdminLogin;

    const admin = await adminService.findByEmail(credentials.email);

    if (!admin) throw new UnAuthorizedError("Invalid Email or Password");

    const isValidPassword = await authService.validatePassword(
      credentials.password,
      admin.passwordHash
    );

    if (!isValidPassword)
      throw new UnAuthorizedError("Invalid Email or Password");

    if (admin.status !== "active")
      throw new UnAuthorizedError("This account has been turned off");

    if (!requiresTwoStepLogin(admin)) return startSession(req, res, admin);

    const code = generateCode();
    const challengeId = new mongoose.Types.ObjectId();
    await LoginChallenge.create({
      _id: challengeId,
      admin: admin._id,
      codeHash: hashCode(code, String(challengeId)),
      expiresAt: new Date(Date.now() + CODE_LIFETIME_MS),
    });

    const data = await sendLoginCode(admin, String(challengeId), code);
    res.send(successResponse("Enter the code we sent you", data));
  }

  async verifyCode(req: Request, res: Response) {
    const { challengeId, code } = req.body as {
      challengeId?: string;
      code?: string;
    };

    if (!challengeId || !mongoose.isValidObjectId(challengeId) || !code)
      throw new BadRequestError("Enter the code we sent you");

    const challenge = await LoginChallenge.findById(challengeId);
    if (!challenge || challenge.expiresAt < new Date())
      throw new UnAuthorizedError("This code has expired. Sign in again.");

    if (challenge.attempts >= MAX_CODE_ATTEMPTS) {
      await challenge.deleteOne();
      throw new UnAuthorizedError("Too many wrong codes. Sign in again.");
    }

    if (challenge.codeHash !== hashCode(String(code).trim(), challengeId)) {
      challenge.attempts += 1;
      await challenge.save();
      throw new UnAuthorizedError("That code is not correct");
    }

    const admin = await adminService.findById(challenge.admin);
    await challenge.deleteOne();

    if (!admin || admin.status !== "active")
      throw new UnAuthorizedError("This account has been turned off");

    return startSession(req, res, admin);
  }

  async resendCode(req: Request, res: Response) {
    const { challengeId } = req.body as { challengeId?: string };

    if (!challengeId || !mongoose.isValidObjectId(challengeId))
      throw new BadRequestError("Sign in again to get a new code");

    const challenge = await LoginChallenge.findById(challengeId);
    if (!challenge || challenge.expiresAt < new Date())
      throw new UnAuthorizedError("This code has expired. Sign in again.");

    if (challenge.resends >= MAX_CODE_RESENDS)
      throw new BadRequestError("Too many codes requested. Sign in again.");

    const admin = await adminService.findById(challenge.admin);
    if (!admin) throw new UnAuthorizedError();

    const code = generateCode();
    challenge.codeHash = hashCode(code, challengeId);
    challenge.attempts = 0;
    challenge.resends += 1;
    challenge.expiresAt = new Date(Date.now() + CODE_LIFETIME_MS);
    await challenge.save();

    const data = await sendLoginCode(admin, challengeId, code);
    res.send(successResponse("We sent a new code", data));
  }

  async logout(req: Request, res: Response) {
    const token = req.cookies?.[JWT_COOKIE_NAME];

    if (token) {
      try {
        const { sid } = authService.verifyAuthToken(token);
        if (sid) await sessionService.end(sid, "logout");
      } catch {
        // An expired or invalid token has no session left to end.
      }
    }

    res.clearCookie(JWT_COOKIE_NAME, env.COOKIE_CONFIG);

    res.send(successResponse("User logged out successfully"));
  }

  async verifyAccess(_req: Request, res: Response) {
    res.send(successResponse("User verified successfully"));
  }

  async getCurrentUser(req: Request, res: Response) {
    const currentAdmin = getAdminFromReq(req);
    const admin = await adminService.findById(currentAdmin._id);

    if (!admin) {
      throw new UnAuthorizedError("User not found");
    }

    const adminObject = admin.toObject();
    const { passwordHash, __v, ...safeAdmin } = adminObject;

    res.send(successResponse("User retrieved successfully", safeAdmin));
  }
}

export default new AuthController();
