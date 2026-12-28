import type { MemberPermissions } from "@converra/shared";
import { cn } from "@/lib/utils";
import {
  matchesPreset,
  type PermissionOption,
  permissionGroups,
  SALES_COLUMNS,
  SALES_PRESETS,
  salesExtras,
  salesRows,
  withPermission,
  withSalesPreset,
} from "./permission-options";

const LEGEND =
  "mb-1.5 text-xs font-semibold text-[#637571] dark:text-dark-text-secondary";
const MUTED = "text-[#637571] dark:text-dark-text-secondary";
const CHECKBOX = "h-4 w-4 rounded border-gray-300 accent-brand-600";

interface Props {
  permissions: MemberPermissions;
  onChange: (permissions: MemberPermissions) => void;
}

/** Every permission an owner can give, for an invitation or a member. */
export function PermissionEditor({ permissions, onChange }: Props) {
  const options = (list: PermissionOption[]) => (
    <div className="grid gap-1 sm:grid-cols-2">
      {list.map((option) => (
        <label
          key={option.key}
          className={cn(
            "flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 transition-colors",
            permissions[option.key]
              ? "border-[#a9d4ca] bg-[#f0f8f6] dark:border-brand-800 dark:bg-brand-950/20"
              : "border-[#e1f0ed] hover:bg-[#f8faf8] dark:border-dark-border dark:hover:bg-dark-tertiary/50",
          )}
        >
          <input
            type="checkbox"
            checked={permissions[option.key]}
            onChange={(event) =>
              onChange(
                withPermission(permissions, option.key, event.target.checked),
              )
            }
            className={cn("mt-0.5 shrink-0", CHECKBOX)}
          />
          <span className="min-w-0">
            <span className="block text-xs font-semibold">{option.label}</span>
            <span className={cn("block text-[11px] leading-4", MUTED)}>
              {option.description}
            </span>
          </span>
        </label>
      ))}
    </div>
  );

  return (
    <div className="space-y-4">
      {permissionGroups.map((group) => (
        <fieldset key={group.label}>
          <legend className={LEGEND}>{group.label}</legend>
          {options(group.options)}
        </fieldset>
      ))}
      <fieldset className="space-y-2">
        <legend className={LEGEND}>Sales</legend>
        <div className="flex flex-wrap gap-1.5">
          {SALES_PRESETS.map((preset) => {
            const active = matchesPreset(permissions, preset);
            return (
              <button
                key={preset.label}
                type="button"
                aria-pressed={active}
                onClick={() => onChange(withSalesPreset(permissions, preset))}
                className={cn(
                  "rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors",
                  active
                    ? "border-transparent brand-fill text-white"
                    : "border-[#d5eae5] hover:bg-[#f0f8f6] dark:border-dark-border dark:hover:bg-dark-tertiary/50",
                )}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
        <div className="overflow-hidden rounded-lg border border-[#e1f0ed] dark:border-dark-border">
          <table className="w-full table-fixed text-xs">
            <thead>
              <tr
                className={cn("bg-[#f8faf8] dark:bg-dark-tertiary/40", MUTED)}
              >
                <td className="w-[30%]" />
                {SALES_COLUMNS.map((column) => (
                  <th key={column} scope="col" className="py-2 font-semibold">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#e1f0ed] dark:divide-dark-border">
              {salesRows.map((row) => (
                <tr key={row.label}>
                  <th scope="row" className="px-3 text-left font-semibold">
                    {row.label}
                  </th>
                  {SALES_COLUMNS.map((column) => {
                    const option = row.cells[column];
                    return (
                      <td key={column} className="p-0 text-center">
                        {option && (
                          // The whole cell can be pressed.
                          <label
                            title={`${option.label}: ${option.description}`}
                            className={cn(
                              "flex h-11 cursor-pointer items-center justify-center transition-colors",
                              permissions[option.key]
                                ? "bg-[#f0f8f6] dark:bg-brand-950/20"
                                : "hover:bg-[#f8faf8] dark:hover:bg-dark-tertiary/50",
                            )}
                          >
                            <input
                              type="checkbox"
                              aria-label={option.label}
                              checked={permissions[option.key]}
                              onChange={(event) =>
                                onChange(
                                  withPermission(
                                    permissions,
                                    option.key,
                                    event.target.checked,
                                  ),
                                )
                              }
                              className={CHECKBOX}
                            />
                          </label>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {options(salesExtras)}
        <p className={cn("text-[11px] leading-4", MUTED)}>
          Viewing payments shows the payments page and sales totals. Someone who
          only records payments sees them on the order itself. Deleting a
          customer who has orders also needs Delete on orders.
        </p>
      </fieldset>
    </div>
  );
}
