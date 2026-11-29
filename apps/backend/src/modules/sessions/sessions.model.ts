import mongoose from "mongoose";

const { Schema, model } = mongoose;

export type SessionEndReason = "logout" | "remote_sign_out" | "idle";

export interface ISession {
  _id: mongoose.Types.ObjectId;
  admin: mongoose.Types.ObjectId;
  userAgent: string;
  ip: string;
  lastSeenAt: Date;
  endedAt: Date | null;
  endReason: SessionEndReason | null;
  endedBy: { id: mongoose.Types.ObjectId; name: string } | null;
  createdAt: Date;
  updatedAt: Date;
}

const sessionSchema = new Schema<ISession>(
  {
    admin: { type: Schema.Types.ObjectId, ref: "Admin", required: true },
    userAgent: { type: String, default: "" },
    ip: { type: String, default: "" },
    lastSeenAt: { type: Date, required: true, default: Date.now },
    endedAt: { type: Date, default: null },
    endReason: {
      type: String,
      enum: ["logout", "remote_sign_out", "idle"],
      default: null,
    },
    endedBy: {
      type: new Schema(
        {
          id: { type: Schema.Types.ObjectId, required: true },
          name: { type: String, required: true },
        },
        { _id: false }
      ),
      default: null,
    },
  },
  { timestamps: true, collection: "sessions" }
);

sessionSchema.index({ admin: 1, endedAt: 1 });
sessionSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 });

export default model<ISession>("Session", sessionSchema);
