/**
 * We use dotenv to load the environment variables
 *
 * We use the zod schema to validate the environment variables
 *
 * Note, we use getValue to get the values from the environment variables or use the default values
 *
 * Using getValue with a default of undefined will throw an error if the env variable is not set, this is useful to force the developer to set those specific env variables
 */

import { z } from "zod";
import dotenv from "dotenv";
dotenv.config();

const NODE_ENV_SCHEMA = z.enum(["production", "development", "test"] as const);

const schema = z.object({
  APP_NAME: z.string(),
  NODE_ENV: NODE_ENV_SCHEMA,
  PORT: z.coerce.number(),
  DATABASE_URL: z.string().includes("mongodb"),
  JWT_SECRET_KEY: z.string(),
  // Cookie Config
  COOKIE_CONFIG: z.object({
    httpOnly: z.boolean(),
    domain: z.string().optional(),
    secure: z.boolean(),
    sameSite: z.enum(["strict", "lax", "none"]),
  }),
  // Cloudinary Config
  CLOUDINARY_CONFIG: z.object({
    cloud_name: z.string(),
    api_key: z.string(),
    api_secret: z.string(),
  }),
  CLOUDINARY_FOLDER: z.string(),
  CLIENT_URL: z.string(),
  // Bachs Config. Optional so the rest of the app still boots before payouts are set up.
  BACHS_API_KEY: z
    .string()
    .regex(/^sk_(sandbox|live)_/, "must start with sk_sandbox_ or sk_live_")
    .optional(),
  BACHS_WEBHOOK_SECRET: z.string().optional(),
  // Connected account whose bank number the hospital pays into. Unset: pay runs use only the
  // platform balance.
  BACHS_FUNDING_ACCOUNT_ID: z.string().startsWith("acct_").optional(),
  // Platform Config
  PLATFORM_PASSWORD: z.string(),
  // Gemini AI Config
  GEMINI_API_KEY: z.string().optional(),
  // Payroll chat on Telegram. Without a bot token the chat is off.
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  TELEGRAM_WEBHOOK_SECRET: z.string().optional(),
  // Telegram user ids allowed to use the payroll chat, separated by commas.
  TELEGRAM_ALLOWED_USER_IDS: z.string().optional(),
  // Phone numbers allowed to use the payroll chat, separated by commas.
  TELEGRAM_ALLOWED_PHONES: z.string().optional(),
  // Clears a forgotten chat PIN once: "<telegram id>:<any word>", separated by commas.
  TELEGRAM_PIN_RESET: z.string().optional(),
  PAYROLL_CHAT_MODEL: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  // Algolia Config
  ALGOLIA_APP_ID: z.string(),
  ALGOLIA_ADMIN_API_KEY: z.string(),
  ALGOLIA_SEARCH_API_KEY: z.string(),
  // Backup Config
  ENABLE_BACKUPS: z.string().optional(),
});

declare global {
  namespace NodeJS {
    interface ProcessEnv {
      [key: string]: any;
    }
  }
}

const activeEnv = (process.env.NODE_ENV ?? "development") as z.infer<
  typeof NODE_ENV_SCHEMA
>;

const APP_NAME = "cmho";
const PORT = process.env.PORT;

let API_BASE_URL = `http://localhost:${PORT}`;
let CLIENT_URL = "http://localhost:3000";
if (activeEnv === "production") {
  API_BASE_URL = `https://api.${APP_NAME}.xyz`;
  CLIENT_URL = `https://${APP_NAME}.xyz`;
}

const PUBLIC_BASE_URL = `${API_BASE_URL}/api/v1`;

