import mongoose from "mongoose";

const { Schema, model } = mongoose;

export interface ILoginChallenge {
  _id: mongoose.Types.ObjectId;
  admin: mongoose.Types.ObjectId;
  codeHash: string;
  attempts: number;
  resends: number;
  expiresAt: Date;
  createdAt: Date;
}

const loginChallengeSchema = new Schema<ILoginChallenge>(
  {
    admin: { type: Schema.Types.ObjectId, ref: "Admin", required: true },
    codeHash: { type: String, required: true },
    attempts: { type: Number, default: 0 },
    resends: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true, collection: "login_challenges" }
);

loginChallengeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default model<ILoginChallenge>("LoginChallenge", loginChallengeSchema);
