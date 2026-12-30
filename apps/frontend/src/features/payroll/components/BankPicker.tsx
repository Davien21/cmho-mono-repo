import { useEffect, useMemo, useRef, useState } from "react";
import { Building2, Check, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { IBank } from "@/types";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";

// Shown first so most people never have to search.
const COMMON_BANK_CODES = [
  "044",
  "011",
  "058",
  "033",
  "057",
  "070",
  "305",
  "090405",
  "100033",
];

interface BankPickerProps {
  banks: IBank[];
  value: string;
  onChange: (bank: IBank) => void;
  /** Shown when the saved bank is not in the list any more. */
  savedBankName?: string;
  error?: string;
}

/**
 * A searchable bank list that opens in place, below its field. It does not float over the
 * page, so it behaves the same inside a dialog on a computer and a drawer on a phone.
 */
export function BankPicker({
  banks,
  value,
  onChange,
  savedBankName,
  error,
}: BankPickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState("");

  const selected = banks.find((bank) => bank.code === value);
  const label = selected?.name ?? (value ? savedBankName : undefined);

  const commonBanks = useMemo(
    () =>
      COMMON_BANK_CODES.map((code) =>
        banks.find((bank) => bank.code === code)
      ).filter((bank): bank is IBank => Boolean(bank)),
    [banks]
  );

  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isOpen) listRef.current?.scrollIntoView({ block: "nearest" });
  }, [isOpen]);

  // Focus goes back to the field, so Tab carries on to the account number.
  const close = () => {
    setIsOpen(false);
    setSearch("");
    triggerRef.current?.focus();
  };

  const choose = (bank: IBank) => {
    onChange(bank);
    close();
  };

  const renderBank = (bank: IBank, group: string) => (
    <CommandItem
      key={`${group}-${bank.code}`}
      value={group === "common" ? `${bank.name} (common)` : bank.name}
      onSelect={() => choose(bank)}
      className="cursor-pointer px-3 py-2.5 text-sm"
    >
      <span className="min-w-0 flex-1 truncate">{bank.name}</span>
      {bank.code === value && <Check className="h-4 w-4 text-primary" />}
    </CommandItem>
  );

  return (
    <div>
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((open) => !open)}
        className={cn(
          "flex h-11 w-full items-center gap-2.5 rounded-lg border border-input bg-white px-3 text-left text-sm transition-colors",
          "hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
          isOpen && "border-primary ring-[3px] ring-ring/20",
          error && "border-destructive"
        )}
      >
        <Building2 className="h-4 w-4 shrink-0 text-gray-400" />
        <span
          className={cn(
            "min-w-0 flex-1 truncate",
            label ? "text-gray-900" : "text-gray-400"
          )}
        >
          {label ?? "Choose a bank"}
        </span>
        <ChevronDown
          className={cn(
            "h-4 w-4 shrink-0 text-gray-400 transition-transform",
            isOpen && "rotate-180"
          )}
        />
      </button>

      {isOpen && (
        <Command
          ref={listRef}
          className="mt-2 h-auto scroll-mb-4 rounded-lg border shadow-sm"
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.stopPropagation();
            close();
          }}
        >
          <CommandInput
            autoFocus
            value={search}
            onValueChange={setSearch}
            placeholder="Type the bank's name"
          />
          <CommandList className="max-h-56">
            <CommandEmpty>No bank with that name.</CommandEmpty>
            {!search && commonBanks.length > 0 && (
              <CommandGroup heading="Common banks">
                {commonBanks.map((bank) => renderBank(bank, "common"))}
              </CommandGroup>
            )}
            <CommandGroup heading={search ? undefined : "All banks"}>
              {banks.map((bank) => renderBank(bank, "all"))}
            </CommandGroup>
          </CommandList>
        </Command>
      )}

      {error && (
        <span className="mt-1 block text-xs text-red-600">{error}</span>
      )}
    </div>
  );
}
