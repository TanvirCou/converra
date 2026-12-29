import type { CompanyMember } from "@converra/shared";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";

/** Whether someone's access is their role's, or was changed for them. */
export function AccessBadge({
  permissions,
}: {
  permissions?: CompanyMember["permissions"];
}) {
  const { t } = useTranslation();
  const custom = Boolean(permissions && Object.keys(permissions).length);
  return (
    <Badge variant={custom ? "default" : "secondary"} className="text-[10px]">
      {custom
        ? t("team.customAccess", "Custom access")
        : t("team.roleDefaults", "Role defaults")}
    </Badge>
  );
}
