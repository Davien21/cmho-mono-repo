import mongoose from "mongoose";
import { Transaction } from "./transactions.model";
import {
  FundsLocation,
  ITransaction,
  PaymentProvider,
  TransactionStatus,
} from "./transactions.types";
import { BachsMode } from "../../lib/bachs.types";

// Payroll months follow the hospital's clock, not the server's.
export const PAYROLL_TIMEZONE = "Africa/Lagos";
const LAGOS_UTC_OFFSET_HOURS = 1;

export const monthRange = (month: string) => {
  const [year, monthNumber] = month.split("-").map(Number);
  const startOf = (y: number, m: number) =>
    new Date(Date.UTC(y, m, 1, -LAGOS_UTC_OFFSET_HOURS));
  return {
    $gte: startOf(year, monthNumber - 1),
    $lt: startOf(year, monthNumber),
  };
};

class TransactionsService {
  /**
   * Store transaction in database
   */
  async create(
    transactionData: Omit<ITransaction, "_id">
  ): Promise<ITransaction> {
    return Transaction.create(transactionData);
  }

  async createMany(
    transactionData: Omit<ITransaction, "_id">[]
  ): Promise<ITransaction[]> {
    return Transaction.insertMany(transactionData);
  }

  async updateTransaction(
    id: string,
    updateData: Partial<Omit<ITransaction, "_id">>
  ): Promise<ITransaction | null> {
    return Transaction.findByIdAndUpdate(id, updateData, { new: true });
  }

  /**
   * Get all transactions with pagination, sorting, and search
   */
  async getTransactions({
    sort = -1,
    limit = 10,
    page = 1,
    search,
    status,
    month,
    employee,
  }: {
    sort?: 1 | -1;
    limit?: number;
    page?: number;
    search?: string;
    status?: string;
    month?: string;
    employee?: string;
  }) {
    const skip = (page - 1) * limit;

    const ownFields: Record<string, unknown> = {};
    if (month) ownFields.createdAt = monthRange(month);
    if (employee) {
      ownFields.employee = new mongoose.Types.ObjectId(employee);
    }

    // Build the aggregation pipeline
    const pipeline: any[] = [
      { $match: ownFields },
      // Populate employee data for search functionality
      {
        $lookup: {
          from: "employees",
          localField: "employee",
          foreignField: "_id",
          as: "employee",
        },
      },
      // Unwind the employee array created by lookup
      {
        $unwind: "$employee",
      },
    ];

    // Add search functionality for employee name and position
    if (search) {
      pipeline.push({
        $match: {
          $or: [
            { "employee.name": { $regex: search, $options: "i" } },
            { "employee.position": { $regex: search, $options: "i" } },
          ],
        },
      });
    }

    // Add status filter if provided
    if (status) {
      pipeline.push({
        $match: { status },
      });
    }

    // Add sorting
    pipeline.push({
      $sort: { _id: sort },
    });

    // Get total count for pagination
    const totalCountPipeline = [...pipeline, { $count: "total" }];
    const totalCountResult = await Transaction.aggregate(totalCountPipeline);
    const totalCount = totalCountResult[0]?.total || 0;

    // Add pagination
    pipeline.push({ $skip: skip }, { $limit: limit });

    const transactions = await Transaction.aggregate(pipeline);

    return {
      transactions,
      meta: {
        total: totalCount,
        page,
        limit,
        totalPages: Math.ceil(totalCount / limit),
        hasNextPage: page < Math.ceil(totalCount / limit),
        hasPrevPage: page > 1,
      },
    };
  }

  /** One line per calendar month that has payments, newest first. */
  async getMonthlySummary() {
    const sumWhen = (status: TransactionStatus, value: unknown) => ({
      $sum: { $cond: [{ $eq: ["$status", status] }, value, 0] },
    });

    return Transaction.aggregate<{
      month: string;
      paidKobo: number;
      paidCount: number;
      pendingCount: number;
      failedCount: number;
      returnedCount: number;
    }>([
      {
        $group: {
          _id: {
            $dateToString: {
              date: "$createdAt",
              format: "%Y-%m",
              timezone: PAYROLL_TIMEZONE,
            },
          },
          paidKobo: sumWhen(TransactionStatus.SUCCESS, "$amountInKobo"),
          paidCount: sumWhen(TransactionStatus.SUCCESS, 1),
          pendingCount: sumWhen(TransactionStatus.PENDING, 1),
          failedCount: sumWhen(TransactionStatus.FAILED, 1),
          returnedCount: sumWhen(TransactionStatus.REVERSED, 1),
        },
      },
      { $sort: { _id: -1 } },
      { $addFields: { month: "$_id" } },
      { $project: { _id: 0 } },
    ]);
  }

  /**
   * Payments that still block a new salary for their employee: on their way, or failed with
   * the money held for the employee. The same rule a pay run checks before it starts.
   */
  async getUnfinishedPayments(mode: BachsMode) {
    return Transaction.find({
      provider: PaymentProvider.BACHS,
      "providerMeta.mode": mode,
      $or: [
        { status: TransactionStatus.PENDING },
        {
          status: TransactionStatus.FAILED,
          fundsLocation: FundsLocation.EMPLOYEE_BALANCE,
        },
      ],
    })
      .sort({ _id: -1 })
      .populate("employee")
      .lean();
  }

  /**
   * Get transactions by transfer ID
   */
  async getTransactionsByTransferId(
    transferId: string
  ): Promise<ITransaction[]> {
    return await Transaction.find({ transfer: transferId }).populate(
      "employee"
    );
  }

  /**
   * Get transactions by status
   */
  async getTransactionsByStatus(
    status: TransactionStatus
  ): Promise<ITransaction[]> {
    return Transaction.find({ status }).populate(["employee", "transfer"]);
  }
}

const transactionsService = new TransactionsService();

export default transactionsService;
