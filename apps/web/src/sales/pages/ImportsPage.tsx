import { FeatureGate } from "@/components/billing/FeatureGate";
import ImportManagerClient from "../components/imports/ImportManagerClient";

export function ImportsPage() {
  return (
    <FeatureGate feature="import">
      <ImportManagerClient />
    </FeatureGate>
  );
}
