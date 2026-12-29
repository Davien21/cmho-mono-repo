import { Transaction } from "./transactions.model";
import { ITransaction, TransactionStatus } from "./transactions.types";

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
  }: {
    sort?: 1 | -1;
    limit?: number;
    page?: number;
    search?: string;
    status?: string;
  }) {
    const skip = (page - 1) * limit;

    // Build the aggregation pipeline
    const pipeline: any[] = [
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
