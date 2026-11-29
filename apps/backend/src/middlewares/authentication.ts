import { NextFunction, Request, Response } from "express";

import { ForbiddenError, UnAuthorizedError } from "../config/errors";
import authService from "../modules/auth/auth.service";
import { AdminRole, IAdmin } from "../modules/admins/admins.types";
import { JWT_COOKIE_NAME } from "../utils/cookie-names";
import Admin from "../modules/admins/admins.model";
import sessionService from "../modules/sessions/sessions.service";
import {
  hasCareAccess,
  isCareManager,
  isCareOnlyAccount,
} from "../utils/care-access";

declare global {
  namespace Express {
    interface Request {
      user?: Omit<IAdmin, "passwordHash">;
      sessionId?: string;
    }
  }
}

const CARE_STAFF_PATHS = /^\/api\/v1\/(care|auth)(\/|$)/;

const authenticate = async function (
  req: Request,
  _: Response,
  next: NextFunction
) {
  const authToken =
    req.cookies?.[JWT_COOKIE_NAME] || req.headers?.[JWT_COOKIE_NAME];

  if (!authToken) throw new UnAuthorizedError();
  try {
    const decoded = authService.verifyAuthToken(authToken);

    const [admin, session] = await Promise.all([
      Admin.findById(decoded._id).select("-passwordHash").lean(),
      sessionService.findUsable(decoded.sid),
    ]);

    if (!admin || admin.status !== "active") {
      throw new UnAuthorizedError("Admin not found");
    }

    if (!session) {
      throw new UnAuthorizedError("Your session has ended. Sign in again.");
    }

    req.user = admin as Omit<IAdmin, "passwordHash">;
    req.sessionId = String(session._id);

    if (isCareOnlyAccount(req.user) && !CARE_STAFF_PATHS.test(req.originalUrl)) {
      throw new ForbiddenError();
    }

    next();
  } catch (error) {
    const errors = ["TokenExpiredError", "NotBeforeError", "JsonWebTokenError"];
    if (error instanceof Error && errors.includes(error.name))
      throw new UnAuthorizedError();

    next(error);
  }
};

const hasRole =
  (...allowedRoles: AdminRole[]) =>
  (req: Request, _res: Response, next: NextFunction) => {
    const user = req.user;

    if (user?.isSuperAdmin) {
      return next();
    }

    const userRoles = user?.roles || [];

    const isAuthorized =
      Array.isArray(userRoles) &&
      userRoles.some((role) => allowedRoles.includes(role));

    if (!isAuthorized) {
      throw new UnAuthorizedError();
    }

    next();
  };

const requireSuperAdmin = (
  req: Request,
  _res: Response,
  next: NextFunction
) => {
  const user = req.user;

  if (!user?.isSuperAdmin) {
    throw new UnAuthorizedError("Super admin access required");
  }

  next();
};

const requireCareAccess = (req: Request, _res: Response, next: NextFunction) => {
  if (!req.user || !hasCareAccess(req.user)) throw new ForbiddenError();

  next();
};

const requireCareManager = (
  req: Request,
  _res: Response,
  next: NextFunction
) => {
  if (!req.user || !isCareManager(req.user)) throw new ForbiddenError();

  next();
};

export {
  authenticate,
  hasRole,
  requireSuperAdmin,
  requireCareAccess,
  requireCareManager,
};
