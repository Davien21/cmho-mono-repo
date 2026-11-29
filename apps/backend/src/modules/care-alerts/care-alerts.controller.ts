import { Request, Response } from "express";
import careAlertService from "./care-alerts.service";
import { successResponse } from "../../utils/response";
import { getAdminFromReq } from "../../utils/request-helpers";
import { NotFoundError } from "../../config/errors";

export async function listAlerts(req: Request, res: Response) {
  const { status, type, page = "1", limit = "50" } = req.query as Record<
    string,
    string
  >;

  await careAlertService.sweep();
  const alerts = await careAlertService.list({
    status,
    type,
    page: parseInt(page),
    limit: parseInt(limit),
  });

  res.send(successResponse("Alerts fetched successfully", alerts));
}

export async function acknowledgeAlert(req: Request, res: Response) {
  const alert = await careAlertService.acknowledge(
    req.params.id,
    getAdminFromReq(req)
  );
  if (!alert) throw new NotFoundError("Alert not found");

  res.send(successResponse("Alert acknowledged", alert));
}
