import bachsClient from "../../lib/bachs";
import { BadRequestError } from "../../config/errors";
import Employee from "./employees.model";
import { IEmployee, IEmployeeBank } from "./employees.types";

const bankKey = (bank: IEmployeeBank) =>
  `${bank.bank_code}:${bank.account_number}`;

class EmployeePayoutAccountService {
  /** The employee's Bachs account for the active key mode, created on first use. */
  async ensureAccount(employee: IEmployee): Promise<string> {
    const mode = bachsClient.mode;
    const savedAccountId = employee.bachs_accounts?.[mode]?.account_id;
    if (savedAccountId) return savedAccountId;

    if (!employee.email) {
      throw new BadRequestError(
        `Add an email address for ${employee.name} before paying them`
      );
    }

    const account = await bachsClient.createStaffAccount({
      employeeId: String(employee._id),
      name: employee.name,
      email: employee.email,
    });

    await Employee.updateOne(
      { _id: employee._id },
      { $set: { [`bachs_accounts.${mode}.account_id`]: account.id } }
    );

    return account.id;
  }

  /** The payout destination for the employee's current bank, added when the bank is new. */
  async ensureDestination(
    employee: IEmployee,
    accountId: string
  ): Promise<string> {
    if (!employee.bank) {
      throw new BadRequestError(`Add bank details for ${employee.name}`);
    }

    const mode = bachsClient.mode;
    const { bank } = employee;
    const saved = employee.bachs_accounts?.[mode];
    if (saved?.destination_id && saved.destination_bank === bankKey(bank)) {
      return saved.destination_id;
    }

    // Bachs saves the same bank twice if it is sent twice, so reuse a matching one.
    const destinations = await bachsClient.listPayoutDestinations(accountId);
    const existing = destinations.find(
      (destination) =>
        destination.is_usable &&
        destination.bank_code === bank.bank_code &&
        destination.account_number === bank.account_number
    );
    const destination =
      existing ?? (await bachsClient.addPayoutDestination(accountId, bank));

    await Employee.updateOne(
      { _id: employee._id },
      {
        $set: {
          [`bachs_accounts.${mode}.destination_id`]: destination.id,
          [`bachs_accounts.${mode}.destination_bank`]: bankKey(bank),
        },
      }
    );

    return destination.id;
  }

  async provision(employee: IEmployee) {
    const accountId = await this.ensureAccount(employee);
    const destinationId = await this.ensureDestination(employee, accountId);
    return { accountId, destinationId };
  }

  /**
   * Sets the payout account up when details are saved. A failure here is reported, not
   * thrown: the same setup runs again when the employee is paid.
   */
  async provisionOnSave(employee: IEmployee): Promise<string | null> {
    if (!bachsClient.isConfigured || !employee.bank || !employee.email) {
      return null;
    }

    try {
      await this.provision(employee);
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : "Unknown error";
    }
  }
}

export default new EmployeePayoutAccountService();