const common = {
  APP_NAME,
  PORT,
  DATABASE_URL: process.env.DATABASE_URL,
  CLIENT_URL,
  JWT_SECRET_KEY: process.env.JWT_SECRET_KEY,
  // Cloudinary Config
  CLOUDINARY_CONFIG: {
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
  },
  // Cookie Config (default - will be overridden per environment)
  COOKIE_CONFIG: {
    httpOnly: false,
    domain: "localhost",
    secure: false,
    sameSite: "strict" as const,
  },
  // Bachs Config
  BACHS_API_KEY: process.env.BACHS_API_KEY?.trim() || undefined,
  BACHS_WEBHOOK_SECRET: process.env.BACHS_WEBHOOK_SECRET?.trim() || undefined,
  BACHS_FUNDING_ACCOUNT_ID:
    process.env.BACHS_FUNDING_ACCOUNT_ID?.trim() || undefined,
  // Platform Config
  PLATFORM_PASSWORD: process.env.PLATFORM_PASSWORD,
  // Gemini AI Config
  GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN?.trim() || undefined,
  TELEGRAM_WEBHOOK_SECRET:
    process.env.TELEGRAM_WEBHOOK_SECRET?.trim() || undefined,
  TELEGRAM_ALLOWED_USER_IDS:
    process.env.TELEGRAM_ALLOWED_USER_IDS?.trim() || undefined,
  TELEGRAM_ALLOWED_PHONES:
    process.env.TELEGRAM_ALLOWED_PHONES?.trim() || undefined,
  TELEGRAM_PIN_RESET: process.env.TELEGRAM_PIN_RESET?.trim() || undefined,
  PAYROLL_CHAT_MODEL: process.env.PAYROLL_CHAT_MODEL?.trim() || undefined,
  ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY?.trim() || undefined,
  // Algolia Config
  ALGOLIA_APP_ID: process.env.ALGOLIA_APP_ID,
  ALGOLIA_ADMIN_API_KEY: process.env.ALGOLIA_ADMIN_API_KEY,
  ALGOLIA_SEARCH_API_KEY: process.env.ALGOLIA_SEARCH_API_KEY,
  // Backup Config
  ENABLE_BACKUPS: process.env.ENABLE_BACKUPS,
};

const development: z.infer<typeof schema> = {
  ...common,
  CLOUDINARY_FOLDER: `${common.APP_NAME}_dev`,
  NODE_ENV: "development",
  DATABASE_URL: `mongodb://localhost:27017/${common.APP_NAME}?directConnection=true`,
  // Cookie Config for development - allows access from localhost and IP addresses
  COOKIE_CONFIG: {
    httpOnly: false,
    // Omit domain to allow cookies on localhost and IP addresses
    domain: undefined,
    secure: false,
    // Use "lax" instead of "strict" to allow cookies when accessing via IP address
    sameSite: "lax" as const,
  },
};

const test: z.infer<typeof schema> = {
  ...common,
  CLOUDINARY_FOLDER: `${common.APP_NAME}_test`,
  NODE_ENV: "test",
  DATABASE_URL: `mongodb://localhost:27017/${common.APP_NAME}_test`,
  PORT: 3002,
};

const production: z.infer<typeof schema> = {
  ...common,
  NODE_ENV: "production",
  CLOUDINARY_FOLDER: `${common.APP_NAME}_prod`,
  CLIENT_URL: process.env.CLIENT_URL || CLIENT_URL,
  JWT_SECRET_KEY: process.env.JWT_SECRET_KEY,
  COOKIE_CONFIG: {
    httpOnly: true,
    domain: `${APP_NAME}.xyz`,
    secure: true,
    sameSite: "strict",
  },
};
const config = {
  development,
  production,
  test,
};

const getParsedErrorString = (parsed: z.ZodError) => {
  const errObj = parsed.flatten().fieldErrors;
  return Object.entries(errObj)
    .map(([key, value]) => `${key}: ${value}`)
    .join("\n");
};

export function parseEnv() {
  const parsed = schema.safeParse(config[activeEnv]);

  if (parsed.success === true) return parsed.data;

  const parsedErrorString = getParsedErrorString(parsed.error);
  // console.error(`❌ Invalid environment variables:`, `\n${parsedErrorString}`);
  throw new Error(`❌ Invalid environment variables:\n ${parsedErrorString}`);
}

export const env = parseEnv();
