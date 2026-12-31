import mongoose from "mongoose";
import { env } from "../config/env";
import logger from "../config/logger";

const db = env.DATABASE_URL;

// The driver quotes the whole address, password included, when it cannot read it.
const withoutCredentials = (message: string) =>
  message
    .split(db)
    .join("[database address hidden]")
    .replace(/:\/\/[^@\s/"]+@/g, "://[hidden]@");

const openDBConnection = () => {
  mongoose
    .connect(db)
    .then(() => {
      const { host, name } = mongoose.connection;
      logger.info(`Connected to database "${name}" on ${host}`);
    })
    .catch((err: Error) => {
      logger.error(withoutCredentials(err.message));
    });
};

const closeDBConnection = () => {
  mongoose.connection
    .close(false)
    .then(() => {
      logger.info("MongoDB connection closed.");
      process.exit(0);
    })
    .catch((closeErr: Error) => {
      logger.error(`Error closing MongoDB connection: ${closeErr.message}`);
      process.exit(1);
    });
};

export { openDBConnection, closeDBConnection };
