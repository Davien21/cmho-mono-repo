import { Request } from "express";
import mongoose from "mongoose";
import Session, { ISession, SessionEndReason } from "./sessions.model";

type Id = string | mongoose.Types.ObjectId;

export const SESSION_IDLE_LIMIT_MS = 35 * 60 * 1000;
const TOUCH_INTERVAL_MS = 60 * 1000;

class SessionService {
  start(adminId: Id, req: Request) {
    return Session.create({
      admin: adminId,
      userAgent: String(req.headers["user-agent"] || "").slice(0, 300),
      ip: req.ip || "",
    });
  }

  async findUsable(sessionId?: string): Promise<ISession | null> {
    if (!sessionId || !mongoose.isValidObjectId(sessionId)) return null;

    const session = await Session.findById(sessionId);
    if (!session || session.endedAt) return null;

    const idleFor = Date.now() - session.lastSeenAt.getTime();
    if (idleFor > SESSION_IDLE_LIMIT_MS) {
      await this.end(session._id, "idle");
      return null;
    }

    if (idleFor > TOUCH_INTERVAL_MS) {
      session.lastSeenAt = new Date();
      await session.save();
    }

    return session;
  }

  end(
    sessionId: Id,
    reason: SessionEndReason,
    endedBy?: { id: Id; name: string }
  ) {
    return Session.updateOne(
      { _id: sessionId, endedAt: null },
      { endedAt: new Date(), endReason: reason, endedBy: endedBy || null }
    );
  }

  endAllForAdmin(
    adminId: Id,
    reason: SessionEndReason,
    endedBy?: { id: Id; name: string }
  ) {
    return Session.updateMany(
      { admin: adminId, endedAt: null },
      { endedAt: new Date(), endReason: reason, endedBy: endedBy || null }
    );
  }

  activeForAdmins(adminIds: Id[]) {
    return Session.find({
      admin: { $in: adminIds },
      endedAt: null,
      lastSeenAt: { $gt: new Date(Date.now() - SESSION_IDLE_LIMIT_MS) },
    })
      .sort({ lastSeenAt: -1 })
      .lean();
  }

  findById(sessionId: Id) {
    return Session.findById(sessionId);
  }
}

export default new SessionService();
