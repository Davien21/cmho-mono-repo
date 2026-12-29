import cron from "node-cron";
import { env } from "../../config/env";
import logger from "../../config/logger";
import bachsClient from "../../lib/bachs";
import { renameLegacyPaystackFields } from "../transactions/transactions.model";
import payrollService from "./payroll.service";

const RECONCILE_SCHEDULE = "*/5 * * * *";

export function startPayroll() {
  renameLegacyPaystackFields()
    .then((renamed) => {
      if (renamed > 0) {
        logger.info(`Renamed Paystack fields on ${renamed} old transactions`);
      }
    })
    .catch((error) => {
      logger.error(`Could not rename old transaction fields: ${error}`);
    });

  if (!bachsClient.isConfigured) {
    logger.info("⚠️  Payouts disabled (BACHS_API_KEY is not set)");
    return;
  }

  const mode = bachsClient.mode;
  logger.info(`Bachs payouts running in ${mode} mode`);
  if (env.NODE_ENV === "production" && mode === "sandbox") {
    logger.info("⚠️  Production is using a Bachs sandbox key: no real money moves");
  }

  cron.schedule(RECONCILE_SCHEDULE, () => {
    payrollService.reconcile().catch((error) => {
      logger.error(`Payment status check failed: ${error}`);
    });
  });
}
