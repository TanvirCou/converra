import {
  BUSINESS_TYPES,
  type OrderStage,
  type OrderStageInput,
  type SalesSettings,
} from "@converra/shared";
import { customerWords } from "./customer-words";
import { useSales } from "./pages/SalesLayout";

export const useSalesSettings = () =>
  useSales<SalesSettings>("getSalesSettings", [], { staleTime: 60_000 });

/** How this workspace works; "general" until its type is chosen. */
export const useBusinessType = () =>
  BUSINESS_TYPES[useSalesSettings().data?.businessType ?? "general"];

/** Puts a text in this workspace's words for who it sells to. */
export const useCustomerWords = () =>
  customerWords(useSalesSettings().data?.businessType);

/** Whether the steps are still the ones some type came with. */
export function hasSuggestedSteps(stages: OrderStage[]): boolean {
  const names = (list: OrderStageInput[]) =>
    list.map((stage) => stage.name).join("\n");
  return Object.values(BUSINESS_TYPES).some(
    (type) => names(type.steps) === names(stages),
  );
}
